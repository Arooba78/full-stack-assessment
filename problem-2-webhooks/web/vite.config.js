import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// the page calls /api/..., vite forwards it to the api
export default defineConfig({
    plugins: [react()],
    server: {
        port: 5174,
        proxy: { '/api': process.env.API_URL || 'http://localhost:3002' },
    },
});
