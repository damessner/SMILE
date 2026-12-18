import { describe, expect, it } from 'vitest';
import { buildUtf8Csv, escapeCsvCell } from './csv.js';

describe('server CSV helpers', () => {
  it('neutralizes spreadsheet formula prefixes with a leading single quote', () => {
    expect(escapeCsvCell('=SUM(A1:A2)')).toBe('"\'=SUM(A1:A2)"');
    expect(escapeCsvCell('+1+1')).toBe('"\'+1+1"');
    expect(escapeCsvCell('-cmd')).toBe('"\'-cmd"');
    expect(escapeCsvCell('@HYPERLINK("x")')).toBe('"\'@HYPERLINK(""x"")"');
    expect(escapeCsvCell('  =1+1')).toBe('"\'  =1+1"');
    expect(escapeCsvCell('\t=1+1')).toBe('"\'\t=1+1"');
  });

  it('leaves numbers unprefixed and handles null/undefined safely', () => {
    expect(escapeCsvCell(-42)).toBe('"-42"');
    expect(escapeCsvCell(null)).toBe('""');
    expect(escapeCsvCell(undefined)).toBe('""');
  });

  it('escapes embedded double quotes and builds UTF-8 BOM semicolon CRLF CSV', () => {
    const csv = buildUtf8Csv([
      ['Schüler*in', 'Notiz'],
      ['Anna "A" Muster', '=CMD()'],
    ]);
    expect(csv.startsWith('\ufeff')).toBe(true);
    expect(csv.slice(1)).toBe('"Schüler*in";"Notiz"\r\n"Anna ""A"" Muster";"\'=CMD()"');
  });
});
