import express from 'express';
import { pool, migrate } from './db.js';

export const app = express();
app.use(express.json());

// quick check that the api and the database are up
app.get('/api/health', async (req, res) => {
    await pool.query('select 1');
    res.json({ ok: true });
});

app.use((err, req, res, next) => {
    if (err.status) {
        return res.status(err.status).json({ error: err.message });
    }
    console.error(err);
    res.status(500).json({ error: 'something went wrong' });
});

await migrate();
app.listen(process.env.PORT || 3002, () => console.log('api on', process.env.PORT || 3002));
