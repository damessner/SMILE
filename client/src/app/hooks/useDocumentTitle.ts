import { useEffect } from 'react';

export const APP_TITLE = 'SMILE';
export const DEFAULT_DOCUMENT_TITLE = 'SMILE — Bewertung & Konferenz';

/**
 * Formats a German page title following WCAG G88 & G127:
 * active view first, application name last (e.g. "Schulalltag (3a) | SMILE").
 */
export function formatDocumentTitle(viewTitle?: string | null): string {
  const trimmed = viewTitle?.trim();
  if (!trimmed) return DEFAULT_DOCUMENT_TITLE;
  if (trimmed === DEFAULT_DOCUMENT_TITLE || trimmed.endsWith(` | ${APP_TITLE}`)) {
    return trimmed;
  }
  return `${trimmed} | ${APP_TITLE}`;
}

/**
 * Synchronizes `document.title` with the active view and restores the
 * static fallback title from `client/index.html` on unmount.
 */
export function useDocumentTitle(title: string): void {
  useEffect(() => {
    document.title = formatDocumentTitle(title);
  }, [title]);

  useEffect(() => {
    return () => {
      document.title = DEFAULT_DOCUMENT_TITLE;
    };
  }, []);
}
