import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const target = process.env.API_URL || 'http://localhost:3003';

export default defineConfig({
    plugins: [react()],
    server: {
        port: 5175,
        fs: { allow: ['..'] },
        proxy: {
            '/api': target,
            '/ws': { target, ws: true },
        },
    },
});
