import { pool, migrate } from '../src/db.js';
import { forgetBoards } from '../src/sync.js';

export async function resetDb() {
    await migrate();
    await pool.query('truncate ops, cards, columns, board_members, boards, users cascade');
    await migrate();
    forgetBoards();
}

export async function connect(port, user, board = 1) {
    const socket = new WebSocket(`ws://localhost:${port}/ws?board=${board}&user=${user}`);
    const messages = [];
    const waiters = [];
    socket.onmessage = (e) => {
        const m = JSON.parse(e.data);
        messages.push(m);
        for (const w of [...waiters]) if (w.test(m)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(m); }
    };
    const client = {
        messages,
        send: (op) => socket.send(JSON.stringify({ type: 'op', op })),
        next: (test) => {
            const old = messages.find(test);
            if (old) { messages.splice(messages.indexOf(old), 1); return Promise.resolve(old); }
            return new Promise((resolve, reject) => {
                const w = { test, resolve: (m) => { messages.splice(messages.indexOf(m), 1); resolve(m); } };
                waiters.push(w);
                setTimeout(() => reject(new Error(`timeout waiting (${user})`)), 3000);
            });
        },
        close: () => socket.close(),
    };
    return client;
}

export const is = (type, opId) => (m) => m.type === type && (opId === undefined || m.opId === opId || m.op?.id === opId);
