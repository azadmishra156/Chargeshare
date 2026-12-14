
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    setupFiles: ['src/test/vitest.setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,

    // Native Argon2 is stable in Vitest's single thread on Windows. Forked
    // workers have previously crashed with exit code 3221226505.
    pool: 'threads',
    singleThread: true,
  },
});
