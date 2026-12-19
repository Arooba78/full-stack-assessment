const CARD_FIELDS = ['title', 'description', 'assignee', 'dueDate'];

export function apply(board, op) {
    const rule = RULES[op.type];
    if (!rule) return { error: `unknown change type: ${op.type}` };
    const error = rule.check(board, op);
    if (error) return { error };
    return { board: rule.change(board, op) };
}

// small helpers that return a new board with one column / card replaced
const setColumn = (board, column) => ({ ...board, columns: { ...board.columns, [column.id]: column } });
const setCard = (board, card) => ({ ...board, cards: { ...board.cards, [card.id]: card } });

const live = (thing) => thing && !thing.deleted;

// a card is "gone" if it was deleted or its whole column was deleted
function cardProblem(board, cardId) {
    const card = board.cards[cardId];
    if (!card) return 'card not found';
    if (card.deleted) return 'card was deleted';
    if (!live(board.columns[card.columnId])) return 'its column was deleted';
    return null;
}

function badTitle(title) {
    if (typeof title !== 'string' || title.trim() === '') return 'title is required';
    if (title.length > 200) return 'title is too long';
    return null;
}

const badPosition = (p) => (typeof p === 'number' && Number.isFinite(p) ? null : 'position must be a number');

const RULES = {
    // ---- columns
    addColumn: {
        check: (b, op) => (b.columns[op.columnId] ? 'column already exists' : badTitle(op.title) || badPosition(op.position)),
        change: (b, op) => setColumn(b, { id: op.columnId, title: op.title, position: op.position, deleted: false }),
    },
    renameColumn: {
        check: (b, op) => (live(b.columns[op.columnId]) ? badTitle(op.title) : 'column not found'),
        change: (b, op) => setColumn(b, { ...b.columns[op.columnId], title: op.title }),
    },
    moveColumn: {
        check: (b, op) => (live(b.columns[op.columnId]) ? badPosition(op.position) : 'column not found'),
        change: (b, op) => setColumn(b, { ...b.columns[op.columnId], position: op.position }),
    },
    // the cards stay inside, hidden. restoring the column brings them all back
    deleteColumn: {
        check: (b, op) => (live(b.columns[op.columnId]) ? null : 'column not found'),
        change: (b, op) => setColumn(b, { ...b.columns[op.columnId], deleted: true }),
    },
    restoreColumn: {
        check: (b, op) => (b.columns[op.columnId]?.deleted ? null : 'column is not deleted'),
        change: (b, op) => setColumn(b, { ...b.columns[op.columnId], deleted: false }),
    },

    // ---- cards
    addCard: {
        check: (b, op) => {
            if (b.cards[op.cardId]) return 'card already exists';
            if (!live(b.columns[op.columnId])) return 'column not found';
            return badTitle(op.title) || badPosition(op.position);
        },
        change: (b, op) =>
            setCard(b, {
                id: op.cardId,
                columnId: op.columnId,
                title: op.title,
                description: op.description ?? '',
                assignee: op.assignee ?? null,
                dueDate: op.dueDate ?? null,
                position: op.position,
                deleted: false,
            }),
    },
    // only the fields that were changed are sent. so two people editing
    // different fields of one card both win; the same field: the later one wins
    updateCard: {
        check: (b, op) => {
            const problem = cardProblem(b, op.cardId);
            if (problem) return problem;
            const names = Object.keys(op.fields ?? {});
            if (names.length === 0) return 'nothing to change';
            const unknown = names.find((n) => !CARD_FIELDS.includes(n));
            if (unknown) return `unknown field: ${unknown}`;
            if ('title' in op.fields) return badTitle(op.fields.title);
            return null;
        },
        change: (b, op) => setCard(b, { ...b.cards[op.cardId], ...op.fields }),
    },
    // two people move the same card: both moves apply in order, so the later one wins
    moveCard: {
        check: (b, op) => {
            const problem = cardProblem(b, op.cardId);
            if (problem) return problem;
            if (!live(b.columns[op.columnId])) return 'column not found';
            return badPosition(op.position);
        },
        change: (b, op) => setCard(b, { ...b.cards[op.cardId], columnId: op.columnId, position: op.position }),
    },
    // delete wins over edits: once deleted, later edits and moves are rejected
    // (and the person who made them is told, so nothing disappears silently)
    deleteCard: {
        check: (b, op) => cardProblem(b, op.cardId),
        change: (b, op) => setCard(b, { ...b.cards[op.cardId], deleted: true }),
    },
    restoreCard: {
        check: (b, op) => (b.cards[op.cardId]?.deleted ? null : 'card is not deleted'),
        change: (b, op) => setCard(b, { ...b.cards[op.cardId], deleted: false }),
    },
};

// ---- order on screen

// sort by position, and if two have the same position (two people dropped a card
// in the same spot at the same time) by id. ids are unique, so the order is the
// same everywhere and both cards stay
const byPosition = (a, b) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function visibleColumns(board) {
    return Object.values(board.columns).filter(live).sort(byPosition);
}

export function visibleCards(board, columnId) {
    if (!live(board.columns[columnId])) return [];
    return Object.values(board.cards)
        .filter((c) => c.columnId === columnId && live(c))
        .sort(byPosition);
}

// a position between two neighbours (null = no neighbour on that side)
export function positionBetween(before, after) {
    if (before == null && after == null) return 1;
    if (before == null) return after - 1;
    if (after == null) return before + 1;
    return (before + after) / 2;
}
