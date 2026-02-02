// Chrome API mocks for testing
// Provides a minimal mock implementation of chrome.* APIs used by the extension

import { vi } from 'vitest';

interface MockStorage {
  [key: string]: unknown;
}

const mockStorage: MockStorage = {};

export const chromeMock = {
  runtime: {
    sendMessage: vi.fn().mockResolvedValue({ success: true }),
    onMessage: {
      addListener: vi.fn(),
      removeListener: vi.fn(),
    },
    getURL: vi.fn((path: string) => `chrome-extension://mock-id/${path}`),
    getContexts: vi.fn().mockResolvedValue([]),
    ContextType: {
      OFFSCREEN_DOCUMENT: 'OFFSCREEN_DOCUMENT',
    },
  },
  tabs: {
    sendMessage: vi.fn().mockResolvedValue({ success: true }),
    query: vi.fn().mockResolvedValue([{ id: 1, url: 'https://example.com' }]),
    onRemoved: {
      addListener: vi.fn(),
    },
  },
  storage: {
    local: {
      get: vi.fn((keys: string | string[]) => {
        if (typeof keys === 'string') {
          return Promise.resolve({ [keys]: mockStorage[keys] });
        }
        const result: MockStorage = {};
        keys.forEach(key => {
          result[key] = mockStorage[key];
        });
        return Promise.resolve(result);
      }),
      set: vi.fn((items: MockStorage) => {
        Object.assign(mockStorage, items);
        return Promise.resolve();
      }),
    },
  },
  action: {
    onClicked: {
      addListener: vi.fn(),
    },
    openPopup: vi.fn(),
  },
  commands: {
    onCommand: {
      addListener: vi.fn(),
    },
  },
  scripting: {
    executeScript: vi.fn().mockResolvedValue([{ result: undefined }]),
  },
  offscreen: {
    createDocument: vi.fn().mockResolvedValue(undefined),
    Reason: {
      USER_MEDIA: 'USER_MEDIA',
      AUDIO_PLAYBACK: 'AUDIO_PLAYBACK',
    },
  },
};

// Helper to reset all mocks
export function resetChromeMocks(): void {
  Object.keys(mockStorage).forEach(key => delete mockStorage[key]);
  vi.clearAllMocks();
}

// Helper to set storage values for testing
export function setMockStorage(items: MockStorage): void {
  Object.assign(mockStorage, items);
}
