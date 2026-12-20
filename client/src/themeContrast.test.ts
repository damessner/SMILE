import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const INDEX_CSS = readFileSync(resolve(__dirname, 'index.css'), 'utf8');

/**
 * Extracts the body of a CSS block starting immediately after `headerPattern`.
 * Handles nested `{ ... }` (e.g. `@keyframes` inside `@theme`) without cutting early.
 */
function extractBlock(css: string, headerPattern: RegExp): string {
  const match = headerPattern.exec(css);
  if (!match) {
    throw new Error(`Could not find CSS block matching ${headerPattern}`);
  }
  const openIdx = match.index + match[0].length - 1;
  let depth = 0;
  for (let i = openIdx; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}') {
      depth--;
      if (depth === 0) {
        return css.slice(openIdx + 1, i);
      }
    }
  }
  throw new Error(`Unclosed CSS block for ${headerPattern}`);
}

/** Parses top-level `--name: value;` custom properties from a CSS block. */
function parseCustomProperties(block: string): Record<string, string> {
  const vars: Record<string, string> = {};
  let depth = 0;
  for (const rawLine of block.split('\n')) {
    const line = rawLine.replace(/\/\*.*?\*\//g, '');
    for (const ch of line) {
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
    }
    if (depth !== 0) continue;
    const m = /^\s*(--[\w-]+)\s*:\s*([^;]+);/.exec(line);
    if (m) {
      vars[m[1]] = m[2].trim();
    }
  }
  return vars;
}

/** Tailwind v4 default slate primitives used when a theme does not override them. */
const TAILWIND_DEFAULT_SLATE: Record<string, string> = {
  '--color-slate-50': '#f8fafc',
  '--color-slate-100': '#f1f5f9',
  '--color-slate-200': '#e2e8f0',
  '--color-slate-300': '#cbd5e1',
  '--color-slate-400': '#94a3b8',
  '--color-slate-500': '#64748b',
  '--color-slate-600': '#475569',
  '--color-slate-700': '#334155',
  '--color-slate-800': '#1e293b',
  '--color-slate-900': '#0f172a',
  '--color-slate-950': '#020617',
};

function resolveToken(
  name: string,
  tokens: Record<string, string>,
  seen = new Set<string>(),
): string {
  if (seen.has(name)) {
    throw new Error(`Circular CSS variable reference: ${name}`);
  }
  seen.add(name);
  const raw = tokens[name];
  if (!raw) {
    throw new Error(`Undefined CSS token: ${name}`);
  }
  const varMatch = /^var\((--[\w-]+)\)$/.exec(raw);
  if (varMatch) {
    return resolveToken(varMatch[1], tokens, seen);
  }
  return raw;
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    throw new Error(`Expected 6-digit hex color, got "${hex}"`);
  }
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

const darkBase = {
  ...TAILWIND_DEFAULT_SLATE,
  ...parseCustomProperties(extractBlock(INDEX_CSS, /@theme\s*\{/)),
};

const lightTokens = {
  ...darkBase,
  ...parseCustomProperties(
    extractBlock(
      INDEX_CSS,
      /\[data-theme='light'\]:not\(\[data-force-dark\]\):not\(\[data-mode='beamer'\]\)\s*\{/,
    ),
  ),
};

const beamerTokens = {
  ...darkBase,
  ...parseCustomProperties(
    extractBlock(INDEX_CSS, /\[data-force-dark\],\s*\[data-mode='beamer'\]\s*\{/),
  ),
};

const THEMES: Array<{ name: string; tokens: Record<string, string> }> = [
  { name: 'dark (default)', tokens: darkBase },
  { name: 'light', tokens: lightTokens },
  { name: 'force-dark / beamer', tokens: beamerTokens },
];

const WCAG_AA_NORMAL_TEXT = 4.5;
const WCAG_AA_NON_TEXT = 3.0;

const SURFACE_LEVELS = [
  { name: 'surface-lowest', token: '--color-surface-lowest' },
  { name: 'surface-0', token: '--color-surface-0' },
  { name: 'surface-1', token: '--color-surface-1' },
  { name: 'surface-2', token: '--color-surface-2' },
  { name: 'surface-3', token: '--color-surface-3' },
] as const;

const CONTRAST_PAIRS: Array<{ label: string; fg: string; bg: string; minRatio?: number }> = [
  // Button component tokens
  { label: 'btn-primary', fg: '--btn-primary-fg', bg: '--btn-primary-bg' },
  { label: 'btn-secondary', fg: '--btn-secondary-fg', bg: '--btn-secondary-bg' },
  { label: 'btn-danger', fg: '--btn-danger-fg', bg: '--btn-danger-bg' },
  { label: 'btn-success', fg: '--btn-success-fg', bg: '--btn-success-bg' },
  { label: 'btn-info', fg: '--btn-info-fg', bg: '--btn-info-bg' },
  // Accent pair (used by segmented active items, primary badges, etc.)
  { label: 'on-accent / accent', fg: '--color-on-accent', bg: '--color-accent' },
  // Surface text tokens
  { label: 'on-surface / surface-0', fg: '--color-on-surface', bg: '--color-surface-0' },
  { label: 'on-surface / surface-1', fg: '--color-on-surface', bg: '--color-surface-1' },
  { label: 'on-surface / surface-2', fg: '--color-on-surface', bg: '--color-surface-2' },
  {
    label: 'on-surface-variant / surface-0',
    fg: '--color-on-surface-variant',
    bg: '--color-surface-0',
  },
  {
    label: 'on-surface-variant / surface-1',
    fg: '--color-on-surface-variant',
    bg: '--color-surface-1',
  },
  {
    label: 'on-surface-variant / surface-2',
    fg: '--color-on-surface-variant',
    bg: '--color-surface-2',
  },
  // Muted text & placeholder tokens across all five surface levels (WCAG 1.4.3 — >= 4.5:1)
  ...SURFACE_LEVELS.map(({ name, token }) => ({
    label: `on-surface-muted / ${name}`,
    fg: '--color-on-surface-muted',
    bg: token,
  })),
  { label: 'field-placeholder / field-bg', fg: '--field-placeholder', bg: '--field-bg' },
  // Heatmap & card counter tokens
  { label: 'heat-hot-fg / critical', fg: '--heat-hot-fg', bg: '--color-critical' },
  { label: 'card-count-green', fg: '--card-count-green-fg', bg: '--card-count-green-bg' },
  { label: 'card-count-amber', fg: '--card-count-amber-fg', bg: '--card-count-amber-bg' },
  { label: 'card-count-rose', fg: '--card-count-rose-fg', bg: '--card-count-rose-bg' },
  { label: 'card-count-orange', fg: '--card-count-orange-fg', bg: '--card-count-orange-bg' },
  { label: 'card-count-sky', fg: '--card-count-sky-fg', bg: '--card-count-sky-bg' },
  // Interactive control borders across all five surface levels (WCAG 1.4.11 — >= 3.0:1)
  ...SURFACE_LEVELS.map(({ name, token }) => ({
    label: `field-border / ${name}`,
    fg: '--field-border',
    bg: token,
    minRatio: WCAG_AA_NON_TEXT,
  })),
  ...SURFACE_LEVELS.map(({ name, token }) => ({
    label: `btn-secondary-border / ${name}`,
    fg: '--btn-secondary-border',
    bg: token,
    minRatio: WCAG_AA_NON_TEXT,
  })),
];

describe('SMILE theme token WCAG AA contrast', () => {
  for (const theme of THEMES) {
    describe(theme.name, () => {
      for (const pair of CONTRAST_PAIRS) {
        it(`${pair.label} meets WCAG AA (>= ${pair.minRatio ?? WCAG_AA_NORMAL_TEXT}:1)`, () => {
          const fg = resolveToken(pair.fg, theme.tokens);
          const bg = resolveToken(pair.bg, theme.tokens);
          const ratio = contrastRatio(fg, bg);
          expect(
            ratio,
            `${theme.name} ${pair.label}: ${fg} on ${bg} has contrast ${ratio.toFixed(2)}:1`,
          ).toBeGreaterThanOrEqual(pair.minRatio ?? WCAG_AA_NORMAL_TEXT);
        });
      }
    });
  }

  it('uses var(--color-on-accent) for active segmented items without a hardcoded hex color override', () => {
    const activeRule = extractBlock(
      INDEX_CSS,
      /\.segmented-item\[aria-current='true'\],\s*\.segmented-item\[aria-pressed='true'\](?:,\s*\.segmented-item\[aria-selected='true'\])?\s*\{/,
    );
    expect(activeRule).toContain('background-color: var(--color-accent)');
    expect(activeRule).toContain('color: var(--color-on-accent)');
    expect(activeRule).not.toMatch(/color:\s*#/i);
    expect(INDEX_CSS).not.toMatch(/\.segmented-item\[aria-current='true'\][^}]*color:\s*#/i);
  });

  it('binds .segmented track border to var(--field-border) for >= 3.0:1 non-text contrast', () => {
    const segmentedRule = extractBlock(INDEX_CSS, /\.segmented\s*\{/);
    expect(segmentedRule).toContain('border: 1px solid var(--field-border)');
    expect(segmentedRule).not.toContain('var(--color-hairline)');
  });

  it('sets opacity: 1 on .field::placeholder so Firefox renders --field-placeholder at full contrast', () => {
    const placeholderRule = extractBlock(INDEX_CSS, /\.field::placeholder\s*\{/);
    expect(placeholderRule).toContain('color: var(--field-placeholder)');
    expect(placeholderRule).toMatch(/opacity:\s*1\s*;/);
  });

  it('defines .row-absent with opaque surface-1, dashed hairline-strong border, and >= 4.5:1 text contrast across all themes', () => {
    const rowAbsentRule = extractBlock(INDEX_CSS, /\.row-absent\s*\{/);
    expect(rowAbsentRule).toContain('background-color: var(--color-surface-1)');
    expect(rowAbsentRule).toContain('border-style: dashed');
    expect(rowAbsentRule).toContain('border-color: var(--color-hairline-strong)');

    for (const theme of THEMES) {
      const bg = resolveToken('--color-surface-1', theme.tokens);
      for (const fgToken of [
        '--color-on-surface',
        '--color-on-surface-variant',
        '--color-on-surface-muted',
        '--chip-muted-fg',
      ]) {
        const fg = resolveToken(fgToken, theme.tokens);
        const ratio = contrastRatio(fg, bg);
        expect(
          ratio,
          `${theme.name} .row-absent ${fgToken} (${fg}) on ${bg} has contrast ${ratio.toFixed(2)}:1`,
        ).toBeGreaterThanOrEqual(WCAG_AA_NORMAL_TEXT);
      }
    }
  });

  it('defines .card-action-muted with opaque neutral surface, hairline-strong border, and >= 4.5:1 contrast across all themes', () => {
    const baseRule = extractBlock(INDEX_CSS, /\.card-action-muted\s*\{/);
    const hoverRule = extractBlock(INDEX_CSS, /\.card-action-muted:hover\s*\{/);

    expect(baseRule).toContain('background-color: var(--color-surface-1)');
    expect(baseRule).toContain('var(--color-hairline-strong)');
    expect(baseRule).toContain('color: var(--color-on-surface-variant)');
    expect(hoverRule).toContain('background-color: var(--color-surface-2)');
    expect(hoverRule).toContain('color: var(--color-on-surface)');

    for (const theme of THEMES) {
      const baseFg = resolveToken('--color-on-surface-variant', theme.tokens);
      const baseBg = resolveToken('--color-surface-1', theme.tokens);
      expect(
        contrastRatio(baseFg, baseBg),
        `${theme.name} .card-action-muted default contrast`,
      ).toBeGreaterThanOrEqual(WCAG_AA_NORMAL_TEXT);

      const hoverFg = resolveToken('--color-on-surface', theme.tokens);
      const hoverBg = resolveToken('--color-surface-2', theme.tokens);
      expect(
        contrastRatio(hoverFg, hoverBg),
        `${theme.name} .card-action-muted:hover contrast`,
      ).toBeGreaterThanOrEqual(WCAG_AA_NORMAL_TEXT);
    }
  });
});
