/**
 * Parsing and preview helpers for bulk pupil import (paste, CSV, XLSX).
 *
 * Keeps all file parsing client-side with zero third-party dependencies so
 * teachers can review, deduplicate, and edit candidates before submitting one
 * atomic `POST /api/pupils/bulk` request.
 */

export const MAX_BULK_IMPORT_NAMES = 100;
export const MAX_PUPIL_NAME_LENGTH = 200;
export const MAX_IMPORT_FILE_BYTES = 1024 * 1024; // 1 MB
const MAX_XLSX_DECOMPRESSED_BYTES = 10 * 1024 * 1024; // 10 MB zip-bomb guard

export type DuplicateReason = 'existing' | 'batch' | null;

export interface BulkPreviewItem {
  index: number;
  name: string;
  duplicateReason: DuplicateReason;
  tooLong: boolean;
}

const FULL_NAME_HEADERS = new Set([
  'name',
  'schülername',
  'schuelername',
  'schüler',
  'schueler',
  'schüler*in',
  'schüler:in',
  'schülerinnen',
  'schülerinnen und schüler',
  'vollständiger name',
  'vollstaendiger name',
  'vor- und nachname',
  'vorname nachname',
  'nachname vorname',
  'nachname, vorname',
  'lernende',
  'lernender',
  'full name',
  'fullname',
  'pupil',
  'pupil name',
  'student',
  'student name',
]);

const FIRST_NAME_HEADERS = new Set([
  'vorname',
  'vornamen',
  'first name',
  'firstname',
  'given name',
]);

const LAST_NAME_HEADERS = new Set([
  'nachname',
  'familienname',
  'zuname',
  'last name',
  'lastname',
  'surname',
  'family name',
]);

export function normalizePupilNameKey(name: string): string {
  return name.trim().toLocaleLowerCase('de-AT');
}

function normalizeHeaderCell(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('de-AT');
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Parses pasted multi-line text into clean candidate pupil names.
 * Strips blank lines, trims whitespace, and removes a leading header row if present.
 */
export function parsePastedPupilNames(rawText: string): string[] {
  const lines = stripBom(rawText)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) return [];

  const firstNormalized = normalizeHeaderCell(lines[0] ?? '');
  if (FULL_NAME_HEADERS.has(firstNormalized)) {
    return lines.slice(1);
  }
  return lines;
}

function detectCsvDelimiter(firstLine: string): string {
  const candidates = [';', ',', '\t'];
  let bestDelimiter = ',';
  let bestCount = 0;

  for (const delimiter of candidates) {
    let inQuotes = false;
    let count = 0;
    for (let i = 0; i < firstLine.length; i += 1) {
      const ch = firstLine[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (!inQuotes && ch === delimiter) {
        count += 1;
      }
    }
    if (count > bestCount) {
      bestCount = count;
      bestDelimiter = delimiter;
    }
  }
  return bestDelimiter;
}

function parseCsvRows(content: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i];
    if (inQuotes) {
      if (ch === '"') {
        if (content[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (content[i + 1] === '\n') {
        i += 1;
      }
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }

  return rows;
}

/**
 * Extracts pupil names from a 2D table (shared by CSV and XLSX parsers).
 */
export function extractNamesFromTable(rawRows: readonly (readonly string[])[]): string[] {
  const rows = rawRows
    .map((row) => row.map((cell) => cell.trim()))
    .filter((row) => row.some((cell) => cell.length > 0));

  if (rows.length === 0) return [];

  const headerRow = rows[0] ?? [];
  const normalizedHeaders = headerRow.map(normalizeHeaderCell);

  const fullNameCol = normalizedHeaders.findIndex((h) => FULL_NAME_HEADERS.has(h));
  if (fullNameCol >= 0) {
    return rows
      .slice(1)
      .map((row) => (row[fullNameCol] ?? '').trim())
      .filter((name) => name.length > 0);
  }

  const firstNameCol = normalizedHeaders.findIndex((h) => FIRST_NAME_HEADERS.has(h));
  const lastNameCol = normalizedHeaders.findIndex((h) => LAST_NAME_HEADERS.has(h));
  if (firstNameCol >= 0 && lastNameCol >= 0) {
    return rows
      .slice(1)
      .map((row) => {
        const first = (row[firstNameCol] ?? '').trim();
        const last = (row[lastNameCol] ?? '').trim();
        return `${first} ${last}`.trim();
      })
      .filter((name) => name.length > 0);
  }

  // No recognized header: check if the single first cell is a generic header, otherwise take column 0.
  const startIndex =
    headerRow.length === 1 && FULL_NAME_HEADERS.has(normalizedHeaders[0] ?? '') ? 1 : 0;

  return rows
    .slice(startIndex)
    .map((row) => {
      const firstCell = (row[0] ?? '').trim();
      if (firstCell) return firstCell;
      return row.find((cell) => cell.length > 0) ?? '';
    })
    .filter((name) => name.length > 0);
}

/**
 * Parses CSV text (auto-detecting `;`, `,`, or `\t` delimiter) into pupil names.
 */
export function parseCsvPupilNames(content: string): string[] {
  const cleaned = stripBom(content);
  const firstNonEmptyLine = cleaned
    .split(/\r?\n/)
    .find((line) => line.trim().length > 0);

  if (!firstNonEmptyLine) return [];
  const delimiter = detectCsvDelimiter(firstNonEmptyLine);
  const rows = parseCsvRows(cleaned, delimiter);
  return extractNamesFromTable(rows);
}

interface ZipEntry {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function readZipCentralDirectory(bytes: Uint8Array): Map<string, ZipEntry> {
  if (bytes.length < 22) {
    throw new Error('Die Excel-Datei ist ungültig oder beschädigt.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory (EOCD) record signature 0x06054b50
  const minEocdOffset = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minEocdOffset; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Die Excel-Datei ist ungültig oder beschädigt.');
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8');
  const entries = new Map<string, ZipEntry>();

  let pos = cdOffset;
  for (let idx = 0; idx < entryCount; idx += 1) {
    if (pos + 46 > bytes.length || view.getUint32(pos, true) !== 0x02014b50) {
      throw new Error('Die Excel-Datei konnte nicht gelesen werden.');
    }
    const compressionMethod = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);

    const nameBytes = bytes.subarray(pos + 46, pos + 46 + nameLen);
    const name = decoder.decode(nameBytes);
    entries.set(name, {
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });

    pos += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

async function inflateRawBounded(compressed: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Dieser Browser unterstützt das Entpacken von .xlsx-Dateien nicht.');
  }
  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const writePromise = writer.write(new Uint8Array(compressed)).then(() => writer.close());

  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          throw new Error('Die Excel-Datei ist nach dem Entpacken zu groß.');
        }
        chunks.push(value);
      }
    }
    await writePromise;
  } finally {
    reader.releaseLock();
  }

  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

async function readZipEntryText(
  bytes: Uint8Array,
  entries: Map<string, ZipEntry>,
  entryName: string,
): Promise<string | null> {
  const entry = entries.get(entryName);
  if (!entry) return null;

  if (entry.uncompressedSize > MAX_XLSX_DECOMPRESSED_BYTES) {
    throw new Error('Die Excel-Datei ist nach dem Entpacken zu groß.');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const lh = entry.localHeaderOffset;
  if (lh + 30 > bytes.length || view.getUint32(lh, true) !== 0x04034b50) {
    throw new Error('Die Excel-Datei ist beschädigt.');
  }

  const localNameLen = view.getUint16(lh + 26, true);
  const localExtraLen = view.getUint16(lh + 28, true);
  const dataStart = lh + 30 + localNameLen + localExtraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > bytes.length) {
    throw new Error('Die Excel-Datei ist unvollständig.');
  }

  const compressed = bytes.subarray(dataStart, dataEnd);
  let raw: Uint8Array;
  if (entry.compressionMethod === 0) {
    raw = compressed;
  } else if (entry.compressionMethod === 8) {
    raw = await inflateRawBounded(compressed, MAX_XLSX_DECOMPRESSED_BYTES);
  } else {
    throw new Error('Die Excel-Datei verwendet ein nicht unterstütztes Komprimierungsformat.');
  }

  return new TextDecoder('utf-8').decode(raw);
}

function parseXml(xmlText: string): Document {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('Die Excel-Datei enthält ungültiges XML.');
  }
  return doc;
}

function columnLettersToIndex(cellRef: string): number {
  const match = /^([A-Za-z]+)/.exec(cellRef);
  if (!match) return -1;
  const letters = (match[1] ?? '').toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return col - 1;
}

function resolveFirstWorksheetPath(
  workbookXml: string | null,
  relsXml: string | null,
  entries: Map<string, ZipEntry>,
): string {
  if (workbookXml && relsXml) {
    const wbDoc = parseXml(workbookXml);
    const sheets = wbDoc.getElementsByTagNameNS('*', 'sheet');
    const firstSheet = sheets[0] ?? wbDoc.getElementsByTagName('sheet')[0];
    const relId =
      firstSheet?.getAttribute('r:id') ??
      firstSheet?.getAttributeNS(
        'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
        'id',
      );

    if (relId) {
      const relsDoc = parseXml(relsXml);
      const rels = relsDoc.getElementsByTagNameNS('*', 'Relationship');
      const relList = rels.length > 0 ? rels : relsDoc.getElementsByTagName('Relationship');
      for (let i = 0; i < relList.length; i += 1) {
        const rel = relList[i];
        if (rel?.getAttribute('Id') === relId) {
          const target = rel.getAttribute('Target') ?? '';
          const normalized = target.startsWith('/')
            ? target.replace(/^\/+/, '')
            : target.startsWith('xl/')
              ? target
              : `xl/${target.replace(/^\.\//, '')}`;
          if (entries.has(normalized)) {
            return normalized;
          }
        }
      }
    }
  }

  if (entries.has('xl/worksheets/sheet1.xml')) {
    return 'xl/worksheets/sheet1.xml';
  }

  for (const key of entries.keys()) {
    if (key.startsWith('xl/worksheets/') && key.endsWith('.xml')) {
      return key;
    }
  }

  throw new Error('In der Excel-Datei wurde kein Tabellenblatt gefunden.');
}

function parseSharedStrings(xmlText: string | null): string[] {
  if (!xmlText) return [];
  const doc = parseXml(xmlText);
  const items = doc.getElementsByTagNameNS('*', 'si');
  const list = items.length > 0 ? items : doc.getElementsByTagName('si');
  const result: string[] = [];

  for (let i = 0; i < list.length; i += 1) {
    const si = list[i];
    if (!si) continue;
    const textNodes = si.getElementsByTagNameNS('*', 't');
    const nodes = textNodes.length > 0 ? textNodes : si.getElementsByTagName('t');
    let combined = '';
    for (let j = 0; j < nodes.length; j += 1) {
      combined += nodes[j]?.textContent ?? '';
    }
    result.push(combined);
  }
  return result;
}

/**
 * Parses the first worksheet of an `.xlsx` workbook buffer into pupil names.
 */
export async function parseXlsxPupilNames(buffer: ArrayBuffer): Promise<string[]> {
  const bytes = new Uint8Array(buffer);
  const entries = readZipCentralDirectory(bytes);

  const [workbookXml, relsXml, sharedStringsXml] = await Promise.all([
    readZipEntryText(bytes, entries, 'xl/workbook.xml'),
    readZipEntryText(bytes, entries, 'xl/_rels/workbook.xml.rels'),
    readZipEntryText(bytes, entries, 'xl/sharedStrings.xml'),
  ]);

  const sheetPath = resolveFirstWorksheetPath(workbookXml, relsXml, entries);
  const sheetXml = await readZipEntryText(bytes, entries, sheetPath);
  if (!sheetXml) {
    throw new Error('Das erste Tabellenblatt der Excel-Datei konnte nicht gelesen werden.');
  }

  const sharedStrings = parseSharedStrings(sharedStringsXml);
  const sheetDoc = parseXml(sheetXml);
  const rowEls = sheetDoc.getElementsByTagNameNS('*', 'row');
  const rowList = rowEls.length > 0 ? rowEls : sheetDoc.getElementsByTagName('row');

  const rows: string[][] = [];
  for (let r = 0; r < rowList.length; r += 1) {
    const rowEl = rowList[r];
    if (!rowEl) continue;
    const cellEls = rowEl.getElementsByTagNameNS('*', 'c');
    const cellList = cellEls.length > 0 ? cellEls : rowEl.getElementsByTagName('c');
    const rowValues: string[] = [];

    for (let c = 0; c < cellList.length; c += 1) {
      const cellEl = cellList[c];
      if (!cellEl) continue;
      const cellRef = cellEl.getAttribute('r') ?? '';
      const colIdx = cellRef ? columnLettersToIndex(cellRef) : rowValues.length;
      const targetIdx = colIdx >= 0 ? colIdx : rowValues.length;

      const cellType = cellEl.getAttribute('t');
      let value = '';
      if (cellType === 'inlineStr') {
        const tNodes = cellEl.getElementsByTagNameNS('*', 't');
        const nodes = tNodes.length > 0 ? tNodes : cellEl.getElementsByTagName('t');
        for (let t = 0; t < nodes.length; t += 1) {
          value += nodes[t]?.textContent ?? '';
        }
      } else {
        const vEl =
          cellEl.getElementsByTagNameNS('*', 'v')[0] ?? cellEl.getElementsByTagName('v')[0];
        const rawVal = vEl?.textContent ?? '';
        if (cellType === 's') {
          const idx = Number.parseInt(rawVal, 10);
          value = Number.isFinite(idx) ? (sharedStrings[idx] ?? '') : '';
        } else {
          value = rawVal;
        }
      }

      while (rowValues.length <= targetIdx) {
        rowValues.push('');
      }
      rowValues[targetIdx] = value.trim();
    }

    rows.push(rowValues);
  }

  return extractNamesFromTable(rows);
}

function decodeCsvBytes(buffer: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1252').decode(buffer);
  }
}

function readFileAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result);
      } else {
        reject(new Error('Die Datei konnte nicht gelesen werden.'));
      }
    };
    reader.onerror = () => reject(new Error('Die Datei konnte nicht gelesen werden.'));
    reader.readAsArrayBuffer(file);
  });
}

/**
 * Validates and parses an uploaded `.csv` or `.xlsx` file into candidate pupil names.
 */
export async function parsePupilImportFile(file: File): Promise<string[]> {
  const lowerName = file.name.toLowerCase();
  const isCsv = lowerName.endsWith('.csv');
  const isXlsx = lowerName.endsWith('.xlsx');

  if (!isCsv && !isXlsx) {
    throw new Error('Bitte wählen Sie eine CSV- (.csv) oder Excel-Datei (.xlsx) aus.');
  }
  if (file.size > MAX_IMPORT_FILE_BYTES) {
    throw new Error('Die Datei darf maximal 1 MB groß sein.');
  }

  const buffer = await readFileAsArrayBuffer(file);
  if (isCsv) {
    return parseCsvPupilNames(decodeCsvBytes(buffer));
  }
  return parseXlsxPupilNames(buffer);
}

/**
 * Annotates candidate names with duplicate status against active pupils in the class
 * and earlier occurrences in the same batch.
 */
export function buildBulkPreviewItems(
  names: readonly string[],
  existingPupils: ReadonlyArray<{ fullName: string }>,
): BulkPreviewItem[] {
  const existingKeys = new Set(existingPupils.map((p) => normalizePupilNameKey(p.fullName)));
  const batchKeys = new Set<string>();

  return names.map((name, index) => {
    const key = normalizePupilNameKey(name);
    let duplicateReason: DuplicateReason = null;
    if (existingKeys.has(key)) {
      duplicateReason = 'existing';
    } else if (batchKeys.has(key)) {
      duplicateReason = 'batch';
    } else {
      batchKeys.add(key);
    }
    return {
      index,
      name,
      duplicateReason,
      tooLong: name.length > MAX_PUPIL_NAME_LENGTH,
    };
  });
}
