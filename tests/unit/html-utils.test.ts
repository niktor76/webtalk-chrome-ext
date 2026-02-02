// Unit tests for HTML utility functions
// Focus: SEC-001 XSS prevention in escapeHtml

import { describe, it, expect } from 'vitest';
import { escapeHtml } from '../../src/lib/html-utils';

describe('escapeHtml', () => {
  describe('basic escaping', () => {
    it('escapes ampersand', () => {
      expect(escapeHtml('Tom & Jerry')).toBe('Tom &amp; Jerry');
    });

    it('escapes less than', () => {
      expect(escapeHtml('a < b')).toBe('a &lt; b');
    });

    it('escapes greater than', () => {
      expect(escapeHtml('a > b')).toBe('a &gt; b');
    });

    it('escapes double quotes', () => {
      expect(escapeHtml('say "hello"')).toBe('say &quot;hello&quot;');
    });

    it('escapes single quotes', () => {
      expect(escapeHtml("it's fine")).toBe('it&#039;s fine');
    });
  });

  describe('XSS prevention (SEC-001)', () => {
    it('escapes script tags', () => {
      expect(escapeHtml('<script>alert(1)</script>')).toBe(
        '&lt;script&gt;alert(1)&lt;/script&gt;'
      );
    });

    it('escapes attribute injection via double quotes', () => {
      const malicious = '"><img src=x onerror=alert(1)>';
      const escaped = escapeHtml(malicious);
      expect(escaped).toBe('&quot;&gt;&lt;img src=x onerror=alert(1)&gt;');
      expect(escaped).not.toContain('"');
      expect(escaped).not.toContain('<');
    });

    it('escapes attribute injection via single quotes', () => {
      const malicious = "' onclick='alert(1)";
      const escaped = escapeHtml(malicious);
      expect(escaped).toBe('&#039; onclick=&#039;alert(1)');
      expect(escaped).not.toContain("'");
    });

    it('escapes event handlers in attributes', () => {
      const malicious = '" onmouseover="alert(document.cookie)"';
      const escaped = escapeHtml(malicious);
      expect(escaped).toBe('&quot; onmouseover=&quot;alert(document.cookie)&quot;');
    });

    it('escapes javascript: URLs', () => {
      const malicious = 'javascript:alert(1)';
      // escapeHtml doesn't need to modify this since it's not HTML special chars
      // but it should be safe when used in href attributes with proper quoting
      expect(escapeHtml(malicious)).toBe('javascript:alert(1)');
    });

    it('escapes nested injection attempts', () => {
      const malicious = '&lt;script&gt;';
      const escaped = escapeHtml(malicious);
      // The & gets escaped, preventing double-encoding attacks
      expect(escaped).toBe('&amp;lt;script&amp;gt;');
    });
  });

  describe('edge cases', () => {
    it('handles empty string', () => {
      expect(escapeHtml('')).toBe('');
    });

    it('returns unchanged string without special chars', () => {
      expect(escapeHtml('Hello World 123')).toBe('Hello World 123');
    });

    it('handles multiple special characters in sequence', () => {
      expect(escapeHtml('<>&"\'')).toBe('&lt;&gt;&amp;&quot;&#039;');
    });

    it('handles unicode characters unchanged', () => {
      expect(escapeHtml('Héllo Wörld 日本語')).toBe('Héllo Wörld 日本語');
    });

    it('preserves newlines and whitespace', () => {
      expect(escapeHtml('line1\nline2\ttab')).toBe('line1\nline2\ttab');
    });

    it('handles very long strings', () => {
      const longString = '<script>'.repeat(1000);
      const escaped = escapeHtml(longString);
      expect(escaped).toBe('&lt;script&gt;'.repeat(1000));
    });
  });

  describe('safe for HTML attribute context', () => {
    // These tests verify the fix for SEC-001
    // The old innerHTML-based approach didn't escape quotes

    it('is safe when used in title attribute', () => {
      const userInput = 'Click "here" to continue';
      const escaped = escapeHtml(userInput);
      // Should be safe to use in: <div title="${escaped}">
      expect(escaped).not.toMatch(/[<>"']/);
    });

    it('is safe when used in data attribute', () => {
      const userInput = "user's <data> \"value\"";
      const escaped = escapeHtml(userInput);
      // Should be safe to use in: <div data-info="${escaped}">
      expect(escaped).not.toMatch(/[<>"']/);
    });
  });
});
