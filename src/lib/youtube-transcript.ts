// YouTube Transcript Extraction - DOM-based approach
// Based on working Tampermonkey script pattern
// Extracts captions by opening the transcript panel and scraping DOM elements

export interface TranscriptResult {
  videoId: string;
  videoTitle: string;
  channelName: string;
  transcript: string;
  segmentCount: number;
}

// Fallback selectors for YouTube transcript panel (YouTube updates UI frequently)
const TRANSCRIPT_PANEL_SELECTORS = [
  'ytd-transcript-search-panel-renderer',
  '[role=dialog] ytd-transcript-segment-list-renderer',
  'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-transcript"]',
  // Potential future selectors
  '[data-panel-type="transcript"]',
  '#transcript-panel',
];

const TRANSCRIPT_CONTAINER_SELECTORS = [
  '#segments-container',
  'ytd-transcript-segment-list-renderer',
  // Potential future selectors
  '[class*="transcript-segments"]',
  '[data-transcript-container]',
];

const TRANSCRIPT_SEGMENT_SELECTORS = [
  'ytd-transcript-segment-renderer',
  // Potential future selectors
  '[class*="transcript-segment"]',
  '[data-segment-type="transcript"]',
];

/**
 * Check if current page is a YouTube video page
 */
export function isYouTubeVideoPage(): boolean {
  return window.location.hostname.includes('youtube.com') &&
         window.location.pathname === '/watch' &&
         getVideoId() !== null;
}

/**
 * Extract video ID from current YouTube URL
 */
export function getVideoId(): string | null {
  try {
    return new URL(window.location.href).searchParams.get('v');
  } catch {
    return null;
  }
}

/**
 * Get video title from the page
 */
function getVideoTitle(): string {
  // Try meta tag first (most reliable)
  const metaTitle = document.querySelector('meta[name="title"]')?.getAttribute('content');
  if (metaTitle) return metaTitle;

  // Try h1 title element
  const h1Title = document.querySelector('h1.ytd-watch-metadata yt-formatted-string')?.textContent;
  if (h1Title) return h1Title.trim();

  // Fallback to document title
  return document.title.replace(' - YouTube', '').trim();
}

/**
 * Get channel name from the page
 */
function getChannelName(): string {
  // Try channel link
  const channelLink = document.querySelector('#channel-name a, ytd-channel-name a');
  if (channelLink?.textContent) return channelLink.textContent.trim();

  // Try meta tag
  const metaAuthor = document.querySelector('meta[name="author"]')?.getAttribute('content');
  if (metaAuthor) return metaAuthor;

  return 'Unknown Channel';
}

/**
 * Sleep helper
 */
function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Find element using fallback selectors
 */
function findWithFallback(selectors: string[], context: Element | Document = document): Element | null {
  for (const selector of selectors) {
    try {
      const element = context.querySelector(selector);
      if (element) {
        console.log('[YouTube Transcript] Found element with selector:', selector);
        return element;
      }
    } catch {
      // Invalid selector, skip
    }
  }
  return null;
}

/**
 * Open the transcript panel by clicking the transcript button
 */
async function openTranscriptPanel(): Promise<Element | null> {
  console.log('[YouTube Transcript] Looking for transcript panel...');

  // Check if panel is already open using fallback selectors
  let panel = findWithFallback(TRANSCRIPT_PANEL_SELECTORS);

  if (panel) {
    console.log('[YouTube Transcript] Panel already open');
    return panel;
  }

  // Find and click the transcript button
  // First try the "..." more actions menu
  const moreActionsBtn = document.querySelector('button[aria-label="More actions"], #button-shape button[aria-label="Weitere Aktionen"]') as HTMLElement;

  if (moreActionsBtn) {
    console.log('[YouTube Transcript] Clicking more actions button...');
    moreActionsBtn.click();
    await sleep(500);
  }

  // Look for transcript button/menu item
  const buttons = document.querySelectorAll('button, yt-formatted-string, tp-yt-paper-item, ytd-menu-service-item-renderer');
  let transcriptBtn: HTMLElement | null = null;

  for (const btn of buttons) {
    const text = (btn.textContent || '').toLowerCase();
    if (text.includes('transcript') || text.includes('transkript') || text.includes('show transcript')) {
      transcriptBtn = btn as HTMLElement;
      break;
    }
  }

  if (transcriptBtn) {
    console.log('[YouTube Transcript] Clicking transcript button...');
    transcriptBtn.click();
    await sleep(1500); // Wait for panel to load
  } else {
    console.log('[YouTube Transcript] No transcript button found');
    // Close the menu if we opened it
    document.body.click();
    return null;
  }

  // Check for panel again using fallback selectors
  panel = findWithFallback(TRANSCRIPT_PANEL_SELECTORS);

  if (panel) {
    console.log('[YouTube Transcript] Panel found after clicking button');
  } else {
    console.log('[YouTube Transcript] Panel not found - tried selectors:', TRANSCRIPT_PANEL_SELECTORS.join(', '));
  }

  return panel;
}

/**
 * Extract transcript text from the open panel
 */
function extractTranscriptFromPanel(panel: Element): { text: string; segmentCount: number } {
  console.log('[YouTube Transcript] Extracting transcript from panel...');

  // Find the segments container using fallback selectors
  const container = findWithFallback(TRANSCRIPT_CONTAINER_SELECTORS, panel);

  if (!container) {
    console.log('[YouTube Transcript] No segments container found - tried selectors:', TRANSCRIPT_CONTAINER_SELECTORS.join(', '));
    return { text: '', segmentCount: 0 };
  }

  // Get all segment elements using fallback selectors
  let segments: NodeListOf<Element> | null = null;
  for (const selector of TRANSCRIPT_SEGMENT_SELECTORS) {
    try {
      const found = container.querySelectorAll(selector);
      if (found.length > 0) {
        segments = found;
        console.log('[YouTube Transcript] Found segments with selector:', selector, 'count:', found.length);
        break;
      }
    } catch {
      // Invalid selector, skip
    }
  }

  if (!segments || segments.length === 0) {
    console.log('[YouTube Transcript] No segments found - tried selectors:', TRANSCRIPT_SEGMENT_SELECTORS.join(', '));
    return { text: '', segmentCount: 0 };
  }

  // Extract text from each segment
  const lines: string[] = [];

  segments.forEach((seg, index) => {
    // Get timestamp
    const timestampEl = seg.querySelector('.segment-timestamp');
    const timestamp = timestampEl?.textContent?.trim() || '';

    // Get text content
    const textEl = seg.querySelector('.segment-text, yt-formatted-string');
    const text = textEl?.textContent?.trim() || seg.textContent?.trim() || '';

    // Clean up the text (remove timestamp if it's included in text)
    const cleanText = text.replace(/^\d+:\d+\s*/, '').trim();

    if (cleanText) {
      if (timestamp) {
        lines.push(`[${timestamp}] ${cleanText}`);
      } else {
        lines.push(cleanText);
      }
    }

    // Log first few for debugging
    if (index < 3) {
      console.log(`[YouTube Transcript] Segment ${index}:`, { timestamp, text: cleanText.substring(0, 50) });
    }
  });

  return {
    text: lines.join('\n'),
    segmentCount: segments.length
  };
}

/**
 * Close the transcript panel to clean up
 */
function closeTranscriptPanel(): void {
  // Try to find and click the close button
  const closeBtn = document.querySelector(
    'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-transcript"] #visibility-button button'
  ) as HTMLElement;

  if (closeBtn) {
    closeBtn.click();
  }
}

/**
 * Main function: Fetch transcript from YouTube video
 */
export async function fetchTranscript(): Promise<TranscriptResult | null> {
  const videoId = getVideoId();
  if (!videoId) {
    console.error('[YouTube Transcript] No video ID found');
    return null;
  }

  console.log('[YouTube Transcript] Fetching transcript for video:', videoId);

  try {
    // Open the transcript panel
    const panel = await openTranscriptPanel();

    if (!panel) {
      console.log('[YouTube Transcript] Could not open transcript panel - video may not have captions');
      return null;
    }

    // Wait a bit more for content to fully render
    await sleep(500);

    // Extract transcript text
    const { text, segmentCount } = extractTranscriptFromPanel(panel);

    if (!text || segmentCount === 0) {
      console.log('[YouTube Transcript] No transcript content found in panel');
      closeTranscriptPanel();
      return null;
    }

    // Optionally close the panel (comment out if you want it to stay open)
    // closeTranscriptPanel();

    console.log('[YouTube Transcript] Successfully extracted transcript:', {
      segmentCount,
      textLength: text.length
    });

    return {
      videoId,
      videoTitle: getVideoTitle(),
      channelName: getChannelName(),
      transcript: text,
      segmentCount
    };

  } catch (error) {
    console.error('[YouTube Transcript] Error fetching transcript:', error);
    return null;
  }
}

/**
 * Check if transcripts are likely available (quick check without opening panel)
 */
export async function hasTranscripts(): Promise<boolean> {
  // Look for any indication of transcript availability
  // This is a heuristic - the actual check happens when we try to open the panel

  // Check if video has captions indicator
  const captionsButton = document.querySelector('.ytp-subtitles-button');
  if (captionsButton) {
    const title = captionsButton.getAttribute('title') || '';
    // If there's a subtitles button with options, transcripts are likely available
    if (title.toLowerCase().includes('subtitle') || title.toLowerCase().includes('untertitel')) {
      return true;
    }
  }

  // Check ytInitialPlayerResponse for caption tracks (quick check)
  try {
    const playerResponse = (window as unknown as Record<string, unknown>).ytInitialPlayerResponse as {
      captions?: {
        playerCaptionsTracklistRenderer?: {
          captionTracks?: unknown[];
        };
      };
    } | undefined;

    if (playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks) {
      const tracks = playerResponse.captions.playerCaptionsTracklistRenderer.captionTracks;
      return Array.isArray(tracks) && tracks.length > 0;
    }
  } catch {
    // Ignore errors, fall through to return true (will check properly when fetching)
  }

  // Default to true - actual availability will be checked when fetching
  return true;
}
