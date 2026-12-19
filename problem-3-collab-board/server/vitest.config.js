import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        globalSetup: './tests/setup.js',
        fileParallelism: false,
        testTimeout: 30000,
        env: { DATABASE_URL: 'postgres://app:app@localhost:5435/board_test' },
    },
});
