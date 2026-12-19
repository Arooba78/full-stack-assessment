import { httpError } from "./db.js";
import { writeAudit } from "./states.js";

const MAX_PER_USER = 2;

// runs inside the caller's transaction (client), so a failure undoes everything
export async function reserve(client, userID, productID, quantity) {
    // 1. take the units, only if enough are in stock. this also locks the product row
    const took = await client.query('update products set available = available - $1, held = held + $1 where id = $2 and available >= $1', [quantity, productID]);
    if (took.rowCount === 0) {
        throw httpError(409, 'Not enough stock available');
    }

    // 2. count what this user already holds or bought (safe: we hold the product row lock)
    const { rows } = await client.query(`select quantity from reservations where user_id = $1 and product_id = $2 and state in ('HELD', 'PAYMENT_PENDING', 'CONFIRMED')`, [userID, productID]);
    let alreadyHas = 0;
    for (const row of rows) {
        alreadyHas = alreadyHas + row.quantity;
    }
    if (alreadyHas + quantity > MAX_PER_USER) {
        throw httpError(409, 'max 2 per person');
    }

    // 3. write the slip, the hold lasts 10 minutes
    const created = await client.query('insert into reservations (user_id, product_id, quantity, expires_at) values ($1, $2, $3, now() + interval \'10 minutes\') returning *', [userID, productID, quantity]);
    await writeAudit(client, created.rows[0].id, null, 'HELD', 'reserved');
    return created.rows[0];
}
