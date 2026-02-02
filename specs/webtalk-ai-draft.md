# WebTalk AI Chrome Extension - Spezifikation v2

## 1. Projekt-Überblick

**WebTalk AI** ist eine Chrome Extension, die Sprachkonversationen über den Inhalt des aktuell aktiven Browser-Tabs ermöglicht ("Talk to your Tab").

**Kernfeatures:**
- Native Audio-Konversation mit Gemini Live API (keine Speech-to-Text → LLM → TTS Pipeline)
- Direkter DOM-Zugriff (funktioniert auch hinter Logins: Jira, Gmail, Intranet)
- Minimales UI: Floating Widget statt Side Panel
- Aktivierung per Keyboard Shortcut oder Icon-Klick

---

## 2. Technische Architektur

### Stack
| Komponente | Technologie |
|------------|-------------|
| Manifest | V3 |
| Build | Vite |
| UI | Vanilla JS/CSS (kein Framework für MVP) |
| KI-Modell | `gemini-2.5-flash-native-audio-preview-12-2025` |
| Content Extraction | Mozilla Readability.js |

### Architektur-Diagramm

```
┌─────────────────────────────────────────────────────────────────┐
│                         Chrome Browser                           │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│  ┌──────────────┐    ┌─────────────────┐    ┌────────────────┐ │
│  │ Floating     │◄──►│ Service Worker  │◄──►│ Content Script │ │
│  │ Widget       │    │ (Message Hub)   │    │ (DOM + Reader) │ │
│  │ (Injected)   │    └────────┬────────┘    └────────────────┘ │
│  └──────────────┘             │                                 │
│                               │                                 │
│                      ┌────────┴────────┐                       │
│                      │ Offscreen Doc   │                       │
│                      │ (Mikrofon +     │                       │
│                      │  Audio Output)  │                       │
│                      └────────┬────────┘                       │
│                               │                                 │
└───────────────────────────────┼─────────────────────────────────┘
                                │
                                ▼ WebSocket
                       ┌────────────────┐
                       │ Gemini Live    │
                       │ API            │
                       └────────────────┘
```

### Warum Offscreen Document?

Chrome Side Panels und Content Scripts können nicht direkt auf das Mikrofon zugreifen. Das Offscreen Document ist ein unsichtbares HTML-Dokument, das:
- Mikrofon-Zugriff hat
- Audio-Output abspielen kann
- Im Hintergrund läuft

---

## 3. User Flow

### Erstmalige Einrichtung
1. User installiert Extension
2. User klickt auf Extension-Icon → Settings öffnen sich
3. User gibt seinen Gemini API-Key ein (BYOK-Modell)
4. Key wird in `chrome.storage.local` gespeichert

### Normale Nutzung
1. User navigiert zu einer Webseite (Artikel, PDF, E-Mail)
2. User aktiviert WebTalk:
   - **Option A:** Klick auf Extension-Icon in Toolbar
   - **Option B:** Keyboard Shortcut (`Cmd+Shift+W` / `Ctrl+Shift+W`)
3. Content Script extrahiert Seiteninhalt (Readability.js)
4. Floating Widget erscheint (unten rechts)
5. Gemini-Session startet automatisch mit Seiteninhalt als Kontext
6. User spricht → Gemini antwortet mit Audio
7. User beendet mit Stop-Button oder erneutem Shortcut

---

## 4. UI Design: Floating Widget

```
┌─────────────────────────────────────────────────────────────────┐
│                                                                  │
│                        Webpage Content                           │
│                                                                  │
│                                                                  │
│                                                                  │
│                                         ┌─────────────────────┐ │
│                                         │  🎤 WebTalk         │ │
│                                         │  ═══════════════    │ │
│                                         │  "How can I help?"  │ │
│                                         │                     │ │
│                                         │  [⏹ Stop] [📄 Export]│ │
│                                         └─────────────────────┘ │
│                                                                  │
└─────────────────────────────────────────────────────────────────┘
```

### Widget-Zustände

| Zustand | Anzeige |
|---------|---------|
| Idle | Mikrofon-Icon, "Click to start" |
| Listening | Pulsierender Ring, "Listening..." |
| Processing | Spinner, "Thinking..." |
| Speaking | Audio-Visualizer, Transkript-Snippet |
| Error | Rotes Icon, Fehlermeldung |

### Widget-Features (MVP)
- [x] Status-Anzeige (Listening/Speaking/Error)
- [x] Stop-Button
- [x] Minimieren/Schließen
- [ ] Export Transcript (Phase 2)
- [ ] Drag & Drop Position (Phase 2)

---

## 5. API Key Management (BYOK)

### Sicherheitskonzept

```
┌─────────────────┐     ┌──────────────────┐     ┌─────────────┐
│ User gibt Key   │ ──► │ chrome.storage   │ ──► │ Gemini API  │
│ einmalig ein    │     │ .local (lokal)   │     │ (WebSocket) │
└─────────────────┘     └──────────────────┘     └─────────────┘
```

**Warum `chrome.storage.local` sicher genug ist:**
- Nur diese Extension kann darauf zugreifen (Same-Origin Policy)
- Websites können nicht darauf zugreifen
- Andere Extensions können nicht darauf zugreifen
- OS-Level Verschlüsselung auf der Festplatte

**Settings UI:**
```
┌────────────────────────────────────────┐
│ WebTalk Settings                       │
├────────────────────────────────────────┤
│                                        │
│ Gemini API Key:                        │
│ ┌────────────────────────────────────┐ │
│ │ ••••••••••••••••••••              │ │
│ └────────────────────────────────────┘ │
│ [👁 Show] [Save]                       │
│                                        │
│ Get your free API key:                 │
│ → https://aistudio.google.com/apikey   │
│                                        │
└────────────────────────────────────────┘
```

---

## 6. Content Extraction

### Strategie: Mozilla Readability.js

**Warum Readability.js:**
- 0.970 Median Accuracy (beste verfügbare Library)
- Powers Firefox Reader Mode seit 10+ Jahren
- Filtert automatisch Werbung, Menüs, Footer
- Extrahiert Titel, Autor, Excerpt

### Fallback-Kette
```
1. Readability.js (primär)
   ↓ falls fehlgeschlagen
2. document.body.innerText (Fallback)
   ↓ falls leer
3. Fehlermeldung an User
```

### Token-Limit Handling

Gemini hat ein Context Window von 128k Tokens. Für sehr lange Seiten:

| Seitenlänge | Strategie |
|-------------|-----------|
| < 10.000 Zeichen | Komplett senden |
| 10.000 - 50.000 | Ersten Teil + Hinweis |
| > 50.000 | Zusammenfassung + User-Warnung |

---

## 7. Gemini Live API Integration

### Session-Konfiguration

```javascript
const sessionConfig = {
  model: 'gemini-2.5-flash-native-audio-preview-12-2025',
  generationConfig: {
    responseModalities: ['AUDIO'],
    speechConfig: {
      voiceConfig: {
        prebuiltVoiceConfig: {
          voiceName: 'Aoede'  // Oder andere der 30 HD Voices
        }
      }
    }
  },
  systemInstruction: `Du bist ein hilfreicher Assistent, der Fragen
    über den folgenden Webseiteninhalt beantwortet.
    Antworte prägnant und freundlich.

    === SEITENINHALT ===
    Titel: ${pageTitle}

    ${pageContent}
    === ENDE SEITENINHALT ===`
};
```

### Audio-Formate

| Richtung | Format | Sample Rate |
|----------|--------|-------------|
| Input (Mikrofon) | 16-bit PCM, mono | 16 kHz |
| Output (Speaker) | PCM Stream | 24 kHz |

### Session Limits

| Limit | Wert |
|-------|------|
| Max. Session-Dauer | 15 Minuten |
| Context Window | 128k Tokens |
| Free Tier RPM | 5-15 Requests/Minute |

**Hinweis:** Nach 15 Minuten muss die Session erneuert werden (automatisch im Hintergrund).

---

## 8. Benötigte Permissions

### manifest.json

```json
{
  "manifest_version": 3,
  "name": "WebTalk AI",
  "version": "1.0.0",
  "description": "Talk to any webpage with AI",

  "permissions": [
    "activeTab",
    "scripting",
    "storage",
    "offscreen"
  ],

  "action": {
    "default_icon": "icons/icon-48.png",
    "default_title": "Start WebTalk"
  },

  "commands": {
    "toggle-webtalk": {
      "suggested_key": {
        "default": "Ctrl+Shift+W",
        "mac": "Command+Shift+W"
      },
      "description": "WebTalk aktivieren/deaktivieren"
    }
  },

  "background": {
    "service_worker": "background.js",
    "type": "module"
  },

  "content_scripts": [{
    "matches": ["<all_urls>"],
    "js": ["content.js"],
    "run_at": "document_idle"
  }]
}
```

### Permission-Erklärungen

| Permission | Warum |
|------------|-------|
| `activeTab` | Zugriff auf aktuellen Tab (nur bei Aktivierung) |
| `scripting` | Content Script injizieren |
| `storage` | API-Key speichern |
| `offscreen` | Mikrofon-Zugriff |

---

## 9. MVP Scope

### Phase 1: MVP (Ziel: Funktioniert)

**Enthalten:**
- [x] API-Key Eingabe und Speicherung
- [x] Content Extraction mit Readability.js
- [x] Floating Widget (minimal)
- [x] Gemini Live Audio-Konversation
- [x] Start/Stop Kontrolle
- [x] Keyboard Shortcut Aktivierung
- [x] Basis Error Handling

**Nicht enthalten (Phase 2+):**
- [ ] Transcript Export
- [ ] Conversation History
- [ ] Multiple Voices Selection
- [ ] Drag & Drop Widget Position
- [ ] Custom System Prompts
- [ ] Screenshot/Image Analysis
- [ ] Multi-Language UI

### Geschätzter Aufwand MVP

| Komponente | Aufwand |
|------------|---------|
| Projekt-Setup (Vite, Manifest) | 2h |
| Settings UI (API Key) | 2h |
| Content Extraction | 3h |
| Offscreen Document + Audio | 4h |
| Floating Widget | 3h |
| Gemini Integration | 4h |
| Testing & Bugfixing | 4h |
| **Gesamt** | **~22h** |

---

## 10. Projektstruktur

```
webtalk-chrome-ext/
├── manifest.json
├── package.json
├── vite.config.ts
├── src/
│   ├── background/
│   │   └── service-worker.ts      # Message Hub, Commands
│   ├── content/
│   │   ├── content.ts             # DOM Extraction
│   │   ├── widget.ts              # Floating Widget Injection
│   │   └── widget.css
│   ├── offscreen/
│   │   ├── offscreen.html
│   │   └── offscreen.ts           # Audio I/O, Gemini WebSocket
│   ├── settings/
│   │   ├── settings.html
│   │   └── settings.ts            # API Key Management
│   └── lib/
│       ├── readability.ts         # Bundled Readability.js
│       └── gemini-client.ts       # Gemini Live API Wrapper
├── public/
│   └── icons/
└── dist/                          # Build Output
```

---

## 11. Abgrenzung zur Web-App

| Feature | Web-App | Chrome Extension |
|---------|---------|------------------|
| **Datenquelle** | URL fetchen (Proxy nötig) | Direkter DOM-Zugriff |
| **Login-Seiten** | Nicht möglich | ✅ Funktioniert |
| **Setup** | URL eingeben | Ein Klick/Shortcut |
| **Latenz** | Höher (Fetch + Process) | Niedriger (DOM direkt) |

---

## 12. Bekannte Limitationen

| Limitation | Workaround |
|------------|------------|
| Session max. 15 Min | Auto-Renewal im Hintergrund |
| Free Tier Rate Limits | Paid Tier für Heavy Use |
| Kein Mikrofon in Content Scripts | Offscreen Document |
| Cross-Origin iframes | Nur Metadaten extrahieren |
| PDFs im Browser | Titel + Link als Kontext |

---

## 13. Nächste Schritte

1. **Projekt initialisieren** - Vite + TypeScript + Manifest V3
2. **Settings UI** - API Key Eingabe
3. **Content Extraction** - Readability.js integrieren
4. **Offscreen Document** - Audio Setup
5. **Floating Widget** - Injection + Styling
6. **Gemini Integration** - WebSocket + Audio Streaming
7. **Testing** - Auf verschiedenen Websites testen
