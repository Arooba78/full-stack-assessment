import { pool } from './db.js';

export const FAILURE_THRESHOLD = Number(process.env.BREAKER_THRESHOLD || 20);

export async function recordResult(endpointId, ok, statusCode) {
    if (ok) {
        await pool.query('update endpoints set failures = 0 where id = $1 and failures <> 0', [endpointId]);
        return;
    }
    if (statusCode === 429) return;
    await pool.query(
        `update endpoints
         set failures = failures + 1,
             state = case when failures + 1 >= $2 then 'PAUSED' else state end
         where id = $1`,
        [endpointId, FAILURE_THRESHOLD]
    );
}
export async function resumeEndpoint(tenantId, endpointId) {
    const { rows } = await pool.query(
        "update endpoints set state = 'ACTIVE', failures = 0 where id = $1 and tenant_id = $2 returning id, state",
        [endpointId, tenantId]
    );
    if (rows.length === 0) return null;
    const { rowCount } = await pool.query(
        "update deliveries set next_attempt_at = now() where endpoint_id = $1 and status = 'PENDING'",
        [endpointId]
    );
    return { ...rows[0], waiting: rowCount };
}
