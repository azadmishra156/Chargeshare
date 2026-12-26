
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    setupFiles: ['src/test/vitest.setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,

    // On Windows with Node 24, worker threads intermittently crash the whole run
    // with exit code 3221226505 or 3221225477 and no summary. Processes are used
    // for the test files instead.
    pool: 'forks',
    // Suites share one test database, so files must not run at the same time.
    maxWorkers: 1,
  },
});
