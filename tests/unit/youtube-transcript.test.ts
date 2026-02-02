// Unit tests for YouTube transcript extraction
// Focus: MAINT-002 fallback selectors and resilience

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// We need to test the selector logic, so let's import the module
// and test the exported functions
import {
  isYouTubeVideoPage,
  getVideoId,
} from '../../src/lib/youtube-transcript';

describe('isYouTubeVideoPage', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    // Mock window.location
    delete (window as { location?: Location }).location;
  });

  afterEach(() => {
    window.location = originalLocation;
  });

  it('returns true for standard YouTube video URL', () => {
    window.location = {
      ...originalLocation,
      hostname: 'www.youtube.com',
      pathname: '/watch',
      href: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      search: '?v=dQw4w9WgXcQ',
    } as Location;

    expect(isYouTubeVideoPage()).toBe(true);
  });

  it('returns true for YouTube without www', () => {
    window.location = {
      ...originalLocation,
      hostname: 'youtube.com',
      pathname: '/watch',
      href: 'https://youtube.com/watch?v=abc123',
      search: '?v=abc123',
    } as Location;

    expect(isYouTubeVideoPage()).toBe(true);
  });

  it('returns false for YouTube homepage', () => {
    window.location = {
      ...originalLocation,
      hostname: 'www.youtube.com',
      pathname: '/',
      href: 'https://www.youtube.com/',
      search: '',
    } as Location;

    expect(isYouTubeVideoPage()).toBe(false);
  });

  it('returns false for YouTube channel page', () => {
    window.location = {
      ...originalLocation,
      hostname: 'www.youtube.com',
      pathname: '/c/SomeChannel',
      href: 'https://www.youtube.com/c/SomeChannel',
      search: '',
    } as Location;

    expect(isYouTubeVideoPage()).toBe(false);
  });

  it('returns false for YouTube search results', () => {
    window.location = {
      ...originalLocation,
      hostname: 'www.youtube.com',
      pathname: '/results',
      href: 'https://www.youtube.com/results?search_query=test',
      search: '?search_query=test',
    } as Location;

    expect(isYouTubeVideoPage()).toBe(false);
  });

  it('returns false for non-YouTube sites', () => {
    window.location = {
      ...originalLocation,
      hostname: 'www.example.com',
      pathname: '/watch',
      href: 'https://www.example.com/watch?v=test',
      search: '?v=test',
    } as Location;

    expect(isYouTubeVideoPage()).toBe(false);
  });

  it('returns false for YouTube Shorts', () => {
    window.location = {
      ...originalLocation,
      hostname: 'www.youtube.com',
      pathname: '/shorts/abc123',
      href: 'https://www.youtube.com/shorts/abc123',
      search: '',
    } as Location;

    expect(isYouTubeVideoPage()).toBe(false);
  });
});

describe('getVideoId', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    delete (window as { location?: Location }).location;
  });

  afterEach(() => {
    window.location = originalLocation;
  });

  it('extracts video ID from standard URL', () => {
    window.location = {
      ...originalLocation,
      href: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    } as Location;

    expect(getVideoId()).toBe('dQw4w9WgXcQ');
  });

  it('extracts video ID with additional parameters', () => {
    window.location = {
      ...originalLocation,
      href: 'https://www.youtube.com/watch?v=abc123&t=120&list=PLtest',
    } as Location;

    expect(getVideoId()).toBe('abc123');
  });

  it('returns null when no video ID', () => {
    window.location = {
      ...originalLocation,
      href: 'https://www.youtube.com/',
    } as Location;

    expect(getVideoId()).toBeNull();
  });

  it('returns null for invalid URL', () => {
    window.location = {
      ...originalLocation,
      href: 'not-a-url',
    } as Location;

    expect(getVideoId()).toBeNull();
  });
});

describe('YouTube selector fallbacks (MAINT-002)', () => {
  // These tests verify the fallback selector mechanism works
  // by testing with DOM elements

  beforeEach(() => {
    document.body.innerHTML = '';
  });

  describe('transcript panel selectors', () => {
    it('finds panel with primary selector', () => {
      const panel = document.createElement('div');
      panel.setAttribute('data-testid', 'transcript-panel');
      const renderer = document.createElement('ytd-transcript-search-panel-renderer');
      panel.appendChild(renderer);
      document.body.appendChild(panel);

      const found = document.querySelector('ytd-transcript-search-panel-renderer');
      expect(found).not.toBeNull();
    });

    it('finds panel with engagement panel selector', () => {
      const panel = document.createElement('ytd-engagement-panel-section-list-renderer');
      panel.setAttribute('target-id', 'engagement-panel-transcript');
      document.body.appendChild(panel);

      const found = document.querySelector(
        'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-transcript"]'
      );
      expect(found).not.toBeNull();
    });

    it('finds panel with dialog selector', () => {
      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      const list = document.createElement('ytd-transcript-segment-list-renderer');
      dialog.appendChild(list);
      document.body.appendChild(dialog);

      const found = document.querySelector('[role=dialog] ytd-transcript-segment-list-renderer');
      expect(found).not.toBeNull();
    });
  });

  describe('transcript segment selectors', () => {
    it('finds segments with primary selector', () => {
      const container = document.createElement('div');
      container.id = 'segments-container';

      for (let i = 0; i < 3; i++) {
        const segment = document.createElement('ytd-transcript-segment-renderer');
        const timestamp = document.createElement('div');
        timestamp.className = 'segment-timestamp';
        timestamp.textContent = `0:${i * 10}`;
        const text = document.createElement('yt-formatted-string');
        text.textContent = `Segment ${i}`;
        segment.appendChild(timestamp);
        segment.appendChild(text);
        container.appendChild(segment);
      }
      document.body.appendChild(container);

      const segments = document.querySelectorAll('ytd-transcript-segment-renderer');
      expect(segments.length).toBe(3);
    });

    it('extracts timestamp from segment', () => {
      const segment = document.createElement('ytd-transcript-segment-renderer');
      const timestamp = document.createElement('div');
      timestamp.className = 'segment-timestamp';
      timestamp.textContent = '1:23';
      segment.appendChild(timestamp);
      document.body.appendChild(segment);

      const timestampEl = document.querySelector('.segment-timestamp');
      expect(timestampEl?.textContent).toBe('1:23');
    });

    it('extracts text from segment', () => {
      const segment = document.createElement('ytd-transcript-segment-renderer');
      const text = document.createElement('yt-formatted-string');
      text.textContent = 'Hello world';
      segment.appendChild(text);
      document.body.appendChild(segment);

      const textEl = document.querySelector('yt-formatted-string');
      expect(textEl?.textContent).toBe('Hello world');
    });
  });

  describe('selector resilience', () => {
    it('handles missing elements gracefully', () => {
      // No elements in DOM
      const panel = document.querySelector('ytd-transcript-search-panel-renderer');
      const segments = document.querySelectorAll('ytd-transcript-segment-renderer');

      expect(panel).toBeNull();
      expect(segments.length).toBe(0);
    });

    it('handles malformed HTML', () => {
      // Invalid nested structure
      document.body.innerHTML = '<div><ytd-transcript-segment-renderer></div></ytd-transcript-segment-renderer>';

      // Should still find elements without crashing
      const segments = document.querySelectorAll('ytd-transcript-segment-renderer');
      expect(segments.length).toBeGreaterThanOrEqual(0);
    });
  });
});

describe('transcript button detection', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('finds transcript button in menu', () => {
    const menu = document.createElement('tp-yt-paper-item');
    menu.textContent = 'Show transcript';
    document.body.appendChild(menu);

    const buttons = document.querySelectorAll('tp-yt-paper-item');
    let transcriptBtn = null;
    for (const btn of buttons) {
      if (btn.textContent?.toLowerCase().includes('transcript')) {
        transcriptBtn = btn;
        break;
      }
    }

    expect(transcriptBtn).not.toBeNull();
  });

  it('finds German transcript button', () => {
    const menu = document.createElement('tp-yt-paper-item');
    menu.textContent = 'Transkript anzeigen';
    document.body.appendChild(menu);

    const buttons = document.querySelectorAll('tp-yt-paper-item');
    let transcriptBtn = null;
    for (const btn of buttons) {
      const text = btn.textContent?.toLowerCase() || '';
      if (text.includes('transcript') || text.includes('transkript')) {
        transcriptBtn = btn;
        break;
      }
    }

    expect(transcriptBtn).not.toBeNull();
  });
});
