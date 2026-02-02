// Global test setup
// Runs before all tests to set up mocks and environment

import { beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { chromeMock, resetChromeMocks } from './mocks/chrome';

// Declare chrome as a global for TypeScript
declare global {
  // eslint-disable-next-line no-var
  var chrome: typeof chromeMock;
}

// Install Chrome API mocks globally
beforeAll(() => {
  // @ts-expect-error - Mock chrome global
  globalThis.chrome = chromeMock;
});

// Reset mocks between tests
beforeEach(() => {
  resetChromeMocks();
});

// Clean up after each test
afterEach(() => {
  vi.restoreAllMocks();
  // Clean up any DOM elements added during tests
  document.body.innerHTML = '';
});
