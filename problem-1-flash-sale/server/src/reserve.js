import { httpError } from "./db.js";

const MAX_PER_USER = 2;

// runs inside the caller's transaction (client), so a failure undoes everything
export async function reserve(client, userID, productID, quantity) {
    // 1. take the shoes, only if enough are on the shelf. this also locks the product row
    const took = await client.query('update products set available = available - $1, held = held + $1 where id = $2 and available >= $1', [quantity, productID]);
    if (took.rowCount === 0) {
        throw httpError(409, 'Not enough stock available');
    }

    // 2. count what this user already holds (safe: we hold the product row lock)
    const { rows } = await client.query('select quantity from reservations where user_id = $1 and product_id = $2 and state = $3', [userID, productID, 'HELD']);
    let alreadyHas = 0;
    for (const row of rows) {
        alreadyHas = alreadyHas + row.quantity;
    }
    if (alreadyHas + quantity > MAX_PER_USER) {
        throw httpError(409, 'max 2 per person');
    }

    // 3. write the slip, the hold lasts 10 minutes
    const created = await client.query('insert into reservations (user_id, product_id, quantity, expires_at) values ($1, $2, $3, now() + interval \'10 minutes\') returning *', [userID, productID, quantity]);
    return created.rows[0];
}
