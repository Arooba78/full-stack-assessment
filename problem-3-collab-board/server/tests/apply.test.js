import { describe, it, expect } from 'vitest';
import { apply, visibleCards, visibleColumns, positionBetween } from '../../shared/apply.js';

const start = () => ({
    seq: 0,
    columns: {
        todo: { id: 'todo', title: 'To do', position: 1, deleted: false },
        doing: { id: 'doing', title: 'Doing', position: 2, deleted: false },
        done: { id: 'done', title: 'Done', position: 3, deleted: false },
    },
    cards: {
        a: { id: 'a', columnId: 'todo', title: 'A', description: '', assignee: null, dueDate: null, position: 1, deleted: false },
        b: { id: 'b', columnId: 'todo', title: 'B', description: '', assignee: null, dueDate: null, position: 2, deleted: false },
    },
});

function run(board, ops) {
    const rejected = [];
    for (const op of ops) {
        const result = apply(board, op);
        if (result.error) rejected.push({ op, error: result.error });
        else board = result.board;
    }
    return { board, rejected };
}

const titles = (board, columnId) => visibleCards(board, columnId).map((c) => c.title);

describe('fight 1: two people move the same card to different columns', () => {
    it('the move the server got last wins, for everyone', () => {
        const ali = { type: 'moveCard', cardId: 'a', columnId: 'doing', position: 1 };
        const sara = { type: 'moveCard', cardId: 'a', columnId: 'done', position: 1 };

        const { board } = run(start(), [ali, sara]);
        expect(board.cards.a.columnId).toBe('done');
        expect(titles(board, 'doing')).toEqual([]);
        expect(titles(board, 'done')).toEqual(['A']);

        expect(run(start(), [ali, sara]).board).toEqual(board);
    });
});

describe('fight 2: two people add a card at the same spot', () => {
    it('both cards stay, in the same order everywhere', () => {
        const pos = positionBetween(1, 2);
        const ali = { type: 'addCard', cardId: 'x-ali', columnId: 'todo', title: 'From Ali', position: pos };
        const sara = { type: 'addCard', cardId: 'x-sara', columnId: 'todo', title: 'From Sara', position: pos };

        const one = run(start(), [ali, sara]).board;
        const two = run(start(), [sara, ali]).board;
        expect(titles(one, 'todo')).toEqual(['A', 'From Ali', 'From Sara', 'B']);
        expect(titles(two, 'todo')).toEqual(titles(one, 'todo'));
    });

    it('the same card sent twice is not added twice', () => {
        const add = { type: 'addCard', cardId: 'x', columnId: 'todo', title: 'X', position: 5 };
        const { board, rejected } = run(start(), [add, add]);
        expect(titles(board, 'todo')).toEqual(['A', 'B', 'X']);
        expect(rejected[0].error).toBe('card already exists');
    });
});

describe('fight 3: Ali deletes a card while Sara, offline, edits it', () => {
    const del = { type: 'deleteCard', cardId: 'a' };
    const edit = { type: 'updateCard', cardId: 'a', fields: { title: 'A (edited offline)' } };

    it('delete first: the edit is rejected and Sara is told why', () => {
        const { board, rejected } = run(start(), [del, edit]);
        expect(titles(board, 'todo')).toEqual(['B']);
        expect(rejected).toEqual([{ op: edit, error: 'card was deleted' }]);
    });

    it('edit first: the edit lands, then the delete removes the card. deleted either way', () => {
        const { board, rejected } = run(start(), [edit, del]);
        expect(titles(board, 'todo')).toEqual(['B']);
        expect(rejected).toEqual([]);
        expect(board.cards.a.title).toBe('A (edited offline)');
    });

    it('a move into a deleted column is rejected too', () => {
        const { rejected } = run(start(), [
            { type: 'deleteColumn', columnId: 'done' },
            { type: 'moveCard', cardId: 'a', columnId: 'done', position: 1 },
        ]);
        expect(rejected[0].error).toBe('column not found');
    });
});

describe('fight 4: two people edit the same card', () => {
    it('different fields: both edits survive', () => {
        const { board } = run(start(), [
            { type: 'updateCard', cardId: 'a', fields: { title: 'New title' } },
            { type: 'updateCard', cardId: 'a', fields: { assignee: 'sara' } },
        ]);
        expect(board.cards.a.title).toBe('New title');
        expect(board.cards.a.assignee).toBe('sara');
    });

    it('same field: the one the server got last wins, for everyone', () => {
        const ops = [
            { type: 'updateCard', cardId: 'a', fields: { title: 'Ali wrote this' } },
            { type: 'updateCard', cardId: 'a', fields: { title: 'Sara wrote this' } },
        ];
        expect(run(start(), ops).board.cards.a.title).toBe('Sara wrote this');
    });
});

describe('other rules', () => {
    it('bad changes are rejected and leave the board untouched', () => {
        const board = start();
        expect(apply(board, { type: 'nope' }).error).toBe('unknown change type: nope');
        expect(apply(board, { type: 'updateCard', cardId: 'a', fields: { title: '' } }).error).toBe('title is required');
        expect(apply(board, { type: 'updateCard', cardId: 'a', fields: { hacked: 1 } }).error).toBe('unknown field: hacked');
        expect(apply(board, { type: 'addCard', cardId: 'z', columnId: 'nope', title: 'Z', position: 1 }).error).toBe('column not found');
        expect(board).toEqual(start());
    });

    it('deleting a column hides its cards, restoring brings them back', () => {
        let { board } = run(start(), [{ type: 'deleteColumn', columnId: 'todo' }]);
        expect(visibleColumns(board).map((c) => c.id)).toEqual(['doing', 'done']);
        expect(titles(board, 'todo')).toEqual([]);
        ({ board } = run(board, [{ type: 'restoreColumn', columnId: 'todo' }]));
        expect(titles(board, 'todo')).toEqual(['A', 'B']);
    });

    it('positionBetween', () => {
        expect(positionBetween(null, null)).toBe(1);
        expect(positionBetween(null, 4)).toBe(3);
        expect(positionBetween(4, null)).toBe(5);
        expect(positionBetween(1, 2)).toBe(1.5);
    });
});

describe('field values', () => {
    const edit = (fields) => apply(start(), { type: 'updateCard', cardId: 'a', fields }).error ?? 'ok';

    it('only sensible values are accepted', () => {
        expect(edit({ dueDate: '2026-12-31' })).toBe('ok');
        expect(edit({ dueDate: null })).toBe('ok');
        expect(edit({ dueDate: '2026-02-31' })).toBe('due date must be a real date like 2026-12-31');
        expect(edit({ dueDate: '2026-13-01' })).toBe('due date must be a real date like 2026-12-31');
        expect(edit({ dueDate: 'banana' })).toBe('due date must be a real date like 2026-12-31');
        expect(edit({ assignee: 42 })).toBe('assignee must be a name or empty');
        expect(edit({ description: '# Notes\n- one' })).toBe('ok');
        expect(apply(start(), { type: 'addCard', cardId: 'z', columnId: 'todo', title: 'Z', position: 1, dueDate: 'soon' }).error)
            .toBe('due date must be a real date like 2026-12-31');
    });
});
