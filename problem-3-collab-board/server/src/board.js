import { pool } from './db.js';

export async function loadBoard(boardId) {
    const board = await pool.query('select id, title, seq from boards where id = $1', [boardId]);
    if (board.rows.length === 0) return null;

    const [columns, cards] = await Promise.all([
        pool.query('select id, title, position, deleted from columns where board_id = $1', [boardId]),
        pool.query(
            `select id, column_id as "columnId", title, description, assignee,
                    to_char(due_date, 'YYYY-MM-DD') as "dueDate", position, deleted
             from cards where board_id = $1`,
            [boardId]
        ),
    ]);
    return {
        id: board.rows[0].id,
        title: board.rows[0].title,
        seq: Number(board.rows[0].seq),
        columns: Object.fromEntries(columns.rows.map((c) => [c.id, c])),
        cards: Object.fromEntries(cards.rows.map((c) => [c.id, c])),
    };
}

// owner / editor / viewer, or null if the user is not on this board
export async function roleOf(boardId, userId) {
    const { rows } = await pool.query('select role from board_members where board_id = $1 and user_id = $2', [boardId, userId]);
    return rows[0]?.role ?? null;
}
