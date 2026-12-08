import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.js', 'test/**/*.test.js'],
    globalSetup: ['./test/global-setup.js'],
    setupFiles: ['./test/setup-env.js'],
    // One in-memory replica set is shared; files run sequentially to keep DB state predictable.
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 120000,
  },
});
