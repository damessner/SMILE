import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const INDEX_CSS = readFileSync(resolve(__dirname, 'index.css'), 'utf8');

describe('CSS scroll-padding tokens and reflow unsticking (WCAG 2.4.11 & 1.4.10)', () => {
  it('defines root layout tokens and applies scroll-padding on html', () => {
    expect(INDEX_CSS).toContain(
      '--chrome-top-offset: calc(64px + 48px + env(safe-area-inset-top, 0px) + 16px);',
    );
    expect(INDEX_CSS).toContain(
      '--chrome-bottom-offset: calc(64px + env(safe-area-inset-bottom, 0px));',
    );
    expect(INDEX_CSS).toContain('--bulk-bar-offset: 0px;');
    expect(INDEX_CSS).toContain('--toast-viewport-offset: 0px;');
    expect(INDEX_CSS).toContain('--grid-banner-offset: 0px;');
    expect(INDEX_CSS).toMatch(
      /:root\[data-has-class-nav='false'\]\s*\{\s*--chrome-top-offset:\s*calc\(64px \+ env\(safe-area-inset-top, 0px\) \+ 16px\);/,
    );
    expect(INDEX_CSS).toMatch(
      /@media \(min-width: 768px\)\s*\{\s*:root\s*\{\s*--chrome-bottom-offset:\s*0px;/,
    );
    expect(INDEX_CSS).toMatch(
      /html\s*\{\s*scroll-padding-top:\s*calc\(var\(--chrome-top-offset\) \+ var\(--grid-banner-offset\)\);\s*scroll-padding-bottom:\s*calc\(var\(--chrome-bottom-offset\) \+ max\(var\(--bulk-bar-offset\), var\(--toast-viewport-offset\)\) \+ 16px\);/,
    );
  });

  it('positions .bulk-action-bar above MobileBottomNav via --chrome-bottom-offset', () => {
    expect(INDEX_CSS).toMatch(
      /\.bulk-action-bar\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?bottom:\s*calc\(var\(--chrome-bottom-offset\) \+ 1\.25rem\);/,
    );
  });

  it('unsticks chrome bars and resets offsets in @media (max-height: 480px)', () => {
    const reflowMatch = /@media \(max-height: 480px\)\s*\{([\s\S]*?)\n\}/.exec(INDEX_CSS);
    expect(reflowMatch).not.toBeNull();
    const reflowBlock = reflowMatch?.[1] ?? '';
    expect(reflowBlock).toContain('--chrome-top-offset: 0px;');
    expect(reflowBlock).toContain('--chrome-bottom-offset: 0px;');
    expect(reflowBlock).toContain('--bulk-bar-offset: 0px;');
    expect(reflowBlock).toContain('--toast-viewport-offset: 0px;');
    expect(reflowBlock).toContain('--grid-banner-offset: 0px;');
    expect(reflowBlock).toContain('scroll-padding-top: 0px;');
    expect(reflowBlock).toContain('scroll-padding-bottom: 0px;');
    expect(reflowBlock).toContain('.app-header-chrome');
    expect(reflowBlock).toContain('.mobile-bottom-nav');
    expect(reflowBlock).toContain('position: static;');
    expect(reflowBlock).toContain('.bulk-action-bar');
  });
});
