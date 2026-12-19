import pg from "pg";

// who wants to hear about changes, per channel ('stock' or 'reservations')
const listeners = { stock: new Set(), reservations: new Set() };

// subscribe; returns a function that unsubscribes
export function onChange(channel, fn) {
    listeners[channel].add(fn);
    return () => listeners[channel].delete(fn);
}

// one dedicated connection that LISTENs. postgres pushes a message on every change
// (from the triggers in schema.sql), so nobody has to poll
export async function startListener() {
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    client.on('notification', (msg) => {
        const data = JSON.parse(msg.payload);
        for (const fn of listeners[msg.channel]) fn(data);
    });
    // connection lost (e.g. db restart): try again in a second
    client.on('error', (err) => {
        console.error('listener lost, reconnecting', err.message);
        setTimeout(() => startListener().catch(() => {}), 1000);
    });
    await client.connect();
    await client.query('listen stock');
    await client.query('listen reservations');
    return client;
}

// open a server-sent events stream on res. returns send(event, data)
export function openStream(req, res, onClose) {
    res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
    });
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    // a ping every 15s keeps the connection open and lets the page notice a dead stream
    const ping = setInterval(() => send('ping', {}), 15000);
    req.on('close', () => {
        clearInterval(ping);
        onClose();
    });
    return send;
}
