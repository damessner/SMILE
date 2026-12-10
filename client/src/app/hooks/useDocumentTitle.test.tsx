import React from 'react';
import { render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_DOCUMENT_TITLE,
  formatDocumentTitle,
  useDocumentTitle,
} from './useDocumentTitle';

function TitleHarness({ title }: { title: string }) {
  useDocumentTitle(title);
  return null;
}

describe('formatDocumentTitle', () => {
  it('places the active view first and SMILE last', () => {
    expect(formatDocumentTitle('Anmeldung')).toBe('Anmeldung | SMILE');
    expect(formatDocumentTitle('Schulalltag (3a)')).toBe('Schulalltag (3a) | SMILE');
  });

  it('returns the default fallback title when the view title is empty', () => {
    expect(formatDocumentTitle('')).toBe(DEFAULT_DOCUMENT_TITLE);
    expect(formatDocumentTitle('   ')).toBe(DEFAULT_DOCUMENT_TITLE);
    expect(formatDocumentTitle(null)).toBe(DEFAULT_DOCUMENT_TITLE);
    expect(formatDocumentTitle(undefined)).toBe(DEFAULT_DOCUMENT_TITLE);
  });

  it('does not double-append the app name when already formatted', () => {
    expect(formatDocumentTitle('Statistik | SMILE')).toBe('Statistik | SMILE');
    expect(formatDocumentTitle(DEFAULT_DOCUMENT_TITLE)).toBe(DEFAULT_DOCUMENT_TITLE);
  });
});

describe('useDocumentTitle', () => {
  afterEach(() => {
    document.title = DEFAULT_DOCUMENT_TITLE;
  });

  it('updates document.title on mount and prop changes, and restores the fallback on unmount', () => {
    document.title = DEFAULT_DOCUMENT_TITLE;
    const { rerender, unmount } = render(<TitleHarness title="Anmeldung" />);
    expect(document.title).toBe('Anmeldung | SMILE');

    rerender(<TitleHarness title="Bewertung (3a)" />);
    expect(document.title).toBe('Bewertung (3a) | SMILE');

    unmount();
    expect(document.title).toBe(DEFAULT_DOCUMENT_TITLE);
  });
});
