import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { server } from '../src/server.js';
import { createClient } from '../../shared/client.js';
import { resetDb } from './helpers.js';

let base;
const open = [];
beforeAll(async () => {
    await new Promise((r) => server.listen(0, r));
    base = `localhost:${server.address().port}`;
});
afterAll(async () => {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    await pool.end();
});
beforeEach(resetDb);
afterEach(() => open.splice(0).forEach((c) => c.setOnline(false)));

const memoryStorage = () => {
    const data = new Map();
    return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
};

function browser(userId) {
    const client = createClient({ url: `ws://${base}/ws`, boardId: 1, userId, storage: memoryStorage() });
    open.push(client);
    return client;
}

async function until(check, what) {
    for (let i = 0; i < 200; i++) {
        if (check()) return;
        await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`timed out: ${what}`);
}

const api = (path, userId, options = {}) =>
    fetch(`http://${base}/api${path}`, {
        ...options,
        headers: { 'content-type': 'application/json', 'x-user-id': userId },
    }).then(async (res) => ({ status: res.status, body: await res.json() }));

describe('presence', () => {
    it('shows who is online and which card each person has open', async () => {
        const ali = browser('ali');
        const sara = browser('sara');
        await until(() => ali.state.presence.length === 2, 'both listed');

        sara.look('b1-2');
        await until(() => ali.state.presence.some((p) => p.userId === 'sara' && p.cardId === 'b1-2'), 'ali sees sara on b1-2');

        sara.setOnline(false);
        await until(() => ali.state.presence.length === 1, 'sara gone');
        expect(ali.state.presence).toEqual([{ userId: 'ali', cardId: null }]);
    });
});

describe('roles', () => {
    it('only the owner can change roles, and never their own', async () => {
        expect((await api('/boards/1/members/omar', 'sara', { method: 'PUT', body: '{"role":"editor"}' })).status).toBe(403);
        expect((await api('/boards/1/members/ali', 'ali', { method: 'PUT', body: '{"role":"viewer"}' })).status).toBe(400);
        expect((await api('/boards/1/members/omar', 'ali', { method: 'PUT', body: '{"role":"boss"}' })).status).toBe(400);
        expect((await api('/boards/1/members/zoe', 'ali', { method: 'PUT', body: '{"role":"editor"}' })).status).toBe(404);
    });

    it('a downgrade while offline: the pending edits are rejected and shown, not silently dropped or applied', async () => {
        const sara = browser('sara');
        await until(() => sara.state.online, 'online');

        sara.setOnline(false);
        sara.change({ type: 'updateCard', cardId: 'b1-1', fields: { title: 'Sara offline 1' } });
        sara.change({ type: 'updateCard', cardId: 'b1-2', fields: { title: 'Sara offline 2' } });
        expect((await api('/boards/1/members/sara', 'ali', { method: 'PUT', body: '{"role":"viewer"}' })).status).toBe(200);

        sara.setOnline(true);
        await until(() => sara.state.online && sara.state.pending.length === 0, 'pending handled');
        expect(sara.state.role).toBe('viewer');
        expect(sara.state.rejected.map((r) => r.error)).toEqual(['viewers cannot edit', 'viewers cannot edit']);
        expect(sara.state.view.cards['b1-1'].title).toBe('Write launch email');
        expect(sara.change({ type: 'deleteCard', cardId: 'b1-1' })).toBe('viewers cannot edit');
    });

    it('an online user hears about the downgrade at once', async () => {
        const sara = browser('sara');
        await until(() => sara.state.online, 'online');
        await api('/boards/1/members/sara', 'ali', { method: 'PUT', body: '{"role":"viewer"}' });
        await until(() => sara.state.role === 'viewer', 'role pushed');
    });
});

describe('history', () => {
    it('lists changes for the board and for one card, newest first, to members only', async () => {
        const ali = browser('ali');
        await until(() => ali.state.online, 'online');
        ali.change({ type: 'updateCard', cardId: 'b1-1', fields: { assignee: 'sara' } });
        ali.change({ type: 'moveCard', cardId: 'b1-2', columnId: 'b1-done', position: 0 });
        ali.change({ type: 'updateCard', cardId: 'b1-1', fields: { title: 'Launch email v2' } });
        await until(() => ali.state.pending.length === 0, 'saved');

        const board = await api('/boards/1/history', 'omar');
        expect(board.body.map((h) => h.seq)).toEqual([3, 2, 1]);
        expect(board.body[0]).toMatchObject({ userId: 'ali', type: 'updateCard', data: { cardId: 'b1-1', fields: { title: 'Launch email v2' } } });

        const card = await api('/boards/1/history?cardId=b1-1', 'omar');
        expect(card.body.map((h) => h.seq)).toEqual([3, 1]);

        expect((await api('/boards/1/history', 'zoe')).status).toBe(404);
    });
});
