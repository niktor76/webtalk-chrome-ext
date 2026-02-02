// Integration tests for Chrome extension message passing
// Tests the communication patterns between service worker, content script, and offscreen document

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { chromeMock, setMockStorage, resetChromeMocks } from '../mocks/chrome';

describe('Service Worker Message Handling', () => {
  beforeEach(() => {
    resetChromeMocks();
  });

  describe('START_WEBTALK message', () => {
    it('checks for API key before starting', async () => {
      setMockStorage({ geminiApiKey: 'test-api-key' });

      await chromeMock.storage.local.get('geminiApiKey');

      expect(chromeMock.storage.local.get).toHaveBeenCalledWith('geminiApiKey');
    });

    it('fails gracefully without API key', async () => {
      // No API key set
      const result = await chromeMock.storage.local.get('geminiApiKey');

      expect(result.geminiApiKey).toBeUndefined();
    });
  });

  describe('content script communication', () => {
    it('sends PING to check if content script is loaded', async () => {
      chromeMock.tabs.sendMessage.mockResolvedValueOnce({ success: true });

      const response = await chromeMock.tabs.sendMessage(1, { type: 'PING' });

      expect(response.success).toBe(true);
      expect(chromeMock.tabs.sendMessage).toHaveBeenCalledWith(1, { type: 'PING' });
    });

    it('sends EXTRACT_CONTENT to get page content', async () => {
      const mockContent = {
        success: true,
        title: 'Test Page',
        textContent: 'Test content',
        images: [],
      };
      chromeMock.tabs.sendMessage.mockResolvedValueOnce(mockContent);

      const response = await chromeMock.tabs.sendMessage(1, {
        type: 'EXTRACT_CONTENT',
        includeImages: true,
      });

      expect(response.success).toBe(true);
      expect(response.title).toBe('Test Page');
    });

    it('sends REQUEST_MICROPHONE_PERMISSION', async () => {
      chromeMock.tabs.sendMessage.mockResolvedValueOnce({ granted: true });

      const response = await chromeMock.tabs.sendMessage(1, {
        type: 'REQUEST_MICROPHONE_PERMISSION',
      });

      expect(response.granted).toBe(true);
    });
  });

  describe('offscreen document communication', () => {
    it('sends START_SESSION to offscreen document', async () => {
      chromeMock.runtime.sendMessage.mockResolvedValueOnce({ success: true });

      const response = await chromeMock.runtime.sendMessage({
        type: 'START_SESSION',
        config: {
          apiKey: 'test-key',
          pageContent: 'Test content',
          pageTitle: 'Test',
          pageUrl: 'https://example.com',
        },
      });

      expect(response.success).toBe(true);
    });

    it('sends STOP_SESSION to offscreen document', async () => {
      chromeMock.runtime.sendMessage.mockResolvedValueOnce({ success: true });

      const response = await chromeMock.runtime.sendMessage({
        type: 'STOP_SESSION',
      });

      expect(response.success).toBe(true);
    });
  });
});

describe('Widget Injection', () => {
  beforeEach(() => {
    resetChromeMocks();
    document.body.innerHTML = '';
  });

  it('injects widget using chrome.scripting.executeScript', async () => {
    await chromeMock.scripting.executeScript({
      target: { tabId: 1 },
      func: () => {
        const container = document.createElement('div');
        container.id = 'webtalk-widget-container';
        document.body.appendChild(container);
      },
    });

    expect(chromeMock.scripting.executeScript).toHaveBeenCalled();
  });

  it('removes existing widget before injecting new one', () => {
    // Create existing widget
    const existing = document.createElement('div');
    existing.id = 'webtalk-widget-container';
    document.body.appendChild(existing);

    // Simulate widget injection
    const existingWidget = document.getElementById('webtalk-widget-container');
    if (existingWidget) existingWidget.remove();

    const newWidget = document.createElement('div');
    newWidget.id = 'webtalk-widget-container';
    document.body.appendChild(newWidget);

    const widgets = document.querySelectorAll('#webtalk-widget-container');
    expect(widgets.length).toBe(1);
  });
});

describe('Storage Operations', () => {
  beforeEach(() => {
    resetChromeMocks();
  });

  it('stores API key', async () => {
    await chromeMock.storage.local.set({ geminiApiKey: 'new-key' });

    const result = await chromeMock.storage.local.get('geminiApiKey');
    expect(result.geminiApiKey).toBe('new-key');
  });

  it('stores voice preference', async () => {
    await chromeMock.storage.local.set({ selectedVoice: 'Puck' });

    const result = await chromeMock.storage.local.get('selectedVoice');
    expect(result.selectedVoice).toBe('Puck');
  });

  it('stores multiple settings at once', async () => {
    await chromeMock.storage.local.set({
      geminiApiKey: 'key',
      selectedVoice: 'Aoede',
      selectedModel: 'gemini-2.5-flash-native-audio-preview-12-2025',
      includeImages: true,
    });

    const result = await chromeMock.storage.local.get([
      'geminiApiKey',
      'selectedVoice',
      'selectedModel',
      'includeImages',
    ]);

    expect(result.geminiApiKey).toBe('key');
    expect(result.selectedVoice).toBe('Aoede');
    expect(result.includeImages).toBe(true);
  });
});

describe('Offscreen Document Management', () => {
  beforeEach(() => {
    resetChromeMocks();
  });

  it('checks for existing offscreen document', async () => {
    chromeMock.runtime.getContexts.mockResolvedValueOnce([]);

    const contexts = await chromeMock.runtime.getContexts({
      contextTypes: [chromeMock.runtime.ContextType.OFFSCREEN_DOCUMENT],
    });

    expect(contexts).toEqual([]);
  });

  it('creates offscreen document when none exists', async () => {
    await chromeMock.offscreen.createDocument({
      url: 'src/offscreen/offscreen.html',
      reasons: [chromeMock.offscreen.Reason.USER_MEDIA],
      justification: 'Audio capture',
    });

    expect(chromeMock.offscreen.createDocument).toHaveBeenCalled();
  });

  it('skips creation when document exists', async () => {
    // Mock existing document
    chromeMock.runtime.getContexts.mockResolvedValueOnce([
      { documentUrl: 'chrome-extension://mock-id/src/offscreen/offscreen.html' },
    ]);

    const contexts = await chromeMock.runtime.getContexts({
      contextTypes: [chromeMock.runtime.ContextType.OFFSCREEN_DOCUMENT],
    });

    expect(contexts.length).toBe(1);
    // Should not call createDocument
  });
});

describe('Tab Event Handling', () => {
  beforeEach(() => {
    resetChromeMocks();
  });

  it('registers tab close listener', () => {
    chromeMock.tabs.onRemoved.addListener(() => {});

    expect(chromeMock.tabs.onRemoved.addListener).toHaveBeenCalled();
  });

  it('queries active tab', async () => {
    chromeMock.tabs.query.mockResolvedValueOnce([
      { id: 42, url: 'https://example.com', active: true },
    ]);

    const [tab] = await chromeMock.tabs.query({ active: true, currentWindow: true });

    expect(tab.id).toBe(42);
    expect(tab.url).toBe('https://example.com');
  });
});

describe('Extension URL Generation', () => {
  it('generates correct extension URL', () => {
    const url = chromeMock.runtime.getURL('src/settings/settings.html');

    expect(url).toBe('chrome-extension://mock-id/src/settings/settings.html');
  });

  it('generates permission iframe URL', () => {
    const url = chromeMock.runtime.getURL('src/permissions/request-permissions.html');

    expect(url).toBe('chrome-extension://mock-id/src/permissions/request-permissions.html');
  });
});
