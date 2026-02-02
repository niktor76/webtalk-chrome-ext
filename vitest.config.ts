import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Use jsdom for DOM testing
    environment: 'jsdom',
    // Test file patterns
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    // Setup files for global mocks
    setupFiles: ['./tests/setup.ts'],
    // Coverage configuration
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/vite-env.d.ts'],
    },
    // Global test utilities
    globals: true,
  },
});
