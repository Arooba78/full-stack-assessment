import { tx } from "./db.js";

const MAX_PER_USER = 2;

export async function reserve (userID, productID, quantity) {
    return tx(async (client) => {
        const took = await client.query('update products set available = available -$1, held = held + $1 where id = $2 and available >= $1', [quantity, productID]);
        if (took.rowCount === 0) {
            const err = new Error('Not enough stock available');
            err.status = 409;
            throw err;
        }
        const {rows} = await client.query('select quantity from reservations where user_id = $1 and product_id = $2 and state = $3', [userID, productID, 'HELD']);
        let alreadyHas = 0;
        for (const row of rows) {
            alreadyHas = alreadyHas + row.quantity;
        }
        if (alreadyHas + quantity > MAX_PER_USER) {
            const err = new Error ('max 2 per person');
            err.status = 409;
            throw err;
        }
        const created = await client.query('insert into reservations (user_id, product_id, quantity,expires_at) values ($1, $2, $3, now() + interval \'10 minutes\') returning * ', [userID, productID, quantity]);
        return created.rows[0];
    })
}