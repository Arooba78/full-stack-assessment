import { apply } from './apply.js';
import { remember, undoOf } from './undo.js';

export function createClient({ url, boardId, userId, storage, onChange = () => {} }) {
    const key = `board:${boardId}:${userId}`;
    const saved = JSON.parse(storage.getItem(key) || 'null');
    const state = {
        confirmed: JSON.parse(storage.getItem(`${key}:board`) || 'null'),
        pending: saved?.pending ?? [],
        undo: saved?.undo ?? [],
        role: saved?.role ?? null,
        view: null,
        online: false,
        wantOnline: saved?.wantOnline ?? true,
        rejected: [],
        error: null,
        presence: [],
        looking: null,
    };
    let socket = null;
    let retry = null;
    let boardTimer = null;

    function saveBoard() {
        clearTimeout(boardTimer);
        boardTimer = null;
        storage.setItem(`${key}:board`, JSON.stringify(state.confirmed));
    }

    function refresh() {
        let board = state.confirmed;
        if (board) {
            for (const op of state.pending) board = apply(board, op).board ?? board;
        }
        state.view = board;
        const { pending, undo, role, wantOnline } = state;
        storage.setItem(key, JSON.stringify({ pending, undo, role, wantOnline }));
        boardTimer ??= setTimeout(saveBoard, 500);
        onChange(state);
    }

    const send = (op) => state.online && socket.send(JSON.stringify({ type: 'op', op }));
    const take = (opId) => {
        const op = state.pending.find((p) => p.id === opId);
        state.pending = state.pending.filter((p) => p.id !== opId);
        return op;
    };

    function connect() {
        if (!state.wantOnline || socket) return;
        const mine = new WebSocket(`${url}?board=${boardId}&user=${encodeURIComponent(userId)}`);
        socket = mine;
        mine.onmessage = (e) => socket === mine && handle(JSON.parse(e.data));
        mine.onclose = () => {
            if (socket !== mine) return;
            disconnect();
            if (state.wantOnline) retry = setTimeout(connect, 1000);
        };
    }

    // drop the socket at once instead of waiting for its close event (that can hang while still connecting)
    function disconnect() {
        socket?.close();
        socket = null;
        state.online = false;
        onChange(state);
    }

    function reconnect() {
        disconnect();
        connect();
    }

    function handle(m) {
        if (m.type === 'snapshot') {
            state.confirmed = m.board;
            state.role = m.role;
            state.online = true;
            saveBoard();
            state.pending.forEach(send);
            socket.send(JSON.stringify({ type: 'look', cardId: state.looking }));
        } else if (m.type === 'applied') {
            const result = apply(state.confirmed, m.op);
            // a gap or a rule disagreement should never happen, but if it does: start over from a fresh snapshot
            if (m.seq !== state.confirmed.seq + 1 || result.error) return reconnect();
            state.confirmed = { ...result.board, seq: m.seq };
            take(m.op.id);
        } else if (m.type === 'rejected') {
            const op = take(m.opId);
            if (op) state.rejected.push({ op, error: m.error });
            state.undo = state.undo.filter((u) => u.op.id !== m.opId);
        } else if (m.type === 'presence') {
            state.presence = m.users;
        } else if (m.type === 'role') {
            state.role = m.role;
        } else if (m.type === 'duplicate') {
            take(m.opId);
        } else if (m.type === 'error') {
            state.error = m.error;
            state.wantOnline = false;
            disconnect();
        }
        refresh();
    }

    function change(op, undoable = true) {
        if (state.role === 'viewer') return 'viewers cannot edit';
        const full = { ...op, id: crypto.randomUUID() };
        const before = state.view;
        const error = before && apply(before, full).error;
        if (error) return error;
        state.pending.push(full);
        refresh();
        if (undoable && before) state.undo = [...state.undo, remember(before, state.view, full)].slice(-100);
        send(full);
        return null;
    }

    function undo() {
        const last = state.undo.at(-1);
        if (!last) return 'nothing to undo';
        state.undo = state.undo.slice(0, -1);
        const result = undoOf(state.view, last);
        if (result.error) {
            refresh();
            return `could not undo: ${result.error}`;
        }
        return change(result.op, false);
    }

    function dismiss(opId) {
        state.rejected = state.rejected.filter((r) => r.op.id !== opId);
        onChange(state);
    }

    function look(cardId) {
        state.looking = cardId;
        if (state.online) socket.send(JSON.stringify({ type: 'look', cardId }));
    }

    function setOnline(on) {
        state.wantOnline = on;
        clearTimeout(retry);
        if (on) connect();
        else {
            disconnect();
            if (state.confirmed) saveBoard();
        }
        refresh();
    }

    refresh();
    connect();
    return { state, change, undo, dismiss, setOnline, look };
}
