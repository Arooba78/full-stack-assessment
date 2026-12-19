import express from 'express';
import { randomBytes } from 'crypto';
import { fileURLToPath } from 'url';
import { pool, migrate } from './db.js';
import { publishEvent } from './publish.js';
import { resumeEndpoint } from './breaker.js';

export const app = express();
app.use(express.json({ limit: '1mb' }));

// quick check that the api and the database are up
app.get('/api/health', async (req, res) => {
    await pool.query('select 1');
    res.json({ ok: true });
});

app.use('/api', async (req, res, next) => {
    const key = req.get('x-api-key');
    if (!key) {
        return res.status(401).json({ error: 'missing x-api-key' });
    }
    const { rows } = await pool.query(
        "select id, name from tenants where api_key_hash = encode(sha256(convert_to($1, 'utf8')), 'hex')",
        [key]
    );
    if (rows.length === 0) {
        return res.status(401).json({ error: 'invalid api key' });
    }
    req.tenant = rows[0];
    next();
});

// my endpoints (secrets are not shown here)
app.get('/api/endpoints', async (req, res) => {
    const { rows } = await pool.query(
        `select id, url, event_types, state, failures,
                (select count(*)::int from deliveries d where d.endpoint_id = endpoints.id and d.status = 'PENDING') as waiting
         from endpoints where tenant_id = $1 order by id`,
        [req.tenant.id]
    );
    res.json(rows);
});

// add an endpoint. the secret is shown once, here, so the customer can check signatures
app.post('/api/endpoints', async (req, res) => {
    const { url, eventTypes = ['*'] } = req.body;
    if (typeof url !== 'string' || !/^https?:\/\//.test(url)) {
        return res.status(400).json({ error: 'url must start with http:// or https://' });
    }
    if (!Array.isArray(eventTypes) || eventTypes.length === 0) {
        return res.status(400).json({ error: 'eventTypes must be a non-empty list' });
    }
    const secret = 'whsec_' + randomBytes(24).toString('hex');
    const { rows } = await pool.query(
        'insert into endpoints (tenant_id, url, event_types, secret) values ($1, $2, $3, $4) returning id, url, event_types, state, secret',
        [req.tenant.id, url, eventTypes, secret]
    );
    res.status(201).json(rows[0]);
});

// rotate the signing secret. the old one keeps working for `windowMinutes` (default 60)
// so the customer has time to switch, then it stops
app.post('/api/endpoints/:id/rotate-secret', async (req, res) => {
    const windowMinutes = Number(req.body?.windowMinutes ?? 60);
    if (!Number.isFinite(windowMinutes) || windowMinutes < 0) {
        return res.status(400).json({ error: 'windowMinutes must be 0 or more' });
    }
    const secret = 'whsec_' + randomBytes(24).toString('hex');
    const { rows } = await pool.query(
        `update endpoints
         set old_secret = secret, old_secret_expires_at = now() + $1 * interval '1 minute', secret = $2
         where id = $3 and tenant_id = $4
         returning id, secret, old_secret_expires_at`,
        [windowMinutes, secret, req.params.id, req.tenant.id]
    );
    if (rows.length === 0) {
        return res.status(404).json({ error: 'not found' });
    }
    res.json(rows[0]);
});
// resume a paused endpoint (circuit breaker). its waiting events go out in order
app.post('/api/endpoints/:id/resume', async (req, res) => {
    const result = await resumeEndpoint(req.tenant.id, req.params.id);
    if (!result) {
        return res.status(404).json({ error: 'not found' });
    }
    res.json(result);
});

app.post('/api/deliveries/replay', async (req, res) => {
    const { ids, endpointId } = req.body ?? {};
    if (!Array.isArray(ids) && endpointId === undefined) {
        return res.status(400).json({ error: 'send ids or endpointId' });
    }
    const { rowCount } = await pool.query(
        `update deliveries set status = 'PENDING', attempts = 0, next_attempt_at = now()
         where tenant_id = $1 and status = 'DEAD'
           and (id = any($2::bigint[]) or endpoint_id = $3)`,
        [req.tenant.id, ids ?? [], endpointId ?? null]
    );
    res.json({ replayed: rowCount });
});

// publish an event. 202 = accepted, it will be delivered in the background
app.post('/api/events', async (req, res) => {
    const result = await publishEvent(req.tenant.id, req.body);
    res.status(202).json(result);
});

app.use((err, req, res, next) => {
    // e.g. /api/endpoints/abc/...: "abc" is not a valid id
    if (err.code === '22P02') {
        return res.status(404).json({ error: 'not found' });
    }
    if (err.status) {
        return res.status(err.status).json({ error: err.message });
    }
    console.error(err);
    res.status(500).json({ error: 'something went wrong' });
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    await migrate();
    const port = process.env.PORT || 3002;
    app.listen(port, () => console.log('api on', port));
}
