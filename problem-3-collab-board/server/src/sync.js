import { pool, tx } from './db.js';
import { apply } from '../../shared/apply.js';
import { loadBoard, roleOf } from './board.js';

const rooms = new Map();

function getRoom(boardId) {
    if (!rooms.has(boardId)) rooms.set(boardId, { board: null, sockets: new Map(), queue: Promise.resolve() });
    return rooms.get(boardId);
}

function inTurn(room, fn) {
    const done = room.queue.then(fn);
    room.queue = done.catch(() => {});
    return done;
}

export function forgetBoards() {
    rooms.clear();
}

const send = (socket, message) => socket.readyState === 1 && socket.send(JSON.stringify(message));

function sendPresence(room) {
    const users = [...room.sockets.values()];
    for (const socket of room.sockets.keys()) send(socket, { type: 'presence', users });
}

export function tellRole(boardId, userId, role) {
    const room = rooms.get(boardId);
    if (!room) return;
    for (const [socket, who] of room.sockets) if (who.userId === userId) send(socket, { type: 'role', role });
}

export function onConnection(socket, req) {
    const params = new URL(req.url, 'http://x').searchParams;
    const boardId = Number(params.get('board'));
    const userId = params.get('user');
    const room = getRoom(boardId);

    // in turn, so no change slips in between the snapshot and joining the list
    const joined = (async () => {
        const role = await roleOf(boardId, userId).catch(() => null);
        if (!role) {
            send(socket, { type: 'error', error: 'you are not on this board' });
            socket.close();
            return false;
        }
        return inTurn(room, async () => {
            if (socket.readyState !== 1) return false;
            room.board ??= await loadBoard(boardId);
            room.sockets.set(socket, { userId, cardId: null });
            send(socket, { type: 'snapshot', board: room.board, role });
            sendPresence(room);
            return true;
        });
    })();

    socket.on('message', async (data) => {
        if (!(await joined)) return;
        let message;
        try {
            message = JSON.parse(data);
        } catch {
            return send(socket, { type: 'error', error: 'bad json' });
        }
        if (message.type === 'look') {
            const me = room.sockets.get(socket);
            if (!me) return;
            me.cardId = typeof message.cardId === 'string' ? message.cardId : null;
            return sendPresence(room);
        }
        if (message.type !== 'op') return;
        inTurn(room, () => handleOp(room, boardId, userId, socket, message.op)).catch((err) => {
            console.error(err);
            socket.close();
        });
    });

    socket.on('close', () => {
        room.sockets.delete(socket);
        sendPresence(room);
    });
}

const badId = (id) => typeof id !== 'string' || id === '' || id.length > 100;

async function handleOp(room, boardId, userId, socket, op) {
    const reject = (error) => send(socket, { type: 'rejected', opId: op?.id, error });
    // a closed browser resends everything still unconfirmed when it reconnects
    if (socket.readyState !== 1) return;

    if (!op || typeof op !== 'object' || badId(op.id)) return reject('bad change');
    if (('cardId' in op && badId(op.cardId)) || ('columnId' in op && badId(op.columnId))) return reject('bad id');

    // checked on every change, so a downgrade counts at once
    const role = await roleOf(boardId, userId);
    if (role === 'viewer') return reject('viewers cannot edit');
    if (!role) return reject('you are no longer on this board');

    const seen = await pool.query('select 1 from ops where op_id = $1', [op.id]);
    if (seen.rows.length > 0) return send(socket, { type: 'duplicate', opId: op.id });

    const result = apply(room.board, op);
    if (result.error) return reject(result.error);

    const seq = room.board.seq + 1;
    const board = { ...result.board, seq };
    const saved = await save(boardId, seq, userId, op, board);
    if (!saved) return reject('that id is already used');

    room.board = board;
    for (const other of room.sockets.keys()) send(other, { type: 'applied', seq, op, userId });
}

async function save(boardId, seq, userId, op, board) {
    try {
        await tx(async (client) => {
            await client.query(
                'insert into ops (board_id, seq, op_id, user_id, type, data) values ($1, $2, $3, $4, $5, $6)',
                [boardId, seq, op.id, userId, op.type, op]
            );
            await client.query('update boards set seq = $2 where id = $1', [boardId, seq]);
            const ok = op.cardId ? await saveCard(client, boardId, board.cards[op.cardId]) : await saveColumn(client, boardId, board.columns[op.columnId]);
            if (!ok) throw new Error('id used on another board');
        });
        return true;
    } catch (err) {
        if (err.message === 'id used on another board' || err.code === '23505') return false;
        throw err;
    }
}

// "where board_id" stops a client taking over another board's card id
async function saveCard(client, boardId, c) {
    const { rowCount } = await client.query(
        `insert into cards (id, board_id, column_id, title, description, assignee, due_date, position, deleted)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         on conflict (id) do update set column_id = excluded.column_id, title = excluded.title,
             description = excluded.description, assignee = excluded.assignee, due_date = excluded.due_date,
             position = excluded.position, deleted = excluded.deleted
         where cards.board_id = excluded.board_id`,
        [c.id, boardId, c.columnId, c.title, c.description, c.assignee, c.dueDate, c.position, c.deleted]
    );
    return rowCount === 1;
}

async function saveColumn(client, boardId, c) {
    const { rowCount } = await client.query(
        `insert into columns (id, board_id, title, position, deleted) values ($1, $2, $3, $4, $5)
         on conflict (id) do update set title = excluded.title, position = excluded.position, deleted = excluded.deleted
         where columns.board_id = excluded.board_id`,
        [c.id, boardId, c.title, c.position, c.deleted]
    );
    return rowCount === 1;
}
