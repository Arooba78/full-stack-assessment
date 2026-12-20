import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import { pool } from '../src/db.js';
import { server } from '../src/server.js';
import { loadBoard } from '../src/board.js';
import { createClient } from '../../shared/client.js';
import { visibleCards } from '../../shared/apply.js';
import { resetDb } from './helpers.js';

let url;
const open = [];
beforeAll(async () => {
    await new Promise((r) => server.listen(0, r));
    url = `ws://localhost:${server.address().port}/ws`;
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

function browser(userId, storage = memoryStorage()) {
    const client = createClient({ url, boardId: 1, userId, storage });
    client.storage = storage;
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

const synced = (c) => c.state.online && c.state.pending.length === 0;
const titles = (c, col) => visibleCards(c.state.view, col).map((x) => x.title);

describe('browser sync', () => {
    it('a change shows at once locally, then reaches the other user', async () => {
        const ali = browser('ali');
        const sara = browser('sara');
        await until(() => ali.state.online && sara.state.online, 'both online');

        ali.change({ type: 'moveCard', cardId: 'b1-1', columnId: 'b1-done', position: 0 });
        expect(titles(ali, 'b1-done')[0]).toBe('Write launch email');
        expect(ali.state.pending).toHaveLength(1);

        await until(() => titles(sara, 'b1-done')[0] === 'Write launch email', 'sara sees it');
        await until(() => synced(ali), 'ali confirmed');
        expect(sara.state.view).toEqual(ali.state.view);
    });

    it('30 offline changes survive a refresh, then merge with what others did', async () => {
        const ali = browser('ali');
        const sara = browser('sara');
        await until(() => ali.state.online && sara.state.online, 'both online');

        sara.setOnline(false);
        for (let i = 1; i <= 30; i++) {
            const error = sara.change(
                i % 3 === 0
                    ? { type: 'updateCard', cardId: 'b1-2', fields: { description: `note ${i}` } }
                    : { type: 'addCard', cardId: `sara-${i}`, columnId: 'b1-todo', title: `Offline ${i}`, position: 10 + i }
            );
            expect(error).toBeNull();
        }
        ali.change({ type: 'addCard', cardId: 'ali-1', columnId: 'b1-todo', title: 'From Ali', position: 5 });
        ali.change({ type: 'updateCard', cardId: 'b1-2', fields: { title: 'Ali renamed this' } });
        await until(() => synced(ali), 'ali saved');

        const refreshed = browser('sara', sara.storage);
        expect(refreshed.state.pending).toHaveLength(30);
        expect(titles(refreshed, 'b1-todo')).toContain('Offline 29');
        expect(refreshed.state.online).toBe(false);

        refreshed.setOnline(true);
        await until(() => synced(refreshed) && ali.state.view.seq === refreshed.state.view.seq, 'everyone caught up');

        const server = await loadBoard(1);
        expect(refreshed.state.view).toEqual(server);
        expect(ali.state.view).toEqual(server);
        expect(server.cards['b1-2']).toMatchObject({ title: 'Ali renamed this', description: 'note 30' });
        expect(titles(ali, 'b1-todo')).toHaveLength(3 + 1 + 20);
    });

    it('an offline edit to a card someone deleted is reported, not silently lost', async () => {
        const ali = browser('ali');
        const sara = browser('sara');
        await until(() => ali.state.online && sara.state.online, 'both online');

        sara.setOnline(false);
        sara.change({ type: 'updateCard', cardId: 'b1-3', fields: { title: 'Edited offline' } });
        ali.change({ type: 'deleteCard', cardId: 'b1-3' });
        await until(() => synced(ali), 'delete saved');

        sara.setOnline(true);
        await until(() => synced(sara), 'sara synced');
        expect(sara.state.rejected).toEqual([{ op: expect.objectContaining({ type: 'updateCard' }), error: 'card was deleted' }]);
        expect(sara.state.view).toEqual(ali.state.view);
    });

    it('a change the rules forbid is refused before it is even sent', async () => {
        const ali = browser('ali');
        const omar = browser('omar');
        await until(() => ali.state.online && omar.state.online, 'online');
        expect(ali.change({ type: 'updateCard', cardId: 'b1-1', fields: { title: '' } })).toBe('title is required');
        expect(omar.change({ type: 'deleteCard', cardId: 'b1-1' })).toBe('viewers cannot edit');
        expect(ali.state.pending).toHaveLength(0);
    });
});

describe('undo in the browser', () => {
    it('Ctrl+Z undoes my last changes in order, after others changed the board, and never their work', async () => {
        const ali = browser('ali');
        const sara = browser('sara');
        await until(() => ali.state.online && sara.state.online, 'both online');

        ali.change({ type: 'updateCard', cardId: 'b1-1', fields: { title: 'Ali 1' } });
        ali.change({ type: 'moveCard', cardId: 'b1-2', columnId: 'b1-done', position: 0 });
        await until(() => synced(ali) && sara.state.view.seq === 2, 'sara has both');
        sara.change({ type: 'updateCard', cardId: 'b1-3', fields: { title: 'Sara edit' } });
        await until(() => synced(sara) && ali.state.view.seq === 3, 'ali has sara edit');

        expect(ali.undo()).toBeNull();
        expect(ali.undo()).toBeNull();
        expect(ali.undo()).toBe('nothing to undo');
        await until(() => synced(ali) && sara.state.view.seq === 5, 'undos reached sara');

        for (const c of [ali, sara]) {
            expect(c.state.view.cards['b1-1'].title).toBe('Write launch email');
            expect(c.state.view.cards['b1-2'].columnId).toBe('b1-todo');
            expect(c.state.view.cards['b1-3'].title).toBe('Sara edit');
        }
    });

    it('refuses to undo when someone else has written the same field since', async () => {
        const ali = browser('ali');
        const sara = browser('sara');
        await until(() => ali.state.online && sara.state.online, 'both online');

        ali.change({ type: 'updateCard', cardId: 'b1-1', fields: { assignee: 'ali' } });
        await until(() => sara.state.view.seq === 1, 'sara has it');
        sara.change({ type: 'updateCard', cardId: 'b1-1', fields: { assignee: 'sara' } });
        await until(() => ali.state.view.seq === 2, 'ali has sara change');

        expect(ali.undo()).toBe('could not undo: someone else changed it since');
        expect(ali.state.view.cards['b1-1'].assignee).toBe('sara');
    });
});

