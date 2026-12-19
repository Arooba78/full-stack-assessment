const CARD_FIELDS = ['title', 'description', 'assignee', 'dueDate'];

export function apply(board, op) {
    const rule = RULES[op.type];
    if (!rule) return { error: `unknown change type: ${op.type}` };
    const error = rule.check(board, op);
    if (error) return { error };
    return { board: rule.change(board, op) };
}

const setColumn = (board, column) => ({ ...board, columns: { ...board.columns, [column.id]: column } });
const setCard = (board, card) => ({ ...board, cards: { ...board.cards, [card.id]: card } });

const live = (thing) => thing && !thing.deleted;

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

function badValue(name, value) {
    if (name === 'title') return badTitle(value);
    if (name === 'description') {
        return typeof value === 'string' && value.length <= 10000 ? null : 'description must be text (max 10,000 characters)';
    }
    if (name === 'assignee') {
        return value === null || (typeof value === 'string' && value.length <= 100) ? null : 'assignee must be a name or empty';
    }
    if (name === 'dueDate') {
        // JS turns "2026-02-31" into March 3, so check it round-trips
        const real = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
        return value === null || real ? null : 'due date must be a real date like 2026-12-31';
    }
    return `unknown field: ${name}`;
}

const badPosition = (p) => (typeof p === 'number' && Number.isFinite(p) ? null : 'position must be a number');

const RULES = {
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
    deleteColumn: {
        check: (b, op) => (live(b.columns[op.columnId]) ? null : 'column not found'),
        change: (b, op) => setColumn(b, { ...b.columns[op.columnId], deleted: true }),
    },
    restoreColumn: {
        check: (b, op) => (b.columns[op.columnId]?.deleted ? null : 'column is not deleted'),
        change: (b, op) => setColumn(b, { ...b.columns[op.columnId], deleted: false }),
    },

    addCard: {
        check: (b, op) => {
            if (b.cards[op.cardId]) return 'card already exists';
            if (!live(b.columns[op.columnId])) return 'column not found';
            for (const name of CARD_FIELDS) {
                const bad = op[name] !== undefined && badValue(name, op[name]);
                if (bad) return bad;
            }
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
    updateCard: {
        check: (b, op) => {
            const problem = cardProblem(b, op.cardId);
            if (problem) return problem;
            const names = Object.keys(op.fields ?? {});
            if (names.length === 0) return 'nothing to change';
            for (const name of names) {
                const bad = badValue(name, op.fields[name]);
                if (bad) return bad;
            }
            return null;
        },
        change: (b, op) => setCard(b, { ...b.cards[op.cardId], ...op.fields }),
    },
    moveCard: {
        check: (b, op) => {
            const problem = cardProblem(b, op.cardId);
            if (problem) return problem;
            if (!live(b.columns[op.columnId])) return 'column not found';
            return badPosition(op.position);
        },
        change: (b, op) => setCard(b, { ...b.cards[op.cardId], columnId: op.columnId, position: op.position }),
    },
    deleteCard: {
        check: (b, op) => cardProblem(b, op.cardId),
        change: (b, op) => setCard(b, { ...b.cards[op.cardId], deleted: true }),
    },
    restoreCard: {
        check: (b, op) => (b.cards[op.cardId]?.deleted ? null : 'card is not deleted'),
        change: (b, op) => setCard(b, { ...b.cards[op.cardId], deleted: false }),
    },
};

// same position (two people dropped a card in one spot): id decides, the same everywhere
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

export function positionBetween(before, after) {
    if (before == null && after == null) return 1;
    if (before == null) return after - 1;
    if (after == null) return before + 1;
    return (before + after) / 2;
}
