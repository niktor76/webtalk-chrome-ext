# WebTalk AI Chrome Extension

Voice conversations about any webpage using Gemini Live API.

## Features

- **Voice Conversation**: Talk to AI about webpage content using natural speech
- **Real-time Audio**: Native audio streaming via Gemini 2.5 Flash
- **Smart Content Extraction**:
  - Articles via Mozilla Readability.js
  - YouTube transcripts (auto-detected)
  - Image extraction for visual context
- **Works Behind Logins**: Direct DOM access (Jira, Gmail, Intranet pages)
- **Customizable**: Voice selection (5 voices), model selection
- **Keyboard Shortcut**: `Cmd+Shift+W` (Mac) / `Ctrl+Shift+W` (Windows/Linux)

## Installation

### Development

```bash
# Install dependencies
npm install

# Build extension
npm run build

# Watch mode (auto-rebuild)
npm run dev
```

### Load in Chrome

1. Open `chrome://extensions`
2. Enable "Developer mode"
3. Click "Load unpacked"
4. Select the `dist/` folder

## Setup

1. Click the extension icon
2. Enter your Gemini API key ([get one here](https://aistudio.google.com/apikey))
3. Select voice preference (optional)
4. Click "Start Conversation"

## Usage

1. Navigate to any webpage (articles, YouTube videos, documentation)
2. Click extension icon or press `Cmd+Shift+W`
3. Speak your question about the page
4. AI responds with voice

### YouTube Support

On YouTube video pages, WebTalk automatically extracts the transcript for context-aware conversations about video content.

### Debug Mode

Send `SHOW_DEBUG_MODAL` message to see extracted content preview:
```javascript
chrome.runtime.sendMessage({ type: 'SHOW_DEBUG_MODAL' });
```

## Architecture

```
├── src/
│   ├── background/          # Service worker (message hub)
│   ├── content/             # Content script (extraction + widget)
│   ├── offscreen/           # Audio I/O + Gemini WebSocket
│   ├── settings/            # API key + voice configuration
│   ├── permissions/         # Microphone permission iframe
│   └── lib/
│       ├── gemini-client.ts    # Gemini Live API wrapper
│       ├── youtube-transcript.ts # YouTube DOM scraper
│       ├── audio-utils.ts      # PCM conversion + buffering
│       └── html-utils.ts       # XSS-safe HTML escaping
├── tests/
│   ├── unit/                # Unit tests (84 tests)
│   ├── integration/         # Chrome API mocking tests
│   └── mocks/               # Chrome extension API mocks
├── manifest.json            # Chrome Extension Manifest V3
├── vite.config.ts           # Build configuration
└── vitest.config.ts         # Test configuration
```

## Technical Details

| Component | Technology |
|-----------|------------|
| Manifest | V3 |
| Build | Vite + @crxjs/vite-plugin |
| Content Extraction | @mozilla/readability |
| Audio Input | 16kHz PCM mono |
| Audio Output | 24kHz PCM (buffered playback) |
| Model | gemini-2.5-flash-native-audio-preview |
| Testing | Vitest + jsdom |

### Audio Buffering

Uses chunk-based buffering with `requestAnimationFrame` scheduling for gapless playback:
- Accumulates ~170ms (4000 samples) before starting
- Schedules 100ms chunks with lookahead window
- Handles interruptions (user speaking) gracefully

### Content Extraction Priority

1. **YouTube**: DOM-based transcript extraction
2. **Readability.js**: Article content parsing
3. **Fallback**: Simple text extraction with noise removal

## Development

```bash
# Type check
npx tsc --noEmit

# Run tests
npm test

# Run tests in watch mode
npm run test:watch

# Run tests with coverage
npm run test:coverage

# Build production
npm run build
```

### Test Coverage

- `html-utils.ts`: 100% (XSS prevention)
- `audio-utils.ts`: 100% (PCM conversion, buffer management)
- Integration tests for Chrome API messaging patterns

## Configuration Options

| Setting | Default | Description |
|---------|---------|-------------|
| Voice | Aoede | AI voice (Aoede, Charon, Fenrir, Kore, Puck) |
| Model | gemini-2.5-flash-native-audio-preview | Gemini model |
| Include Images | true | Send page images for visual context |

## Known Limitations

- Session limit: 15 minutes (Gemini API constraint)
- Microphone permission required per-origin
- Some SPAs may need page refresh for extraction
- YouTube transcripts require captions to be available

## Security

- All user input is XSS-escaped before rendering
- No data stored beyond API key (local storage)
- Content script runs in isolated context

## License

MIT
