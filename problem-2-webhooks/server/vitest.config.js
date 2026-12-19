import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        globalSetup: './tests/setup.js',
        // all test files share one test database, so one file at a time
        fileParallelism: false,
        testTimeout: 20000,
        env: {
            DATABASE_URL: 'postgres://app:app@localhost:5434/webhooks_test',
            FAST_MODE: 'true',
            BREAKER_THRESHOLD: '3',
            LEASE_SECONDS: '60',
        },
    },
});
