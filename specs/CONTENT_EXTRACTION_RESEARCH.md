# Chrome Extension Content Extraction Research

Comprehensive guide for robust content extraction strategies for the WebTalk AI Chrome Extension.

---

## 1. Overview

Content extraction in Chrome extensions aims to isolate main readable content (like browser Reader Mode), filtering out navigation, ads, sidebars, and other distractions. For WebTalk, this extracted text becomes the system instruction/context for Gemini conversations.

---

## 2. Readability.js (Mozilla)

### What It Is

Readability.js is Mozilla's standalone content extraction library powering Firefox's Reader Mode. It:
- Analyzes DOM structure to identify the main article content
- Removes noise (ads, navigation, footers)
- Extracts metadata (title, author, excerpt)
- Handles various article layouts
- Scores paragraphs by importance

**NPM Package:** `@mozilla/readability`
**GitHub:** https://github.com/mozilla/readability

### Key Strengths

- Battle-tested in Firefox for years
- Highest median accuracy (0.970) in comparative studies
- Extracts structured metadata
- Lightweight (~40KB uncompressed)
- Well-maintained

### Can It Run in Content Scripts?

**Yes**, but with limitations:

- **Browser Context:** Works directly with `document`
- **Content Script Limitation:** Content scripts run in an isolated world
- **Solution:** Bundle Readability.js locally with your extension (CSP requires all code bundled)

### Basic Implementation (Content Script)

```javascript
// content-script.js
// Must bundle @mozilla/readability locally due to Manifest V3 CSP restrictions

import { Readability } from '@mozilla/readability';

// Extract article content
function extractContent() {
  try {
    // Create a shallow clone to avoid issues with reading the original doc
    const clonedDoc = document.cloneNode(true);
    const reader = new Readability(clonedDoc);
    const article = reader.parse();

    return {
      success: true,
      title: article.title || document.title,
      content: article.content,
      textContent: article.textContent,
      excerpt: article.excerpt,
      author: article.byline,
      siteName: article.siteName,
      lang: article.lang,
      length: article.length,
      source: 'readability'
    };
  } catch (error) {
    console.error('Readability extraction failed:', error);
    return {
      success: false,
      error: error.message,
      source: 'readability'
    };
  }
}

// Send to background service worker
chrome.runtime.sendMessage({
  action: 'contentExtracted',
  data: extractContent()
});
```

### Bundling for Manifest V3

Since Manifest V3 prohibits remote CDN resources, you must:

```bash
# Install locally
npm install @mozilla/readability

# Then import in your content script
# Bundler (Vite/Webpack) automatically includes it in the bundle
```

In `vite.config.js`:
```javascript
{
  build: {
    rollupOptions: {
      input: {
        content: 'src/content-script.ts'
      }
    }
  }
}
```

---

## 3. Alternative Libraries Comparison

### @extractus/article-extractor

**Package:** `@extractus/article-extractor`

Pros:
- Dedicated article extraction
- Fast performance
- Minimal dependencies
- Returns clean metadata

Cons:
- Smaller ecosystem
- Less mature than Readability
- Limited language support

**Basic Usage:**
```javascript
import { extract } from '@extractus/article-extractor';

const article = await extract(document.documentElement.outerHTML, {
  onlyContent: false
});
// Returns: { title, description, image, author, publishedDate, content, source, links }
```

### unfluff

**Package:** `unfluff`

Pros:
- Fast and lightweight
- Extracts multiple content types (videos, keywords, tags)
- Good for quick content detection

Cons:
- Based on older python-goose algorithm
- Limited language support (English-centric)
- Less accurate than Readability on complex layouts

**Basic Usage:**
```javascript
import { extract } from 'unfluff';

const data = extract(html, { url: pageUrl });
// Returns: { title, softTitle, text, articleBody, tags, image, links, videos }
```

### node-readability

**Package:** `node-readability` (for Node.js, less relevant for content scripts)

Wrapper around Readability.js for Node.js environments using jsdom. Not suitable for browser content scripts.

### Recommendation for WebTalk

**Use Readability.js** because:
1. Highest accuracy (0.970 median score)
2. Mozilla-backed and maintained
3. Handles diverse article types well
4. Good metadata extraction
5. Works well with Gemini context requirements

**Fallback Strategy:**
- Primary: Readability.js
- Secondary: Simple `document.body.innerText` + metadata extraction
- No remote APIs needed (privacy + performance)

---

## 4. Edge Cases & Solutions

### 4.1 Single Page Applications (React, Vue, Angular)

**Challenge:** Content may be dynamically rendered after page load. Readability.js analyzes the current DOM state.

**Solutions:**

```javascript
// Strategy 1: Delay extraction until content is loaded
async function extractWithDelay() {
  // Wait for initial render + lazy loading
  await new Promise(resolve => setTimeout(resolve, 3000));

  // Then extract
  const reader = new Readability(document);
  return reader.parse();
}

// Strategy 2: Monitor DOM changes (MutationObserver)
function extractWhenReady() {
  return new Promise((resolve) => {
    let timeout;

    const observer = new MutationObserver(() => {
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        observer.disconnect();
        const reader = new Readability(document);
        resolve(reader.parse());
      }, 1000); // Wait 1s after last mutation
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: false
    });

    // Fallback timeout
    setTimeout(() => {
      observer.disconnect();
      resolve(new Readability(document).parse());
    }, 10000);
  });
}

// Strategy 3: Look for common SPA indicators
function isSPALoading() {
  return (
    document.querySelector('[data-react-root]') ||
    document.querySelector('#__next') ||
    document.querySelector('#__nuxt') ||
    document.querySelector('[role="progressbar"]')
  );
}
```

**Note:** Readability.js requires a fully-rendered DOM. For heavily client-side apps, content may not be extractable without waiting for full rendering.

### 4.2 Shadow DOM and Web Components

**Challenge:** Content hidden in Shadow DOM is not accessible to normal DOM traversal.

**Solutions:**

```javascript
// Chrome extension API can access shadow DOM
function extractWithShadowDOM() {
  const article = extractFromDOM(document);

  // Also check for shadow DOM content
  const shadowElements = document.querySelectorAll('[data-shadow-host]');
  let shadowContent = '';

  shadowElements.forEach(host => {
    if (host.shadowRoot) {
      shadowContent += host.shadowRoot.textContent + '\n';
    }
  });

  if (shadowContent && !article.textContent) {
    article.textContent += '\n' + shadowContent;
  }

  return article;
}

// Alternative: Use chrome.dom API (Manifest V3)
// chrome.dom.openOrClosedShadowRoot(element) - gets shadow root if accessible
```

**Limitations:** Cross-origin shadow DOM is restricted even for extensions.

### 4.3 iframes (Especially Cross-Origin)

**Challenge:** Manifest V3 restricts cross-origin iframe access for security.

**Solutions:**

```javascript
// Solution 1: Extract same-origin iframes only
function extractFromIframes() {
  let iframeContent = '';

  const iframes = document.querySelectorAll('iframe');
  iframes.forEach(iframe => {
    try {
      // This only works for same-origin iframes
      const iframeDoc = iframe.contentDocument || iframe.contentWindow.document;
      if (iframeDoc) {
        iframeContent += iframeDoc.body.innerText + '\n';
      }
    } catch (e) {
      // Cross-origin iframe - skip
      console.debug('Skipped cross-origin iframe');
    }
  });

  return iframeContent;
}

// Solution 2: For embeds (YouTube, Twitter, etc.)
// Just extract text representation / metadata, not actual content
function extractEmbedMetadata() {
  const embeds = document.querySelectorAll(
    'iframe[src*="youtube"], iframe[src*="twitter"], iframe[src*="instagram"]'
  );

  return Array.from(embeds).map(embed => {
    return {
      type: embed.src,
      title: embed.title || 'Embedded content'
    };
  });
}

// Solution 3: Send message to iframe (postMessage)
// Only useful if content script also injected into iframe
function requestIframeContent(iframe) {
  return new Promise((resolve) => {
    const handler = (event) => {
      if (event.source === iframe.contentWindow) {
        window.removeEventListener('message', handler);
        resolve(event.data);
      }
    };

    window.addEventListener('message', handler);
    iframe.contentWindow.postMessage({ action: 'extractContent' }, '*');

    setTimeout(() => resolve(null), 2000);
  });
}
```

**Recommendation:** For WebTalk, extract same-origin content. For cross-origin iframes, include type/title metadata or skip entirely.

### 4.4 Lazy-Loaded Content

**Challenge:** Images and text below fold are loaded on-demand via Intersection Observer or scroll events.

**Solutions:**

```javascript
// Strategy 1: Scroll through page to trigger lazy loading
async function extractWithScrolling() {
  // Trigger lazy loading
  let scrollHeight = document.documentElement.scrollHeight;
  let scrolls = 0;
  const maxScrolls = 10;

  while (scrolls < maxScrolls) {
    window.scrollBy(0, window.innerHeight);
    await new Promise(resolve => setTimeout(resolve, 500));

    const newHeight = document.documentElement.scrollHeight;
    if (newHeight === scrollHeight) break; // No more content

    scrollHeight = newHeight;
    scrolls++;
  }

  // Reset scroll
  window.scrollTo(0, 0);

  // Now extract
  const reader = new Readability(document);
  return reader.parse();
}

// Strategy 2: Wait for images to load
async function waitForImages(timeout = 5000) {
  const images = document.querySelectorAll('img[src]');
  const promises = Array.from(images).map(img => {
    return new Promise(resolve => {
      if (img.complete) {
        resolve();
      } else {
        img.onload = img.onerror = resolve;
      }
    });
  });

  await Promise.race([
    Promise.all(promises),
    new Promise(resolve => setTimeout(resolve, timeout))
  ]);
}

// Strategy 3: Trigger scroll events manually
function triggerLazyLoading() {
  // Dispatch scroll event to trigger lazy load handlers
  window.dispatchEvent(new Event('scroll'));
  document.dispatchEvent(new Event('scroll'));
}
```

**For WebTalk:** Include text content but skip image extraction (Gemini won't see images from text description anyway).

### 4.5 PDF Viewers in Browser

**Challenge:** PDFs rendered in `<iframe>` (PDF.js, built-in PDF viewer) are not accessible as text.

**Solutions:**

```javascript
// Strategy 1: Detect PDF and extract metadata
function isPDFPage() {
  return (
    document.contentType === 'application/pdf' ||
    document.querySelector('embed[type="application/pdf"]') ||
    document.querySelector('iframe[src*=".pdf"]') ||
    window.location.pathname.endsWith('.pdf')
  );
}

// Strategy 2: Use PDF.js library in background worker
// This requires bundling pdf.js and running in a service worker
// Not practical for content script due to bundling size

// Strategy 3: Provide fallback metadata for PDFs
function extractPDFMetadata() {
  const url = window.location.href;
  const filename = url.split('/').pop().replace('.pdf', '');

  return {
    type: 'pdf',
    title: document.title || filename,
    content: `[PDF Document: ${filename}]\n` +
             `This is a PDF file. Full text extraction requires PDF.js library.\n` +
             `Use external PDF text extractor or download the file.`,
    source: 'pdf-metadata'
  };
}

// Strategy 4: Message to background (if background has pdf.js)
async function extractPDFContent() {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(
      { action: 'extractPDF', url: window.location.href },
      (response) => {
        resolve(response?.content || extractPDFMetadata());
      }
    );
  });
}
```

**Recommendation for WebTalk:**
- Provide title + link to PDF
- Add note: "[PDF content - see original document]"
- For advanced feature: bundle pdf.js and extract text in background worker

---

## 5. Metadata Extraction

### Strategy: Multi-Source Metadata

```javascript
function extractMetadata() {
  const metadata = {
    title: extractTitle(),
    author: extractAuthor(),
    datePublished: extractDate(),
    description: extractDescription(),
    language: extractLanguage(),
    image: extractImage()
  };

  return metadata;
}

// 1. Title Extraction (Priority order)
function extractTitle() {
  // Try Open Graph
  const ogTitle = document.querySelector('meta[property="og:title"]')?.content;
  if (ogTitle) return ogTitle;

  // Try Schema.org
  const schemaTitle = document.querySelector('script[type="application/ld+json"]');
  if (schemaTitle) {
    try {
      const schema = JSON.parse(schemaTitle.textContent);
      if (schema.headline) return schema.headline;
      if (schema.name) return schema.name;
    } catch (e) {}
  }

  // Try standard meta tags
  const metaTitle = document.querySelector('meta[name="title"]')?.content ||
                   document.querySelector('meta[name="og:title"]')?.content;
  if (metaTitle) return metaTitle;

  // Fallback: page title
  return document.title;
}

// 2. Author Extraction
function extractAuthor() {
  // Schema.org Article
  const schemaAuthor = tryParseSchema()?.author?.name;
  if (schemaAuthor) return schemaAuthor;

  // Open Graph
  const ogAuthor = document.querySelector('meta[property="article:author"]')?.content;
  if (ogAuthor) return ogAuthor;

  // Common patterns
  const patterns = [
    'meta[name="author"]',
    'span.author-name',
    'div.by-author',
    'a[rel="author"]',
    '.article-author',
    '[data-author]'
  ];

  for (const pattern of patterns) {
    const elem = document.querySelector(pattern);
    if (elem) return elem.textContent.trim();
  }

  return null;
}

// 3. Date Extraction
function extractDate() {
  // Schema.org datePublished
  const schemaDate = tryParseSchema()?.datePublished;
  if (schemaDate) return new Date(schemaDate);

  // Open Graph article:published_time
  const ogDate = document.querySelector('meta[property="article:published_time"]')?.content;
  if (ogDate) return new Date(ogDate);

  // Common meta patterns
  const metaDate =
    document.querySelector('meta[name="publish_date"]')?.content ||
    document.querySelector('meta[name="publishDate"]')?.content ||
    document.querySelector('meta[name="date"]')?.content;

  if (metaDate) return new Date(metaDate);

  // Look for time element
  const timeElem = document.querySelector('time[datetime]');
  if (timeElem) return new Date(timeElem.getAttribute('datetime'));

  return null;
}

// 4. Description Extraction
function extractDescription() {
  // Open Graph
  const ogDesc = document.querySelector('meta[property="og:description"]')?.content;
  if (ogDesc) return ogDesc;

  // Standard meta description
  const metaDesc = document.querySelector('meta[name="description"]')?.content;
  if (metaDesc) return metaDesc;

  // Schema.org
  const schemaDesc = tryParseSchema()?.description;
  if (schemaDesc) return schemaDesc;

  // Extract from Readability excerpt
  return null; // Will use Readability excerpt as fallback
}

// 5. Language Detection
function extractLanguage() {
  // HTML lang attribute
  const htmlLang = document.documentElement.lang;
  if (htmlLang) return htmlLang;

  // Meta tag
  const metaLang = document.querySelector('meta[name="language"]')?.content;
  if (metaLang) return metaLang;

  // Schema.org inLanguage
  const schemaLang = tryParseSchema()?.inLanguage;
  if (schemaLang) return schemaLang;

  return 'en'; // Default
}

// 6. Image Extraction
function extractImage() {
  // Open Graph image
  const ogImage = document.querySelector('meta[property="og:image"]')?.content;
  if (ogImage) return ogImage;

  // Schema.org image
  const schemaImage = tryParseSchema()?.image;
  if (schemaImage) return schemaImage;

  // First large image in article
  const img = document.querySelector('article img, main img, .article img');
  if (img && img.src) return img.src;

  return null;
}

// Helper: Safe Schema.org parsing
function tryParseSchema() {
  try {
    const scripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (const script of scripts) {
      const data = JSON.parse(script.textContent);
      if (data['@type']?.includes?.('Article') || data.type?.includes?.('Article')) {
        return data;
      }
      // Also check nested @graph
      if (data['@graph']?.some?.(item => item['@type']?.includes?.('Article'))) {
        return data['@graph'].find(item => item['@type']?.includes?.('Article'));
      }
    }
  } catch (e) {}
  return null;
}
```

---

## 6. Content Length & Summarization

### Strategy: Chunk and Summarize

```javascript
// Configuration
const CONTENT_CONFIG = {
  maxTokens: 8000,      // Reasonable limit for Gemini context
  chunkSize: 1000,      // Characters per chunk
  estimateTokenRatio: 4  // Rough estimate: 1 token ≈ 4 characters
};

function estimateTokens(text) {
  return Math.ceil(text.length / CONTENT_CONFIG.estimateTokenRatio);
}

// Strategy 1: Truncate intelligently
function truncateContent(text) {
  const maxChars = CONTENT_CONFIG.maxTokens * CONTENT_CONFIG.estimateTokenRatio;

  if (text.length <= maxChars) {
    return { text, truncated: false };
  }

  // Truncate at sentence boundary
  let truncated = text.substring(0, maxChars);
  const lastPeriod = truncated.lastIndexOf('.');

  if (lastPeriod > maxChars * 0.8) {
    truncated = truncated.substring(0, lastPeriod + 1);
  }

  return {
    text: truncated + '\n\n[Content truncated due to length]',
    truncated: true,
    originalLength: text.length,
    truncatedLength: truncated.length
  };
}

// Strategy 2: Extract key paragraphs
function extractKeyParagraphs(text) {
  const paragraphs = text.split('\n\n');
  const scored = paragraphs
    .map((p, i) => ({
      text: p,
      score: scoreParagraph(p, i, paragraphs.length)
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .sort((a, b) => paragraphs.indexOf(a.text) - paragraphs.indexOf(b.text));

  return scored.map(p => p.text).join('\n\n');
}

function scoreParagraph(text, index, total) {
  let score = 0;

  // Earlier paragraphs (likely intro)
  if (index < total * 0.2) score += 1;

  // Mid paragraphs (usually content)
  if (index > total * 0.2 && index < total * 0.7) score += 2;

  // Length preference (150-500 chars is usually substantive)
  if (text.length > 100 && text.length < 1000) score += 2;

  // Keyword mentions (title words)
  const title = document.title.toLowerCase();
  const titleWords = title.split(/\s+/);
  const paraLower = text.toLowerCase();
  titleWords.forEach(word => {
    if (word.length > 4 && paraLower.includes(word)) score += 1;
  });

  return score;
}

// Strategy 3: Chunk with overlaps for RAG-like use
function chunkContent(text, size = 1000, overlap = 200) {
  const chunks = [];
  let start = 0;

  while (start < text.length) {
    let end = start + size;

    // Extend to next sentence boundary
    while (end < text.length && text[end] !== '.' && text[end] !== '\n') {
      end++;
    }

    chunks.push({
      text: text.substring(start, end + 1),
      startPos: start,
      endPos: end,
      chunkIndex: chunks.length
    });

    start = Math.max(end - overlap, start + 1);
  }

  return chunks;
}

// Main function: Handle oversized content
function prepareContentForGemini(extractedContent) {
  const tokens = estimateTokens(extractedContent);

  if (tokens <= CONTENT_CONFIG.maxTokens) {
    return {
      content: extractedContent,
      tokens,
      strategy: 'full',
      truncated: false
    };
  }

  // Try truncation first
  const truncated = truncateContent(extractedContent);
  const truncatedTokens = estimateTokens(truncated.text);

  if (truncatedTokens <= CONTENT_CONFIG.maxTokens) {
    return {
      content: truncated.text,
      tokens: truncatedTokens,
      strategy: 'truncated',
      truncated: true,
      originalTokens: tokens
    };
  }

  // Fall back to key paragraphs
  const keyParas = extractKeyParagraphs(extractedContent);
  return {
    content: keyParas,
    tokens: estimateTokens(keyParas),
    strategy: 'key-paragraphs',
    truncated: true,
    note: 'Using key paragraphs only due to content length'
  };
}
```

---

## 7. Complete Content Script Example

```javascript
// content-script.ts (or .js)
// Must be bundled locally for Manifest V3

import { Readability } from '@mozilla/readability';

interface ExtractedContent {
  success: boolean;
  source: string;
  title?: string;
  content?: string;
  textContent?: string;
  author?: string;
  datePublished?: string;
  description?: string;
  language?: string;
  image?: string;
  length?: number;
  tokens?: number;
  truncated?: boolean;
  error?: string;
}

function extractWithReadability(): ExtractedContent {
  try {
    const reader = new Readability(document);
    const article = reader.parse();

    if (!article) {
      return fallbackExtraction();
    }

    const metadata = extractMetadata();
    const prepared = prepareContentForGemini(article.textContent || article.content);

    return {
      success: true,
      source: 'readability',
      title: article.title || metadata.title,
      content: prepared.content,
      textContent: article.textContent,
      author: article.byline || metadata.author,
      datePublished: metadata.datePublished?.toISOString(),
      description: article.excerpt || metadata.description,
      language: article.lang || metadata.language,
      image: metadata.image,
      length: article.length,
      tokens: prepared.tokens,
      truncated: prepared.truncated
    };
  } catch (error) {
    console.error('Readability extraction failed:', error);
    return fallbackExtraction();
  }
}

function fallbackExtraction(): ExtractedContent {
  // Simple fallback: extract main text
  const text = document.body.innerText;
  const metadata = extractMetadata();
  const prepared = prepareContentForGemini(text);

  return {
    success: true,
    source: 'fallback',
    title: metadata.title,
    content: prepared.content,
    textContent: text,
    author: metadata.author,
    datePublished: metadata.datePublished?.toISOString(),
    description: metadata.description,
    language: metadata.language,
    image: metadata.image,
    length: text.length,
    tokens: prepared.tokens,
    truncated: prepared.truncated
  };
}

// Listen for requests from side panel
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'extractContent') {
    const result = extractWithReadability();
    sendResponse(result);
  }
});
```

In `manifest.json`:
```json
{
  "manifest_version": 3,
  "name": "WebTalk AI",
  "version": "1.0.0",

  "permissions": ["activeTab", "sidePanel"],
  "host_permissions": ["<all_urls>"],

  "side_panel": {
    "default_path": "src/side-panel/index.html"
  },

  "content_scripts": [
    {
      "matches": ["<all_urls>"],
      "js": ["content-script.js"],
      "run_at": "document_idle"
    }
  ],

  "background": {
    "service_worker": "background.js"
  },

  "content_security_policy": {
    "extension_pages": "script-src 'self'; object-src 'self'"
  }
}
```

---

## 8. Implementation Checklist

### Phase 1: Basic Extraction
- [ ] Bundle @mozilla/readability locally
- [ ] Create content script with Readability.js
- [ ] Test on 10+ diverse websites
- [ ] Add fallback to `document.body.innerText`
- [ ] Handle errors gracefully

### Phase 2: Metadata & Context Length
- [ ] Implement metadata extraction (title, author, date)
- [ ] Add content truncation/chunking
- [ ] Estimate token count
- [ ] Test with long articles (10k+ words)

### Phase 3: Edge Cases
- [ ] Handle SPA content (wait for load)
- [ ] Test on PDF pages
- [ ] Test on mobile-responsive sites
- [ ] Test with shadow DOM content
- [ ] Same-origin iframe extraction

### Phase 4: Polish
- [ ] Add logging/debugging modes
- [ ] Performance optimization
- [ ] Add content quality scoring
- [ ] Implement retry logic
- [ ] Add analytics (which source worked)

---

## 9. Performance Considerations

### Content Script Execution Time

```javascript
// Measure extraction time
function extractWithTiming() {
  const startTime = performance.now();
  const result = extractWithReadability();
  const duration = performance.now() - startTime;

  console.log(`Content extraction took ${duration.toFixed(2)}ms`);
  console.log(`Extracted ${result.length} characters`);

  return { ...result, extractionTime: duration };
}
```

### Limits
- Content scripts should complete in <100ms ideally
- Readability.js typically completes in 50-200ms
- If extraction takes >1s, show "extracting..." UI in side panel

### Memory Usage
- Content script injected per-tab: ~2-5MB per script
- Readability.js: ~40KB minified
- Total overhead: minimal

---

## 10. Security Considerations

### Input Sanitization

When passing extracted content to Gemini, you don't need to sanitize HTML since you're using textContent. However, if displaying content in the side panel:

```javascript
// Safe DOM manipulation
function displayContent(article) {
  const div = document.createElement('div');
  div.textContent = article.textContent; // Safe: prevents script injection
  return div;
}

// Avoid this:
// div.innerHTML = article.content; // Unsafe: could contain malicious HTML
```

### Content Privacy

- Content is extracted locally in content script
- Never sent to Google Readability API (it doesn't exist)
- Only sent to Gemini API (encrypted HTTPS)
- Users control what Gemini sees via systemInstruction

---

## 11. Testing Strategy

```javascript
// Test pages by category
const testPages = [
  // News articles
  'https://example-news.com/article',

  // Blog posts
  'https://example-blog.com/post',

  // Academic papers (PDF)
  'https://example.com/paper.pdf',

  // SPA (React/Vue)
  'https://example-spa.com/article',

  // Mobile site
  'https://m.example.com/news',

  // Heavy ads / paywall
  'https://example-paywall.com/article',

  // Multiple languages
  'https://example-de.com/artikel',
];

// Metrics to track
const metrics = {
  extractionTime: [],
  successRate: 0,
  avgContentLength: 0,
  sourceBreakdown: {},
};
```

---

## Summary & Recommendation

| Aspect | Recommendation |
|--------|----------------|
| **Primary Library** | @mozilla/readability (highest accuracy, battle-tested) |
| **Fallback** | Simple document.body.innerText |
| **Metadata** | Multi-source extraction (OG, Schema.org, meta tags) |
| **Long Content** | Smart truncation at sentence boundary |
| **SPAs** | Wait 3s + use MutationObserver for detection |
| **PDFs** | Metadata only (extraction too complex for now) |
| **iframes** | Same-origin only, skip cross-origin |
| **Shadow DOM** | Basic support (chrome.dom API) |
| **Bundling** | All code locally (Manifest V3 CSP requirement) |

**For WebTalk MVP:** Focus on Readability.js + simple metadata extraction. Add advanced features (SPA support, PDF extraction) in Phase 2.

---

## References

- **Readability.js:** https://github.com/mozilla/readability
- **Readability.js NPM:** https://www.npmjs.com/package/@mozilla/readability
- **Chrome Extension APIs:** https://developer.chrome.com/docs/extensions/
- **Content Scripts (MV3):** https://developer.chrome.com/docs/extensions/mv3/content_scripts/
- **Manifest V3 CSP:** https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy
- **Intersection Observer API:** https://developer.mozilla.org/en-US/docs/Web/API/Intersection_Observer_API
- **Open Graph Protocol:** https://ogp.me/
- **Schema.org Article:** https://schema.org/Article
