import { formatValue } from '../format';
import { isError, type Scalar } from '../formula/values';
import { readTyped } from '../input';
import {
  cellAddress, SHEET_DOCUMENT_FORMAT, scalarToStored, sheetDocumentWorkbook, styleIndex,
  type FidelityNote, type SheetDocument, type SheetLine,
} from '../sheetDocument';
import type { Workbook } from '../workbook';
import { SheetFileError } from './xlsxRead';

/** CSV files (RFC 4180) for our Sheet documents (F-407 C1b). Reading finds the encoding and the delimiter, reads each
 * field as a person's typing would be read (numbers, currency, percent, dates and times get matching formats), and
 * keeps identifiers with leading zeros and numbers longer than 15 digits as text. A file's "=" text stays text: a
 * data file's formulas do not run here. Writing gives each cell as it is shown, with full precision for plain
 * numbers, and protects text that another app would run as a formula. */

export type CsvDelimiter = ',' | ';' | '\t';
export type CsvReadOptions = { id: string; name?: string; delimiter?: CsvDelimiter; dayFirst?: boolean; maxCells?: number; year?: number };

const DEFAULT_MAX_CELLS = 2_000_000;

/** Text of a file's bytes: UTF-8 (with or without its mark), UTF-16 with its mark, else Windows-1252. */
export function decodeCsvBytes(bytes: Uint8Array): { text: string; encoding: string } {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'UTF-16' };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'UTF-16' };
  const body = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(body), encoding: 'UTF-8' }; }
  catch { return { text: new TextDecoder('windows-1252').decode(body), encoding: 'Windows-1252' }; }
}

/** Records of a CSV text: quoted fields may hold delimiters, line breaks and doubled quotes; CRLF, LF and CR end a record. */
export function csvRecords(text: string, delimiter: CsvDelimiter, visit: (fields: string[]) => void) {
  let field = '', fields: string[] = [], quoted = false, at = 0, fieldStarted = false;
  const length = text.length;
  const endRecord = () => { fields.push(field); visit(fields); fields = []; field = ''; fieldStarted = false; };
  while (at < length) {
    const char = text[at];
    if (quoted) {
      if (char === '"') {
        if (text[at + 1] === '"') { field += '"'; at += 2; continue; }
        quoted = false; at++; continue;
      }
      field += char; at++; continue;
    }
    if (char === '"' && !fieldStarted) { quoted = true; fieldStarted = true; at++; continue; }
    if (char === delimiter) { fields.push(field); field = ''; fieldStarted = false; at++; continue; }
    if (char === '\r' || char === '\n') {
      endRecord();
      at += char === '\r' && text[at + 1] === '\n' ? 2 : 1;
      continue;
    }
    field += char; fieldStarted = true; at++;
  }
  if (field !== '' || fields.length || fieldStarted) endRecord();
}

/** Comma, semicolon or tab: the one that splits the first lines into the same number (more than one) of fields. */
export function detectDelimiter(text: string): CsvDelimiter {
  const sample = text.slice(0, 64 * 1024);
  let best: CsvDelimiter = ',', bestScore = -1;
  for (const delimiter of [',', ';', '\t'] as const) {
    const counts: number[] = [];
    try {
      csvRecords(sample, delimiter, fields => { if (counts.length < 30 && fields.some(item => item !== '')) counts.push(fields.length); });
    } catch { continue; }
    // The last sampled line may be cut short: leave it out.
    if (counts.length > 1) counts.pop();
    if (!counts.length || counts[0] < 2) continue;
    const score = counts.filter(value => value === counts[0]).length * 1000 + counts[0];
    if (score > bestScore) { best = delimiter; bestScore = score; }
  }
  return best;
}

/** Whether slash dates in the text are written day first: some first part above 12 and no second part above 12. */
function slashDatesDayFirst(records: string[][]): boolean {
  let dayFirst = false, monthFirst = false;
  for (const record of records) for (const field of record) {
    const match = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/.exec(field);
    if (!match) continue;
    if (Number(match[1]) > 12) dayFirst = true;
    if (Number(match[2]) > 12) monthFirst = true;
  }
  return dayFirst && !monthFirst;
}

/** Reads a CSV file as a one-sheet document with its fidelity table. */
export function readCsv(bytes: Uint8Array, options: CsvReadOptions): SheetDocument {
  const { text, encoding } = decodeCsvBytes(bytes);
  const delimiter = options.delimiter ?? detectDelimiter(text);
  const records: string[][] = [];
  const maxCells = options.maxCells ?? DEFAULT_MAX_CELLS;
  let cells = 0;
  csvRecords(text, delimiter, fields => {
    cells += fields.length;
    if (cells > maxCells) throw new SheetFileError(`This file has more than ${maxCells.toLocaleString('en-US')} values, more than one document here holds.`);
    records.push(fields);
  });
  const dayFirst = options.dayFirst ?? slashDatesDayFirst(records);
  const base = (options.name ?? 'Data').replace(/\.[^.]+$/, '');
  const sheetName = (base.replace(/[\\/?*[\]:]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^'+|'+$/g, '') || 'Data').slice(0, 31).trim() || 'Data';
  const doc: SheetDocument = { format: SHEET_DOCUMENT_FORMAT, id: options.id, title: base || 'Data', sheets: [{ id: 's1', name: sheetName, cells: {} }], names: [], styles: [{}], active: 0 };
  const sheetCells = doc.sheets[0].cells;
  const styleCache = new Map<string, number>([['{}', 0]]);
  const widths: number[] = [];
  let leadingZeros = 0, longNumbers = 0, formulaText = 0, formatted = 0, protectedText = 0;
  records.forEach((record, row) => {
    record.forEach((field, column) => {
      if (field === '') return;
      // Text this app (or another) wrote with a protecting apostrophe before =, +, - or @ reads back as written.
      const unprotected = /^'[=+\-@\t\r]/.test(field) ? field.slice(1) : null;
      if (unprotected !== null) protectedText++;
      const typed = unprotected !== null ? { value: unprotected } : readTyped(field, { dayFirst, year: options.year });
      if (typed.keptAsText === 'leading-zeros') leadingZeros++;
      else if (typed.keptAsText === 'long-number') longNumbers++;
      else if (typed.keptAsText === 'formula-text') formulaText++;
      const cell: { v?: ReturnType<typeof scalarToStored>; s?: number } = { v: scalarToStored(typed.value as Scalar) };
      if ('format' in typed && typed.format) { cell.s = styleIndex(doc.styles, { numFmt: typed.format }, styleCache); formatted++; }
      sheetCells[cellAddress(row, column)] = cell;
      if (row < 1000) widths[column] = Math.max(widths[column] ?? 0, Math.min(60, field.length));
    });
  });
  const columns: Record<string, SheetLine> = {};
  widths.forEach((width, column) => { if (width + 2 > 10) columns[String(column)] = { size: Math.round((width + 2) * 100) / 100 }; });
  if (Object.keys(columns).length) doc.sheets[0].columns = columns;
  const notes: FidelityNote[] = [{ part: 'Values', status: 'kept', detail: `CSV holds values only: ${records.length.toLocaleString('en-US')} rows read as ${encoding}, split by ${delimiter === '\t' ? 'tabs' : delimiter === ';' ? 'semicolons' : 'commas'}.`, count: records.length }];
  if (formatted) notes.push({ part: 'Number and date formats', status: 'kept', detail: `Numbers, currency, percentages, dates and times were read as typed values with matching formats${dayFirst ? '; dates with slashes were read day first' : ''}.`, count: formatted });
  if (leadingZeros) notes.push({ part: 'Leading zeros', status: 'kept', detail: 'Numbers written with leading zeros (such as 00123) are kept as text, so the zeros stay.', count: leadingZeros });
  if (longNumbers) notes.push({ part: 'Long numbers', status: 'kept', detail: 'Numbers with more than 15 digits are kept as text, so no digit is lost.', count: longNumbers });
  if (formulaText) notes.push({ part: 'Formula text', status: 'read-only', detail: 'Text that begins with = is kept as text: formulas in a data file do not run here.', count: formulaText });
  if (protectedText) notes.push({ part: 'Protected text', status: 'kept', detail: 'Text saved with a leading apostrophe before =, +, - or @ reads back without the apostrophe.', count: protectedText });
  doc.source = { format: 'csv', ...(options.name ? { name: options.name } : {}) };
  doc.fidelity = notes;
  return doc;
}

export type CsvWriteOptions = { sheet?: number; delimiter?: CsvDelimiter; workbook?: Workbook };

/** Writes one sheet as CSV text (UTF-8 with its mark, CRLF line ends), with what it kept. */
export function writeCsv(doc: SheetDocument, options: CsvWriteOptions = {}): { text: string; fidelity: FidelityNote[] } {
  const index = Math.min(Math.max(options.sheet ?? doc.active ?? 0, 0), doc.sheets.length - 1);
  const sheet = doc.sheets[index];
  const delimiter = options.delimiter ?? ',';
  const workbook = options.workbook ?? sheetDocumentWorkbook(doc);
  const { rows, columns } = workbook.extent(sheet.name);
  let protectedCount = 0, formulas = 0;
  const quote = (text: string) => (text.includes(delimiter) || /["\r\n]/.test(text) || /^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
  const lines: string[] = [];
  for (let row = 0; row < rows; row++) {
    const fields: string[] = [];
    for (let column = 0; column < columns; column++) {
      const view = workbook.get(sheet.name, row, column);
      if (view.formula !== undefined) formulas++;
      fields.push(quote(shownText(view.value, view.format, () => protectedCount++)));
    }
    while (fields.length && fields[fields.length - 1] === '') fields.pop();
    lines.push(fields.join(delimiter));
  }
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  const notes: FidelityNote[] = [{ part: 'Values', status: 'kept', detail: `The sheet “${sheet.name}” is written as shown, ${lines.length.toLocaleString('en-US')} rows.`, count: lines.length }];
  if (doc.sheets.length > 1) notes.push({ part: 'Other sheets', status: 'not-kept', detail: 'A CSV file holds one sheet; the other sheets are not in it.', count: doc.sheets.length - 1 });
  if (formulas) notes.push({ part: 'Formulas', status: 'not-kept', detail: 'Formulas are written as their results.', count: formulas });
  notes.push({ part: 'Formatting', status: 'not-kept', detail: 'Fonts, fills, borders, sizes and merges are not part of a CSV file.' });
  const noted = Object.values(sheet.cells).filter(cell => cell.note?.text).length;
  if (noted) notes.push({ part: 'Notes', status: 'not-kept', detail: 'Notes on cells are not part of a CSV file.', count: noted });
  if (protectedCount) notes.push({ part: 'Protected text', status: 'kept', detail: 'Text that begins with =, +, - or @ is written with a leading apostrophe, so other apps do not run it as a formula.', count: protectedCount });
  return { text: `﻿${lines.join('\r\n')}${lines.length ? '\r\n' : ''}`, fidelity: notes };
}

/** A cell's value as it is shown: formatted when it has a format, plain numbers with full precision. */
function shownText(value: Scalar, format: string | undefined, protect: () => void): string {
  if (value === null) return '';
  if (isError(value)) return value.code;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  // Plain numbers keep 15 significant digits, the precision both suites keep (0.1+0.2 is written 0.3).
  if (typeof value === 'number') return format && format !== 'General' ? formatValue(value, format).text.trim() : String(Number(value.toPrecision(15)));
  const text = format && format !== 'General' && format !== '@' ? formatValue(value, format).text : value;
  if (/^[=+\-@\t\r]/.test(text)) { protect(); return `'${text}`; }
  return text;
}
