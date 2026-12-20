import { visibleCards } from './apply.js';

const target = (board, op) => (op.cardId ? board.cards[op.cardId] : board.columns[op.columnId]) ?? null;

export function remember(before, after, op) {
    return { op, before: target(before, op), after: target(after, op) };
}

const same = (a, b, names) => a && b && names.every((n) => a[n] === b[n]);
const CARD = ['columnId', 'title', 'description', 'assignee', 'dueDate', 'position', 'deleted'];
const COLUMN = ['title', 'position', 'deleted'];
const CHANGED = 'someone else changed it since';

export function undoOf(board, { op, before, after }) {
    const now = target(board, op);
    const { cardId, columnId } = op;

    switch (op.type) {
        case 'updateCard': {
            const fields = {};
            for (const name of Object.keys(op.fields)) {
                if (now?.[name] === after[name]) fields[name] = before[name];
            }
            if (now?.deleted) return { error: 'card was deleted' };
            return Object.keys(fields).length ? { op: { type: 'updateCard', cardId, fields } } : { error: CHANGED };
        }
        case 'moveCard':
            if (!same(now, after, ['columnId', 'position', 'deleted'])) return { error: CHANGED };
            return { op: { type: 'moveCard', cardId, columnId: before.columnId, position: before.position } };
        case 'addCard':
        case 'restoreCard':
            return same(now, after, CARD) ? { op: { type: 'deleteCard', cardId } } : { error: CHANGED };
        case 'deleteCard':
            return now?.deleted ? { op: { type: 'restoreCard', cardId } } : { error: CHANGED };
        case 'addColumn':
        case 'restoreColumn':
            if (!same(now, after, COLUMN)) return { error: CHANGED };
            if (op.type === 'addColumn' && visibleCards(board, columnId).length) return { error: 'the column has cards now' };
            return { op: { type: 'deleteColumn', columnId } };
        case 'deleteColumn':
            return now?.deleted ? { op: { type: 'restoreColumn', columnId } } : { error: CHANGED };
        case 'renameColumn':
            return same(now, after, ['title', 'deleted']) ? { op: { type: 'renameColumn', columnId, title: before.title } } : { error: CHANGED };
        case 'moveColumn':
            return same(now, after, ['position', 'deleted']) ? { op: { type: 'moveColumn', columnId, position: before.position } } : { error: CHANGED };
        default:
            return { error: 'cannot undo that' };
    }
}
