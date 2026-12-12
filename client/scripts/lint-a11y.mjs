#!/usr/bin/env node
/**
 * Static accessibility guardrails for client/src (WCAG 1.3.1, 3.3.2, 4.1.2).
 *
 * Uses the TypeScript TSX AST parser so multiline attributes, arrow functions,
 * and ternary icon expressions are analyzed accurately without regex pitfalls.
 *
 * Enforces:
 *   - <label> elements must have `htmlFor` or contain a nested form control
 *   - <input> (except type="hidden"), <select>, and <textarea> must have an
 *     accessible name via `id`, `aria-label`, `aria-labelledby`, a wrapping
 *     <label>, or direct <FormField> ownership
 *   - icon-only <button> elements must have `aria-label` or `aria-labelledby`
 *   - <IconButton> elements must provide a non-empty `label` prop
 *   - <input>, <select>, <textarea>, and role="checkbox" elements must not use
 *     `border-hairline`, `border-hairline-strong`, or low-opacity border utilities
 *     (WCAG 1.4.11 — use `.field`, `border-(--field-border)`, or solid semantic borders)
 *
 * Run: npm run lint:a11y --workspace=client
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const SRC = fileURLToPath(new URL('../src', import.meta.url));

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

const HAIRLINE_BORDER_RE = /^(?:[a-z0-9-]+:)?border-(?:[trblxy]-)?hairline(?:-strong)?(?:\/\d+)?$/;
const LOW_OPACITY_BORDER_RE = /^(?:[a-z0-9-]+:)?border-(?:[trblxy]-)?[a-z0-9-]+\/(\d+)$/;

function collectClassNameTokens(attrs) {
  const classAttr = getAttr(attrs, 'className');
  if (!classAttr || !classAttr.initializer) return [];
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
  walkExpr(classAttr.initializer);
  return chunks.flatMap((chunk) => chunk.trim().split(/\s+/).filter(Boolean));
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

function isInteractiveBorderedControl(tag, attrs) {
  if (tag === 'input') {
    const typeAttr = getAttr(attrs, 'type');
    return getStaticStringValue(typeAttr) !== 'hidden';
  }
  if (tag === 'select' || tag === 'textarea') return true;
  const roleAttr = getAttr(attrs, 'role');
  return getStaticStringValue(roleAttr) === 'checkbox';
}

const violations = [];

for (const file of walk(SRC)) {
  const rel = relative(SRC, file).split('\\').join('/');
  const sourceText = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

  function lineOf(node) {
    return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  }

  function visit(node, ctx) {
    if (ts.isJsxElement(node)) {
      const tag = node.openingElement.tagName.getText();
      const attrs = node.openingElement.attributes;
      const at = `${rel}:${lineOf(node)}`;

      if (tag === 'label') {
        const hasFor = Boolean(getAttr(attrs, 'htmlFor'));
        if (!hasFor && !hasControlDescendant(node)) {
          violations.push(`${at}  <label> without htmlFor or nested form control`);
        }
        for (const child of node.children) {
          visit(child, { insideLabel: true, directChildOfFormField: false });
        }
        return;
      }

      if (tag === 'FormField') {
        for (const child of node.children) {
          visit(child, { insideLabel: ctx.insideLabel, directChildOfFormField: true });
        }
        return;
      }

      if (tag === 'IconButton') {
        const labelAttr = getAttr(attrs, 'label');
        const staticVal = getStaticStringValue(labelAttr);
        if (!labelAttr || (staticVal !== null && staticVal.trim().length === 0)) {
          violations.push(`${at}  <IconButton> requires a non-empty label prop`);
        }
      }

      if (tag === 'select' || tag === 'textarea') {
        if (!isControlLabeled(attrs, ctx.insideLabel, ctx.directChildOfFormField)) {
          violations.push(
            `${at}  <${tag}> without id, aria-label, or aria-labelledby — wrap in FormField or add an accessible name`,
          );
        }
      }

      if (isInteractiveBorderedControl(tag, attrs)) {
        const badBorders = findLowContrastControlBorders(attrs);
        if (badBorders.length > 0) {
          violations.push(
            `${at}  <${tag}> uses low-contrast border utility (${badBorders.join(', ')}) — use .field, border-(--field-border), or a solid semantic border token (WCAG 1.4.11)`,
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
          violations.push(
            `${at}  icon-only <button> without aria-label or aria-labelledby — use IconButton`,
          );
        }
      }

      for (const child of node.children) {
        visit(child, { insideLabel: ctx.insideLabel, directChildOfFormField: false });
      }
      return;
    }

    if (ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText();
      const attrs = node.attributes;
      const at = `${rel}:${lineOf(node)}`;

      if (tag === 'IconButton') {
        const labelAttr = getAttr(attrs, 'label');
        const staticVal = getStaticStringValue(labelAttr);
        if (!labelAttr || (staticVal !== null && staticVal.trim().length === 0)) {
          violations.push(`${at}  <IconButton> requires a non-empty label prop`);
        }
      }

      if (tag === 'input' || tag === 'select' || tag === 'textarea') {
        const typeAttr = getAttr(attrs, 'type');
        const isHidden = getStaticStringValue(typeAttr) === 'hidden';
        if (!isHidden && !isControlLabeled(attrs, ctx.insideLabel, ctx.directChildOfFormField)) {
          violations.push(
            `${at}  <${tag}> without id, aria-label, or aria-labelledby — wrap in FormField or add an accessible name`,
          );
        }
      }

      if (isInteractiveBorderedControl(tag, attrs)) {
        const badBorders = findLowContrastControlBorders(attrs);
        if (badBorders.length > 0) {
          violations.push(
            `${at}  <${tag}> uses low-contrast border utility (${badBorders.join(', ')}) — use .field, border-(--field-border), or a solid semantic border token (WCAG 1.4.11)`,
          );
        }
      }
      return;
    }

    ts.forEachChild(node, (child) =>
      visit(child, { insideLabel: ctx.insideLabel, directChildOfFormField: false }),
    );
  }

  visit(sf, { insideLabel: false, directChildOfFormField: false });
}

if (violations.length > 0) {
  console.error(`lint:a11y — ${violations.length} violation(s):\n`);
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}

console.log('lint:a11y — clean.');
