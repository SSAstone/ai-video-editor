import { defineConfig } from 'vitest/config';

// Unit tests cover the pure planning/validation modules (no Nest DI, no decorators needed).
export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts', 'test/**/*.spec.ts'],
    environment: 'node',
  },
});
