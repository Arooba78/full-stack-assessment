import { pool } from './db.js';

// how long a worker "owns" a delivery. must be longer than the http timeout (15s)
export const LEASE_SECONDS = Number(process.env.LEASE_SECONDS || 60);

export async function claimDeliveries(free) {
    const { rows: tenants } = await pool.query(
        `select t.id from tenants t where exists (
             select 1 from deliveries d join endpoints e on e.id = d.endpoint_id
             where d.tenant_id = t.id and d.status = 'PENDING' and d.next_attempt_at <= now() and e.state = 'ACTIVE')`
    );
    const claimed = [];
    let remaining = free;
    const order = shuffle(tenants.map((t) => t.id));
    for (let i = 0; i < order.length && remaining > 0; i++) {
        const share = Math.ceil(remaining / (order.length - i));
        const rows = await claimForTenant(order[i], share);
        claimed.push(...rows);
        remaining -= rows.length;
    }
    return claimed;
}
async function claimForTenant(tenantId, limit) {
    const { rows } = await pool.query(
        `update deliveries
         set next_attempt_at = now() + $3 * interval '1 second', attempts = attempts + 1
         where id in (
             select d.id from deliveries d
             where d.tenant_id = $1 and d.status = 'PENDING' and d.next_attempt_at <= now()
               -- circuit breaker: a paused endpoint's rows just wait here (buffered, not dropped)
               and exists (select 1 from endpoints e where e.id = d.endpoint_id and e.state = 'ACTIVE')
               and not exists (
                   select 1 from deliveries earlier
                   where earlier.endpoint_id = d.endpoint_id
                     and earlier.ordering_key = d.ordering_key
                     and earlier.id < d.id
                     and earlier.status = 'PENDING'
               )
             order by d.next_attempt_at, d.id
             limit $2
             for update skip locked
         )
         returning *`,
        [tenantId, limit, LEASE_SECONDS]
    );
    return rows;
}

function shuffle(list) {
    for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
}
