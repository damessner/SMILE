import { describe, expect, it } from 'vitest';
import { escapeCsvCell } from './csvExport';

describe('escapeCsvCell', () => {
  it('neutralizes strings starting with spreadsheet formula trigger characters', () => {
    expect(escapeCsvCell('=1+1')).toBe('"\'=1+1"');
    expect(escapeCsvCell('+1+1')).toBe('"\'+1+1"');
    expect(escapeCsvCell('-1+1')).toBe('"\'-1+1"');
    expect(escapeCsvCell('@SUM(1,1)')).toBe('"\'@SUM(1,1)"');
    expect(escapeCsvCell('\t=1+1')).toBe('"\'\t=1+1"');
    expect(escapeCsvCell('\tfoo')).toBe('"\'\tfoo"');
    expect(escapeCsvCell('\r=1+1')).toBe('"\'\r=1+1"');
    expect(escapeCsvCell('\rfoo')).toBe('"\'\rfoo"');
  });

  it('neutralizes strings with leading whitespace before a formula prefix', () => {
    expect(escapeCsvCell(' =1+1')).toBe('"\' =1+1"');
    expect(escapeCsvCell('  +1+1')).toBe('"\'  +1+1"');
    expect(escapeCsvCell(' -1+1')).toBe('"\' -1+1"');
    expect(escapeCsvCell(' @SUM(1,1)')).toBe('"\' @SUM(1,1)"');
    expect(escapeCsvCell('\n=1+1')).toBe('"\'\n=1+1"');
  });

  it('escapes embedded double quotes for both normal and neutralized strings', () => {
    expect(escapeCsvCell('Anna "A." Muster')).toBe('"Anna ""A."" Muster"');
    expect(escapeCsvCell('=HYPERLINK("http://example.com","click")')).toBe(
      '"\'=HYPERLINK(""http://example.com"",""click"")"',
    );
  });

  it('preserves normal text, German characters, and empty/nullish values', () => {
    expect(escapeCsvCell('Anna Müller-Groß')).toBe('"Anna Müller-Groß"');
    expect(escapeCsvCell('3a')).toBe('"3a"');
    expect(escapeCsvCell('')).toBe('""');
    expect(escapeCsvCell(null)).toBe('""');
    expect(escapeCsvCell(undefined)).toBe('""');
  });

  it('keeps numeric values including negative numbers unprefixed', () => {
    expect(escapeCsvCell(0)).toBe('"0"');
    expect(escapeCsvCell(5)).toBe('"5"');
    expect(escapeCsvCell(-1)).toBe('"-1"');
    expect(escapeCsvCell(-14)).toBe('"-14"');
  });
});
