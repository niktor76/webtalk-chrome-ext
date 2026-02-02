// Floating Widget - UI overlay injection for WebTalk
// This file is loaded by the content script when WebTalk is activated

export type WidgetState = 'idle' | 'connecting' | 'listening' | 'speaking' | 'error';

interface WidgetConfig {
  onStop: () => void;
  onRetry?: () => void;
}

let widgetContainer: HTMLElement | null = null;
let shadowRoot: ShadowRoot | null = null;
let statusText = '';
let errorMessage = '';

const WIDGET_ID = 'webtalk-ai-widget';

/**
 * Create and inject the floating widget into the page
 */
export function createWidget(config: WidgetConfig): void {
  // Remove existing widget if any
  removeWidget();

  // Create container with shadow DOM for style isolation
  widgetContainer = document.createElement('div');
  widgetContainer.id = WIDGET_ID;
  shadowRoot = widgetContainer.attachShadow({ mode: 'closed' });

  // Inject styles
  const style = document.createElement('style');
  style.textContent = getWidgetStyles();
  shadowRoot.appendChild(style);

  // Create widget HTML
  const widget = document.createElement('div');
  widget.className = 'widget';
  widget.innerHTML = getWidgetHTML();
  shadowRoot.appendChild(widget);

  // Add event listeners
  const stopButton = shadowRoot.querySelector('.stop-btn');
  stopButton?.addEventListener('click', () => {
    config.onStop();
  });

  const closeButton = shadowRoot.querySelector('.close-btn');
  closeButton?.addEventListener('click', () => {
    config.onStop();
    removeWidget();
  });

  const retryButton = shadowRoot.querySelector('.retry-btn');
  retryButton?.addEventListener('click', () => {
    if (config.onRetry) {
      config.onRetry();
    }
  });

  // Add drag functionality
  makeDraggable(widget);

  // Append to document
  document.body.appendChild(widgetContainer);

  // Set initial state
  updateWidgetState('connecting', 'Connecting...');
}

/**
 * Update widget state and UI
 */
export function updateWidgetState(state: WidgetState, status?: string, error?: string): void {
  statusText = status || getDefaultStatusText(state);
  errorMessage = error || '';

  if (!shadowRoot) return;

  const widget = shadowRoot.querySelector('.widget');
  if (!widget) return;

  // Update state class
  widget.className = `widget state-${state}`;

  // Update status text
  const statusElement = shadowRoot.querySelector('.status-text');
  if (statusElement) {
    statusElement.textContent = statusText;
  }

  // Update error message
  const errorElement = shadowRoot.querySelector('.error-message');
  if (errorElement) {
    errorElement.textContent = errorMessage;
    (errorElement as HTMLElement).style.display = error ? 'block' : 'none';
  }

  // Update icon
  const iconElement = shadowRoot.querySelector('.status-icon');
  if (iconElement) {
    iconElement.innerHTML = getIconForState(state);
  }

  // Show/hide retry button
  const retryButton = shadowRoot.querySelector('.retry-btn') as HTMLElement;
  if (retryButton) {
    retryButton.style.display = state === 'error' ? 'inline-flex' : 'none';
  }

  // Update visualizer
  const visualizer = shadowRoot.querySelector('.visualizer') as HTMLElement;
  if (visualizer) {
    visualizer.style.display = (state === 'listening' || state === 'speaking') ? 'flex' : 'none';
  }
}

/**
 * Update audio visualizer bars (called with audio level data)
 */
export function updateVisualizer(levels: number[]): void {
  if (!shadowRoot) return;

  const bars = shadowRoot.querySelectorAll('.bar');
  bars.forEach((bar, index) => {
    const level = levels[index] || 0;
    (bar as HTMLElement).style.height = `${Math.max(4, level * 24)}px`;
  });
}

/**
 * Remove the widget from the page
 */
export function removeWidget(): void {
  if (widgetContainer) {
    widgetContainer.remove();
    widgetContainer = null;
    shadowRoot = null;
  }
}

/**
 * Check if widget exists
 */
export function isWidgetActive(): boolean {
  return widgetContainer !== null;
}

function getDefaultStatusText(state: WidgetState): string {
  switch (state) {
    case 'idle': return 'Ready';
    case 'connecting': return 'Connecting...';
    case 'listening': return 'Listening...';
    case 'speaking': return 'Speaking...';
    case 'error': return 'Error';
  }
}

function getIconForState(state: WidgetState): string {
  switch (state) {
    case 'idle':
      return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm5.91-3c-.49 0-.9.36-.98.85C16.52 14.2 14.47 16 12 16s-4.52-1.8-4.93-4.15c-.08-.49-.49-.85-.98-.85-.61 0-1.09.54-1 1.14.49 3 2.89 5.35 5.91 5.78V20c0 .55.45 1 1 1s1-.45 1-1v-2.08c3.02-.43 5.42-2.78 5.91-5.78.1-.6-.39-1.14-1-1.14z"/></svg>`;
    case 'connecting':
      return `<svg viewBox="0 0 24 24" fill="currentColor" class="spin"><path d="M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46C19.54 15.03 20 13.57 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74C4.46 8.97 4 10.43 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z"/></svg>`;
    case 'listening':
      return `<svg viewBox="0 0 24 24" fill="currentColor" class="pulse"><path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm5.91-3c-.49 0-.9.36-.98.85C16.52 14.2 14.47 16 12 16s-4.52-1.8-4.93-4.15c-.08-.49-.49-.85-.98-.85-.61 0-1.09.54-1 1.14.49 3 2.89 5.35 5.91 5.78V20c0 .55.45 1 1 1s1-.45 1-1v-2.08c3.02-.43 5.42-2.78 5.91-5.78.1-.6-.39-1.14-1-1.14z"/></svg>`;
    case 'speaking':
      return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>`;
    case 'error':
      return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/></svg>`;
  }
}

function getWidgetHTML(): string {
  return `
    <div class="header">
      <div class="status-icon">${getIconForState('connecting')}</div>
      <span class="title">WebTalk AI</span>
      <button class="close-btn" aria-label="Close">
        <svg viewBox="0 0 24 24" fill="currentColor">
          <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/>
        </svg>
      </button>
    </div>
    <div class="visualizer">
      <div class="bar"></div>
      <div class="bar"></div>
      <div class="bar"></div>
      <div class="bar"></div>
      <div class="bar"></div>
      <div class="bar"></div>
      <div class="bar"></div>
      <div class="bar"></div>
    </div>
    <div class="status-text">Connecting...</div>
    <div class="error-message"></div>
    <div class="controls">
      <button class="stop-btn">
        <svg viewBox="0 0 24 24" fill="currentColor">
          <path d="M6 6h12v12H6z"/>
        </svg>
        Stop
      </button>
      <button class="retry-btn" style="display: none;">
        <svg viewBox="0 0 24 24" fill="currentColor">
          <path d="M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/>
        </svg>
        Retry
      </button>
    </div>
  `;
}

function getWidgetStyles(): string {
  return `
    :host {
      all: initial;
    }

    .widget {
      position: fixed;
      bottom: 20px;
      right: 20px;
      z-index: 2147483647;
      background: #1a1a2e;
      color: #ffffff;
      border-radius: 12px;
      padding: 16px;
      box-shadow: 0 4px 24px rgba(0, 0, 0, 0.4);
      width: 240px;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      font-size: 14px;
      user-select: none;
    }

    .header {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 12px;
      cursor: move;
    }

    .status-icon {
      width: 24px;
      height: 24px;
      color: #6366f1;
    }

    .status-icon svg {
      width: 100%;
      height: 100%;
    }

    .title {
      flex: 1;
      font-weight: 600;
      font-size: 15px;
    }

    .close-btn {
      background: none;
      border: none;
      color: #6b7280;
      cursor: pointer;
      padding: 4px;
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: 4px;
      transition: background 0.2s, color 0.2s;
    }

    .close-btn:hover {
      background: #2d2d44;
      color: #ffffff;
    }

    .close-btn svg {
      width: 18px;
      height: 18px;
    }

    .visualizer {
      display: none;
      align-items: flex-end;
      justify-content: center;
      gap: 3px;
      height: 28px;
      margin-bottom: 12px;
      padding: 0 8px;
    }

    .bar {
      width: 4px;
      height: 4px;
      background: #6366f1;
      border-radius: 2px;
      transition: height 0.1s ease;
    }

    .status-text {
      color: #9ca3af;
      text-align: center;
      margin-bottom: 12px;
      font-size: 13px;
    }

    .error-message {
      display: none;
      color: #f87171;
      text-align: center;
      margin-bottom: 12px;
      font-size: 12px;
      padding: 8px;
      background: rgba(248, 113, 113, 0.1);
      border-radius: 6px;
    }

    .controls {
      display: flex;
      gap: 8px;
    }

    .stop-btn,
    .retry-btn {
      flex: 1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      background: #2d2d44;
      border: none;
      color: #ffffff;
      padding: 10px 16px;
      border-radius: 8px;
      cursor: pointer;
      font-size: 13px;
      font-weight: 500;
      transition: background 0.2s;
    }

    .stop-btn:hover,
    .retry-btn:hover {
      background: #3d3d5c;
    }

    .stop-btn svg,
    .retry-btn svg {
      width: 16px;
      height: 16px;
    }

    /* State-specific styles */
    .state-idle .status-icon { color: #6b7280; }
    .state-connecting .status-icon { color: #f59e0b; }
    .state-listening .status-icon { color: #22c55e; }
    .state-speaking .status-icon { color: #6366f1; }
    .state-error .status-icon { color: #ef4444; }

    .state-listening .bar { background: #22c55e; }
    .state-speaking .bar { background: #6366f1; }

    /* Animations */
    @keyframes spin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }

    @keyframes pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.5; }
    }

    .spin { animation: spin 1s linear infinite; }
    .pulse { animation: pulse 1.5s ease-in-out infinite; }
  `;
}

/**
 * Make the widget draggable by its header
 */
function makeDraggable(widget: HTMLElement): void {
  const header = widget.querySelector('.header') as HTMLElement;
  if (!header) return;

  let isDragging = false;
  let startX = 0;
  let startY = 0;
  let initialRight = 20;
  let initialBottom = 20;

  header.addEventListener('mousedown', (event) => {
    if ((event.target as HTMLElement).closest('.close-btn')) return;

    isDragging = true;
    startX = event.clientX;
    startY = event.clientY;

    const rect = widget.getBoundingClientRect();
    initialRight = window.innerWidth - rect.right;
    initialBottom = window.innerHeight - rect.bottom;

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  });

  function onMouseMove(event: MouseEvent): void {
    if (!isDragging) return;

    const deltaX = event.clientX - startX;
    const deltaY = event.clientY - startY;

    const newRight = Math.max(0, Math.min(window.innerWidth - widget.offsetWidth, initialRight - deltaX));
    const newBottom = Math.max(0, Math.min(window.innerHeight - widget.offsetHeight, initialBottom - deltaY));

    widget.style.right = `${newRight}px`;
    widget.style.bottom = `${newBottom}px`;
  }

  function onMouseUp(): void {
    isDragging = false;
    document.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('mouseup', onMouseUp);
  }
}
