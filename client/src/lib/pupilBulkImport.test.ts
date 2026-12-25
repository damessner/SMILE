import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  buildBulkPreviewItems,
  MAX_IMPORT_FILE_BYTES,
  parseCsvPupilNames,
  parsePastedPupilNames,
  parsePupilImportFile,
  parseXlsxPupilNames,
} from './pupilBulkImport';

/**
 * Minimal ZIP builder for testing `.xlsx` parsing with both stored (method 0)
 * and deflated (method 8) entries.
 */
function buildZip(
  files: Record<string, string>,
  method: 0 | 8 = 8,
): ArrayBuffer {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const nameBytes = encoder.encode(name);
    const uncompressed = encoder.encode(content);
    const compressed =
      method === 8 ? new Uint8Array(deflateRawSync(uncompressed)) : uncompressed;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, method, true);
    lv.setUint32(18, compressed.length, true);
    lv.setUint32(22, uncompressed.length, true);
    lv.setUint16(26, nameBytes.length, true);
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, method, true);
    cv.setUint32(20, compressed.length, true);
    cv.setUint32(24, uncompressed.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, compressed);
    centralParts.push(centralHeader);
    offset += localHeader.length + compressed.length;
  }

  const cdOffset = offset;
  let cdSize = 0;
  for (const part of centralParts) cdSize += part.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, Object.keys(files).length, true);
  ev.setUint16(10, Object.keys(files).length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdOffset, true);

  const total = offset + cdSize + eocd.length;
  const result = new Uint8Array(total);
  let pos = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    result.set(part, pos);
    pos += part.length;
  }
  return result.buffer;
}

describe('pupilBulkImport', () => {
  it('strips blank lines, trims whitespace, and drops common header rows from pasted text', () => {
    const raw = '\uFEFF  Schülername  \n\n  Lukas Gruber \r\n  Anna Hofer  \n   \nMax Müller-Weiß\n';
    expect(parsePastedPupilNames(raw)).toEqual([
      'Lukas Gruber',
      'Anna Hofer',
      'Max Müller-Weiß',
    ]);
  });

  it('parses semicolon-delimited German CSV with Vorname/Nachname columns and UTF-8 umlauts', () => {
    const csv = [
      'Nr;Vorname;Nachname;Klasse',
      '1;Jürgen;Österreich;3a',
      '2;Bärbel;Straße;3a',
      '3;"Lukas";"Gruber";3a',
    ].join('\n');

    expect(parseCsvPupilNames(csv)).toEqual([
      'Jürgen Österreich',
      'Bärbel Straße',
      'Lukas Gruber',
    ]);
  });

  it('parses comma-delimited CSV with Name column and quoted commas', () => {
    const csv = 'ID,Name,Note\n1,"Hofer, Anna",ok\n2,Tobias Moser,ok\n';
    expect(parseCsvPupilNames(csv)).toEqual(['Hofer, Anna', 'Tobias Moser']);
  });

  it('parses only the first worksheet of a deflated .xlsx file with shared strings and umlauts', async () => {
    const xlsxBuffer = buildZip(
      {
        'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8"?>
          <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
                    xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
            <sheets>
              <sheet name="Klasse 3a" sheetId="1" r:id="rId1"/>
              <sheet name="Klasse 3b" sheetId="2" r:id="rId2"/>
            </sheets>
          </workbook>`,
        'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8"?>
          <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
            <Relationship Id="rId1" Target="worksheets/sheet1.xml"/>
            <Relationship Id="rId2" Target="worksheets/sheet2.xml"/>
          </Relationships>`,
        'xl/sharedStrings.xml': `<?xml version="1.0" encoding="UTF-8"?>
          <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
            <si><t>Schülername</t></si>
            <si><t>Lukas Gruber</t></si>
            <si><t>Jürgen Bär-Weiß</t></si>
            <si><t>Ignorierte Zweite Seite</t></si>
          </sst>`,
        'xl/worksheets/sheet1.xml': `<?xml version="1.0" encoding="UTF-8"?>
          <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
            <sheetData>
              <row r="1"><c r="A1" t="s"><v>0</v></c></row>
              <row r="2"><c r="A2" t="s"><v>1</v></c></row>
              <row r="3"><c r="A3" t="s"><v>2</v></c></row>
              <row r="4"><c r="A4" t="inlineStr"><is><t>Hannah Bauer</t></is></c></row>
            </sheetData>
          </worksheet>`,
        'xl/worksheets/sheet2.xml': `<?xml version="1.0" encoding="UTF-8"?>
          <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
            <sheetData>
              <row r="1"><c r="A1" t="s"><v>3</v></c></row>
            </sheetData>
          </worksheet>`,
      },
      8,
    );

    const names = await parseXlsxPupilNames(xlsxBuffer);
    expect(names).toEqual(['Lukas Gruber', 'Jürgen Bär-Weiß', 'Hannah Bauer']);
  });

  it('rejects unsupported file types and files larger than 1 MB', async () => {
    const badFile = new File(['hello'], 'roster.txt', { type: 'text/plain' });
    await expect(parsePupilImportFile(badFile)).rejects.toThrow(/CSV-.*Excel-Datei/i);

    const oversized = new File([new Uint8Array(MAX_IMPORT_FILE_BYTES + 1)], 'roster.csv', {
      type: 'text/csv',
    });
    await expect(parsePupilImportFile(oversized)).rejects.toThrow(/maximal 1 MB/i);
  });

  it('flags existing active class duplicates and within-batch duplicates case-insensitively', () => {
    const preview = buildBulkPreviewItems(
      ['Lukas Gruber', 'anna hofer', 'Tobias Moser', 'LUKAS GRUBER'],
      [{ fullName: 'Anna Hofer' }],
    );

    expect(preview).toEqual([
      { index: 0, name: 'Lukas Gruber', duplicateReason: null, tooLong: false },
      { index: 1, name: 'anna hofer', duplicateReason: 'existing', tooLong: false },
      { index: 2, name: 'Tobias Moser', duplicateReason: null, tooLong: false },
      { index: 3, name: 'LUKAS GRUBER', duplicateReason: 'batch', tooLong: false },
    ]);
  });
});
