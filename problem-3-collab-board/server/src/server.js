import express from 'express';
import http from 'http';
import { fileURLToPath } from 'url';
import { WebSocketServer } from 'ws';
import { pool, migrate } from './db.js';
import { loadBoard, roleOf } from './board.js';

export const app = express();
app.use(express.json());

app.get('/api/health', (req, res) => {
    res.json({ ok: true });
});

// no real login: x-user-id says who you are (ali, sara or omar in the seed)
app.use('/api', (req, res, next) => {
    req.userId = req.get('x-user-id');
    if (!req.userId) {
        return res.status(401).json({ error: 'missing x-user-id' });
    }
    next();
});

// boards this user is on, with their role
app.get('/api/boards', async (req, res) => {
    const { rows } = await pool.query(
        `select b.id, b.title, m.role from boards b join board_members m on m.board_id = b.id
         where m.user_id = $1 order by b.id`,
        [req.userId]
    );
    res.json(rows);
});

// the full board (the page loads this once, then live changes come over the websocket)
app.get('/api/boards/:id', async (req, res) => {
    const role = await roleOf(req.params.id, req.userId);
    if (!role) {
        return res.status(404).json({ error: 'not found' });
    }
    res.json({ ...(await loadBoard(req.params.id)), role });
});

app.use((err, req, res, next) => {
    if (err.code === '22P02') {
        return res.status(404).json({ error: 'not found' });
    }
    console.error(err);
    res.status(500).json({ error: 'something went wrong' });
});

export const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (socket) => {
    socket.send(JSON.stringify({ type: 'hello' }));
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    await migrate();
    const port = Number(process.env.PORT || 3003);
    server.listen(port, () => console.log(`board server on ${port}`));
}
