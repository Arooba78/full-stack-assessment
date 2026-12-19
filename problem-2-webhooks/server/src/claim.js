import { pool } from './db.js';
export const LEASE_SECONDS = Number(process.env.LEASE_SECONDS || 60);

export async function claimDeliveries(limit) {
    const { rows } = await pool.query(
        `update deliveries
         set next_attempt_at = now() + $2 * interval '1 second', attempts = attempts + 1
         where id in (
             select id from deliveries
             where status = 'PENDING' and next_attempt_at <= now()
             order by next_attempt_at
             limit $1
             for update skip locked
         )
         returning *`,
        [limit, LEASE_SECONDS]
    );
    return rows;
}
