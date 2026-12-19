import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// the page calls /api/... and opens /ws, vite forwards both to the server
const target = process.env.API_URL || 'http://localhost:3003';

export default defineConfig({
    plugins: [react()],
    server: {
        port: 5175,
        proxy: {
            '/api': target,
            '/ws': { target, ws: true },
        },
    },
});
