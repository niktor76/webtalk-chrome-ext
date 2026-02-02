# Content Extraction - Edge Cases Deep Dive

Practical solutions for handling challenging content extraction scenarios.

---

## 1. Single Page Applications (React, Vue, Angular)

### The Challenge

SPAs render content dynamically. Content scripts run at `document_idle`, but the page may still be initializing or fetching data.

**Symptoms:**
- Empty or minimal content extracted
- Content appears when you scroll/interact
- Metadata is missing

### Solution 1: Aggressive Waiting

```typescript
async function extractFromSPA(): Promise<ContentExtractionResult> {
  // Strategy: Wait for multiple render cycles

  const maxWaitTime = 8000; // 8 seconds
  const pollInterval = 200; // Check every 200ms
  let lastContentLength = 0;
  let stabilityCount = 0;
  const requiredStability = 3; // 3 checks with same length = stable

  return new Promise((resolve) => {
    const startTime = Date.now();

    const checkStability = () => {
      const currentContent = document.body.innerText.length;
      const elapsed = Date.now() - startTime;

      // Content hasn't changed
      if (currentContent === lastContentLength) {
        stabilityCount++;
      } else {
        stabilityCount = 0;
        lastContentLength = currentContent;
      }

      // Content is stable or timeout
      if (stabilityCount >= requiredStability || elapsed > maxWaitTime) {
        clearInterval(interval);
        const result = extractContent();
        console.log(`SPA extraction: waited ${elapsed}ms, stabilityCount=${stabilityCount}`);
        resolve(result);
      }
    };

    const interval = setInterval(checkStability, pollInterval);
    checkStability(); // Check immediately
  });
}
```

### Solution 2: MutationObserver-Based Approach

```typescript
async function extractWithMutationMonitoring(): Promise<ContentExtractionResult> {
  return new Promise((resolve) => {
    let mutationSettleTimeout: ReturnType<typeof setTimeout>;
    let mutationCount = 0;
    const startTime = Date.now();
    const maxWaitTime = 10000;

    const settleContent = () => {
      observer.disconnect();
      const result = extractContent();
      const elapsed = Date.now() - startTime;

      console.log(
        `SPA extraction: detected ${mutationCount} mutations over ${elapsed}ms`
      );

      resolve(result);
    };

    const observer = new MutationObserver((mutations) => {
      mutationCount += mutations.length;

      // Reset settle timer on each mutation
      clearTimeout(mutationSettleTimeout);

      // Wait for mutations to stop (stable for 1500ms)
      mutationSettleTimeout = setTimeout(settleContent, 1500);
    });

    // Monitor body for structural changes
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true, // Include text changes
      characterDataOldValue: false,
      attributes: false // Skip attribute changes (performance)
    });

    // Absolute timeout
    setTimeout(() => {
      if (mutationCount > 0) {
        clearTimeout(mutationSettleTimeout);
        settleContent();
      }
    }, maxWaitTime);

    // If no mutations after 100ms, content is static
    setTimeout(() => {
      if (mutationCount === 0) {
        clearTimeout(mutationSettleTimeout);
        observer.disconnect();
        const result = extractContent();
        console.log('SPA: No mutations detected, content is static');
        resolve(result);
      }
    }, 100);
  });
}
```

### Solution 3: Trigger Loading Explicitly

```typescript
function triggerSPAContentLoad() {
  // Dispatch events that SPAs listen for
  window.dispatchEvent(new Event('load'));
  window.dispatchEvent(new Event('scroll'));
  document.dispatchEvent(new Event('readystatechange'));

  // Trigger visibility event (some SPAs wait for this)
  document.dispatchEvent(new VisibilityEvent('visibilitychange', {
    bubbles: true,
    visible: true
  }));

  // Dispatch router events (for frameworks using client-side routing)
  window.dispatchEvent(new PopStateEvent('popstate', {
    bubbles: true,
    state: window.history.state
  }));
}
```

### SPA Detection

```typescript
function detectSPA(): 'react' | 'vue' | 'angular' | 'svelte' | 'next' | 'nuxt' | null {
  // React
  if (document.querySelector('[data-react-root]') ||
      document.querySelector('#__react-root')) {
    return 'react';
  }

  // Vue
  if (document.querySelector('[data-v-app]') ||
      document.querySelector('#__vue__)) {
    return 'vue';
  }

  // Angular
  if (document.querySelector('[ng-app]') ||
      document.querySelector('[ng-controller]') ||
      window.angular) {
    return 'angular';
  }

  // Svelte
  if (document.querySelector('[data-svelte-component]')) {
    return 'svelte';
  }

  // Next.js
  if (window.__NEXT_DATA__) {
    return 'next';
  }

  // Nuxt
  if (window.__NUXT__) {
    return 'nuxt';
  }

  return null;
}

async function extractWithSPASupport(): Promise<ContentExtractionResult> {
  const spaType = detectSPA();

  if (spaType) {
    console.log(`Detected SPA: ${spaType}`);

    // Wait longer for SPA frameworks
    await new Promise(r => setTimeout(r, 3000));

    return extractWithMutationMonitoring();
  }

  // Regular page
  return extractContent();
}
```

---

## 2. Shadow DOM and Web Components

### The Challenge

Shadow DOM is intentionally isolated from normal DOM traversal. Readability.js won't see shadow content.

**Common sites with Shadow DOM:**
- Confluence (Atlassian)
- Slack Web
- Discord Web
- Google Docs

### Solution 1: Recursive Shadow DOM Traversal

```typescript
function extractWithShadowDOM(): string {
  let allText = document.body.innerText || '';

  // Recursively traverse shadow roots
  function traverseShadowRoots(element: Element): void {
    if (element.shadowRoot) {
      const shadowText = element.shadowRoot.textContent;
      if (shadowText) {
        allText += '\n' + shadowText;
      }

      // Traverse children of shadow root
      element.shadowRoot.querySelectorAll('*').forEach(child => {
        traverseShadowRoots(child);
      });
    }

    // Traverse children of normal DOM
    element.querySelectorAll('*').forEach(child => {
      traverseShadowRoots(child);
    });
  }

  traverseShadowRoots(document.body);

  return allText;
}
```

### Solution 2: Use Chrome DOM API

```typescript
/**
 * Chrome extensions have access to chrome.dom
 * which can read both open and closed shadow roots
 */
async function getShadowRootContent(element: Element): Promise<string> {
  return new Promise((resolve) => {
    // This only works in background script, not content script
    // For content script, we use the recursive approach above

    // In manifest v3, this would be in background.ts
    const handler = (request: any, sender: any, sendResponse: any) => {
      if (request.action === 'getShadowDOM') {
        const elem = document.querySelector(request.selector);
        if (elem?.shadowRoot) {
          sendResponse({
            content: elem.shadowRoot.textContent
          });
        }
      }
    };

    chrome.runtime.onMessage.addListener(handler);
  });
}
```

### Solution 3: Enhanced Content Extraction

```typescript
function extractContentWithShadowDOM(): ContentExtractionResult {
  // First try normal Readability extraction
  const baseResult = extractContent();

  // Then augment with shadow DOM content
  const shadowContent = extractWithShadowDOM();

  if (shadowContent.length > baseResult.textContent.length * 0.2) {
    // Shadow DOM has significant additional content
    baseResult.textContent += '\n\n[Additional content from components]:\n' + shadowContent;
    baseResult.contentLength += shadowContent.length;
  }

  return baseResult;
}
```

---

## 3. Cross-Origin Iframes

### The Challenge

Manifest V3 restricts access to cross-origin iframe content for security reasons.

**Scenarios:**
- YouTube videos embedded in articles
- Twitter/X embed
- Instagram embed
- Google Ads iframes
- Analytics iframes

### Solution 1: Same-Origin Iframe Extraction

```typescript
function extractFromSameOriginIframes(): string {
  let iframeContent = '';

  document.querySelectorAll('iframe').forEach(iframe => {
    try {
      // This only works for same-origin iframes
      const doc = iframe.contentDocument || iframe.contentWindow?.document;

      if (!doc) {
        // Cross-origin - skip silently
        return;
      }

      // Extract from iframe
      const iframeText = doc.body?.innerText || '';
      if (iframeText.trim().length > 0) {
        iframeContent += `\n[Content from embedded frame]:\n${iframeText}`;
      }
    } catch (error) {
      // SecurityError - cross-origin
      console.debug(`Cannot access iframe (likely cross-origin): ${iframe.src}`);
    }
  });

  return iframeContent;
}
```

### Solution 2: Extract Embed Metadata

```typescript
interface EmbedMetadata {
  type: 'youtube' | 'twitter' | 'instagram' | 'spotify' | 'unknown';
  title?: string;
  videoId?: string;
  userId?: string;
  url: string;
}

function extractEmbedMetadata(): EmbedMetadata[] {
  const embeds: EmbedMetadata[] = [];

  document.querySelectorAll('iframe, embed').forEach(element => {
    const src = element.getAttribute('src') || '';
    if (!src) return;

    let embed: EmbedMetadata | null = null;

    // YouTube
    if (src.includes('youtube.com') || src.includes('youtu.be')) {
      const videoId = extractYouTubeId(src);
      embed = {
        type: 'youtube',
        videoId,
        url: src,
        title: element.getAttribute('title') || 'YouTube video'
      };
    }

    // Twitter
    else if (src.includes('twitter.com') || src.includes('x.com')) {
      embed = {
        type: 'twitter',
        url: src,
        title: 'Tweet or thread'
      };
    }

    // Instagram
    else if (src.includes('instagram.com')) {
      embed = {
        type: 'instagram',
        url: src,
        title: 'Instagram post'
      };
    }

    // Spotify
    else if (src.includes('spotify.com')) {
      embed = {
        type: 'spotify',
        url: src,
        title: 'Spotify embed'
      };
    }

    if (embed) {
      embeds.push(embed);
    }
  });

  return embeds;
}

function extractYouTubeId(url: string): string | undefined {
  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/)([^&\n?#]+)/,
    /youtube\.com\/embed\/([^&\n?#]+)/
  ];

  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match) return match[1];
  }

  return undefined;
}

// Include in extraction result
function extractContentWithEmbeds(): ContentExtractionResult {
  const result = extractContent();
  const embeds = extractEmbedMetadata();

  if (embeds.length > 0) {
    result.metadata = {
      ...result.metadata,
      embeds
    };
  }

  return result;
}
```

### Solution 3: Policy

```typescript
/**
 * For cross-origin iframes, inform the user
 */
function handleCrossOriginIframes(): string {
  const iframes = document.querySelectorAll('iframe');
  let hasUnaccessibleContent = false;

  iframes.forEach(iframe => {
    try {
      iframe.contentDocument?.body;
    } catch {
      hasUnaccessibleContent = true;
    }
  });

  if (hasUnaccessibleContent) {
    return '\n\n[Note: This page contains embedded content from other sites that cannot be accessed]';
  }

  return '';
}
```

---

## 4. Lazy-Loaded Content

### The Challenge

Images and content below the fold are loaded on-demand via Intersection Observer. They won't exist in the DOM until scrolled into view.

**Impact:** Content extraction may miss large portions of article.

### Solution 1: Scroll Through Page

```typescript
async function scrollPageToLoadAll(): Promise<void> {
  const originalScroll = window.scrollY;
  const startTime = Date.now();
  const maxScrollTime = 5000;

  return new Promise((resolve) => {
    const scrollHandler = async () => {
      const currentScroll = window.scrollY;
      const pageHeight = document.documentElement.scrollHeight;

      // Reached bottom
      if (currentScroll + window.innerHeight >= pageHeight - 100) {
        window.removeEventListener('scroll', scrollHandler);

        // Wait a bit for final images to load
        await new Promise(r => setTimeout(r, 500));

        // Restore original scroll position
        window.scrollTo(0, originalScroll);
        resolve();
        return;
      }

      // Timeout
      if (Date.now() - startTime > maxScrollTime) {
        window.removeEventListener('scroll', scrollHandler);
        window.scrollTo(0, originalScroll);
        resolve();
        return;
      }
    };

    window.addEventListener('scroll', scrollHandler);

    // Start scrolling
    let scrollPos = 0;
    const scrollInterval = setInterval(() => {
      scrollPos += window.innerHeight;
      window.scrollBy(0, window.innerHeight);

      // Check if we can stop
      scrollHandler();
    }, 300);

    setTimeout(() => clearInterval(scrollInterval), maxScrollTime);
  });
}

async function extractWithLazyLoading(): Promise<ContentExtractionResult> {
  // Scroll to trigger lazy loading
  await scrollPageToLoadAll();

  // Now content is loaded
  return extractContent();
}
```

### Solution 2: Trigger Intersection Observers

```typescript
/**
 * Manually trigger intersection observers
 * Without actually scrolling
 */
function triggerLazyLoadingManually(): void {
  // Find all images with data-src (common lazy load pattern)
  document.querySelectorAll('img[data-src]').forEach(img => {
    const src = img.getAttribute('data-src');
    if (src) {
      img.setAttribute('src', src);
    }
  });

  // Manually trigger IntersectionObserver callbacks
  const allElements = document.querySelectorAll('[data-lazy], [data-src], img[loading="lazy"]');

  allElements.forEach(element => {
    // Dispatch event that may trigger loading
    element.dispatchEvent(new Event('intersect', { bubbles: true }));
    element.dispatchEvent(new IntersectionEvent('intersection', { isIntersecting: true }));
  });

  // Wait for images to load
  return waitForImages(3000);
}

function waitForImages(timeout: number = 3000): Promise<void> {
  return new Promise((resolve) => {
    const images = Array.from(document.querySelectorAll('img'));

    if (images.length === 0) {
      resolve();
      return;
    }

    let loadedCount = 0;
    const onLoad = () => {
      loadedCount++;
      if (loadedCount >= images.length) {
        resolve();
      }
    };

    images.forEach(img => {
      if (img.complete) {
        onLoad();
      } else {
        img.addEventListener('load', onLoad, { once: true });
        img.addEventListener('error', onLoad, { once: true });
      }
    });

    // Timeout anyway
    setTimeout(resolve, timeout);
  });
}
```

### Strategy for WebTalk

**For lazy loading:** Don't extract images (Gemini doesn't need them for text). Just wait for text content to load.

```typescript
async function extractWithMinimalLazyWait(): Promise<ContentExtractionResult> {
  // Wait for text content to settle
  // Don't wait for all images

  const bodyTextBefore = document.body.innerText.length;

  // Wait 2 seconds and check for stability
  await new Promise(resolve => setTimeout(resolve, 2000));

  const bodyTextAfter = document.body.innerText.length;

  // If text didn't grow much, content is probably loaded
  if (bodyTextAfter < bodyTextBefore * 1.2) {
    return extractContent();
  }

  // Otherwise wait a bit more
  await new Promise(resolve => setTimeout(resolve, 1000));
  return extractContent();
}
```

---

## 5. PDF Embedded in iFrame

### The Challenge

PDFs rendered in `<embed>` or `<iframe>` (PDF.js, built-in viewer) cannot be accessed as text from content script.

**Detection:**
```typescript
function isPDFPage(): boolean {
  return (
    document.contentType === 'application/pdf' ||
    window.location.pathname.endsWith('.pdf') ||
    !!document.querySelector('embed[type="application/pdf"]') ||
    !!document.querySelector('iframe[src*=".pdf"]')
  );
}
```

### Solution 1: Metadata Fallback

```typescript
function extractPDFMetadata(): ContentExtractionResult {
  const url = window.location.href;
  const filename = url.split('/').pop()?.replace('.pdf', '') || 'document';

  return {
    success: true,
    title: document.title || filename,
    textContent: `[PDF Document: ${filename}]\n\nFull text extraction of PDFs requires additional processing.\n\nTo analyze this PDF with WebTalk:\n1. Download the file\n2. Use an OCR tool if scanned\n3. Paste the text content\n\nOr see the original PDF: ${url}`,
    contentLength: 0,
    estimatedTokens: 0,
    extractionSource: 'pdf-fallback',
    metadata: {
      url,
      filename,
      type: 'pdf'
    }
  };
}
```

### Solution 2: PDF.js Extraction (Advanced)

Requires background worker with PDF.js library bundled.

```typescript
/**
 * Request PDF extraction from background service worker
 * (Background has access to more APIs and can use pdf-parse)
 */
async function extractPDFWithBackground(): Promise<string> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(
      {
        action: 'extractPDF',
        url: window.location.href
      },
      (response) => {
        if (response?.success) {
          resolve(response.text);
        } else {
          resolve('[PDF extraction requires pdf-parse library - see implementation guide]');
        }
      }
    );
  });
}

// In background.ts (service worker)
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'extractPDF') {
    extractPDFFromUrl(request.url)
      .then(text => sendResponse({ success: true, text }))
      .catch(error => sendResponse({ success: false, error: error.message }));

    return true; // Indicate async response
  }
});

async function extractPDFFromUrl(url: string): Promise<string> {
  // This would use pdf-parse library
  // Requires: npm install pdf-parse

  try {
    const response = await fetch(url);
    const arrayBuffer = await response.arrayBuffer();

    // pdf-parse would extract text here
    // For now, just placeholder
    return '[PDF text extraction - requires pdf-parse library]';
  } catch (error) {
    throw new Error(`PDF extraction failed: ${error}`);
  }
}
```

### Recommendation for MVP

**Skip PDF text extraction for now.** Provide:
- Document title and filename
- Link to original PDF
- Note: "[PDF - See original document]"

Can add Phase 2 feature with pdf-parse library.

---

## 6. Infinite Scroll / Pagination

### The Challenge

Pages that load more content as you scroll (Medium, Twitter, etc.)

### Solution

```typescript
async function extractFromInfiniteScroll(): Promise<ContentExtractionResult> {
  // Only scroll a limited number of times
  const maxScrolls = 3;
  let scrollCount = 0;

  while (scrollCount < maxScrolls) {
    window.scrollBy(0, window.innerHeight);
    await new Promise(r => setTimeout(r, 1000)); // Wait for load
    scrollCount++;
  }

  window.scrollTo(0, 0);
  return extractContent();
}
```

**Better approach:** Don't scroll. Just extract first section:

```typescript
function extractFirstSection(): ContentExtractionResult {
  // Readability.js is smart about this
  // It extracts the main article which is usually first
  return extractContent();
}
```

---

## 7. Dynamic JavaScript-Heavy Sites

### The Challenge

Content is stored in JavaScript variables or rendered at runtime.

**Examples:**
- Gmail (AngularJS)
- Notion (proprietary)
- Jira (React)

### Reality Check

**These are hard.** Content script cannot easily access JS variables in page context due to isolated world execution.

### Limited Solutions

```typescript
// Try to extract what you can
function extractDynamicContent(): ContentExtractionResult {
  // 1. Try normal Readability
  const result = extractContent();

  // 2. Look for common data attributes
  const dataElements = document.querySelectorAll('[data-content], [data-body], [data-text]');
  let extraContent = '';

  dataElements.forEach(elem => {
    const content = elem.textContent;
    if (content && content.length > 20) {
      extraContent += content + '\n';
    }
  });

  if (extraContent && extraContent.length > result.textContent.length * 0.1) {
    result.textContent += '\n\n[Additional dynamic content]:\n' + extraContent;
  }

  // 3. If extraction failed, acknowledge limitation
  if (result.contentLength < 100) {
    result.warnings = [
      'This appears to be a complex web application.',
      'Content extraction may be incomplete.',
      'Try copying content manually or using the application\'s export feature.'
    ];
  }

  return result;
}
```

**User experience:** Show message in side panel:

```
"This page uses complex dynamic content that may not extract well.
For best results, try:
1. Copy and paste the content directly
2. Use the application's export feature
3. Check if there's a reader view available"
```

---

## Summary: Edge Case Strategy

| Edge Case | Strategy | Effort | Reliability |
|-----------|----------|--------|------------|
| **SPAs (React/Vue/Angular)** | Wait 3s + MutationObserver | Medium | High |
| **Shadow DOM** | Recursive traversal | Low | Medium |
| **Cross-origin iframes** | Extract metadata only | Low | High |
| **Lazy loading** | Scroll or trigger observers | Medium | Medium |
| **PDFs** | Metadata + link fallback | Low | High |
| **Infinite scroll** | Extract first section | Low | High |
| **Dynamic JS apps** | Best effort + warning | Low | Low |

**For WebTalk MVP:** Focus on #1-3. Add others as needed based on real-world usage data.

---

## Testing Edge Cases

```typescript
const edgeCaseTests = [
  // SPAs
  { url: 'https://medium.com/@username/article', type: 'spa-medium' },
  { url: 'https://dev.to/user/post', type: 'spa-devto' },

  // PDFs
  { url: 'https://arxiv.org/pdf/1234.5678.pdf', type: 'pdf' },

  // Lazy loaded
  { url: 'https://example.com/long-article', type: 'lazy-loading' },

  // Shadow DOM
  { url: 'https://docs.google.com/document/...', type: 'shadow-dom' },

  // Embedded content
  { url: 'https://example.com/with-youtube-embed', type: 'iframe-embed' }
];
```

Create test suite and track success rates by type.
