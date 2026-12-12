import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const INDEX_CSS = readFileSync(resolve(__dirname, 'index.css'), 'utf8');

const PERSISTENT_COMPONENTS = [
  'app/components/AppHeader.tsx',
  'app/components/ClassNavBar.tsx',
  'components/beobachtungsGrid/GridBanners.tsx',
  'components/beobachtungsGrid/CriterionItemCell.tsx',
  'components/schulalltag/LernwerkstattPanel.tsx',
  'components/schulalltag/SchulalltagActionSheets.tsx',
  'components/Schulalltag.tsx',
  'components/BehaviorPyramid.tsx',
  'components/ConferenceVotingModal.tsx',
  'components/TimeoutEscalationModal.tsx',
  'features/webuntis/WebUntisView.tsx',
];

function parseDurationSeconds(token: string): number {
  const match = /^(\d+(?:\.\d+)?)(ms|s)$/.exec(token.trim());
  if (!match) {
    throw new Error(`Unrecognized CSS duration: ${token}`);
  }
  const value = Number.parseFloat(match[1]);
  return match[2] === 'ms' ? value / 1000 : value;
}

describe('WCAG 2.2 SC 2.2.2 motion accessibility', () => {
  it('defines --animate-attention-bounded with total duration <= 5.0 seconds', () => {
    const match = /--animate-attention-bounded\s*:\s*([^;]+);/.exec(INDEX_CSS);
    expect(match).not.toBeNull();

    const value = match![1].trim();
    expect(value).not.toContain('infinite');

    const parts = value.split(/\s+/);
    const durationToken = parts.find((part) => /^\d+(?:\.\d+)?(?:ms|s)$/.test(part));
    const iterationToken = parts.find((part) => /^\d+(?:\.\d+)?$/.test(part));

    expect(durationToken).toBeDefined();
    expect(iterationToken).toBeDefined();

    const totalSeconds = parseDurationSeconds(durationToken!) * Number.parseFloat(iterationToken!);
    expect(totalSeconds).toBeGreaterThan(0);
    expect(totalSeconds).toBeLessThanOrEqual(5.0);
  });

  it('removes retired infinite pulse tokens and keyframes from index.css', () => {
    const retiredTokens = [
      '--animate-pulse-soft',
      '--animate-softlock-pulse',
      '@keyframes pulse-soft',
      '@keyframes softlock-pulse',
    ];
    for (const token of retiredTokens) {
      expect(INDEX_CSS).not.toContain(token);
    }
  });

  it('preserves OS prefers-reduced-motion override and essential loading/transition tokens', () => {
    expect(INDEX_CSS).toContain('@media (prefers-reduced-motion: reduce)');
    expect(INDEX_CSS).toContain('animation-duration: 0.01ms !important');
    expect(INDEX_CSS).toContain('animation-iteration-count: 1 !important');
    expect(INDEX_CSS).toContain('--animate-loading-bar:');
    expect(INDEX_CSS).toContain('--animate-toast-in:');
    expect(INDEX_CSS).toContain('--animate-modal-in:');
    expect(INDEX_CSS).toContain('--animate-fade-in:');
    expect(INDEX_CSS).toContain('--animate-row-reveal:');
  });

  it('contains no infinite bounce or pulse classes in any of the 10 refactored components', () => {
    const forbiddenClasses = ['animate-bounce', 'animate-pulse-soft', 'animate-pulse'];
    for (const relPath of PERSISTENT_COMPONENTS) {
      const source = readFileSync(resolve(__dirname, relPath), 'utf8');
      for (const cls of forbiddenClasses) {
        const pattern = new RegExp(`\\b${cls}\\b`);
        expect(source, `${relPath} should not use ${cls}`).not.toMatch(pattern);
      }
    }
  });
});
