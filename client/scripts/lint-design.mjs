#!/usr/bin/env node
/**
 * Design-system guardrails for client/src (the StyleX eslint-plugin analog).
 *
 * Enforces the token architecture in index.css:
 *   - no hex literals in .tsx (the export palette lives in lib/exportPalette.ts)
 *   - no text-[Npx] arbitrary sizes — use the --text-* scale (text-2xs floor)
 *   - no inline style={{...}} except custom-property assignments (--*)
 *   - no focus:ring utilities — use the .focus-ring primitive
 *   - no outline-none utilities — global :focus-visible provides the --ring outline
 *   - no `dark:` variants — theming is data-attribute driven
 *   - no retired animation classes
 *   - no raw `*-slate-*` utilities — use semantic surface/hairline/on-surface tokens
 *   - WCAG 2.2 AA contrast gate on index.css tokens (4.5:1 text, 3.0:1 UI boundaries)
 *
 * Run: npm run lint:design --workspace=client
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../src', import.meta.url));
const INDEX_CSS = fileURLToPath(new URL('../src/index.css', import.meta.url));
const HEX_ALLOWLIST = new Set(['lib/exportPalette.ts']);
const SLATE_UTILITY_RE =
  /\b(?:bg|text|border(?:-[trblxy])?|placeholder|divide(?:-[xy])?|ring(?:-offset)?|from|via|to|outline|accent|caret|fill|stroke|decoration|shadow)-slate-\d+(?:\/\d+)?\b/g;

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(tsx|ts)$/.test(e.name)) out.push(p);
  }
  return out;
}

/** Strips only JS/TS line and block comments while keeping string and template
 *  literal contents intact (preserving line numbers) so class-name checks see
 *  quoted JSX attributes and template expressions accurately. */
function stripComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const c2 = src[i + 1];
    if (c === '/' && c2 === '/') {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && c2 === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      continue;
    }
    if (c === "'" || c === '"') {
      const q = c;
      out += q;
      i++;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\' && i + 1 < n) {
          out += src[i] + src[i + 1];
          i += 2;
          continue;
        }
        out += src[i];
        i++;
      }
      if (i < n) { out += q; i++; }
      continue;
    }
    if (c === '`') {
      out += '`';
      i++;
      let depth = 0;
      while (i < n) {
        if (src[i] === '\\' && i + 1 < n) {
          out += src[i] + src[i + 1];
          i += 2;
          continue;
        }
        if (src[i] === '`' && depth === 0) { out += '`'; i++; break; }
        if (src[i] === '$' && src[i + 1] === '{') { depth++; out += '${'; i += 2; continue; }
        if (src[i] === '}' && depth > 0) { depth--; out += '}'; i++; continue; }
        out += src[i];
        i++;
      }
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** Blanks out comments, strings and template literals (backtick … ` with
 *  ${} nesting) so hex/pattern checks only see real code, not generated
 *  CSS/HTML strings or prose in comments. */
function stripTemplates(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const c2 = src[i + 1];
    if (c === '/' && c2 === '/') {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && c2 === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      continue;
    }
    if (c === "'" || c === '"') {
      const q = c;
      out += q;
      i++;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\') { out += '  '; i += 2; continue; }
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      out += q; i++;
      continue;
    }
    if (c === '`') {
      out += '``';
      i++;
      let depth = 0;
      while (i < n) {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === '`' && depth === 0) { i++; break; }
        if (src[i] === '$' && src[i + 1] === '{') { depth++; i += 2; out += '${'; continue; }
        if (src[i] === '}' && depth > 0) { depth--; i++; out += '}'; continue; }
        if (depth > 0) { out += src[i]; i++; continue; } // keep interpolation code visible
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      continue;
    }
    out += c; i++;
  }
  return out;
}

const violations = [];

for (const file of walk(SRC)) {
  const rel = relative(SRC, file).split('\\').join('/');
  const raw = readFileSync(file, 'utf8');
  const src = stripTemplates(raw);
  const lines = src.split('\n');
  const rawLines = stripComments(raw).split('\n');
  lines.forEach((line, idx) => {
    const at = `${rel}:${idx + 1}`;
    if (file.endsWith('.tsx') && /#[0-9a-fA-F]{6}\b/.test(line) && !HEX_ALLOWLIST.has(rel)) {
      violations.push(`${at}  hex literal in .tsx — move it to lib/exportPalette.ts`);
    }
    if (/#[0-9a-fA-F]{6}\b/.test(line) && file.endsWith('.ts') && !HEX_ALLOWLIST.has(rel)) {
      violations.push(`${at}  hex literal in .ts — only lib/exportPalette.ts may hold colors`);
    }
    if (/text-\[\d+(\.\d+)?px\]/.test(line)) {
      violations.push(`${at}  arbitrary text-[Npx] — use the --text-* scale (text-2xs is the floor)`);
    }
    if (/focus(-visible)?:ring/.test(line)) {
      violations.push(`${at}  focus:ring utility — use the .focus-ring primitive`);
    }
    if (/\boutline-none\b/.test(rawLines[idx] ?? '')) {
      violations.push(`${at}  outline-none utility — do not suppress focus outlines (global :focus-visible uses --ring)`);
    }
    if (/\bdark:/.test(line)) {
      violations.push(`${at}  dark: variant — theming is data-attribute driven (index.css)`);
    }
    if (/cell-softlocked|animate-fadeIn\b/.test(line)) {
      violations.push(`${at}  retired animation class — use animate-softlock-pulse / animate-fade-in`);
    }
    const styleRe = /style=\{\{([\s\S]*?)\}\}/g;
    for (const m of line.matchAll(styleRe)) {
      const keys = [...m[1].matchAll(/(['"]?)([\w-]+)\1\s*:/g)].map((k) => k[2]);
      if (keys.length === 0) continue;
      if (keys.some((k) => !k.startsWith('--'))) {
        violations.push(`${at}  inline style with non-custom-property keys — pass values via CSS vars (--*)`);
      }
    }
  });

  const noCommentsLines = stripComments(raw).split('\n');
  noCommentsLines.forEach((line, idx) => {
    const at = `${rel}:${idx + 1}`;
    for (const m of line.matchAll(SLATE_UTILITY_RE)) {
      violations.push(
        `${at}  raw slate utility "${m[0]}" — use semantic surface/hairline/on-surface tokens`,
      );
    }
  });
}

/* ==========================================================================
   WCAG 2.2 AA contrast gate for design tokens in client/src/index.css
   ========================================================================== */

const TAILWIND_SLATE_DEFAULTS = {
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

function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

function normalizeSelector(sel) {
  return sel.replace(/\s+/g, ' ').trim();
}

/** Extracts top-level and @layer-nested CSS rule blocks using brace matching. */
function extractCssBlocks(css, out = []) {
  let i = 0;
  const n = css.length;
  while (i < n) {
    while (i < n && /\s/.test(css[i])) i++;
    if (i >= n) break;
    const start = i;
    while (i < n && css[i] !== '{' && css[i] !== ';') i++;
    if (i >= n) break;
    if (css[i] === ';') {
      i++;
      continue;
    }
    const selector = normalizeSelector(css.slice(start, i));
    i++; // skip '{'
    const bodyStart = i;
    let depth = 1;
    while (i < n && depth > 0) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}') depth--;
      i++;
    }
    const body = css.slice(bodyStart, i - 1);
    if (/^@(?:layer|media|supports)\b/.test(selector)) {
      extractCssBlocks(body, out);
    } else {
      out.push({ selector, body });
    }
  }
  return out;
}

/** Parses top-level CSS declarations (`prop: value;`), ignoring nested `{ ... }` blocks (e.g. @keyframes). */
function parseDeclarations(body) {
  const decls = {};
  let i = 0;
  const n = body.length;
  let chunkStart = 0;
  let depth = 0;
  while (i < n) {
    const c = body[i];
    if (c === '{') {
      depth++;
    } else if (c === '}') {
      depth--;
      if (depth === 0) chunkStart = i + 1;
    } else if (c === ';' && depth === 0) {
      const decl = body.slice(chunkStart, i).trim();
      const colon = decl.indexOf(':');
      if (colon > 0) {
        const prop = decl.slice(0, colon).trim();
        const val = decl.slice(colon + 1).trim();
        if (prop && val) decls[prop] = val;
      }
      chunkStart = i + 1;
    }
    i++;
  }
  return decls;
}

function parseCustomProps(body) {
  const decls = parseDeclarations(body);
  const props = {};
  for (const [k, v] of Object.entries(decls)) {
    if (k.startsWith('--')) props[k] = v;
  }
  return props;
}

function parseHexColor(str) {
  const m6 = /^#([0-9a-fA-F]{6})$/.exec(str);
  if (m6) {
    const n = parseInt(m6[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const m3 = /^#([0-9a-fA-F]{3})$/.exec(str);
  if (m3) {
    return [...m3[1]].map((ch) => parseInt(ch, 16) * 17);
  }
  return null;
}

function resolveColor(expr, tokens, depth = 0) {
  if (!expr || depth > 12) return null;
  const trimmed = expr.trim();
  if (trimmed === 'white') return [255, 255, 255];
  if (trimmed === 'black') return [0, 0, 0];

  const hex = parseHexColor(trimmed);
  if (hex) return hex;

  const varMatch = /^var\(\s*(--[\w-]+)\s*\)$/.exec(trimmed);
  if (varMatch) {
    return resolveColor(tokens[varMatch[1]], tokens, depth + 1);
  }

  const mixMatch = /^color-mix\(\s*in\s+srgb\s*,\s*(.+?)\s+(\d+(?:\.\d+)?)%\s*,\s*(.+?)\s*\)$/.exec(trimmed);
  if (mixMatch) {
    const c1 = resolveColor(mixMatch[1], tokens, depth + 1);
    const p1 = parseFloat(mixMatch[2]) / 100;
    const c2Raw = mixMatch[3].replace(/\s+\d+(?:\.\d+)?%$/, '').trim();
    const c2 = resolveColor(c2Raw, tokens, depth + 1);
    if (!c1 || !c2) return null;
    return [0, 1, 2].map((idx) => Math.round(c1[idx] * p1 + c2[idx] * (1 - p1)));
  }

  return null;
}

function rgbToHex([r, g, b]) {
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
}

function relativeLuminance([r, g, b]) {
  const [R, G, B] = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}

function contrastRatio(rgb1, rgb2) {
  const l1 = relativeLuminance(rgb1);
  const l2 = relativeLuminance(rgb2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function auditCssTokenContrast() {
  const css = stripCssComments(readFileSync(INDEX_CSS, 'utf8'));
  const blocks = extractCssBlocks(css);

  const LIGHT_SELECTOR = "[data-theme='light']:not([data-force-dark]):not([data-mode='beamer'])";
  const darkTokens = { ...TAILWIND_SLATE_DEFAULTS };
  const lightOverrides = {};
  const beamerOverrides = {};

  for (const block of blocks) {
    if (block.selector === '@theme') {
      Object.assign(darkTokens, parseCustomProps(block.body));
    } else if (block.selector === LIGHT_SELECTOR) {
      Object.assign(lightOverrides, parseCustomProps(block.body));
    } else if (
      block.selector.split(',').some((s) => {
        const t = s.trim();
        return t === "[data-mode='beamer']" || t === '[data-force-dark]';
      })
    ) {
      Object.assign(beamerOverrides, parseCustomProps(block.body));
    }
  }

  const themes = {
    dark: darkTokens,
    light: { ...darkTokens, ...lightOverrides },
    beamer: { ...darkTokens, ...beamerOverrides },
  };

  // Guardrail for Requirement 1: verify .segmented-item active rules resolve to AA contrast in all themes
  const segmentedRules = blocks.filter((b) =>
    b.selector.split(',').some((s) => /\.segmented-item\[aria-(?:current|pressed)='true'\]/.test(s)),
  );
  if (segmentedRules.length === 0) {
    violations.push('index.css  missing .segmented-item[aria-current/pressed="true"] rule');
  } else {
    for (const [themeName, tokens] of Object.entries(themes)) {
      let fgExpr = null;
      let bgExpr = null;
      for (const rule of segmentedRules) {
        const selectors = rule.selector.split(',').map((s) => s.trim());
        const matchesTheme = selectors.some((sel) => {
          const isLightScoped = sel.startsWith(LIGHT_SELECTOR);
          if (isLightScoped) return themeName === 'light';
          return /\.segmented-item\[aria-(?:current|pressed)='true'\]/.test(sel);
        });
        if (!matchesTheme) continue;
        const decls = parseDeclarations(rule.body);
        if (decls.color) fgExpr = decls.color;
        if (decls['background-color']) bgExpr = decls['background-color'];
      }
      const fg = resolveColor(fgExpr, tokens);
      const bg = resolveColor(bgExpr, tokens);
      if (!fg || !bg) {
        violations.push(`index.css [${themeName}]  .segmented-item active: unable to resolve color (${fgExpr}) on background (${bgExpr})`);
      } else {
        const ratio = contrastRatio(fg, bg);
        if (ratio < 4.5) {
          violations.push(
            `index.css [${themeName}]  .segmented-item active: ${rgbToHex(fg)} on ${rgbToHex(bg)} = ${ratio.toFixed(2)}:1 (requires >= 4.50:1)`,
          );
        }
      }
    }
  }

  // Verify .segmented track border resolves to >= 3.0:1 across surface-lowest..surface-3 in all themes
  const segmentedTrackRule = blocks.find((b) =>
    b.selector.split(',').some((s) => s.trim() === '.segmented'),
  );
  if (!segmentedTrackRule) {
    violations.push('index.css  missing .segmented rule');
  } else {
    const decls = parseDeclarations(segmentedTrackRule.body);
    const borderExpr = decls['border-color'] ?? decls.border?.match(/var\([^)]+\)|#[0-9a-fA-F]{3,6}\b/)?.[0] ?? null;
    const surfaces = [
      '--color-surface-lowest',
      '--color-surface-0',
      '--color-surface-1',
      '--color-surface-2',
      '--color-surface-3',
    ];
    for (const [themeName, tokens] of Object.entries(themes)) {
      const borderRgb = resolveColor(borderExpr, tokens);
      if (!borderRgb) {
        violations.push(`index.css [${themeName}]  .segmented border: unable to resolve border (${borderExpr})`);
        continue;
      }
      for (const surface of surfaces) {
        const bgRgb = resolveColor(`var(${surface})`, tokens);
        if (!bgRgb) continue;
        const ratio = contrastRatio(borderRgb, bgRgb);
        if (ratio < 3.0) {
          violations.push(
            `index.css [${themeName}]  .segmented border on ${surface.slice(8)}: ${rgbToHex(borderRgb)} on ${rgbToHex(bgRgb)} = ${ratio.toFixed(2)}:1 (requires >= 3.00:1)`,
          );
        }
      }
    }
  }

  const SHARED_PAIRS = [
    // Buttons (WCAG 1.4.3 — 4.5:1)
    { fg: '--btn-primary-fg', bg: '--btn-primary-bg', min: 4.5, label: 'button primary' },
    { fg: '--btn-primary-fg', bg: '--btn-primary-bg-hover', min: 4.5, label: 'button primary:hover' },
    { fg: '--btn-secondary-fg', bg: '--btn-secondary-bg', min: 4.5, label: 'button secondary' },
    { fg: '--btn-secondary-fg', bg: '--btn-secondary-bg-hover', min: 4.5, label: 'button secondary:hover' },
    { fg: '--btn-danger-fg', bg: '--btn-danger-bg', min: 4.5, label: 'button danger' },
    { fg: '--btn-danger-fg', bg: '--btn-danger-bg-hover', min: 4.5, label: 'button danger:hover' },
    { fg: '--btn-success-fg', bg: '--btn-success-bg', min: 4.5, label: 'button success' },
    { fg: '--btn-success-fg', bg: '--btn-success-bg-hover', min: 4.5, label: 'button success:hover' },
    { fg: '--btn-info-fg', bg: '--btn-info-bg', min: 4.5, label: 'button info' },
    { fg: '--btn-info-fg', bg: '--btn-info-bg-hover', min: 4.5, label: 'button info:hover' },
    // Accent / active control (WCAG 1.4.3 — 4.5:1)
    { fg: '--color-on-accent', bg: '--color-accent', min: 4.5, label: 'on-accent on accent' },
    // Muted text & placeholders (WCAG 1.4.3 — 4.5:1)
    { fg: '--color-on-surface-muted', bg: '--color-surface-0', min: 4.5, label: 'on-surface-muted on surface-0' },
    { fg: '--color-on-surface-muted', bg: '--color-surface-1', min: 4.5, label: 'on-surface-muted on surface-1' },
    { fg: '--color-on-surface-muted', bg: '--color-surface-2', min: 4.5, label: 'on-surface-muted on surface-2' },
    { fg: '--color-on-surface-muted', bg: '--color-surface-3', min: 4.5, label: 'on-surface-muted on surface-3' },
    { fg: '--field-placeholder', bg: '--field-bg', min: 4.5, label: 'field placeholder on field-bg' },
    { fg: '--field-fg', bg: '--field-bg', min: 4.5, label: 'field text on field-bg' },
    // Primary & secondary on-surface text (WCAG 1.4.3 — 4.5:1)
    { fg: '--color-on-surface', bg: '--color-surface-0', min: 4.5, label: 'on-surface on surface-0' },
    { fg: '--color-on-surface', bg: '--color-surface-1', min: 4.5, label: 'on-surface on surface-1' },
    { fg: '--color-on-surface', bg: '--color-surface-2', min: 4.5, label: 'on-surface on surface-2' },
    { fg: '--color-on-surface-variant', bg: '--color-surface-0', min: 4.5, label: 'on-surface-variant on surface-0' },
    { fg: '--color-on-surface-variant', bg: '--color-surface-1', min: 4.5, label: 'on-surface-variant on surface-1' },
    { fg: '--color-on-surface-variant', bg: '--color-surface-2', min: 4.5, label: 'on-surface-variant on surface-2' },
    // Form field & secondary control boundaries & focus (WCAG 1.4.11 — 3.0:1)
    { fg: '--field-border', bg: '--field-bg', min: 3.0, label: 'field border on field-bg' },
    { fg: '--field-border', bg: '--color-surface-lowest', min: 3.0, label: 'field border on surface-lowest' },
    { fg: '--field-border', bg: '--color-surface-0', min: 3.0, label: 'field border on surface-0' },
    { fg: '--field-border', bg: '--color-surface-1', min: 3.0, label: 'field border on surface-1' },
    { fg: '--field-border', bg: '--color-surface-2', min: 3.0, label: 'field border on surface-2' },
    { fg: '--field-border', bg: '--color-surface-3', min: 3.0, label: 'field border on surface-3' },
    { fg: '--btn-secondary-border', bg: '--btn-secondary-bg', min: 3.0, label: 'secondary button border on btn-secondary-bg' },
    { fg: '--btn-secondary-border', bg: '--color-surface-lowest', min: 3.0, label: 'secondary button border on surface-lowest' },
    { fg: '--btn-secondary-border', bg: '--color-surface-0', min: 3.0, label: 'secondary button border on surface-0' },
    { fg: '--btn-secondary-border', bg: '--color-surface-1', min: 3.0, label: 'secondary button border on surface-1' },
    { fg: '--btn-secondary-border', bg: '--color-surface-2', min: 3.0, label: 'secondary button border on surface-2' },
    { fg: '--btn-secondary-border', bg: '--color-surface-3', min: 3.0, label: 'secondary button border on surface-3' },
    { fg: '--field-border-focus', bg: '--field-bg', min: 3.0, label: 'field focus border on field-bg' },
    { fg: '--field-border-focus', bg: '--color-surface-0', min: 3.0, label: 'field focus border on surface-0' },
    { fg: '--field-border-focus', bg: '--color-surface-1', min: 3.0, label: 'field focus border on surface-1' },
  ];

  const LIGHT_ACCENT_PAIRS = [
    '--color-emerald-400',
    '--color-sky-400',
    '--color-orange-400',
    '--color-amber-400',
    '--color-rose-400',
  ].flatMap((accent) => [
    { fg: accent, bg: '--color-surface-1', min: 4.5, label: `${accent.slice(8)} on surface-1` },
    { fg: accent, bg: '--color-surface-2', min: 4.5, label: `${accent.slice(8)} on surface-2` },
    { fg: accent, bg: '--color-surface-0', min: 4.5, label: `${accent.slice(8)} on surface-0` },
  ]);

  let checkedCount = 0;

  for (const [themeName, tokens] of Object.entries(themes)) {
    const pairs = themeName === 'light' ? [...SHARED_PAIRS, ...LIGHT_ACCENT_PAIRS] : SHARED_PAIRS;
    for (const { fg, bg, min, label } of pairs) {
      checkedCount++;
      const fgRgb = resolveColor(`var(${fg})`, tokens);
      const bgRgb = resolveColor(`var(${bg})`, tokens);
      if (!fgRgb || !bgRgb) {
        violations.push(
          `index.css [${themeName}]  ${label}: unable to resolve ${fg} (${tokens[fg] ?? 'missing'}) or ${bg} (${tokens[bg] ?? 'missing'})`,
        );
        continue;
      }
      const ratio = contrastRatio(fgRgb, bgRgb);
      if (ratio < min) {
        violations.push(
          `index.css [${themeName}]  ${label}: ${fg} (${rgbToHex(fgRgb)}) on ${bg} (${rgbToHex(bgRgb)}) = ${ratio.toFixed(2)}:1 (requires >= ${min.toFixed(2)}:1)`,
        );
      }
    }
  }

  return checkedCount;
}

const contrastChecks = auditCssTokenContrast();

if (violations.length > 0) {
  console.error(`lint:design — ${violations.length} violation(s):\n`);
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log(`lint:design — clean (${contrastChecks} token contrast pairs verified across dark, light, and beamer themes).`);
