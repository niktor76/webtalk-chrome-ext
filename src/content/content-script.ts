// Content Script - DOM extraction with Readability.js and YouTube transcript support
import { Readability } from '@mozilla/readability';
import {
  isYouTubeVideoPage,
  fetchTranscript,
  hasTranscripts
} from '../lib/youtube-transcript';

// Schema.org structured data type
interface SchemaOrgData {
  '@type'?: string | string[];
  headline?: string;
  name?: string;
  author?: string | { name?: string };
  datePublished?: string;
  description?: string;
  inLanguage?: string;
  image?: string | { url?: string };
  '@graph'?: SchemaOrgData[];
}

export interface ExtractedImage {
  src: string;
  alt: string;
  width?: number;
  height?: number;
  base64?: string; // Base64-encoded image data for sending to LLM
}

export interface ContentExtractionResult {
  success: boolean;
  title: string;
  content: string;
  textContent: string;
  author?: string;
  datePublished?: string;
  description?: string;
  language: string;
  image?: string;
  url: string;
  contentLength: number;
  estimatedTokens: number;
  extractionSource: 'readability' | 'fallback' | 'youtube-transcript';
  extractionTimeMs: number;
  isTruncated: boolean;
  warnings: string[];
  // Images from the article
  images: ExtractedImage[];
  // YouTube-specific fields
  isYouTube?: boolean;
  videoId?: string;
  channelName?: string;
}

// Token estimation for display purposes only (no truncation!)
const CHARS_PER_TOKEN = 3.5;

/**
 * Main content extraction function
 * Uses YouTube transcript for videos, Readability.js for articles,
 * with fallback to simple text extraction
 */
async function extractContent(): Promise<ContentExtractionResult> {
  const startTime = performance.now();
  const warnings: string[] = [];

  // Check if this is a YouTube video page - extract transcript if available
  if (isYouTubeVideoPage()) {
    try {
      const transcriptResult = await tryYouTubeTranscriptExtraction();
      if (transcriptResult) {
        const processed = processContentForGemini(transcriptResult.textContent);
        return {
          ...transcriptResult,
          textContent: processed.text,
          estimatedTokens: processed.estimatedTokens,
          isTruncated: processed.isTruncated,
          extractionTimeMs: performance.now() - startTime,
          warnings
        };
      }
      warnings.push('YouTube transcript extraction returned empty');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      warnings.push(`YouTube transcript failed: ${message}`);
      // Continue to fallback methods
    }
  }

  // Try Readability.js first
  try {
    const result = tryReadabilityExtraction();
    if (result) {
      const processed = processContentForGemini(result.textContent);
      return {
        ...result,
        textContent: processed.text,
        estimatedTokens: processed.estimatedTokens,
        isTruncated: processed.isTruncated,
        extractionTimeMs: performance.now() - startTime,
        warnings
      };
    }
    warnings.push('Readability.js returned empty content');
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    warnings.push(`Readability failed: ${message}`);
  }

  // Fallback to simple extraction
  const result = fallbackExtraction();
  const processed = processContentForGemini(result.textContent);

  return {
    ...result,
    textContent: processed.text,
    estimatedTokens: processed.estimatedTokens,
    isTruncated: processed.isTruncated,
    extractionTimeMs: performance.now() - startTime,
    warnings
  };
}

/**
 * Extract transcript from YouTube video using DOM-based approach
 */
async function tryYouTubeTranscriptExtraction(): Promise<Omit<ContentExtractionResult, 'extractionTimeMs' | 'warnings' | 'estimatedTokens' | 'isTruncated'> | null> {
  console.log('[WebTalk] Starting YouTube transcript extraction (DOM-based)...');

  // Quick check if transcripts might be available
  const mightHaveTranscript = await hasTranscripts();
  console.log('[WebTalk] Might have transcripts:', mightHaveTranscript);

  if (!mightHaveTranscript) {
    console.log('[WebTalk] No transcripts indicator found');
    return null;
  }

  // Fetch transcript by opening the panel and scraping DOM
  const transcript = await fetchTranscript();

  if (!transcript) {
    console.log('[WebTalk] fetchTranscript returned null - no transcript available');
    return null;
  }

  console.log('[WebTalk] Transcript extracted:', {
    videoId: transcript.videoId,
    segmentCount: transcript.segmentCount,
    textLength: transcript.transcript.length
  });

  if (transcript.segmentCount === 0 || !transcript.transcript) {
    console.warn('[WebTalk] Transcript has no content');
    return null;
  }

  // Build the content for AI
  const textContent = `VIDEO TRANSCRIPT\n\nTitle: ${transcript.videoTitle}\nChannel: ${transcript.channelName}\n\n${transcript.transcript}`;

  return {
    success: true,
    title: transcript.videoTitle,
    content: textContent,
    textContent: textContent,
    author: transcript.channelName,
    language: 'auto', // DOM approach doesn't expose language info
    url: window.location.href,
    contentLength: textContent.length,
    extractionSource: 'youtube-transcript',
    isYouTube: true,
    videoId: transcript.videoId,
    channelName: transcript.channelName,
    images: [] // YouTube transcripts don't have article images
  };
}

/**
 * Attempt extraction using Readability.js
 */
function tryReadabilityExtraction(): Omit<ContentExtractionResult, 'extractionTimeMs' | 'warnings' | 'estimatedTokens' | 'isTruncated'> | null {
  // Clone document to avoid modifying the original
  const documentClone = document.cloneNode(true) as Document;
  const reader = new Readability(documentClone);
  const article = reader.parse();

  if (!article || !article.content) {
    return null;
  }

  const metadata = extractMetadataFromDocument();

  // Extract images from the article HTML content
  const images = extractImagesFromContent(article.content);

  return {
    success: true,
    title: article.title || metadata.title,
    content: article.content,
    textContent: article.textContent || '',
    author: article.byline || metadata.author,
    datePublished: metadata.datePublished,
    description: article.excerpt || metadata.description,
    language: article.lang || metadata.language,
    image: metadata.image,
    url: window.location.href,
    contentLength: (article.textContent || '').length,
    extractionSource: 'readability',
    images: images
  };
}

/**
 * Fallback: Simple text extraction when Readability fails
 */
function fallbackExtraction(): Omit<ContentExtractionResult, 'extractionTimeMs' | 'warnings' | 'estimatedTokens' | 'isTruncated'> {
  const text = extractMainText();
  const metadata = extractMetadataFromDocument();
  const images = extractImagesFromPage();

  return {
    success: true,
    title: metadata.title,
    content: text,
    textContent: text,
    author: metadata.author,
    datePublished: metadata.datePublished,
    description: metadata.description,
    language: metadata.language,
    image: metadata.image,
    url: window.location.href,
    contentLength: text.length,
    extractionSource: 'fallback',
    images: images
  };
}

/**
 * Extract main text by removing script/style/nav elements
 */
function extractMainText(): string {
  const clone = document.body.cloneNode(true) as HTMLElement;

  // Remove noise elements
  const selectors = [
    'script', 'style', 'noscript', 'nav', 'footer', 'header',
    'aside', 'form', 'iframe', 'svg', 'canvas',
    '.nav', '.navigation', '.sidebar', '.ad', '.advertisement',
    '.cookie-banner', '.popup', '.modal', '.share', '.social',
    '[data-ad-slot]', '[role="navigation"]', '[role="banner"]',
    '[role="complementary"]', '[aria-hidden="true"]'
  ];

  selectors.forEach(selector => {
    try {
      clone.querySelectorAll(selector).forEach(element => element.remove());
    } catch {
      // Invalid selector, skip
    }
  });

  // Get text content and clean whitespace
  let text = clone.textContent || '';
  text = text
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0)
    .join('\n');

  return text;
}

/**
 * Convert an image URL to base64 JPEG format
 * Resizes to max 768x768 for optimal Gemini processing
 */
async function imageToBase64(imageUrl: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';

    img.onload = () => {
      try {
        // Resize to max 768x768 (Gemini optimal resolution)
        const maxSize = 768;
        let width = img.naturalWidth;
        let height = img.naturalHeight;

        if (width > maxSize || height > maxSize) {
          if (width > height) {
            height = Math.round((height / width) * maxSize);
            width = maxSize;
          } else {
            width = Math.round((width / height) * maxSize);
            height = maxSize;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }

        ctx.drawImage(img, 0, 0, width, height);

        // Convert to JPEG base64 (without the data URL prefix)
        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        const base64 = dataUrl.replace(/^data:image\/\w+;base64,/, '');
        resolve(base64);
      } catch (error) {
        console.warn('[WebTalk] Failed to convert image:', imageUrl, error);
        resolve(null);
      }
    };

    img.onerror = () => {
      console.warn('[WebTalk] Failed to load image:', imageUrl);
      resolve(null);
    };

    // Handle data URLs directly
    if (imageUrl.startsWith('data:')) {
      // Already a data URL, extract base64
      const base64Match = imageUrl.match(/^data:image\/\w+;base64,(.+)$/);
      if (base64Match) {
        resolve(base64Match[1]);
        return;
      }
    }

    img.src = imageUrl;

    // Timeout after 5 seconds
    setTimeout(() => resolve(null), 5000);
  });
}

/**
 * Process extracted images and convert to base64
 */
async function processImagesForLLM(images: ExtractedImage[]): Promise<ExtractedImage[]> {
  console.log('[WebTalk] Processing', images.length, 'images for LLM...');

  const processedImages: ExtractedImage[] = [];

  for (const img of images) {
    const base64 = await imageToBase64(img.src);
    if (base64) {
      processedImages.push({
        ...img,
        base64
      });
      console.log('[WebTalk] Converted image:', img.alt || img.src.substring(0, 50));
    }

    // Limit to 5 images to avoid overwhelming the context
    if (processedImages.length >= 5) {
      console.log('[WebTalk] Reached image limit (5)');
      break;
    }
  }

  console.log('[WebTalk] Successfully processed', processedImages.length, 'images');
  return processedImages;
}

/**
 * Extract images from Readability's parsed article HTML content
 */
function extractImagesFromContent(htmlContent: string): ExtractedImage[] {
  const images: ExtractedImage[] = [];
  const seenUrls = new Set<string>();

  // Parse the HTML content
  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlContent, 'text/html');
  const imgElements = doc.querySelectorAll('img');

  imgElements.forEach(img => {
    const src = img.src || img.getAttribute('data-src') || img.getAttribute('data-lazy-src');
    if (!src) return;

    // Skip tiny images (likely icons/tracking pixels)
    const width = img.width || parseInt(img.getAttribute('width') || '0');
    const height = img.height || parseInt(img.getAttribute('height') || '0');
    if ((width > 0 && width < 50) || (height > 0 && height < 50)) return;

    // Skip data URIs that are too small (likely placeholders)
    if (src.startsWith('data:') && src.length < 1000) return;

    // Skip duplicates
    if (seenUrls.has(src)) return;
    seenUrls.add(src);

    // Skip common non-content images
    const lowerSrc = src.toLowerCase();
    if (lowerSrc.includes('logo') ||
        lowerSrc.includes('avatar') ||
        lowerSrc.includes('icon') ||
        lowerSrc.includes('button') ||
        lowerSrc.includes('sprite') ||
        lowerSrc.includes('tracking') ||
        lowerSrc.includes('pixel') ||
        lowerSrc.includes('spacer')) {
      return;
    }

    images.push({
      src: src,
      alt: img.alt || '',
      width: width || undefined,
      height: height || undefined
    });
  });

  // Limit to reasonable number of images
  return images.slice(0, 20);
}

/**
 * Extract images from the current page's main content area
 */
function extractImagesFromPage(): ExtractedImage[] {
  const images: ExtractedImage[] = [];
  const seenUrls = new Set<string>();

  // Look for images in main content areas
  const contentSelectors = [
    'article img',
    'main img',
    '[role="main"] img',
    '.content img',
    '.post-content img',
    '.article-content img',
    '.entry-content img'
  ];

  for (const selector of contentSelectors) {
    const imgElements = document.querySelectorAll(selector);
    if (imgElements.length > 0) {
      imgElements.forEach(img => {
        const imgEl = img as HTMLImageElement;
        const src = imgEl.src || imgEl.getAttribute('data-src');
        if (!src || seenUrls.has(src)) return;

        // Skip small images
        if ((imgEl.naturalWidth > 0 && imgEl.naturalWidth < 100) ||
            (imgEl.naturalHeight > 0 && imgEl.naturalHeight < 100)) return;

        seenUrls.add(src);
        images.push({
          src: src,
          alt: imgEl.alt || '',
          width: imgEl.naturalWidth || undefined,
          height: imgEl.naturalHeight || undefined
        });
      });

      if (images.length > 0) break; // Found images in this selector
    }
  }

  return images.slice(0, 20);
}

/**
 * Extract metadata from multiple sources (OG, Schema.org, meta tags)
 */
function extractMetadataFromDocument() {
  return {
    title: extractTitle(),
    author: extractAuthor(),
    datePublished: extractDatePublished(),
    description: extractDescription(),
    language: extractLanguage(),
    image: extractImage()
  };
}

function extractTitle(): string {
  // 1. Open Graph
  const og = document.querySelector('meta[property="og:title"]')?.getAttribute('content');
  if (og) return og;

  // 2. Schema.org
  const schema = tryParseSchema();
  if (schema?.headline) return schema.headline;
  if (schema?.name) return schema.name;

  // 3. Twitter Card
  const twitter = document.querySelector('meta[name="twitter:title"]')?.getAttribute('content');
  if (twitter) return twitter;

  // 4. Page title
  return document.title || 'Untitled Page';
}

function extractAuthor(): string | undefined {
  // 1. Schema.org
  const schema = tryParseSchema();
  if (schema?.author) {
    if (typeof schema.author === 'string') return schema.author;
    if (typeof schema.author === 'object' && schema.author.name) return schema.author.name;
  }

  // 2. Open Graph
  const og = document.querySelector('meta[property="article:author"]')?.getAttribute('content');
  if (og) return og;

  // 3. Common patterns
  const patterns = ['meta[name="author"]', '.author-name', '.byline', '[rel="author"]'];
  for (const pattern of patterns) {
    const element = document.querySelector(pattern);
    const text = element?.textContent?.trim() || element?.getAttribute('content');
    if (text && text.length > 0 && text.length < 100) {
      return text;
    }
  }

  return undefined;
}

function extractDatePublished(): string | undefined {
  // 1. Schema.org
  const schema = tryParseSchema();
  if (schema?.datePublished) return schema.datePublished;

  // 2. Open Graph
  const og = document.querySelector('meta[property="article:published_time"]')?.getAttribute('content');
  if (og) return og;

  // 3. Time element
  const time = document.querySelector('time[datetime]');
  if (time) return time.getAttribute('datetime') || undefined;

  return undefined;
}

function extractDescription(): string | undefined {
  // 1. Open Graph
  const og = document.querySelector('meta[property="og:description"]')?.getAttribute('content');
  if (og) return og;

  // 2. Meta description
  const meta = document.querySelector('meta[name="description"]')?.getAttribute('content');
  if (meta) return meta;

  // 3. Schema.org
  const schema = tryParseSchema();
  if (schema?.description) return schema.description;

  return undefined;
}

function extractLanguage(): string {
  // 1. HTML lang attribute
  const htmlLang = document.documentElement.lang;
  if (htmlLang) return htmlLang;

  // 2. Meta tag
  const meta = document.querySelector('meta[name="language"]')?.getAttribute('content');
  if (meta) return meta;

  // 3. Content-Language
  const contentLang = document.querySelector('meta[http-equiv="content-language"]')?.getAttribute('content');
  if (contentLang) return contentLang;

  return 'en';
}

function extractImage(): string | undefined {
  // 1. Open Graph
  const og = document.querySelector('meta[property="og:image"]')?.getAttribute('content');
  if (og && isValidUrl(og)) return og;

  // 2. Twitter Card
  const twitter = document.querySelector('meta[name="twitter:image"]')?.getAttribute('content');
  if (twitter && isValidUrl(twitter)) return twitter;

  // 3. Schema.org
  const schema = tryParseSchema();
  if (schema?.image) {
    if (typeof schema.image === 'string' && isValidUrl(schema.image)) return schema.image;
    if (typeof schema.image === 'object' && schema.image.url && isValidUrl(schema.image.url)) return schema.image.url;
  }

  return undefined;
}

/**
 * Parse Schema.org JSON-LD from page
 */
function tryParseSchema(): SchemaOrgData | undefined {
  try {
    const scripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (const script of scripts) {
      if (!script.textContent) continue;
      const data = JSON.parse(script.textContent);

      // Check main object
      if (isArticleType(data)) return data;

      // Check @graph array
      if (Array.isArray(data['@graph'])) {
        const article = data['@graph'].find(isArticleType);
        if (article) return article;
      }
    }
  } catch {
    // Invalid JSON-LD, silently continue
  }

  return undefined;
}

function isArticleType(obj: SchemaOrgData): boolean {
  if (!obj) return false;
  const type = obj['@type'];
  if (!type) return false;

  const articleTypes = ['Article', 'NewsArticle', 'BlogPosting', 'ScholarlyArticle', 'WebPage'];
  if (typeof type === 'string') return articleTypes.includes(type);
  if (Array.isArray(type)) return type.some(t => articleTypes.includes(t));

  return false;
}

/**
 * Process content for sending to Gemini
 * - Removes excessive whitespace
 * - Estimates token count (for display only)
 * - NO TRUNCATION - all content is sent to the LLM
 */
function processContentForGemini(text: string): { text: string; estimatedTokens: number; isTruncated: boolean } {
  // Clean whitespace only - no truncation!
  const cleaned = text
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0)
    .join('\n\n');

  // Estimate tokens (for display purposes only)
  const estimatedTokens = Math.ceil(cleaned.length / CHARS_PER_TOKEN);

  // Return full content - never truncate
  return {
    text: cleaned,
    estimatedTokens,
    isTruncated: false  // Always false now
  };
}

function isValidUrl(url: string): boolean {
  try {
    new URL(url);
    return true;
  } catch {
    return false;
  }
}

// Permission iframe ID
const PERMISSION_IFRAME_ID = 'webtalk-permission-iframe';

/**
 * Inject a hidden iframe to request microphone permission
 * The iframe runs in the extension context so Chrome shows
 * "WebTalk AI wants to use your microphone"
 */
function injectPermissionIframe(): Promise<boolean> {
  return new Promise((resolve) => {
    // Remove existing iframe if any
    const existing = document.getElementById(PERMISSION_IFRAME_ID);
    if (existing) existing.remove();

    // Create hidden iframe
    const iframe = document.createElement('iframe');
    iframe.id = PERMISSION_IFRAME_ID;
    iframe.setAttribute('hidden', 'hidden');
    iframe.setAttribute('allow', 'microphone');
    iframe.style.cssText = 'width:0;height:0;border:none;position:absolute;';
    iframe.src = chrome.runtime.getURL('src/permissions/request-permissions.html');

    // Listen for response from iframe
    const messageHandler = (event: MessageEvent) => {
      if (event.data?.type === 'WEBTALK_PERMISSION_GRANTED') {
        console.log('[WebTalk AI] Microphone permission granted via iframe');
        window.removeEventListener('message', messageHandler);
        iframe.remove();
        resolve(true);
      } else if (event.data?.type === 'WEBTALK_PERMISSION_DENIED') {
        console.log('[WebTalk AI] Microphone permission denied:', event.data.error);
        window.removeEventListener('message', messageHandler);
        iframe.remove();
        resolve(false);
      }
    };

    window.addEventListener('message', messageHandler);

    // Timeout after 30 seconds
    setTimeout(() => {
      window.removeEventListener('message', messageHandler);
      if (document.getElementById(PERMISSION_IFRAME_ID)) {
        iframe.remove();
        resolve(false);
      }
    }, 30000);

    // Inject iframe
    document.body.appendChild(iframe);
    console.log('[WebTalk AI] Permission iframe injected');
  });
}

// Debug Modal - injected into page DOM for full-screen display
const DEBUG_MODAL_ID = 'webtalk-debug-modal';

/**
 * Create and inject the debug modal into the page DOM
 */
function showDebugModal(content: ContentExtractionResult): void {
  // Remove existing modal if any
  const existing = document.getElementById(DEBUG_MODAL_ID);
  if (existing) existing.remove();

  // Create modal container with Shadow DOM for style isolation
  const modalContainer = document.createElement('div');
  modalContainer.id = DEBUG_MODAL_ID;
  const shadow = modalContainer.attachShadow({ mode: 'closed' });

  // Modal styles
  const styles = document.createElement('style');
  styles.textContent = `
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }
    .modal-overlay {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      background: rgba(0, 0, 0, 0.9);
      z-index: 2147483647;
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    }
    .modal-content {
      background: #1a1a2e;
      border: 1px solid #3d3d5c;
      border-radius: 12px;
      width: 90vw;
      height: 90vh;
      max-width: 1200px;
      display: flex;
      flex-direction: column;
      color: #ffffff;
    }
    .modal-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 16px 20px;
      border-bottom: 1px solid #3d3d5c;
      flex-shrink: 0;
    }
    .modal-header h2 {
      font-size: 18px;
      font-weight: 600;
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .modal-header h2 .badge {
      background: #6366f1;
      padding: 4px 10px;
      border-radius: 12px;
      font-size: 12px;
      font-weight: 500;
    }
    .modal-header h2 .badge.youtube {
      background: #ff0000;
    }
    .modal-close {
      background: #2d2d44;
      border: none;
      color: #ffffff;
      cursor: pointer;
      padding: 8px 16px;
      border-radius: 6px;
      font-size: 14px;
      transition: background 0.2s;
    }
    .modal-close:hover {
      background: #3d3d5c;
    }
    .modal-body {
      padding: 20px;
      overflow: auto;
      flex: 1;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 16px;
      margin-bottom: 20px;
    }
    .meta-item {
      background: #2d2d44;
      padding: 12px;
      border-radius: 8px;
    }
    .meta-label {
      font-size: 11px;
      color: #8b8b9e;
      margin-bottom: 4px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    .meta-value {
      font-size: 14px;
      color: #ffffff;
      word-break: break-word;
    }
    .meta-value.warning {
      color: #f97316;
    }
    .meta-value.success {
      color: #22c55e;
    }
    .divider {
      height: 1px;
      background: #3d3d5c;
      margin: 20px 0;
    }
    .content-section h3 {
      font-size: 14px;
      color: #8b8b9e;
      margin-bottom: 12px;
    }
    .content-preview {
      background: #2d2d44;
      padding: 16px;
      border-radius: 8px;
      font-size: 13px;
      line-height: 1.6;
      white-space: pre-wrap;
      word-break: break-word;
      max-height: 50vh;
      overflow: auto;
      font-family: 'SF Mono', Monaco, 'Cascadia Code', 'Roboto Mono', monospace;
    }
    .warnings-list {
      background: rgba(249, 115, 22, 0.1);
      border: 1px solid #f97316;
      border-radius: 8px;
      padding: 12px;
      margin-bottom: 20px;
    }
    .warnings-list h4 {
      color: #f97316;
      font-size: 12px;
      margin-bottom: 8px;
    }
    .warnings-list ul {
      list-style: none;
      font-size: 12px;
      color: #fca5a5;
    }
    .warnings-list li {
      margin-bottom: 4px;
    }
    .images-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
      gap: 12px;
      margin-top: 12px;
    }
    .image-item {
      background: #2d2d44;
      border-radius: 8px;
      overflow: hidden;
    }
    .image-item img {
      width: 100%;
      height: 120px;
      object-fit: cover;
      display: block;
    }
    .image-info {
      padding: 8px;
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      font-size: 10px;
    }
    .image-index {
      background: #6366f1;
      padding: 2px 6px;
      border-radius: 4px;
      font-weight: 600;
    }
    .image-alt {
      color: #8b8b9e;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      max-width: 100px;
    }
    .image-size {
      color: #6b7280;
    }
  `;

  // Build modal HTML
  const isYouTube = content.isYouTube || content.extractionSource === 'youtube-transcript';
  const badgeClass = isYouTube ? 'badge youtube' : 'badge';
  const badgeText = isYouTube ? 'YouTube' : content.extractionSource;

  let metaHtml = `
    <div class="meta-item">
      <div class="meta-label">Title</div>
      <div class="meta-value">${escapeHtml(content.title)}</div>
    </div>
    <div class="meta-item">
      <div class="meta-label">URL</div>
      <div class="meta-value">${escapeHtml(content.url)}</div>
    </div>
  `;

  if (content.author || content.channelName) {
    metaHtml += `
      <div class="meta-item">
        <div class="meta-label">${isYouTube ? 'Channel' : 'Author'}</div>
        <div class="meta-value">${escapeHtml(content.author || content.channelName || '')}</div>
      </div>
    `;
  }


  metaHtml += `
    <div class="meta-item">
      <div class="meta-label">Content Length</div>
      <div class="meta-value">${content.contentLength.toLocaleString()} characters</div>
    </div>
    <div class="meta-item">
      <div class="meta-label">Estimated Tokens</div>
      <div class="meta-value ${content.isTruncated ? 'warning' : 'success'}">${content.estimatedTokens.toLocaleString()}${content.isTruncated ? ' (truncated)' : ''}</div>
    </div>
    <div class="meta-item">
      <div class="meta-label">Images</div>
      <div class="meta-value">${content.images?.length || 0} found</div>
    </div>
    <div class="meta-item">
      <div class="meta-label">Extraction Time</div>
      <div class="meta-value">${content.extractionTimeMs.toFixed(0)}ms</div>
    </div>
  `;

  let warningsHtml = '';
  if (content.warnings && content.warnings.length > 0) {
    warningsHtml = `
      <div class="warnings-list">
        <h4>⚠️ Warnings</h4>
        <ul>
          ${content.warnings.map(w => `<li>${escapeHtml(w)}</li>`).join('')}
        </ul>
      </div>
    `;
  }

  // Show EXACTLY what the LLM receives - no truncation in preview
  const previewText = content.textContent;

  // Build images section if there are images
  let imagesHtml = '';
  if (content.images && content.images.length > 0) {
    const imageItems = content.images.map((img, index) => `
      <div class="image-item">
        <img src="${escapeHtml(img.src)}" alt="${escapeHtml(img.alt)}" loading="lazy" />
        <div class="image-info">
          <span class="image-index">#${index + 1}</span>
          ${img.alt ? `<span class="image-alt">${escapeHtml(img.alt.substring(0, 50))}${img.alt.length > 50 ? '...' : ''}</span>` : ''}
          ${img.width && img.height ? `<span class="image-size">${img.width}×${img.height}</span>` : ''}
        </div>
      </div>
    `).join('');

    imagesHtml = `
      <div class="divider"></div>
      <div class="content-section">
        <h3>Images (${content.images.length}) - will be sent to AI</h3>
        <div class="images-grid">
          ${imageItems}
        </div>
      </div>
    `;
  }

  const modalHtml = `
    <div class="modal-overlay">
      <div class="modal-content">
        <div class="modal-header">
          <h2>
            Extracted Content
            <span class="${badgeClass}">${badgeText}</span>
          </h2>
          <button class="modal-close">Close (Esc)</button>
        </div>
        <div class="modal-body">
          ${warningsHtml}
          <div class="meta-grid">
            ${metaHtml}
          </div>
          ${imagesHtml}
          <div class="divider"></div>
          <div class="content-section">
            <h3>Text content sent to AI</h3>
            <pre class="content-preview">${escapeHtml(previewText)}</pre>
          </div>
        </div>
      </div>
    </div>
  `;

  // Create modal element
  const modalElement = document.createElement('div');
  modalElement.innerHTML = modalHtml;

  shadow.appendChild(styles);
  shadow.appendChild(modalElement);

  // Close handlers
  const closeModal = () => modalContainer.remove();

  const closeButton = shadow.querySelector('.modal-close');
  closeButton?.addEventListener('click', closeModal);

  const overlay = shadow.querySelector('.modal-overlay');
  overlay?.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal();
  });

  // ESC key handler
  const escHandler = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      closeModal();
      document.removeEventListener('keydown', escHandler);
    }
  };
  document.addEventListener('keydown', escHandler);

  // Inject into page
  document.body.appendChild(modalContainer);
}

/**
 * Escape HTML to prevent XSS
 */
function escapeHtml(text: string): string {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// Message handler - listen for requests from service worker
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'PING') {
    sendResponse({ success: true });
    return false;
  }

  if (message.type === 'EXTRACT_CONTENT') {
    const includeBase64Images = message.includeImages === true;

    extractContent()
      .then(async (result) => {
        // If includeImages is true, convert images to base64 for LLM
        if (includeBase64Images && result.images && result.images.length > 0) {
          console.log('[WebTalk] Converting images to base64 for LLM...');
          result.images = await processImagesForLLM(result.images);
        }
        sendResponse(result);
      })
      .catch(error => {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        sendResponse({
          success: false,
          title: document.title,
          content: '',
          textContent: '',
          url: window.location.href,
          language: 'en',
          contentLength: 0,
          estimatedTokens: 0,
          extractionSource: 'fallback',
          extractionTimeMs: 0,
          isTruncated: false,
          warnings: [`Extraction failed: ${errorMessage}`],
          images: []
        } as ContentExtractionResult);
      });
    return true; // Keep channel open for async response
  }

  if (message.type === 'SHOW_DEBUG_MODAL') {
    extractContent()
      .then(result => {
        showDebugModal(result);
        sendResponse({ success: true });
      })
      .catch(error => {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        sendResponse({ success: false, error: errorMessage });
      });
    return true;
  }

  if (message.type === 'REQUEST_MICROPHONE_PERMISSION') {
    console.log('[WebTalk AI] Received permission request');
    injectPermissionIframe().then((granted) => {
      sendResponse({ granted });
    });
    return true; // Keep channel open for async response
  }

  return false;
});

console.log('[WebTalk AI] Content script loaded');
