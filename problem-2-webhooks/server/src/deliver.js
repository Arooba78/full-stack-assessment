import { pool } from './db.js';
import { webhookHeaders } from './sign.js';
import { decide } from './retry.js';
import { recordResult } from './breaker.js';

const TIMEOUT_MS = 15000;
const cut = (text) => (text == null ? null : String(text).slice(0, 2000));

// send one delivery and write down what happened
export async function deliver(delivery) {
    const { rows } = await pool.query(
        `select ev.id as event_id, ev.type, ev.payload, ev.created_at,
                en.url, en.secret, en.old_secret, en.old_secret_expires_at
         from events ev join endpoints en on en.id = $2
         where ev.id = $1`,
        [delivery.event_id, delivery.endpoint_id]
    );
    const row = rows[0];

    // what the customer receives. "id" is the same on every retry so they can dedupe
    const body = JSON.stringify({ id: row.event_id, type: row.type, created_at: row.created_at, data: row.payload });
    const headers = webhookHeaders(row, row.event_id, body);

    // 1. send
    const started = Date.now();
    let statusCode = null;
    let responseBody = null;
    let error = null;
    let retryAfter = null;
    try {
        const res = await fetch(row.url, { method: 'POST', headers, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
        statusCode = res.status;
        retryAfter = res.headers.get('retry-after');
        responseBody = await res.text();
    } catch (err) {
        error = err.name === 'TimeoutError' ? `no answer in ${TIMEOUT_MS / 1000}s` : err.message;
    }
    const durationMs = Date.now() - started;
    await pool.query(
        `insert into attempts (delivery_id, duration_ms, status_code, error, request_headers, request_body, response_body)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [delivery.id, durationMs, statusCode, error, headers, cut(body), cut(responseBody)]
    );

    // 3. done, retry later, or give up (rules in retry.js).
    //    "and status = 'PENDING'" so a late worker can't undo a result another worker already wrote
    const next = decide({ statusCode, attempt: delivery.attempts, retryAfter });
    if (next.action === 'succeed') {
        await pool.query("update deliveries set status = 'SUCCEEDED' where id = $1", [delivery.id]);
    } else if (next.action === 'dead') {
        await pool.query("update deliveries set status = 'DEAD' where id = $1 and status = 'PENDING'", [delivery.id]);
    } else {
        await pool.query(
            "update deliveries set next_attempt_at = now() + $2 * interval '1 second' where id = $1 and status = 'PENDING'",
            [delivery.id, next.delaySeconds]
        );
    }
    // 4. circuit breaker bookkeeping for this endpoint
    await recordResult(delivery.endpoint_id, next.action === 'succeed', statusCode);
    return { ...next, statusCode, error, durationMs };
}
