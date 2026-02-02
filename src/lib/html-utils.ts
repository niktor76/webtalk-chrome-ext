// HTML utility functions for safe content handling

/**
 * Escape HTML to prevent XSS
 * Uses string replacement to escape all special characters including quotes,
 * which is necessary for safe use in HTML attributes.
 */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
