# WebTalk AI Chrome Extension

Voice conversations about any webpage using Gemini Live API.

## Features

- **Voice Conversation**: Talk to AI about webpage content using natural speech
- **Real-time Audio**: Native audio streaming via Gemini 2.0 Flash
- **Content Extraction**: Automatic extraction using Mozilla Readability.js
- **Works Behind Logins**: Direct DOM access (Jira, Gmail, Intranet pages)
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
3. Click "Start Conversation"

## Usage

1. Navigate to any webpage
2. Click extension icon or press `Cmd+Shift+W`
3. Speak your question about the page
4. AI responds with voice

## Architecture

```
├── src/
│   ├── background/          # Service worker (message hub)
│   ├── content/             # Content script (extraction + widget)
│   ├── offscreen/           # Audio I/O + Gemini WebSocket
│   ├── settings/            # API key configuration
│   └── lib/                 # Gemini Live API client
├── manifest.json            # Chrome Extension Manifest V3
└── vite.config.ts           # Build configuration
```

## Technical Details

- **Manifest**: V3
- **Build**: Vite + @crxjs/vite-plugin
- **Content Extraction**: @mozilla/readability
- **Audio**: 16kHz PCM (input), 24kHz PCM (output)
- **Model**: gemini-2.0-flash-exp with native audio

## Known Limitations

- Session limit: 15 minutes (auto-reconnects)
- Microphone permission required
- Some SPAs may need page refresh for extraction

## Development

```bash
# Type check
npx tsc --noEmit

# Build production
npm run build
```

## License

MIT
