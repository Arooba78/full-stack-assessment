import pg from "pg";

// runs once before all tests: make a separate test database so the real data is untouched
export async function setup() {
    const admin = new pg.Client({ connectionString: "postgres://app:app@localhost:5432/flash_sale" });
    await admin.connect();
    const { rowCount } = await admin.query("select 1 from pg_database where datname = 'flash_sale_test'");
    if (rowCount === 0) {
        await admin.query("create database flash_sale_test");
    }
    await admin.end();

    process.env.DATABASE_URL = "postgres://app:app@localhost:5432/flash_sale_test";
    const { migrate } = await import("../src/app.js");
    await migrate();
    const { pool } = await import("../src/db.js");
    await pool.end();
}
