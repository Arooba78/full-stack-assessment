import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        globalSetup: "./tests/setup.js",
        // test files share one database, so run them one after another
        fileParallelism: false,
        testTimeout: 20000,
        env: {
            DATABASE_URL: "postgres://app:app@localhost:5432/flash_sale_test",
            PAYMENTS_URL: "http://localhost:4999",
            WEBHOOK_SECRET: "test-secret",
        },
    },
});
