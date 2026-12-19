import express from 'express';
import http from 'http';
import { WebSocketServer } from 'ws';

const app = express();
app.use(express.json());

app.get('/api/health', (req, res) => {
    res.json({ ok: true });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (socket) => {
    socket.send(JSON.stringify({ type: 'hello' }));
});

const port = Number(process.env.PORT || 3003);
server.listen(port, () => console.log(`board server on ${port}`));
