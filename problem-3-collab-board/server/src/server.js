import express from 'express';
import http from 'http';
import { fileURLToPath } from 'url';
import { WebSocketServer } from 'ws';
import { pool, migrate } from './db.js';
import { loadBoard, roleOf } from './board.js';
import { onConnection, tellRole } from './sync.js';

export const app = express();
app.use(express.json());

app.get('/api/health', (req, res) => {
    res.json({ ok: true });
});

// not real auth: demo users pick who they are
app.use('/api', (req, res, next) => {
    req.userId = req.get('x-user-id');
    if (!req.userId) {
        return res.status(401).json({ error: 'missing x-user-id' });
    }
    next();
});

app.get('/api/boards', async (req, res) => {
    const { rows } = await pool.query(
        `select b.id, b.title, m.role from boards b join board_members m on m.board_id = b.id
         where m.user_id = $1 order by b.id`,
        [req.userId]
    );
    res.json(rows);
});

app.get('/api/boards/:id', async (req, res) => {
    const role = await roleOf(req.params.id, req.userId);
    if (!role) {
        return res.status(404).json({ error: 'not found' });
    }
    res.json({ ...(await loadBoard(req.params.id)), role });
});

app.get('/api/boards/:id/history', async (req, res) => {
    if (!(await roleOf(req.params.id, req.userId))) {
        return res.status(404).json({ error: 'not found' });
    }
    const args = [req.params.id];
    let card = '';
    if (req.query.cardId) {
        args.push(req.query.cardId);
        card = 'and data ->> \'cardId\' = $2';
    }
    const { rows } = await pool.query(
        `select seq::int as seq, user_id as "userId", type, data, created_at as "at" from ops
         where board_id = $1 ${card} order by seq desc limit 100`,
        args
    );
    res.json(rows);
});

app.get('/api/boards/:id/members', async (req, res) => {
    if (!(await roleOf(req.params.id, req.userId))) {
        return res.status(404).json({ error: 'not found' });
    }
    const { rows } = await pool.query('select user_id as "userId", role from board_members where board_id = $1 order by user_id', [req.params.id]);
    res.json(rows);
});

app.put('/api/boards/:id/members/:userId', async (req, res) => {
    const { role } = req.body ?? {};
    if ((await roleOf(req.params.id, req.userId)) !== 'owner') {
        return res.status(403).json({ error: 'only the owner can change roles' });
    }
    if (!['owner', 'editor', 'viewer'].includes(role)) {
        return res.status(400).json({ error: 'role must be owner, editor or viewer' });
    }
    if (req.params.userId === req.userId) {
        return res.status(400).json({ error: 'you cannot change your own role' });
    }
    const { rowCount } = await pool.query('update board_members set role = $3 where board_id = $1 and user_id = $2', [req.params.id, req.params.userId, role]);
    if (rowCount === 0) {
        return res.status(404).json({ error: 'not a member' });
    }
    tellRole(Number(req.params.id), req.params.userId, role);
    res.json({ userId: req.params.userId, role });
});

app.use((err, req, res, next) => {
    if (err.code === '22P02') {
        return res.status(404).json({ error: 'not found' });
    }
    console.error(err);
    res.status(500).json({ error: 'something went wrong' });
});

export const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });
wss.on('connection', onConnection);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    await migrate();
    const port = Number(process.env.PORT || 3003);
    server.listen(port, () => console.log(`board server on ${port}`));
}
