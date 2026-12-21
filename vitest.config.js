import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    exclude: ['**/node_modules/**', '**/dist/**', 'tests/load-ws.test.js'],
    hookTimeout: 20000,
    testTimeout: 15000,
  },
});
