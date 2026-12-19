import http from 'node:http';
import { pool } from '../src/db.js';

// empty the queue and put every endpoint back to normal
export async function resetDb() {
    await pool.query('truncate attempts, deliveries, events restart identity cascade');
    await pool.query("delete from endpoints where url like 'http://test-extra%'");
    await pool.query("update endpoints set state = 'ACTIVE', failures = 0, old_secret = null, old_secret_expires_at = null, url = 'http://127.0.0.1:1/'");
}

// { bookshop: { tenantId, endpointId, secret }, ... }
export async function ids() {
    const { rows } = await pool.query('select t.name, t.id as tenant_id, e.id as endpoint_id, e.secret from tenants t join endpoints e on e.tenant_id = t.id');
    return Object.fromEntries(rows.map((r) => [r.name, { tenantId: r.tenant_id, endpointId: r.endpoint_id, secret: r.secret }]));
}

export async function setUrl(endpointId, url) {
    await pool.query('update endpoints set url = $1 where id = $2', [url, endpointId]);
}

export async function delivery(id) {
    const { rows } = await pool.query('select * from deliveries where id = $1', [id]);
    return rows[0];
}

// a tiny customer server. `reply(req, body)` decides the answer for each test
export async function fakeCustomer() {
    const received = [];
    const state = { reply: () => ({ status: 200 }) };
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
            received.push({ headers: req.headers, body });
            const { status, headers = {} } = state.reply(req, body);
            res.writeHead(status, headers).end('answer');
        });
    });
    await new Promise((r) => server.listen(0, r));
    return {
        url: `http://127.0.0.1:${server.address().port}/hook`,
        received,
        reply: (fn) => (state.reply = fn),
        close: () => server.close(),
    };
}
