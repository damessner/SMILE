#!/usr/bin/env node
/**
 * Static accessibility guardrails for client/src (WCAG 1.3.1, 1.4.10, 1.4.11, 3.3.1, 3.3.2, 4.1.2).
 *
 * Uses the TypeScript TSX AST parser so multiline attributes, arrow functions,
 * and ternary icon expressions are analyzed accurately without regex pitfalls.
 *
 * Enforces:
 *   - <label> elements must have `htmlFor` or contain a nested form control
 *   - <input> (except type="hidden"), <select>, and <textarea> must have an
 *     accessible name via `id`, `aria-label`, `aria-labelledby`, a wrapping
 *     <label>, or direct <FormField> ownership
 *   - <input>, <select>, and <textarea> setting `aria-invalid` must also wire
 *     `aria-describedby` (unless wrapped directly in <FormField> or using spread
 *     props) (WCAG 1.3.1, 3.3.1)
 *   - icon-only <button> elements must have `aria-label` or `aria-labelledby`
 *   - <IconButton> elements must provide a non-empty `label` prop
 *   - <StatusIndicator> elements must provide a non-empty `label` prop
 *   - empty <span> status dots with `title` and dot utility classes must not rely on
 *     color/title alone without visible or `sr-only` text (WCAG 1.1.1, 1.4.1)
 *   - <Meter decorative> elements must not wrap children inside `aria-hidden="true"`
 *   - focusable <div> or <span> elements (tabIndex >= 0) must provide a `role`
 *     and an accessible name (`aria-label` or `aria-labelledby`)
 *   - <FormField> elements whose label mentions "erforderlich" must set `required`
 *     (or `required` / `aria-required` on their control)
 *   - <input>, <select>, <textarea>, and role="checkbox" elements must not use
 *     `border-hairline`, `border-hairline-strong`, or low-opacity border utilities
 *     (WCAG 1.4.11 — use `.field`, `border-(--field-border)`, or solid semantic borders)
 *   - WCAG 1.4.10 reflow guardrails:
 *     - no unguarded `grid-cols-5` or `grid-cols-6` without a smaller base grid
 *     - no `h-screen overflow-hidden` containers without `fullscreen-modal-shell`
 *     - no `<input type="date">` inside unguarded `grid-cols-2` containers
 *   - <button> and role="checkbox" elements must not use fixed sub-24px dimensions
 *     (`w-5`/`h-5` or smaller without `min-w-6`/`min-h-6`) or `text-2xs` paired
 *     with `py-0`/`py-0.5` without `min-h-6` (WCAG 2.5.8 — use `Button`, `IconButton`,
 *     or `min-h-6`/`min-w-6`)
 *   - JSX elements using `hover:line-clamp-none` must also provide `focus-within:line-clamp-none`
 *     or `group-focus-within:line-clamp-none` (WCAG 1.4.13)
 *   - empty <span> elements must not carry a `title` attribute (WCAG 1.4.13 / 2.1.1)
 *
 * Run: npm run lint:a11y --workspace=client
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';

const SRC = resolve(import.meta.dirname, '../src');

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(fullPath, out);
    } else if (/\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name)) {
      out.push(fullPath);
    }
  }
  return out;
}

function getAttr(attrs, name) {
  for (const prop of attrs.properties) {
    if (ts.isJsxAttribute(prop) && prop.name.getText() === name) {
      return prop;
    }
  }
  return null;
}

function hasSpreadAttr(attrs) {
  return attrs.properties.some((prop) => ts.isJsxSpreadAttribute(prop));
}

function getStaticStringValue(attr) {
  if (!attr || !attr.initializer) return null;
  if (ts.isStringLiteral(attr.initializer)) return attr.initializer.text;
  if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
    const expr = unwrapParens(attr.initializer.expression);
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
      return expr.text;
    }
  }
  return null;
}

function unwrapParens(node) {
  let current = node;
  while (ts.isParenthesizedExpression(current)) {
    current = current.expression;
  }
  return current;
}

function hasControlDescendant(node) {
  let found = false;
  function visit(n) {
    if (found) return;
    if (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) {
      const tag = n.tagName.getText();
      if (tag === 'input' || tag === 'select' || tag === 'textarea') {
        found = true;
        return;
      }
    }
    ts.forEachChild(n, visit);
  }
  ts.forEachChild(node, visit);
  return found;
}

function isIconOnlyNode(node) {
  const expr = unwrapParens(node);
  if (ts.isJsxSelfClosingElement(expr)) {
    const tag = expr.tagName.getText();
    // Self-closing PascalCase components (e.g. Lucide icons) or <svg /> are decorative icons,
    // whereas <img alt="..." /> carries alt text.
    return /^[A-Z]/.test(tag) || tag === 'svg';
  }
  if (ts.isJsxElement(expr)) {
    const tag = expr.openingElement.tagName.getText();
    if (tag === 'svg') return true;
    return !hasVisibleTextOrNonIconChild(expr.children);
  }
  if (ts.isJsxFragment(expr)) {
    return !hasVisibleTextOrNonIconChild(expr.children);
  }
  return false;
}

function expressionHasText(rawExpr) {
  const expr = unwrapParens(rawExpr);
  if (
    expr.kind === ts.SyntaxKind.NullKeyword ||
    expr.kind === ts.SyntaxKind.UndefinedKeyword ||
    expr.kind === ts.SyntaxKind.FalseKeyword ||
    expr.kind === ts.SyntaxKind.TrueKeyword
  ) {
    return false;
  }
  if (
    ts.isStringLiteral(expr) ||
    ts.isNoSubstitutionTemplateLiteral(expr) ||
    ts.isTemplateExpression(expr) ||
    ts.isNumericLiteral(expr) ||
    ts.isIdentifier(expr) ||
    ts.isPropertyAccessExpression(expr) ||
    ts.isCallExpression(expr)
  ) {
    return true;
  }
  if (ts.isJsxSelfClosingElement(expr) || ts.isJsxElement(expr) || ts.isJsxFragment(expr)) {
    return !isIconOnlyNode(expr);
  }
  if (ts.isConditionalExpression(expr)) {
    return expressionHasText(expr.whenTrue) || expressionHasText(expr.whenFalse);
  }
  if (
    ts.isBinaryExpression(expr) &&
    expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
  ) {
    return expressionHasText(expr.right);
  }
  return true;
}

function hasVisibleTextOrNonIconChild(children) {
  for (const child of children) {
    if (ts.isJsxText(child) && child.getText().trim().length > 0) {
      return true;
    }
    if (ts.isJsxExpression(child) && child.expression) {
      if (expressionHasText(child.expression)) return true;
      continue;
    }
    if (ts.isJsxSelfClosingElement(child)) {
      const tag = child.tagName.getText();
      if (tag === 'img') return true;
      if (!isIconOnlyNode(child)) return true;
      continue;
    }
    if (ts.isJsxElement(child)) {
      const tag = child.openingElement.tagName.getText();
      if (tag === 'svg') continue;
      if (hasVisibleTextOrNonIconChild(child.children)) return true;
      continue;
    }
    if (ts.isJsxFragment(child)) {
      if (hasVisibleTextOrNonIconChild(child.children)) return true;
    }
  }
  return false;
}

function isControlLabeled(attrs, insideLabel, directChildOfFormField) {
  if (insideLabel || directChildOfFormField) return true;
  if (getAttr(attrs, 'id')) return true;
  if (getAttr(attrs, 'aria-label')) return true;
  if (getAttr(attrs, 'aria-labelledby')) return true;
  // Spread attributes inside a FormField render prop (e.g. {...fieldProps}) supply id.
  if (hasSpreadAttr(attrs)) return true;
  return false;
}

function hasUnlinkedAriaInvalid(tag, attrs, directChildOfFormField) {
  if (tag !== 'input' && tag !== 'select' && tag !== 'textarea') return false;
  if (directChildOfFormField || hasSpreadAttr(attrs)) return false;
  if (!isNonFalseAttr(getAttr(attrs, 'aria-invalid'))) return false;
  return !getAttr(attrs, 'aria-describedby');
}

function getHeadingLevel(tag) {
  const match = /^h([1-6])$/.exec(tag);
  return match ? Number(match[1]) : null;
}

const HAIRLINE_BORDER_RE = /^(?:[a-z0-9-]+:)?border-(?:[trblxy]-)?hairline(?:-strong)?(?:\/\d+)?$/;
const LOW_OPACITY_BORDER_RE = /^(?:[a-z0-9-]+:)?border-(?:[trblxy]-)?[a-z0-9-]+\/(\d+)$/;
const ACTIVE_OPACITY_RE = /^(?:(?:sm|md|lg|xl|2xl):)?opacity-(\d+)$/;
const DOT_ROUNDED_FULL_RE = /^(?:[a-z0-9-]+:)?rounded-full$/;
const DOT_WIDTH_RE = /^(?:[a-z0-9-]+:)?w-(?:1(?:\.5)?|2(?:\.5)?|3(?:\.5)?|4)$/;
const DOT_HEIGHT_RE = /^(?:[a-z0-9-]+:)?h-(?:1(?:\.5)?|2(?:\.5)?|3(?:\.5)?|4)$/;
const DOT_SIZE_RE = /^(?:[a-z0-9-]+:)?size-(?:1(?:\.5)?|2(?:\.5)?|3(?:\.5)?|4)$/;

function isDotUtilitySpan(attrs) {
  const tokens = collectClassNameTokens(attrs);
  if (!tokens.some((token) => DOT_ROUNDED_FULL_RE.test(token))) return false;
  if (tokens.some((token) => DOT_SIZE_RE.test(token))) return true;
  return (
    tokens.some((token) => DOT_WIDTH_RE.test(token)) &&
    tokens.some((token) => DOT_HEIGHT_RE.test(token))
  );
}

function hasEmptyStaticLabel(labelAttr) {
  if (!labelAttr || !labelAttr.initializer) return true;
  const staticVal = getStaticStringValue(labelAttr);
  if (staticVal !== null) return staticVal.trim().length === 0;
  if (ts.isJsxExpression(labelAttr.initializer) && labelAttr.initializer.expression) {
    const expr = unwrapParens(labelAttr.initializer.expression);
    if (
      expr.kind === ts.SyntaxKind.NullKeyword ||
      expr.kind === ts.SyntaxKind.UndefinedKeyword ||
      expr.kind === ts.SyntaxKind.FalseKeyword ||
      (ts.isIdentifier(expr) && expr.text === 'undefined')
    ) {
      return true;
    }
  }
  return false;
}

const INTERACTIVE_TAGS = new Set([
  'a',
  'button',
  'input',
  'select',
  'textarea',
  'summary',
  'Button',
  'IconButton',
]);

const INTERACTIVE_ROLES = new Set([
  'button',
  'checkbox',
  'link',
  'menuitem',
  'option',
  'radio',
  'switch',
  'tab',
]);

const TEXT_OR_CONTAINER_TAGS = new Set([
  'article',
  'aside',
  'dd',
  'div',
  'dt',
  'em',
  'fieldset',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'label',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'section',
  'small',
  'span',
  'strong',
  'td',
  'th',
  'tr',
  'ul',
]);

function collectAttrTokens(attrs, attrName) {
  const attr = getAttr(attrs, attrName);
  if (!attr || !attr.initializer) return [];
  const chunks = [];
  function walkExpr(node) {
    if (!node) return;
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      chunks.push(node.text);
      return;
    }
    ts.forEachChild(node, walkExpr);
  }
  walkExpr(attr.initializer);
  return chunks.flatMap((chunk) => chunk.trim().split(/\s+/).filter(Boolean));
}

function collectClassNameTokens(attrs) {
  return collectAttrTokens(attrs, 'className');
}

function findLowContrastControlBorders(attrs) {
  const bad = [];
  for (const token of collectClassNameTokens(attrs)) {
    if (HAIRLINE_BORDER_RE.test(token)) {
      bad.push(token);
      continue;
    }
    const opacityMatch = LOW_OPACITY_BORDER_RE.exec(token);
    if (opacityMatch && Number(opacityMatch[1]) < 100) {
      bad.push(token);
    }
  }
  return bad;
}

function hasHoverLineClampWithoutFocusWithin(attrs) {
  const tokens = collectClassNameTokens(attrs);
  const hasHoverUnclamp = tokens.some((token) =>
    /(?:^|:)(?:group-)?hover:line-clamp-none$/.test(token),
  );
  if (!hasHoverUnclamp) return false;
  return !tokens.some((token) =>
    /(?:^|:)(?:group-)?focus-within:line-clamp-none$/.test(token),
  );
}

function hasExplicitVisualDimensions(attrs) {
  const tokens = collectClassNameTokens(attrs);
  const hasSize = tokens.some((token) => /^(?:[a-z0-9-]+:)?size-/.test(token));
  if (hasSize) return true;
  const hasWidth = tokens.some((token) => /^(?:[a-z0-9-]+:)?w-/.test(token));
  const hasHeight = tokens.some((token) => /^(?:[a-z0-9-]+:)?h-/.test(token));
  return hasWidth && hasHeight;
}

function isInteractiveBorderedControl(tag, attrs) {
  if (tag === 'input') {
    const typeAttr = getAttr(attrs, 'type');
    return getStaticStringValue(typeAttr) !== 'hidden';
  }
  if (tag === 'select' || tag === 'textarea') return true;
  const roleAttr = getAttr(attrs, 'role');
  return getStaticStringValue(roleAttr) === 'checkbox';
}

function isAriaHiddenAttr(attrs) {
  const attr = getAttr(attrs, 'aria-hidden');
  if (!attr) return false;
  if (!attr.initializer) return true;
  const staticVal = getStaticStringValue(attr);
  if (staticVal === 'true') return true;
  return isTruthyBooleanAttr(attr);
}

function findActiveLowOpacityUtilities(attrs) {
  const bad = [];
  for (const token of collectClassNameTokens(attrs)) {
    const match = ACTIVE_OPACITY_RE.exec(token);
    if (match) {
      const value = Number(match[1]);
      if (value > 0 && value < 100) {
        bad.push(token);
      }
    }
  }
  return bad;
}

function isInteractiveElement(tag, attrs) {
  if (INTERACTIVE_TAGS.has(tag)) return true;
  if (getAttr(attrs, 'onClick')) return true;
  const roleVal = getStaticStringValue(getAttr(attrs, 'role'));
  return Boolean(roleVal && INTERACTIVE_ROLES.has(roleVal));
}

function hasInteractiveDescendant(node) {
  let found = false;
  function walkChildren(n) {
    if (found) return;
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      if (isInteractiveElement(n.tagName.getText(), n.attributes)) {
        found = true;
        return;
      }
    }
    ts.forEachChild(n, walkChildren);
  }
  ts.forEachChild(node, walkChildren);
  return found;
}

const SUB24_SCALE_RE = /^(?:[0-5](?:\.5)?|px)$/;
const MIN24_SCALE_RE = /^(?:[6-9]|[1-9]\d+)(?:\.5)?$/;
const ARBITRARY_PX_RE = /^\[(\d+(?:\.\d+)?)px\]$/;

function isSub24SpacingValue(val) {
  if (SUB24_SCALE_RE.test(val)) return true;
  const pxMatch = ARBITRARY_PX_RE.exec(val);
  return Boolean(pxMatch && Number(pxMatch[1]) < 24);
}

function isAtLeast24SpacingValue(val) {
  if (MIN24_SCALE_RE.test(val)) return true;
  const pxMatch = ARBITRARY_PX_RE.exec(val);
  return Boolean(pxMatch && Number(pxMatch[1]) >= 24);
}

function isSub24MinOverrideValue(val) {
  return isSub24SpacingValue(val) || /^(?:auto|fit|min|none)$/.test(val);
}

function isTargetSizeElement(tag, attrs) {
  if (tag === 'button' || tag === 'InfoPopover') return true;
  const roleAttr = getAttr(attrs, 'role');
  return getStaticStringValue(roleAttr) === 'checkbox';
}

function findUndersizedTargetPatterns(tag, attrs) {
  if (tag === 'InfoPopover') {
    const tokens = collectAttrTokens(attrs, 'triggerClassName');
    const sub24WidthTokens = [];
    const sub24HeightTokens = [];
    const sub24MinWidthTokens = [];
    const sub24MinHeightTokens = [];

    for (const token of tokens) {
      const baseToken = token.includes(':') ? token.slice(token.lastIndexOf(':') + 1) : token;
      const isResponsiveOrBase = !token.includes(':') || /^(?:sm|md|lg|xl|2xl):/.test(token);
      if (!isResponsiveOrBase) continue;

      const wMatch = /^(?:w|size)-(.+)$/.exec(baseToken);
      if (wMatch && isSub24SpacingValue(wMatch[1])) {
        sub24WidthTokens.push(token);
      }
      const hMatch = /^(?:h|size)-(.+)$/.exec(baseToken);
      if (hMatch && isSub24SpacingValue(hMatch[1])) {
        sub24HeightTokens.push(token);
      }
      const minWMatch = /^min-w-(.+)$/.exec(baseToken);
      if (minWMatch && isSub24MinOverrideValue(minWMatch[1])) {
        sub24MinWidthTokens.push(token);
      }
      const minHMatch = /^min-h-(.+)$/.exec(baseToken);
      if (minHMatch && isSub24MinOverrideValue(minHMatch[1])) {
        sub24MinHeightTokens.push(token);
      }
    }

    const issues = [];
    if (sub24WidthTokens.length > 0) {
      issues.push(`sub-24px width override (${sub24WidthTokens.join(', ')}) in triggerClassName`);
    }
    if (sub24HeightTokens.length > 0) {
      issues.push(`sub-24px height override (${sub24HeightTokens.join(', ')}) in triggerClassName`);
    }
    if (sub24MinWidthTokens.length > 0) {
      issues.push(`sub-24px min-width override (${sub24MinWidthTokens.join(', ')}) in triggerClassName`);
    }
    if (sub24MinHeightTokens.length > 0) {
      issues.push(`sub-24px min-height override (${sub24MinHeightTokens.join(', ')}) in triggerClassName`);
    }
    return issues;
  }

  const tokens = collectClassNameTokens(attrs);
  const sub24WidthTokens = [];
  const sub24HeightTokens = [];
  let hasMinWidth24 = false;
  let hasMinHeight24 = false;
  const compactTextTokens = [];
  const tightPyTokens = [];

  for (const token of tokens) {
    const minWMatch = /^min-w-(.+)$/.exec(token);
    if (minWMatch && isAtLeast24SpacingValue(minWMatch[1])) {
      hasMinWidth24 = true;
    }
    const minHMatch = /^min-h-(.+)$/.exec(token);
    if (minHMatch && isAtLeast24SpacingValue(minHMatch[1])) {
      hasMinHeight24 = true;
    }

    const baseToken = token.includes(':') ? token.slice(token.lastIndexOf(':') + 1) : token;
    const isResponsiveOrBase = !token.includes(':') || /^(?:sm|md|lg|xl|2xl):/.test(token);

    if (isResponsiveOrBase) {
      const wMatch = /^(?:w|size)-(.+)$/.exec(baseToken);
      if (wMatch && isSub24SpacingValue(wMatch[1])) {
        sub24WidthTokens.push(token);
      }
      const hMatch = /^(?:h|size)-(.+)$/.exec(baseToken);
      if (hMatch && isSub24SpacingValue(hMatch[1])) {
        sub24HeightTokens.push(token);
      }
      if (baseToken === 'text-2xs' || baseToken === 'text-xs') {
        compactTextTokens.push(token);
      }
      if (baseToken === 'py-0' || baseToken === 'py-0.5') {
        tightPyTokens.push(token);
      }
    }
  }

  const issues = [];
  if (sub24WidthTokens.length > 0 && !hasMinWidth24) {
    issues.push(`sub-24px width (${sub24WidthTokens.join(', ')}) without min-w-6`);
  }
  if (sub24HeightTokens.length > 0 && !hasMinHeight24) {
    issues.push(`sub-24px height (${sub24HeightTokens.join(', ')}) without min-h-6`);
  }
  if (compactTextTokens.length > 0 && tightPyTokens.length > 0 && !hasMinHeight24) {
    issues.push(`${compactTextTokens.join(', ')} paired with ${tightPyTokens.join(', ')} without min-h-6`);
  }
  return issues;
}

function hasCaptionChild(children) {
  for (const child of children) {
    if (ts.isJsxElement(child) && child.openingElement.tagName.getText() === 'caption') {
      return true;
    }
    if (ts.isJsxFragment(child) && hasCaptionChild(child.children)) {
      return true;
    }
  }
  return false;
}

function isTruthyBooleanAttr(attr) {
  if (!attr) return false;
  if (!attr.initializer) return true;
  if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
    const expr = unwrapParens(attr.initializer.expression);
    return expr.kind === ts.SyntaxKind.TrueKeyword;
  }
  return false;
}

function isFocusableTabIndexExpr(rawExpr) {
  const expr = unwrapParens(rawExpr);
  if (
    expr.kind === ts.SyntaxKind.NullKeyword ||
    expr.kind === ts.SyntaxKind.UndefinedKeyword ||
    expr.kind === ts.SyntaxKind.FalseKeyword
  ) {
    return false;
  }
  if (ts.isNumericLiteral(expr)) {
    return Number(expr.text) >= 0;
  }
  if (
    ts.isPrefixUnaryExpression(expr) &&
    expr.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(expr.operand)
  ) {
    return false;
  }
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    const parsed = Number(expr.text.trim());
    return !Number.isNaN(parsed) && parsed >= 0;
  }
  if (ts.isConditionalExpression(expr)) {
    return isFocusableTabIndexExpr(expr.whenTrue) || isFocusableTabIndexExpr(expr.whenFalse);
  }
  return true;
}

function hasFocusableTabIndex(attrs) {
  const tabIndexAttr = getAttr(attrs, 'tabIndex');
  if (!tabIndexAttr || !tabIndexAttr.initializer) return false;
  if (ts.isStringLiteral(tabIndexAttr.initializer)) {
    const parsed = Number(tabIndexAttr.initializer.text.trim());
    return !Number.isNaN(parsed) && parsed >= 0;
  }
  if (ts.isJsxExpression(tabIndexAttr.initializer) && tabIndexAttr.initializer.expression) {
    return isFocusableTabIndexExpr(tabIndexAttr.initializer.expression);
  }
  return false;
}

const REQUIRED_LABEL_RE = /\berforderlich\b/i;
const NEGATED_REQUIRED_LABEL_RE = /\b(?:nicht|kein(?:e[nmrs]?)?)\s+(?:\w+\s+)?erforderlich\b/i;

function collectStaticStrings(node) {
  const out = [];
  function walkNode(current) {
    if (!current) return;
    if (
      ts.isStringLiteral(current) ||
      ts.isNoSubstitutionTemplateLiteral(current) ||
      ts.isTemplateHead(current) ||
      ts.isTemplateMiddle(current) ||
      ts.isTemplateTail(current)
    ) {
      out.push(current.text);
      return;
    }
    if (ts.isJsxText(current)) {
      const trimmed = current.getText().trim();
      if (trimmed) out.push(trimmed);
      return;
    }
    ts.forEachChild(current, walkNode);
  }
  walkNode(node);
  return out;
}

function labelMentionsRequired(attrs) {
  const labelAttr = getAttr(attrs, 'label');
  if (!labelAttr || !labelAttr.initializer) return false;
  const chunks = collectStaticStrings(labelAttr.initializer);
  return chunks.some(
    (chunk) => REQUIRED_LABEL_RE.test(chunk) && !NEGATED_REQUIRED_LABEL_RE.test(chunk),
  );
}

function isNonFalseAttr(attr) {
  if (!attr) return false;
  if (!attr.initializer) return true;
  if (ts.isStringLiteral(attr.initializer)) {
    return attr.initializer.text.trim().toLowerCase() !== 'false';
  }
  if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
    const expr = unwrapParens(attr.initializer.expression);
    if (
      expr.kind === ts.SyntaxKind.FalseKeyword ||
      expr.kind === ts.SyntaxKind.NullKeyword ||
      expr.kind === ts.SyntaxKind.UndefinedKeyword
    ) {
      return false;
    }
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
      return expr.text.trim().toLowerCase() !== 'false';
    }
    return true;
  }
  return true;
}

function hasRequiredControlDescendant(node) {
  let found = false;
  function scan(n) {
    if (found) return;
    if (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) {
      const tag = n.tagName.getText();
      if (tag === 'input' || tag === 'select' || tag === 'textarea') {
        if (
          isNonFalseAttr(getAttr(n.attributes, 'required')) ||
          isNonFalseAttr(getAttr(n.attributes, 'aria-required'))
        ) {
          found = true;
          return;
        }
      }
    }
    ts.forEachChild(n, scan);
  }
  ts.forEachChild(node, scan);
  return found;
}

function hasNonEmptyJsxChildren(children) {
  for (const child of children) {
    if (ts.isJsxText(child)) {
      if (child.getText().trim().length > 0) return true;
      continue;
    }
    if (ts.isJsxExpression(child)) {
      if (!child.expression) continue;
      const expr = unwrapParens(child.expression);
      if (
        expr.kind === ts.SyntaxKind.NullKeyword ||
        expr.kind === ts.SyntaxKind.UndefinedKeyword ||
        expr.kind === ts.SyntaxKind.FalseKeyword
      ) {
        continue;
      }
      return true;
    }
    if (ts.isJsxFragment(child)) {
      if (hasNonEmptyJsxChildren(child.children)) return true;
      continue;
    }
    if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child)) {
      return true;
    }
  }
  return false;
}

function getIdReferenceKey(attr) {
  if (!attr || !attr.initializer) return null;
  const staticVal = getStaticStringValue(attr);
  if (staticVal !== null) return `str:${staticVal}`;
  if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
    const expr = unwrapParens(attr.initializer.expression);
    if (ts.isIdentifier(expr)) {
      return `ident:${expr.text}`;
    }
  }
  return null;
}

export function lintSourceText(sourceText, rel = 'fixture.tsx') {
  const sf = ts.createSourceFile(rel, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const fileViolations = [];
  const dialogRefs = [];
  const idElements = new Map();

  function lineOf(node) {
    return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  }

  function recordHeadingAndDialogMeta(node, tag, attrs, ctx) {
    const at = `${rel}:${lineOf(node)}`;
    const idKey = getIdReferenceKey(getAttr(attrs, 'id'));
    if (idKey && !idElements.has(idKey)) {
      idElements.set(idKey, { tag, line: lineOf(node) });
    }

    const isDialogComponent = tag === 'Dialog';
    const roleVal = getStaticStringValue(getAttr(attrs, 'role'));
    const isDialogRole = roleVal === 'dialog' || roleVal === 'alertdialog';

    if (isDialogComponent) {
      const refKey = getIdReferenceKey(getAttr(attrs, 'labelledBy'));
      if (refKey) {
        dialogRefs.push({ key: refKey, line: lineOf(node), kind: '<Dialog>' });
      }
    } else if (isDialogRole) {
      const refKey = getIdReferenceKey(getAttr(attrs, 'aria-labelledby'));
      if (refKey) {
        dialogRefs.push({ key: refKey, line: lineOf(node), kind: `role="${roleVal}"` });
      }
    }

    const headingLevel = getHeadingLevel(tag);
    if (headingLevel !== null) {
      if (headingLevel === 1 && ctx.insideDialog) {
        fileViolations.push(
          `${at}  <h1> inside dialog or PrintReportModalShell — use <h2> for dialog titles and <h3>+ for nested headings`,
        );
      }
      if (headingLevel === 1 && ctx.insideMap) {
        fileViolations.push(
          `${at}  <h1> inside .map() callback — avoid duplicate page-level headings in mapped lists`,
        );
      }
      if (ctx.headingScope.lastLevel !== null && headingLevel > ctx.headingScope.lastLevel + 1) {
        fileViolations.push(
          `${at}  heading <h${headingLevel}> skips level after <h${ctx.headingScope.lastLevel}> — use sequential heading levels (WCAG 1.3.1)`,
        );
      }
      ctx.headingScope.lastLevel = headingLevel;
    }

    return ctx.insideDialog || isDialogComponent || isDialogRole || tag === 'PrintReportModalShell';
  }

  function checkReflowGuardrails(tag, attrs, ctx, at) {
    const classTokens = collectClassNameTokens(attrs);
    const colsTokens = collectAttrTokens(attrs, 'colsClass');
    const gridTokens = colsTokens.length > 0 ? [...classTokens, ...colsTokens] : classTokens;

    const unguardedWideGrids = gridTokens.filter((t) => t === 'grid-cols-5' || t === 'grid-cols-6');
    const hasSmallerBaseGrid = gridTokens.some((t) => /^grid-cols-[1-4]$/.test(t));
    if (unguardedWideGrids.length > 0 && !hasSmallerBaseGrid) {
      fileViolations.push(
        `${at}  <${tag}> uses unguarded ${unguardedWideGrids.join(', ')} without a smaller base grid — add a responsive breakpoint (e.g. grid-cols-3 sm:grid-cols-6) for 320px reflow (WCAG 1.4.10)`,
      );
    }

    if (
      classTokens.includes('h-screen') &&
      classTokens.includes('overflow-hidden') &&
      !classTokens.includes('fullscreen-modal-shell')
    ) {
      fileViolations.push(
        `${at}  <${tag}> locks viewport with h-screen overflow-hidden without fullscreen-modal-shell — add fullscreen-modal-shell so short viewports (320x256px) can scroll (WCAG 1.4.10)`,
      );
    }

    if (tag === 'input' && ctx.insideUnguardedGridCols2) {
      const typeAttr = getAttr(attrs, 'type');
      if (getStaticStringValue(typeAttr) === 'date') {
        fileViolations.push(
          `${at}  <input type="date"> inside unguarded grid-cols-2 — use grid-cols-1 sm:grid-cols-2 so date inputs do not clip at 320px (WCAG 1.4.10)`,
        );
      }
    }

    const isUnguardedGridCols2 =
      gridTokens.includes('grid-cols-2') && !gridTokens.includes('grid-cols-1');
    return ctx.insideUnguardedGridCols2 || isUnguardedGridCols2;
  }

  function visit(node, ctx) {
    if (ts.isCallExpression(node)) {
      const isMapCall =
        ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'map';
      visit(node.expression, { ...ctx, directChildOfFormField: false });
      for (const arg of node.arguments) {
        visit(arg, {
          ...ctx,
          directChildOfFormField: false,
          insideMap: ctx.insideMap || isMapCall,
        });
      }
      return;
    }

    if (ts.isJsxElement(node)) {
      const tag = node.openingElement.tagName.getText();
      const attrs = node.openingElement.attributes;
      const at = `${rel}:${lineOf(node)}`;
      const nextInsideDialog = recordHeadingAndDialogMeta(node, tag, attrs, ctx);
      const nextInsideUnguardedGridCols2 = checkReflowGuardrails(tag, attrs, ctx, at);
      const nextInsideAriaHidden = ctx.insideAriaHidden || isAriaHiddenAttr(attrs);

      if (!nextInsideAriaHidden) {
        const badOpacity = findActiveLowOpacityUtilities(attrs);
        if (badOpacity.length > 0) {
          const isInteractive = isInteractiveElement(tag, attrs);
          const isActiveTextOrContainer =
            TEXT_OR_CONTAINER_TAGS.has(tag) &&
            (hasVisibleTextOrNonIconChild(node.children) || hasInteractiveDescendant(node));
          if (isInteractive || isActiveTextOrContainer) {
            fileViolations.push(
              `${at}  <${tag}> uses active opacity utility (${badOpacity.join(', ')}) — use opaque semantic tokens/state classes instead of dimming active content (WCAG 1.4.3)`,
            );
          }
        }
      }

      if (tag === 'label') {
        const hasFor = Boolean(getAttr(attrs, 'htmlFor'));
        if (!hasFor && !hasControlDescendant(node)) {
          fileViolations.push(`${at}  <label> without htmlFor or nested form control`);
        }
        for (const child of node.children) {
          visit(child, {
            ...ctx,
            insideLabel: true,
            directChildOfFormField: false,
            insideDialog: nextInsideDialog,
            insideUnguardedGridCols2: nextInsideUnguardedGridCols2,
          });
        }
        return;
      }

      if (tag === 'FormField') {
        if (
          labelMentionsRequired(attrs) &&
          !hasSpreadAttr(attrs) &&
          !isNonFalseAttr(getAttr(attrs, 'required')) &&
          !hasRequiredControlDescendant(node)
        ) {
          fileViolations.push(
            `${at}  <FormField> label indicates a required field ("erforderlich") without required or aria-required (WCAG 1.3.1, 3.3.2, 4.1.2)`,
          );
        }
        for (const child of node.children) {
          visit(child, {
            ...ctx,
            directChildOfFormField: true,
            insideDialog: nextInsideDialog,
            insideUnguardedGridCols2: nextInsideUnguardedGridCols2,
          });
        }
        return;
      }

      if ((tag === 'div' || tag === 'span') && hasFocusableTabIndex(attrs) && !hasSpreadAttr(attrs)) {
        const hasRole = Boolean(getAttr(attrs, 'role'));
        const hasAccessibleName =
          Boolean(getAttr(attrs, 'aria-label')) || Boolean(getAttr(attrs, 'aria-labelledby'));
        if (!hasRole || !hasAccessibleName) {
          const missing = [
            !hasRole ? 'role' : null,
            !hasAccessibleName ? 'accessible name (aria-label or aria-labelledby)' : null,
          ]
            .filter(Boolean)
            .join(' and ');
          fileViolations.push(`${at}  focusable <${tag}> is missing ${missing} (WCAG 4.1.2)`);
        }
      }

      if (tag === 'IconButton') {
        const labelAttr = getAttr(attrs, 'label');
        const staticVal = getStaticStringValue(labelAttr);
        if (!labelAttr || (staticVal !== null && staticVal.trim().length === 0)) {
          fileViolations.push(`${at}  <IconButton> requires a non-empty label prop`);
        }
      }

      if (tag === 'StatusIndicator') {
        const labelAttr = getAttr(attrs, 'label');
        if (hasEmptyStaticLabel(labelAttr)) {
          fileViolations.push(`${at}  <StatusIndicator> requires a non-empty label prop`);
        }
      }

      if (tag === 'span') {
        if (
          Boolean(getAttr(attrs, 'title')) &&
          isDotUtilitySpan(attrs) &&
          !hasVisibleTextOrNonIconChild(node.children)
        ) {
          fileViolations.push(
            `${at}  empty <span> status dot with title lacks visible or sr-only text — use StatusIndicator (WCAG 1.1.1 / 1.4.1)`,
          );
        }
      }

      if (tag === 'select' || tag === 'textarea') {
        if (!isControlLabeled(attrs, ctx.insideLabel, ctx.directChildOfFormField)) {
          fileViolations.push(
            `${at}  <${tag}> without id, aria-label, or aria-labelledby — wrap in FormField or add an accessible name`,
          );
        }
      }

      if (hasUnlinkedAriaInvalid(tag, attrs, ctx.directChildOfFormField)) {
        fileViolations.push(
          `${at}  <${tag}> sets aria-invalid without aria-describedby — wrap in FormField or link the error message with aria-describedby (WCAG 1.3.1, 3.3.1)`,
        );
      }

      if (isInteractiveBorderedControl(tag, attrs)) {
        const badBorders = findLowContrastControlBorders(attrs);
        if (badBorders.length > 0) {
          fileViolations.push(
            `${at}  <${tag}> uses low-contrast border utility (${badBorders.join(', ')}) — use .field, border-(--field-border), or a solid semantic border token (WCAG 1.4.11)`,
          );
        }
      }

      if (isTargetSizeElement(tag, attrs)) {
        const targetIssues = findUndersizedTargetPatterns(tag, attrs);
        if (targetIssues.length > 0) {
          fileViolations.push(
            `${at}  <${tag}> violates 24x24px target size minimum (${targetIssues.join('; ')}) — use Button, IconButton, or min-h-6/min-w-6 (WCAG 2.5.8)`,
          );
        }
      }

      if (tag === 'button') {
        const hasAriaLabel = Boolean(getAttr(attrs, 'aria-label'));
        const hasAriaLabelledBy = Boolean(getAttr(attrs, 'aria-labelledby'));
        if (
          !hasAriaLabel &&
          !hasAriaLabelledBy &&
          !hasSpreadAttr(attrs) &&
          !hasVisibleTextOrNonIconChild(node.children)
        ) {
          fileViolations.push(
            `${at}  icon-only <button> without aria-label or aria-labelledby — use IconButton`,
          );
        }
      }

      if (tag === 'table') {
        const hasAccessibleName =
          hasCaptionChild(node.children) ||
          Boolean(getAttr(attrs, 'aria-label')) ||
          Boolean(getAttr(attrs, 'aria-labelledby')) ||
          hasSpreadAttr(attrs);
        if (!hasAccessibleName) {
          fileViolations.push(`${at}  <table> without <caption>, aria-label, or aria-labelledby`);
        }
      }

      if (tag === 'th') {
        if (!getAttr(attrs, 'scope') && !hasSpreadAttr(attrs)) {
          fileViolations.push(
            `${at}  <th> without scope attribute (use scope="col" or scope="row")`,
          );
        }
      }

      if (tag === 'Meter') {
        if (
          isTruthyBooleanAttr(getAttr(attrs, 'decorative')) &&
          (hasNonEmptyJsxChildren(node.children) || Boolean(getAttr(attrs, 'children')))
        ) {
          fileViolations.push(
            `${at}  <Meter decorative> must not contain children (aria-hidden="true" hides them from screen readers)`,
          );
        }
      }

      if (hasHoverLineClampWithoutFocusWithin(attrs)) {
        fileViolations.push(
          `${at}  <${tag}> uses hover:line-clamp-none without focus-within:line-clamp-none or group-focus-within:line-clamp-none (WCAG 1.4.13)`,
        );
      }

      if (tag === 'span' && Boolean(getAttr(attrs, 'title'))) {
        const hasContent =
          hasNonEmptyJsxChildren(node.children) ||
          Boolean(getAttr(attrs, 'children')) ||
          Boolean(getAttr(attrs, 'dangerouslySetInnerHTML')) ||
          hasExplicitVisualDimensions(attrs);
        if (!hasContent) {
          fileViolations.push(
            `${at}  empty <span> with title attribute — use a visible InfoPopover trigger or accessible control instead (WCAG 1.4.13 / 2.1.1)`,
          );
        }
      }

      for (const child of node.children) {
        visit(child, {
          ...ctx,
          directChildOfFormField: false,
          insideDialog: nextInsideDialog,
          insideUnguardedGridCols2: nextInsideUnguardedGridCols2,
          insideAriaHidden: nextInsideAriaHidden,
        });
      }
      return;
    }

    if (ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText();
      const attrs = node.attributes;
      const at = `${rel}:${lineOf(node)}`;
      recordHeadingAndDialogMeta(node, tag, attrs, ctx);
      checkReflowGuardrails(tag, attrs, ctx, at);
      const isHiddenSelf = ctx.insideAriaHidden || isAriaHiddenAttr(attrs);

      if (!isHiddenSelf && isInteractiveElement(tag, attrs)) {
        const badOpacity = findActiveLowOpacityUtilities(attrs);
        if (badOpacity.length > 0) {
          fileViolations.push(
            `${at}  <${tag}> uses active opacity utility (${badOpacity.join(', ')}) — use opaque semantic tokens/state classes or disabled:opacity-* (WCAG 1.4.3)`,
          );
        }
      }

      if (tag === 'table') {
        const hasAccessibleName =
          Boolean(getAttr(attrs, 'aria-label')) ||
          Boolean(getAttr(attrs, 'aria-labelledby')) ||
          hasSpreadAttr(attrs);
        if (!hasAccessibleName) {
          fileViolations.push(`${at}  <table> without <caption>, aria-label, or aria-labelledby`);
        }
      }

      if (tag === 'th') {
        if (!getAttr(attrs, 'scope') && !hasSpreadAttr(attrs)) {
          fileViolations.push(
            `${at}  <th> without scope attribute (use scope="col" or scope="row")`,
          );
        }
      }

      if (tag === 'Meter') {
        if (
          isTruthyBooleanAttr(getAttr(attrs, 'decorative')) &&
          Boolean(getAttr(attrs, 'children'))
        ) {
          fileViolations.push(
            `${at}  <Meter decorative> must not contain children (aria-hidden="true" hides them from screen readers)`,
          );
        }
      }

      if (tag === 'IconButton') {
        const labelAttr = getAttr(attrs, 'label');
        const staticVal = getStaticStringValue(labelAttr);
        if (!labelAttr || (staticVal !== null && staticVal.trim().length === 0)) {
          fileViolations.push(`${at}  <IconButton> requires a non-empty label prop`);
        }
      }

      if (tag === 'StatusIndicator') {
        const labelAttr = getAttr(attrs, 'label');
        if (hasEmptyStaticLabel(labelAttr)) {
          fileViolations.push(`${at}  <StatusIndicator> requires a non-empty label prop`);
        }
      }

      if (tag === 'span') {
        if (Boolean(getAttr(attrs, 'title')) && isDotUtilitySpan(attrs)) {
          fileViolations.push(
            `${at}  empty <span> status dot with title lacks visible or sr-only text — use StatusIndicator (WCAG 1.1.1 / 1.4.1)`,
          );
        }
      }

      if (tag === 'input' || tag === 'select' || tag === 'textarea') {
        const typeAttr = getAttr(attrs, 'type');
        const isHidden = getStaticStringValue(typeAttr) === 'hidden';
        if (!isHidden && !isControlLabeled(attrs, ctx.insideLabel, ctx.directChildOfFormField)) {
          fileViolations.push(
            `${at}  <${tag}> without id, aria-label, or aria-labelledby — wrap in FormField or add an accessible name`,
          );
        }
      }

      if (hasUnlinkedAriaInvalid(tag, attrs, ctx.directChildOfFormField)) {
        fileViolations.push(
          `${at}  <${tag}> sets aria-invalid without aria-describedby — wrap in FormField or link the error message with aria-describedby (WCAG 1.3.1, 3.3.1)`,
        );
      }

      if ((tag === 'div' || tag === 'span') && hasFocusableTabIndex(attrs) && !hasSpreadAttr(attrs)) {
        const hasRole = Boolean(getAttr(attrs, 'role'));
        const hasAccessibleName =
          Boolean(getAttr(attrs, 'aria-label')) || Boolean(getAttr(attrs, 'aria-labelledby'));
        if (!hasRole || !hasAccessibleName) {
          const missing = [
            !hasRole ? 'role' : null,
            !hasAccessibleName ? 'accessible name (aria-label or aria-labelledby)' : null,
          ]
            .filter(Boolean)
            .join(' and ');
          fileViolations.push(`${at}  focusable <${tag}> is missing ${missing} (WCAG 4.1.2)`);
        }
      }

      if (isInteractiveBorderedControl(tag, attrs)) {
        const badBorders = findLowContrastControlBorders(attrs);
        if (badBorders.length > 0) {
          fileViolations.push(
            `${at}  <${tag}> uses low-contrast border utility (${badBorders.join(', ')}) — use .field, border-(--field-border), or a solid semantic border token (WCAG 1.4.11)`,
          );
        }
      }

      if (isTargetSizeElement(tag, attrs)) {
        const targetIssues = findUndersizedTargetPatterns(tag, attrs);
        if (targetIssues.length > 0) {
          fileViolations.push(
            `${at}  <${tag}> violates 24x24px target size minimum (${targetIssues.join('; ')}) — use Button, IconButton, or min-h-6/min-w-6 (WCAG 2.5.8)`,
          );
        }
      }

      if (hasHoverLineClampWithoutFocusWithin(attrs)) {
        fileViolations.push(
          `${at}  <${tag}> uses hover:line-clamp-none without focus-within:line-clamp-none or group-focus-within:line-clamp-none (WCAG 1.4.13)`,
        );
      }

      if (tag === 'span' && Boolean(getAttr(attrs, 'title'))) {
        const hasContent =
          Boolean(getAttr(attrs, 'children')) ||
          Boolean(getAttr(attrs, 'dangerouslySetInnerHTML')) ||
          hasExplicitVisualDimensions(attrs);
        if (!hasContent) {
          fileViolations.push(
            `${at}  empty <span> with title attribute — use a visible InfoPopover trigger or accessible control instead (WCAG 1.4.13 / 2.1.1)`,
          );
        }
      }
      return;
    }

    ts.forEachChild(node, (child) => visit(child, { ...ctx, directChildOfFormField: false }));
  }

  for (const stmt of sf.statements) {
    visit(stmt, {
      insideLabel: false,
      directChildOfFormField: false,
      insideDialog: false,
      insideMap: false,
      insideUnguardedGridCols2: false,
      insideAriaHidden: false,
      headingScope: { lastLevel: null },
    });
  }

  for (const ref of dialogRefs) {
    const target = idElements.get(ref.key);
    if (target && target.tag !== 'h2') {
      fileViolations.push(
        `${rel}:${target.line}  dialog title referenced by ${ref.kind} uses <${target.tag}> instead of <h2>`,
      );
    }
  }

  return fileViolations;
}

const isCliEntry =
  Boolean(process.argv[1]) && resolve(process.argv[1]) === import.meta.filename;

if (isCliEntry) {
  const violations = [];

  for (const file of walk(SRC)) {
    const rel = relative(SRC, file).split('\\').join('/');
    const sourceText = readFileSync(file, 'utf8');
    violations.push(...lintSourceText(sourceText, rel));
  }

  if (violations.length > 0) {
    console.error(`lint:a11y — ${violations.length} violation(s):\n`);
    for (const v of violations) console.error('  ' + v);
    process.exit(1);
  }

  console.log('lint:a11y — clean.');
}
