import { describe, it, expect } from 'vitest';
import { apply } from '../../shared/apply.js';
import { remember, undoOf } from '../../shared/undo.js';

const start = () => ({
    seq: 0,
    columns: {
        todo: { id: 'todo', title: 'To do', position: 1, deleted: false },
        done: { id: 'done', title: 'Done', position: 2, deleted: false },
    },
    cards: {
        a: { id: 'a', columnId: 'todo', title: 'A', description: '', assignee: null, dueDate: null, position: 1, deleted: false },
        b: { id: 'b', columnId: 'todo', title: 'B', description: '', assignee: null, dueDate: null, position: 2, deleted: false },
    },
});

function mine(board, op) {
    const after = apply(board, op).board;
    return { board: after, entry: remember(board, after, op) };
}
const run = (board, op) => apply(board, op).board;

function undoAndApply(board, entry) {
    const result = undoOf(board, entry);
    return result.error ? result : { board: run(board, result.op), op: result.op };
}

describe('undo my own changes', () => {
    it('puts back a field I changed', () => {
        const { board, entry } = mine(start(), { type: 'updateCard', cardId: 'a', fields: { title: 'Mine' } });
        expect(undoAndApply(board, entry).board.cards.a.title).toBe('A');
    });

    it('still works after others changed other things on the board', () => {
        let { board, entry } = mine(start(), { type: 'moveCard', cardId: 'a', columnId: 'done', position: 1 });
        board = run(board, { type: 'updateCard', cardId: 'b', fields: { title: 'Sara edit' } });
        board = run(board, { type: 'moveCard', cardId: 'b', columnId: 'done', position: 0.5 });
        const after = undoAndApply(board, entry).board;
        expect(after.cards.a).toMatchObject({ columnId: 'todo', position: 1 });
        expect(after.cards.b).toMatchObject({ title: 'Sara edit', columnId: 'done' });
    });

    it('never overwrites a newer value someone else wrote to the same field', () => {
        let { board, entry } = mine(start(), { type: 'updateCard', cardId: 'a', fields: { title: 'Mine' } });
        board = run(board, { type: 'updateCard', cardId: 'a', fields: { title: 'Sara' } });
        expect(undoOf(board, entry)).toEqual({ error: 'someone else changed it since' });
    });

    it('undoes only the fields nobody touched since', () => {
        let { board, entry } = mine(start(), { type: 'updateCard', cardId: 'a', fields: { title: 'Mine', assignee: 'ali' } });
        board = run(board, { type: 'updateCard', cardId: 'a', fields: { title: 'Sara' } });
        const result = undoAndApply(board, entry);
        expect(result.op.fields).toEqual({ assignee: null });
        expect(result.board.cards.a).toMatchObject({ title: 'Sara', assignee: null });
    });

    it('does not move a card back if someone moved it again', () => {
        let { board, entry } = mine(start(), { type: 'moveCard', cardId: 'a', columnId: 'done', position: 1 });
        board = run(board, { type: 'moveCard', cardId: 'a', columnId: 'todo', position: 9 });
        expect(undoOf(board, entry).error).toBe('someone else changed it since');
    });

    it('add becomes delete, delete becomes restore', () => {
        let { board, entry } = mine(start(), { type: 'addCard', cardId: 'c', columnId: 'todo', title: 'C', position: 3 });
        expect(undoAndApply(board, entry).board.cards.c.deleted).toBe(true);

        ({ board, entry } = mine(start(), { type: 'deleteCard', cardId: 'a' }));
        expect(undoAndApply(board, entry).board.cards.a.deleted).toBe(false);

        ({ board, entry } = mine(start(), { type: 'deleteColumn', columnId: 'todo' }));
        expect(undoAndApply(board, entry).board.columns.todo.deleted).toBe(false);
    });

    it('will not delete a card I added if someone has since edited it', () => {
        let { board, entry } = mine(start(), { type: 'addCard', cardId: 'c', columnId: 'todo', title: 'C', position: 3 });
        board = run(board, { type: 'updateCard', cardId: 'c', fields: { description: 'Sara notes' } });
        expect(undoOf(board, entry).error).toBe('someone else changed it since');
    });

    it('will not delete a column I added once someone put cards in it', () => {
        let { board, entry } = mine(start(), { type: 'addColumn', columnId: 'new', title: 'New', position: 3 });
        board = run(board, { type: 'addCard', cardId: 'c', columnId: 'new', title: 'C', position: 1 });
        expect(undoOf(board, entry).error).toBe('the column has cards now');
    });

    it('an edit to a card someone deleted since cannot be undone (delete wins)', () => {
        let { board, entry } = mine(start(), { type: 'updateCard', cardId: 'a', fields: { title: 'Mine' } });
        board = run(board, { type: 'deleteCard', cardId: 'a' });
        expect(undoOf(board, entry).error).toBe('card was deleted');
    });

    it('renames and column moves go back too', () => {
        let { board, entry } = mine(start(), { type: 'renameColumn', columnId: 'todo', title: 'Backlog' });
        expect(undoAndApply(board, entry).board.columns.todo.title).toBe('To do');
        ({ board, entry } = mine(start(), { type: 'moveColumn', columnId: 'todo', position: 5 }));
        expect(undoAndApply(board, entry).board.columns.todo.position).toBe(1);
    });
});
