import { pool } from './db.js';

export async function dashboard(tenantId) {
    const { rows } = await pool.query(
        `select e.id, e.url, e.event_types, e.state, e.failures, e.old_secret_expires_at,
                (select count(*)::int from deliveries d where d.endpoint_id = e.id and d.status = 'PENDING') as queue_depth,
                (select count(*)::int from deliveries d where d.endpoint_id = e.id and d.status = 'DEAD') as dead,
                s.attempts, s.ok,
                round(s.p50)::int as p50_ms, round(s.p95)::int as p95_ms
         from endpoints e
         left join lateral (
             select count(*)::int as attempts,
                    count(*) filter (where a.status_code between 200 and 299)::int as ok,
                    percentile_cont(0.5) within group (order by a.duration_ms) as p50,
                    percentile_cont(0.95) within group (order by a.duration_ms) as p95
             from attempts a join deliveries d on d.id = a.delivery_id
             where d.endpoint_id = e.id and a.started_at > now() - interval '1 hour'
         ) s on true
         where e.tenant_id = $1
         order by e.id`,
        [tenantId]
    );
    return rows.map((r) => ({
        ...r,
        success_rate: r.attempts ? Math.round((r.ok / r.attempts) * 1000) / 10 : null,
        warning: r.state === 'PAUSED' ? `paused: too many failures in a row. ${r.queue_depth} events are waiting and will go out in order when you resume` : null,
    }));
}

// event explorer: deliveries newest first, filtered. `before` = the last id of the previous page
export async function listDeliveries(tenantId, { type, status, endpointId, from, to, before, limit = 50 }) {
    const where = ['d.tenant_id = $1'];
    const args = [tenantId];
    const add = (sql, value) => {
        args.push(value);
        where.push(sql.replace('?', `$${args.length}`));
    };
    if (type) add('ev.type = ?', type);
    if (status) add('d.status = ?', status);
    if (endpointId) add('d.endpoint_id = ?', endpointId);
    if (from) add('ev.created_at >= ?', from);
    if (to) add('ev.created_at <= ?', to);
    if (before) add('d.id < ?', before);
    args.push(Math.min(Number(limit) || 50, 200));

    const { rows } = await pool.query(
        `select d.id, d.event_id, ev.type, d.ordering_key, d.endpoint_id, en.url, d.status, d.attempts,
                d.next_attempt_at, ev.created_at, last.status_code as last_status, last.error as last_error
         from deliveries d
         join events ev on ev.id = d.event_id
         join endpoints en on en.id = d.endpoint_id
         left join lateral (
             select status_code, error from attempts a where a.delivery_id = d.id order by a.id desc limit 1
         ) last on true
         where ${where.join(' and ')}
         order by d.id desc
         limit $${args.length}`,
        args
    );
    return rows;
}

// one delivery with its event and every try (headers, cut bodies, codes, timings)
export async function deliveryDetail(tenantId, id) {
    const { rows } = await pool.query(
        `select d.*, ev.type, ev.payload, ev.created_at, en.url
         from deliveries d join events ev on ev.id = d.event_id join endpoints en on en.id = d.endpoint_id
         where d.id = $1 and d.tenant_id = $2`,
        [id, tenantId]
    );
    if (rows.length === 0) return null;
    const attempts = await pool.query('select * from attempts where delivery_id = $1 order by id', [id]);
    return { ...rows[0], attempts: attempts.rows };
}
