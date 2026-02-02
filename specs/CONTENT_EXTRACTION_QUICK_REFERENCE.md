# Content Extraction - Quick Reference & Decision Matrix

Fast reference guide for content extraction strategy decisions.

---

## Library Comparison Matrix

| Feature | Readability.js | @extractus | unfluff | Simple Fallback |
|---------|----------------|-----------|---------|-----------------|
| **Accuracy** | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐ | ⭐⭐ |
| **Bundle Size** | 40KB | 60KB | 35KB | 0KB |
| **Metadata Extract** | ✅ | ✅ | ⚠️ Limited | ❌ |
| **Language Support** | 🌍 Excellent | 🌍 Good | 🌍 English-centric | 🌍 Any |
| **Maintenance** | ✅ Active (Mozilla) | ✅ Good | ⚠️ Sporadic | N/A |
| **Manifest V3 Ready** | ✅ Bundleable | ✅ Bundleable | ✅ Bundleable | ✅ Native |
| **Complexity** | Medium | Medium | Simple | Simple |
| **Recommended For** | Production | Production | Testing | Fallback |

---

## Content Type Decision Tree

```
┌─ What type of content are you extracting?
│
├─ News Article / Blog Post
│  ├─ Use: Readability.js (primary)
│  └─ Metadata: Extract from OG + Schema.org
│
├─ Academic Paper (PDF)
│  ├─ If embedded: Show metadata only + link
│  ├─ If hosted: Consider PDF.js (Phase 2)
│  └─ For now: "[PDF Content - see original]"
│
├─ SPA (React/Vue/Angular)
│  ├─ Wait 3s for render
│  ├─ Use MutationObserver
│  └─ Then run Readability.js
│
├─ Social Media Post
│  ├─ Check if SPA first
│  ├─ Use simple text extraction
│  └─ Include media URLs in metadata
│
├─ E-commerce / Product Page
│  ├─ Use Readability.js
│  ├─ Add product metadata extraction
│  └─ Note: May not work well for product listings
│
├─ Paywalled / Login-Required
│  ├─ Extract what's visible
│  └─ Warning: "[Content partially obscured by paywall]"
│
└─ Form / Database Viewer (e.g., Jira, Notion)
   ├─ Content script can't extract well
   └─ Ask user to copy-paste or use API
```

---

## Problem Diagnosis & Solutions

### Problem: Content Script Not Injecting

**Diagnose:**
```javascript
// Check manifest permissions
"permissions": ["activeTab", "sidePanel", "scripting"]
"host_permissions": ["<all_urls>"]

// Check if matches pattern
"matches": ["<all_urls>"]  // Too broad? Narrow to specific domains
```

**Solution:** Add explicit host_permissions and verify manifest v3 syntax.

### Problem: Readability Returns Empty Article

**Diagnose:**
```javascript
// Log what Readability sees
const reader = new Readability(document);
const article = reader.parse();
console.log('Content length:', article?.content?.length);
console.log('Text content length:', article?.textContent?.length);
```

**Causes & Fixes:**
| Cause | Check | Fix |
|-------|-------|-----|
| Page not loaded | `document.readyState === 'complete'` | Use `run_at: 'document_idle'` |
| DOM heavily modified | `document.body.children.length` | Wait for SPA render |
| Content in iframe | Check iframe count | Extract from iframes manually |
| JavaScript-rendered | Readability sees plain DOM | Content may be in JS objects |
| Readability can't parse | Try fallback | Use simple text extraction |

### Problem: Metadata Not Extracting

**Diagnose:**
```javascript
// Check each source
console.log('OG title:', document.querySelector('meta[property="og:title"]'));
console.log('Schema:', document.querySelector('script[type="application/ld+json"]'));
console.log('Meta author:', document.querySelector('meta[name="author"]'));
```

**Solution:** Some sites just don't have metadata. Use what's available; provide fallbacks.

### Problem: Content Too Long for Gemini

**Diagnose:**
```javascript
const text = extractedContent.textContent;
const tokens = estimateTokens(text);
console.log(`Tokens: ${tokens} (limit: 10000)`);
```

**Solution:** Truncate intelligently:
1. Try at sentence boundary (last `.`)
2. Keep intro paragraphs
3. Add warning: "[Content truncated]"

### Problem: SPA Content Not Extracting

**Diagnose:**
```javascript
// Check for common SPA markers
console.log('React:', !!document.querySelector('[data-react-root]'));
console.log('Vue:', !!document.querySelector('[data-v-app]'));
console.log('Angular:', !!document.querySelector('[ng-app]'));
```

**Solution:**
```javascript
// Wait for render
await new Promise(r => setTimeout(r, 3000));

// Or use MutationObserver
// See CONTENT_EXTRACTION_IMPLEMENTATION.md for full code
```

---

## Implementation Checklist

### MVP (Week 1)
- [ ] Install `@mozilla/readability`
- [ ] Create content-script.ts with Readability extraction
- [ ] Add fallback to simple text extraction
- [ ] Extract basic metadata (title, description, author)
- [ ] Estimate token count
- [ ] Test on 5 popular websites
- [ ] Handle errors gracefully
- [ ] Send content to side panel via messaging

### Phase 1 Enhancement (Week 2)
- [ ] Add Open Graph metadata parsing
- [ ] Add Schema.org metadata parsing
- [ ] Implement content truncation
- [ ] Add extraction time measurement
- [ ] Test on 20+ diverse websites
- [ ] Add warning messages for extraction issues
- [ ] Document supported/unsupported sites

### Phase 2 (Month 2)
- [ ] SPA support (React, Vue, Angular)
- [ ] Better metadata extraction from common patterns
- [ ] Shadow DOM support
- [ ] Same-origin iframe extraction
- [ ] Performance optimization

### Phase 3+ (Future)
- [ ] PDF.js integration for PDF text extraction
- [ ] Image description extraction
- [ ] Language detection for non-English
- [ ] Machine learning-based content quality scoring

---

## Quick Troubleshooting Commands

### Test extraction locally

```bash
# Extract from URL using readability via Node
npx readability-cli https://example.com

# Or use Python version
pip install readability-lxml
python -m readability -o html https://example.com
```

### Debugging in Chrome

```javascript
// Run in page console
const { Readability } = await import('https://cdn.skypack.dev/@mozilla/readability');
const reader = new Readability(document);
const article = reader.parse();
console.table({
  title: article.title,
  length: article.content.length,
  textLength: article.textContent.length,
  author: article.byline
});
```

### Manifest v3 CSP validation

```bash
# Check manifest CSP
jq '.content_security_policy' manifest.json

# Should only allow: 'self', 'wasm-unsafe-eval'
# No remote CDNs allowed!
```

---

## Common Mistakes to Avoid

| ❌ Don't | ✅ Do |
|---------|------|
| Load Readability from CDN | Bundle it locally with bundler |
| Use `innerHTML` for display | Use `textContent` for safety |
| Extract without timeout | Add 3-5s timeout for SPA content |
| Ignore extraction errors | Gracefully fall back & warn user |
| Run extraction on every message | Cache result per tab |
| Extract cross-origin iframes | Only extract same-origin content |
| Store API keys in manifest | Use chrome.storage.sync for secrets |

---

## Performance Targets

```
Extraction Flow Time Budget:

┌─────────────────────────────────────┐
│ User clicks WebTalk icon            │ T=0ms
├─────────────────────────────────────┤
│ 1. Side panel opens                 │ T=50ms
│ 2. Content script injected          │ T=100ms
│ 3. Content extracted                │ T=200-300ms (goal)
│ 4. Sent to side panel                │ T=350ms
│ 5. UI updated                        │ T=400ms
│ 6. Ready for Gemini connection      │ T=500ms
│                                      │
│ Total: <500ms (feels instant)       │
├─────────────────────────────────────┤

Breakdown:
- Content script injection: ~50ms
- Readability extraction: 50-200ms
- Metadata extraction: 10-20ms
- Message passing: 5-10ms
- React render: 50-100ms
```

---

## Testing Checklist

Create test file with these URLs:

### Tier 1: Must Work
- [ ] Medium.com article
- [ ] Wikipedia article
- [ ] News site (CNN, BBC, NYT)
- [ ] Blog post (Dev.to, Hashnode)
- [ ] GitHub README

### Tier 2: Should Work
- [ ] Paywalled news (first few paragraphs)
- [ ] YouTube page (metadata only)
- [ ] LinkedIn article (if accessible)
- [ ] PDF viewer (show metadata)
- [ ] Twitter/X thread (as conversation)

### Tier 3: Edge Cases
- [ ] Single Page App (Facebook, Twitter)
- [ ] Heavy JavaScript (Discord-like)
- [ ] Mobile site (m.facebook.com)
- [ ] Accessibility site (screen reader friendly)
- [ ] Non-English site (German, French, Chinese)

### Tier 4: Known Limitations
- [ ] Archived site (Internet Archive)
- [ ] Private content (Gmail, Slack)
- [ ] Live chat / streaming (Twitch)
- [ ] Protected PDFs

---

## Metric Tracking Template

```javascript
// Log extraction metrics
const metrics = {
  timestamp: new Date().toISOString(),
  url: window.location.href,
  domain: window.location.hostname,
  contentLength: result.contentLength,
  estimatedTokens: result.estimatedTokens,
  extractionSource: result.extractionSource,
  extractionTimeMs: result.extractionTimeMs,
  hasTruncation: result.isTruncated,
  metadataAvailable: {
    title: !!result.title,
    author: !!result.author,
    datePublished: !!result.datePublished,
    image: !!result.image
  }
};

// Send to analytics (privacy-conscious)
console.log('Extraction metrics:', metrics);
```

---

## External Resources

### Official Documentation
- [Readability.js GitHub](https://github.com/mozilla/readability)
- [Chrome Extension API Docs](https://developer.chrome.com/docs/extensions/)
- [Content Scripts (MV3)](https://developer.chrome.com/docs/extensions/mv3/content_scripts/)

### Related Tools
- [Mercury Parser](https://github.com/postlight/mercury-parser) - Another extraction library
- [Article API](https://www.articleapi.com/) - Cloud extraction (requires API key)
- [Diffbot Article API](https://www.diffbot.com/products/article/) - Commercial service

### Learning Resources
- [Mozilla: Building Reader Mode](https://hacks.mozilla.org/2017/03/read-article-improved-readability/)
- [Open Graph Protocol](https://ogp.me/)
- [Schema.org Article Type](https://schema.org/Article)

---

## Decision: Readability.js (Recommended)

**Why Readability.js for WebTalk:**

1. **Proven** - Powers Firefox Reader Mode since 2010
2. **Accurate** - 0.970 median score in studies
3. **Complete** - Extracts content + metadata in one pass
4. **Lightweight** - 40KB when bundled
5. **Maintainable** - Mozilla-backed, actively updated
6. **Open Source** - Full transparency, no vendor lock-in

**Trade-off:** Requires bundling (not a CDN issue for Manifest V3, actually required!)

**For MVP:** Readability.js + simple text fallback ✅

**For Phase 2:** Add SPA support (wait + monitor) ✅

**For Phase 3:** Add PDF.js extraction (complex, lower priority) ✅

---

## Next Steps

1. **Copy code** from `CONTENT_EXTRACTION_IMPLEMENTATION.md`
2. **Install dependency:** `npm install @mozilla/readability`
3. **Update manifest.json** with content script entry
4. **Test** on 5-10 websites
5. **Monitor extraction metrics**
6. **Iterate** based on real-world performance

Ready to build! 🚀
