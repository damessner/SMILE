const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

/**
 * Escapes a single CSV cell value for Excel/LibreOffice Calc.
 *
 * String values whose raw or leading-whitespace-trimmed text starts with a
 * spreadsheet formula trigger (`=`, `+`, `-`, `@`, `\t`, `\r`) are prefixed
 * with a single quote (`'`) to prevent CSV formula injection. Numeric values
 * are left unprefixed so spreadsheets still parse them as numbers.
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) {
    return '""';
  }

  let text = String(value);
  if (
    typeof value === 'string' &&
    (FORMULA_PREFIX_RE.test(value) || FORMULA_PREFIX_RE.test(value.trimStart()))
  ) {
    text = `'${value}`;
  }

  return `"${text.replace(/"/g, '""')}"`;
}
