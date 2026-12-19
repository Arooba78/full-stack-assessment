import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { server } from '../src/server.js';
import { loadBoard } from '../src/board.js';
import { forgetBoards } from '../src/sync.js';
import { resetDb, connect, is } from './helpers.js';

let port;
beforeAll(async () => {
    await new Promise((r) => server.listen(0, r));
    port = server.address().port;
});
afterAll(async () => {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    await pool.end();
});
beforeEach(resetDb);

const move = (id, cardId, columnId, position = 1) => ({ id, type: 'moveCard', cardId, columnId, position });

describe('the referee', () => {
    it('joining sends the whole board and your role', async () => {
        const sara = await connect(port, 'sara');
        const snap = await sara.next(is('snapshot'));
        expect(snap.role).toBe('editor');
        expect(Object.keys(snap.board.cards)).toHaveLength(6);
        expect(snap.board.seq).toBe(0);
        sara.close();
    });

    it('someone not on the board is turned away', async () => {
        const zoe = await connect(port, 'zoe');
        expect((await zoe.next(is('error'))).error).toBe('you are not on this board');
    });

    it('a change gets the next number and is sent to everyone, in the same order', async () => {
        const ali = await connect(port, 'ali');
        const sara = await connect(port, 'sara');
        await ali.next(is('snapshot'));
        await sara.next(is('snapshot'));

        ali.send(move('op-1', 'b1-1', 'b1-done'));
        sara.send(move('op-2', 'b1-1', 'b1-doing'));

        for (const client of [ali, sara]) {
            const first = await client.next(is('applied'));
            const second = await client.next(is('applied'));
            expect([first.seq, second.seq]).toEqual([1, 2]);
            expect([first.op.id, second.op.id]).toEqual(['op-1', 'op-2']);
        }
        ali.close();
        sara.close();
    });

    it('a viewer cannot edit: rejected, nothing saved, nobody else hears about it', async () => {
        const omar = await connect(port, 'omar');
        await omar.next(is('snapshot'));
        omar.send(move('op-v', 'b1-1', 'b1-done'));
        expect((await omar.next(is('rejected'))).error).toBe('viewers cannot edit');
        const { rows } = await pool.query('select count(*)::int as n from ops');
        expect(rows[0].n).toBe(0);
        omar.close();
    });

    it('a role downgrade counts at once, even on an open connection', async () => {
        const sara = await connect(port, 'sara');
        await sara.next(is('snapshot'));
        await pool.query("update board_members set role = 'viewer' where user_id = 'sara' and board_id = 1");
        sara.send(move('op-d', 'b1-1', 'b1-done'));
        expect((await sara.next(is('rejected'))).error).toBe('viewers cannot edit');
        sara.close();
    });

    it('a change the rules reject is sent back with the reason', async () => {
        const ali = await connect(port, 'ali');
        await ali.next(is('snapshot'));
        ali.send({ id: 'op-del', type: 'deleteCard', cardId: 'b1-1' });
        await ali.next(is('applied', 'op-del'));
        ali.send({ id: 'op-edit', type: 'updateCard', cardId: 'b1-1', fields: { title: 'too late' } });
        expect((await ali.next(is('rejected', 'op-edit'))).error).toBe('card was deleted');
        ali.close();
    });

    it('the same change sent twice is applied once', async () => {
        const ali = await connect(port, 'ali');
        await ali.next(is('snapshot'));
        ali.send(move('op-same', 'b1-1', 'b1-done'));
        ali.send(move('op-same', 'b1-1', 'b1-done'));
        await ali.next(is('applied', 'op-same'));
        await ali.next(is('duplicate', 'op-same'));
        const { rows } = await pool.query('select count(*)::int as n from ops');
        expect(rows[0].n).toBe(1);
        ali.close();
    });

    it('a card id from another board cannot be taken over', async () => {
        const ali = await connect(port, 'ali');
        await ali.next(is('snapshot'));
        ali.send({ id: 'op-steal', type: 'addCard', cardId: 'b2-1', columnId: 'b1-todo', title: 'mine now', position: 9 });
        expect((await ali.next(is('rejected', 'op-steal'))).error).toBe('that id is already used');
        const { rows } = await pool.query("select board_id, title from cards where id = 'b2-1'");
        expect(rows[0]).toEqual({ board_id: 2, title: 'Task #1' });
        ali.close();
    });

    it('everything is saved: a restarted server loads the same board', async () => {
        const ali = await connect(port, 'ali');
        const start = (await ali.next(is('snapshot'))).board;
        ali.send({ id: 'op-a', type: 'addCard', cardId: 'new-1', columnId: 'b1-todo', title: 'New', position: 0.5, dueDate: '2026-12-31' });
        ali.send({ id: 'op-b', type: 'updateCard', cardId: 'b1-2', fields: { description: 'notes' } });
        ali.send({ id: 'op-c', type: 'deleteColumn', columnId: 'b1-done' });
        await ali.next(is('applied', 'op-c'));
        ali.close();

        forgetBoards();
        const fresh = await loadBoard(1);
        expect(fresh.seq).toBe(3);
        expect(fresh.cards['new-1'].dueDate).toBe('2026-12-31');
        expect(fresh.cards['b1-2'].description).toBe('notes');
        expect(fresh.columns['b1-done'].deleted).toBe(true);
        expect(Object.keys(fresh.cards)).toHaveLength(Object.keys(start.cards).length + 1);
    });

    it('bad messages are refused', async () => {
        const ali = await connect(port, 'ali');
        await ali.next(is('snapshot'));
        ali.send({ type: 'moveCard' });
        expect((await ali.next(is('rejected'))).error).toBe('bad change');
        ali.send({ id: 'x', type: 'deleteCard', cardId: 123 });
        expect((await ali.next(is('rejected', 'x'))).error).toBe('bad id');
        ali.close();
    });
});
