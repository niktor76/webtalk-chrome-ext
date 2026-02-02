// Service Worker - Message hub and command handler
// Orchestrates communication between content script, offscreen document, and popup

import type { ContentExtractionResult } from '../content/content-script';

// State
let activeTabId: number | null = null;
let isSessionActive = false;
let offscreenDocumentCreated = false;

const OFFSCREEN_DOCUMENT_PATH = 'src/offscreen/offscreen.html';

// ============================================================================
// Extension Icon Click Handler
// ============================================================================

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;

  console.log('[ServiceWorker] Icon clicked on tab:', tab.id);

  // Check if API key is configured
  const { geminiApiKey } = await chrome.storage.local.get('geminiApiKey');

  if (!geminiApiKey) {
    // Open settings page if no API key
    chrome.action.openPopup?.() || openSettingsTab();
    return;
  }

  // Toggle WebTalk session
  if (isSessionActive && activeTabId === tab.id) {
    await stopSession();
  } else {
    await startSession(tab.id);
  }
});

// ============================================================================
// Keyboard Shortcut Handler
// ============================================================================

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'toggle-webtalk') return;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;

  console.log('[ServiceWorker] Shortcut triggered on tab:', tab.id);

  // Check if API key is configured
  const { geminiApiKey } = await chrome.storage.local.get('geminiApiKey');

  if (!geminiApiKey) {
    openSettingsTab();
    return;
  }

  // Toggle WebTalk session
  if (isSessionActive && activeTabId === tab.id) {
    await stopSession();
  } else {
    await startSession(tab.id);
  }
});

// ============================================================================
// Message Handler
// ============================================================================

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  console.log('[ServiceWorker] Message received:', message.type);

  switch (message.type) {
    // From popup: Start WebTalk
    case 'START_WEBTALK':
      handleStartWebtalk(message.tabId, message.voiceName, message.modelId)
        .then(() => sendResponse({ success: true }))
        .catch((error: Error) => sendResponse({ success: false, error: error.message }));
      return true;

    // From offscreen: Session connected
    case 'SESSION_CONNECTED':
      if (activeTabId) {
        updateWidget(activeTabId, 'listening', 'Listening...');
      }
      break;

    // From offscreen: Audio level update
    case 'AUDIO_LEVEL':
      if (activeTabId) {
        updateVisualizerLevels(activeTabId, message.level, message.direction);
      }
      break;

    // From offscreen: Transcript
    case 'TRANSCRIPT':
      console.log('[ServiceWorker] Transcript:', message.text);
      break;

    // From offscreen: Session error
    case 'SESSION_ERROR':
      console.error('[ServiceWorker] Session error:', message.error);
      updateWidget(activeTabId!, 'error', 'Error', message.error);
      break;

    // From offscreen: Session closed
    case 'SESSION_CLOSED':
      isSessionActive = false;
      if (activeTabId) {
        removeWidget(activeTabId);
      }
      break;

    // From offscreen: Playback ended (speaking finished)
    case 'PLAYBACK_ENDED':
      if (activeTabId) {
        updateWidget(activeTabId, 'listening', 'Listening...');
      }
      break;

    default:
      sendResponse({ success: false, error: 'Unknown message type' });
      return false;
  }

  sendResponse({ success: true });
  return false;
});

// ============================================================================
// Session Management
// ============================================================================

async function handleStartWebtalk(tabId: number, voiceName?: string, modelId?: string): Promise<void> {
  if (isSessionActive) {
    await stopSession();
  }
  await startSession(tabId, voiceName, modelId);
}

async function startSession(tabId: number, voiceName?: string, modelId?: string): Promise<void> {
  console.log('[ServiceWorker] Starting session for tab:', tabId);

  try {
    activeTabId = tabId;

    // 1. Ensure content script is injected
    await ensureContentScriptInjected(tabId);

    // 2. Inject widget into page
    await injectWidget(tabId);
    await updateWidget(tabId, 'connecting', 'Requesting microphone...');

    // 3. Request microphone permission via content script iframe
    console.log('[ServiceWorker] Requesting microphone permission...');
    let permissionResponse;
    try {
      permissionResponse = await chrome.tabs.sendMessage(tabId, {
        type: 'REQUEST_MICROPHONE_PERMISSION'
      });
    } catch (error) {
      console.error('[ServiceWorker] Failed to send permission request:', error);
      throw new Error('Content script not responding. Please refresh the page and try again.');
    }

    if (!permissionResponse?.granted) {
      throw new Error('Microphone permission denied. Please click Allow when prompted.');
    }
    console.log('[ServiceWorker] Microphone permission granted');

    await updateWidget(tabId, 'connecting', 'Extracting content...');

    // 3. Get include images setting
    const { includeImages: savedIncludeImages } = await chrome.storage.local.get('includeImages');
    const shouldIncludeImages = savedIncludeImages !== false; // Default to true

    // 4. Extract page content (with images if enabled)
    const content = await extractPageContent(tabId, shouldIncludeImages);

    if (!content.success) {
      throw new Error('Failed to extract page content');
    }

    console.log('[ServiceWorker] Extracted content with', content.images?.length || 0, 'images');

    // 5. Get API key
    const { geminiApiKey } = await chrome.storage.local.get('geminiApiKey');

    if (!geminiApiKey) {
      throw new Error('API key not configured');
    }

    await updateWidget(tabId, 'connecting', 'Connecting to Gemini...');

    // 5. Create offscreen document if needed
    await ensureOffscreenDocument();

    // 6. Get saved voice and model preferences if not provided
    let selectedVoice = voiceName;
    if (!selectedVoice) {
      const { selectedVoice: savedVoice } = await chrome.storage.local.get('selectedVoice');
      selectedVoice = savedVoice || 'Aoede';
    }

    let selectedModel = modelId;
    if (!selectedModel) {
      const { selectedModel: savedModel } = await chrome.storage.local.get('selectedModel');
      selectedModel = savedModel || 'gemini-2.5-flash-native-audio-preview-12-2025';
    }

    console.log('[ServiceWorker] Using model:', selectedModel);
    console.log('[ServiceWorker] Using voice:', selectedVoice);

    // 8. Start Gemini session in offscreen document
    // Filter images to only include those with base64 data
    const imagesWithBase64 = (content.images || []).filter(img => img.base64);
    console.log('[ServiceWorker] Sending', imagesWithBase64.length, 'images with base64 to Gemini');

    const response = await chrome.runtime.sendMessage({
      type: 'START_SESSION',
      config: {
        apiKey: geminiApiKey,
        pageContent: content.textContent,
        pageTitle: content.title,
        pageUrl: content.url,
        voiceName: selectedVoice,
        modelId: selectedModel,
        images: imagesWithBase64
      }
    });

    if (!response.success) {
      throw new Error(response.error || 'Failed to start session');
    }

    isSessionActive = true;
    console.log('[ServiceWorker] Session started successfully');

  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('[ServiceWorker] Session start failed:', message);

    await updateWidget(tabId, 'error', 'Error', message);
    isSessionActive = false;

    throw error;
  }
}

async function stopSession(): Promise<void> {
  console.log('[ServiceWorker] Stopping session');

  try {
    // Stop session in offscreen document
    if (offscreenDocumentCreated) {
      await chrome.runtime.sendMessage({ type: 'STOP_SESSION' });
    }

    // Remove widget from page
    if (activeTabId) {
      await removeWidget(activeTabId);
    }

  } catch (error) {
    console.error('[ServiceWorker] Error stopping session:', error);
  }

  isSessionActive = false;
  activeTabId = null;
}

// ============================================================================
// Content Script Communication
// ============================================================================

async function ensureContentScriptInjected(tabId: number): Promise<void> {
  try {
    // Try to ping the content script
    await chrome.tabs.sendMessage(tabId, { type: 'PING' });
    console.log('[ServiceWorker] Content script already loaded');
  } catch {
    // Content script not loaded, inject it
    console.log('[ServiceWorker] Injecting content script...');
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['src/content/content-script.ts']
    });
    // Wait a bit for the script to initialize
    await new Promise(resolve => setTimeout(resolve, 100));
    console.log('[ServiceWorker] Content script injected');
  }
}

async function extractPageContent(tabId: number, includeImages: boolean = false): Promise<ContentExtractionResult> {
  try {
    const response = await chrome.tabs.sendMessage(tabId, {
      type: 'EXTRACT_CONTENT',
      includeImages: includeImages
    });
    return response;
  } catch (error) {
    // Content script might not be loaded yet
    console.error('[ServiceWorker] Content extraction failed:', error);
    return {
      success: false,
      title: 'Unknown',
      content: '',
      textContent: '',
      url: '',
      language: 'en',
      contentLength: 0,
      estimatedTokens: 0,
      extractionSource: 'fallback',
      extractionTimeMs: 0,
      isTruncated: false,
      warnings: ['Content script not loaded'],
      images: []
    };
  }
}

async function injectWidget(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    func: injectWidgetFunc,
  });
}

async function updateWidget(tabId: number, state: string, status: string, error?: string): Promise<void> {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: updateWidgetFunc,
      args: [state, status, error || ''],  // Empty string instead of undefined
    });
  } catch (err) {
    console.error('[ServiceWorker] Failed to update widget:', err);
  }
}

async function updateVisualizerLevels(tabId: number, level: number, direction: string): Promise<void> {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: updateVisualizerFunc,
      args: [level, direction],
    });
  } catch (error) {
    // Ignore errors - tab might be closed
  }
}

async function removeWidget(tabId: number): Promise<void> {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: removeWidgetFunc,
    });
  } catch (error) {
    // Tab might be closed, ignore
  }
}

// ============================================================================
// Injected Functions (run in content script context)
// ============================================================================

function injectWidgetFunc(): void {
  // Remove existing widget
  const existing = document.getElementById('webtalk-widget-container');
  if (existing) existing.remove();

  // Create widget container with shadow DOM
  const container = document.createElement('div');
  container.id = 'webtalk-widget-container';
  const shadow = container.attachShadow({ mode: 'open' });

  // Styles
  const style = document.createElement('style');
  style.textContent = `
    :host { all: initial; }
    .widget {
      position: fixed;
      bottom: 20px;
      right: 20px;
      z-index: 2147483647;
      background: #1a1a2e;
      color: #fff;
      border-radius: 12px;
      padding: 16px;
      box-shadow: 0 4px 24px rgba(0,0,0,0.4);
      width: 220px;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      font-size: 14px;
    }
    .header { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
    .icon { width: 24px; height: 24px; color: #6366f1; }
    .icon svg { width: 100%; height: 100%; }
    .title { flex: 1; font-weight: 600; }
    .close { background: none; border: none; color: #6b7280; cursor: pointer; padding: 4px; }
    .close:hover { color: #fff; }
    .visualizer { display: flex; align-items: flex-end; justify-content: center; gap: 3px; height: 24px; margin-bottom: 12px; }
    .bar { width: 4px; background: #6366f1; border-radius: 2px; transition: height 0.1s; }
    .status { color: #9ca3af; text-align: center; margin-bottom: 12px; font-size: 13px; }
    .error { color: #f87171; font-size: 12px; text-align: center; margin-bottom: 12px; padding: 8px; background: rgba(248,113,113,0.1); border-radius: 6px; display: none; }
    .stop { width: 100%; background: #2d2d44; border: none; color: #fff; padding: 10px; border-radius: 8px; cursor: pointer; font-size: 13px; display: flex; align-items: center; justify-content: center; gap: 6px; }
    .stop:hover { background: #3d3d5c; }
    .stop svg { width: 16px; height: 16px; }
    @keyframes pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.5; } }
    .listening .icon { animation: pulse 1.5s ease-in-out infinite; color: #22c55e; }
    .speaking .icon { color: #6366f1; }
    .error-state .icon { color: #ef4444; }
    .connecting .icon { color: #f59e0b; }
  `;
  shadow.appendChild(style);

  // HTML
  const widget = document.createElement('div');
  widget.className = 'widget connecting';
  widget.innerHTML = `
    <div class="header">
      <div class="icon"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm5.91-3c-.49 0-.9.36-.98.85C16.52 14.2 14.47 16 12 16s-4.52-1.8-4.93-4.15c-.08-.49-.49-.85-.98-.85-.61 0-1.09.54-1 1.14.49 3 2.89 5.35 5.91 5.78V20c0 .55.45 1 1 1s1-.45 1-1v-2.08c3.02-.43 5.42-2.78 5.91-5.78.1-.6-.39-1.14-1-1.14z"/></svg></div>
      <span class="title">WebTalk AI</span>
      <button class="close"><svg viewBox="0 0 24 24" fill="currentColor" width="18" height="18"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg></button>
    </div>
    <div class="visualizer">${Array(8).fill('<div class="bar" style="height: 4px;"></div>').join('')}</div>
    <div class="status">Connecting...</div>
    <div class="error"></div>
    <button class="stop"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 6h12v12H6z"/></svg>Stop</button>
  `;
  shadow.appendChild(widget);

  // Event listeners
  widget.querySelector('.close')?.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'STOP_SESSION' });
    container.remove();
  });
  widget.querySelector('.stop')?.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'STOP_SESSION' });
    container.remove();
  });

  document.body.appendChild(container);
}

function updateWidgetFunc(state: string, status: string, error?: string): void {
  const container = document.getElementById('webtalk-widget-container');
  if (!container?.shadowRoot) return;

  const widget = container.shadowRoot.querySelector('.widget');
  if (!widget) return;

  // Update state class
  widget.className = `widget ${state === 'error' ? 'error-state' : state}`;

  // Update status
  const statusEl = container.shadowRoot.querySelector('.status');
  if (statusEl) statusEl.textContent = status;

  // Update error
  const errorEl = container.shadowRoot.querySelector('.error') as HTMLElement;
  if (errorEl) {
    errorEl.textContent = error || '';
    errorEl.style.display = error ? 'block' : 'none';
  }

  // Show/hide visualizer
  const visualizer = container.shadowRoot.querySelector('.visualizer') as HTMLElement;
  if (visualizer) {
    visualizer.style.display = (state === 'listening' || state === 'speaking') ? 'flex' : 'none';
  }
}

function updateVisualizerFunc(level: number, direction: string): void {
  const container = document.getElementById('webtalk-widget-container');
  if (!container?.shadowRoot) return;

  const bars = container.shadowRoot.querySelectorAll('.bar');
  bars.forEach((bar, i) => {
    // Create animated levels based on position
    const offset = Math.sin((i / bars.length) * Math.PI) * 0.5 + 0.5;
    const height = Math.max(4, level * offset * 24);
    (bar as HTMLElement).style.height = `${height}px`;
    // Green for microphone input, Orange for AI output (better visibility on dark bg)
    (bar as HTMLElement).style.background = direction === 'output' ? '#f97316' : '#22c55e';
  });
}

function removeWidgetFunc(): void {
  const container = document.getElementById('webtalk-widget-container');
  if (container) container.remove();
}

// ============================================================================
// Offscreen Document Management
// ============================================================================

async function ensureOffscreenDocument(): Promise<void> {
  // Check if offscreen document already exists
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_DOCUMENT_PATH)]
  });

  if (existingContexts.length > 0) {
    offscreenDocumentCreated = true;
    return;
  }

  // Create offscreen document
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_DOCUMENT_PATH,
    reasons: [chrome.offscreen.Reason.USER_MEDIA, chrome.offscreen.Reason.AUDIO_PLAYBACK],
    justification: 'Recording microphone input and playing audio responses for voice conversation'
  });

  // Wait for offscreen document to be ready
  await new Promise(resolve => setTimeout(resolve, 500));

  offscreenDocumentCreated = true;
  console.log('[ServiceWorker] Offscreen document created');
}

// ============================================================================
// Utility Functions
// ============================================================================

function openSettingsTab(): void {
  chrome.tabs.create({
    url: chrome.runtime.getURL('src/settings/settings.html')
  });
}

// ============================================================================
// Tab Close Handler
// ============================================================================

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === activeTabId) {
    console.log('[ServiceWorker] Active tab closed, stopping session');
    stopSession();
  }
});

console.log('[ServiceWorker] WebTalk AI loaded');
