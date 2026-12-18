const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

/**
 * Escapes a single CSV cell value for Excel/LibreOffice Calc.
 *
 * Mirrors `client/src/lib/csvExport.ts`: string values whose raw or
 * leading-whitespace-trimmed text starts with a spreadsheet formula trigger
 * (`=`, `+`, `-`, `@`, `\t`, `\r`) are prefixed with a single quote (`'`) to
 * prevent CSV formula injection. Numeric values are left unprefixed.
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

/**
 * Serializes a 2D array of cells into a UTF-8 BOM, semicolon-delimited,
 * CRLF-terminated CSV string suitable for German-locale Excel.
 */
export function buildUtf8Csv(rows: ReadonlyArray<ReadonlyArray<string | number | null | undefined>>): string {
  const body = rows.map((row) => row.map(escapeCsvCell).join(';')).join('\r\n');
  return `\ufeff${body}`;
}
