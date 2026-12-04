import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    pool: 'forks',
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      DEMO_MODE: 'false',
      DATA_DIR: path.join(os.tmpdir(), 'ot-sentinel-test'),
    },
  },
});
