import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@devdigest\/shared$/, replacement: path.resolve(__dirname, '../server/src/vendor/shared/index.ts') },
      { find: /^@devdigest\/shared\/(.*)$/, replacement: path.resolve(__dirname, '../server/src/vendor/shared/$1') },
      { find: /^@devdigest\/reviewer-core\/(.*)$/, replacement: path.resolve(__dirname, '../reviewer-core/src/$1') },
      // One Zod 3 instance for the shared contracts (the SDK keeps its own Zod 4 internally).
      { find: /^zod$/, replacement: path.resolve(__dirname, 'node_modules/zod') },
    ],
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
    testTimeout: 20000,
  },
});
