# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

WebTalk AI is a Chrome Extension (Manifest V3) that enables voice conversations about any webpage using the Gemini Live API. The extension uses native audio streaming with Gemini 2.0 Flash for real-time voice interaction.

## Build Commands

```bash
# Development (watch mode - auto-rebuild on changes)
npm run dev

# Production build
npm run build

# Type checking
npx tsc --noEmit
```

Build output goes to `dist/` directory.

## Loading Extension in Chrome

1. Run `npm run build` (or `npm run dev` for watch mode)
2. Open `chrome://extensions`
3. Enable "Developer mode"
4. Click "Load unpacked"
5. Select the `dist/` folder

## Architecture Overview

### Message Flow Architecture

The extension uses a **hub-and-spoke** message passing architecture with the service worker as the central hub:

```
Content Script (content-script.ts)
    ↕ chrome.runtime.sendMessage
Service Worker (service-worker.ts) ← Central Hub
    ↕ chrome.runtime.sendMessage
Offscreen Document (offscreen.ts)
```

- **Service Worker**: Orchestrates all communication, manages session state, triggers UI updates
- **Content Script**: DOM access for content extraction, widget injection (Shadow DOM), permission iframe injection
- **Offscreen Document**: Audio I/O (microphone capture, playback), Gemini WebSocket connection

### Key Components

#### 1. Background Service Worker (`src/background/service-worker.ts`)
Central message hub that coordinates between all components:
- Handles extension icon clicks and keyboard shortcuts (`Cmd+Shift+W`)
- Manages session lifecycle (start/stop)
- Injects content script dynamically when needed
- Creates and manages offscreen document
- Proxies messages between content script and offscreen document
- Updates widget state via injected functions

**State Management**: Maintains `activeTabId`, `isSessionActive`, `offscreenDocumentCreated`

#### 2. Content Script (`src/content/content-script.ts`)
Runs in the webpage context for DOM access:
- **Content Extraction**: Uses Readability.js for articles, custom YouTube transcript extractor
- **Image Processing**: Extracts images from content, converts to base64 (max 768x768), limits to 5 images
- **Metadata Extraction**: Open Graph, Schema.org JSON-LD, meta tags
- **Permission Handling**: Injects hidden iframe to request microphone permission (shows "WebTalk AI wants to use microphone")
- **Debug Modal**: Shows extraction preview with full content and metadata

**Content Extraction Priority**: YouTube transcript → Readability.js → Fallback (simple text extraction)

**Important**: Widget injection happens via `chrome.scripting.executeScript` from service worker, not directly from content script. Widget uses Shadow DOM for style isolation.

#### 3. Offscreen Document (`src/offscreen/offscreen.ts`)
Background document for audio and WebSocket (service workers can't access WebSocket or MediaStream):
- **Microphone Capture**: 16kHz PCM mono, converted to 16-bit PCM for Gemini
- **Audio Playback**: 24kHz PCM from Gemini, buffered playback with precise scheduling
- **Gemini Connection**: Uses `@google/genai` SDK for Live API WebSocket
- **Buffering Strategy**: Waits for 3 chunks (~170ms) before starting playback for smooth audio

**Audio Flow**: Microphone → ScriptProcessorNode → PCM16 → Gemini WebSocket → PCM24 → AudioContext playback

#### 4. Gemini Client (`src/lib/gemini-client.ts`)
Wrapper around `@google/genai` SDK:
- Connects to Gemini Live API via WebSocket
- Sends 16kHz PCM audio and images (JPEG base64)
- Receives 24kHz PCM audio and text transcripts
- Handles interruptions (user starts speaking while AI is talking)
- Voice selection (default: Aoede)
- Model selection (default: gemini-2.5-flash-native-audio-preview-12-2025)

**System Prompt**: Includes page title, content, and image info. Instructs AI to answer questions about page content conversationally.

#### 5. Settings Popup (`src/settings/settings.ts`)
Simple HTML popup for:
- API key configuration (stored in `chrome.storage.local`)
- Voice selection (Aoede, Charon, Fenrir, Kore, Puck)
- Model selection (gemini-2.5-flash-native-audio-preview-12-2025, gemini-2.0-flash-exp)
- Image extraction toggle (default: enabled)
- "Start Conversation" button triggers session

## Important Implementation Details

### Microphone Permission Flow
1. Service worker sends `REQUEST_MICROPHONE_PERMISSION` to content script
2. Content script injects hidden iframe (`src/permissions/request-permissions.html`)
3. Iframe requests `navigator.mediaDevices.getUserMedia()` (shows Chrome prompt with extension name)
4. Iframe posts result back to content script via `window.postMessage`
5. Content script resolves promise and sends response to service worker

**Why iframe?** Service workers can't request permissions. Offscreen documents don't show proper extension name in permission prompt. Content script + iframe shows "WebTalk AI wants to use your microphone" correctly.

### Widget Injection Pattern
Widget is injected via `chrome.scripting.executeScript` with a function that:
1. Creates container div: `<div id="webtalk-widget-container">`
2. Attaches Shadow DOM for style isolation
3. Injects styles and HTML into shadow root
4. Sets up event listeners for close/stop buttons
5. Returns nothing (side effect only)

Updates happen via similar `executeScript` calls that find the container and update its shadow DOM.

### YouTube Transcript Extraction
Custom DOM-based approach (`src/lib/youtube-transcript.ts`):
1. Checks for transcript button in YouTube UI
2. Clicks "Show transcript" button to open panel
3. Waits for transcript items to appear in DOM
4. Scrapes all transcript segments with timestamps
5. Concatenates into continuous text
6. Closes transcript panel

**Fallback**: If no transcript available, uses Readability.js on YouTube page (usually fails - returns empty).

### Image Extraction and Processing
1. Extract images from article content (Readability) or page (fallback)
2. Filter: Skip tiny images (<50px), tracking pixels, logos, icons
3. Limit to 20 candidates
4. Convert to base64 JPEG: Resize to max 768x768, 0.85 quality
5. Limit to 5 images total for LLM context
6. Send as `{ base64: string, alt?: string }[]` to Gemini

**CORS**: Images use `crossOrigin="anonymous"`. If CORS fails, image is skipped.

### Content Processing
- **NO TRUNCATION**: All extracted content is sent to Gemini (no token limits enforced)
- Token estimation is for display only (3.5 chars per token)
- Whitespace cleaning: Multiple newlines → `\n\n`, trim lines
- Language detection: HTML lang attribute → meta tag → Schema.org → default 'en'

### Audio Buffering Strategy
Offscreen document uses precise audio scheduling to avoid gaps:
1. Accumulate PCM chunks in `Float32Array` buffer
2. Wait for 3 chunks AND 4000 samples (~170ms) before starting
3. Schedule 100ms chunks to Web Audio API with precise timing
4. Track `nextScheduledTime` to ensure gapless playback
5. Clear buffer on interruption (user speaks)

**Visualizer**: RMS audio level calculated and sent to widget (green for input, orange for output)

## Development Tips

### Type Checking
Project uses strict TypeScript (`strict: true`, `noUnusedLocals`, `noUnusedParameters`). Always run `npx tsc --noEmit` before committing.

### Chrome Extension APIs
- `chrome.runtime.sendMessage()` for cross-context messaging
- `chrome.scripting.executeScript()` for injecting code into pages
- `chrome.storage.local` for persistent settings
- `chrome.offscreen.createDocument()` for background audio context
- `chrome.tabs.query()` / `chrome.tabs.sendMessage()` for tab communication

### Debugging
- Service Worker: `chrome://extensions` → "Inspect views: service worker"
- Content Script: Right-click page → Inspect → Console (filter by content-script.ts)
- Offscreen Document: `chrome://extensions` → "Inspect views: offscreen.html"
- Message Flow: All components log messages with `[ServiceWorker]`, `[Offscreen]`, `[WebTalk]` prefixes

### Testing Content Extraction
Send message from service worker or content script:
```javascript
chrome.runtime.sendMessage({ type: 'SHOW_DEBUG_MODAL' });
```
Opens full-screen modal showing extracted content, images, metadata, warnings.

## Dependencies

- `@google/genai` - Official Gemini Live API SDK (WebSocket client)
- `@mozilla/readability` - Article extraction library (used by Firefox Reader Mode)
- `@anthropic-ai/tokenizer` - Token counting for Anthropic models (currently unused)
- `@crxjs/vite-plugin` - Vite plugin for Chrome Extension HMR and bundling
- `vite` - Build tool and dev server

## Common Issues

### "Content script not responding"
Content script might not be injected yet. Service worker calls `ensureContentScriptInjected()` which tries to ping the content script first, then injects if needed.

### "Microphone permission denied"
Permission is tied to the extension origin. If user denies, they must go to Chrome settings → Privacy → Microphone to reset.

### "Session limit: 15 minutes"
Gemini Live API has 15-minute session timeout. Extension should auto-reconnect (TODO).

### Offscreen document errors
Offscreen document can only be created once. Service worker checks `chrome.runtime.getContexts()` before creating. If already exists, reuses it.

## Files Not to Modify

- `manifest.json` - Critical Chrome Extension configuration
- `vite.config.ts` - Build configuration (works correctly with @crxjs/vite-plugin)
- `node_modules/` - Dependencies
- `dist/` - Build output (regenerated on each build)
