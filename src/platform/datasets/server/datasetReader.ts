import { classifySpreadsheetFormat, type CellNumberFormat } from '../../../features/analytics/contracts/measureValue';
import { findZipEntry, listZipEntries, readZipEntry, streamZipEntry, type ZipEntryInfo } from '../../../features/world-map/server/datasets/zipEntries';
import { DATASET_LIMITS, type DatasetFormat, type DatasetRead } from '../shared/datasetContract';
import type { RawCell, RawTable } from '../shared/datasetTable';

/**
 * Reads one live-dataset original into a raw table (F-407 Phase A). Our own reader: CSV/TSV (RFC 4180 quoting), JSON
 * (an array of objects or of arrays) and XLSX (ECMA-376 SpreadsheetML: shared strings, inline strings, cached formula
 * values, number formats for dates and percents, the 1904 date system). A worksheet is streamed row by row, so a large
 * sheet never becomes one string. Limits come from DATASET_LIMITS; a file over a limit is refused with the reason,
 * never cut silently. Runs in the dataset worker (datasetIngest.worker.ts); nothing here touches the database.
 */

export type DatasetReadResult = {
  format: DatasetFormat;
  sheets: string[];
  sheet?: string;
  table: RawTable;
  /** Data rows after the header row, empty rows included. */
  totalRows: number;
  notes: string[];
};

export type ReadLimits = { rows: number; columns: number; cells: number; cellChars: number };
const DEFAULT_LIMITS: ReadLimits = { rows: DATASET_LIMITS.rows, columns: DATASET_LIMITS.columns, cells: DATASET_LIMITS.cells, cellChars: DATASET_LIMITS.cellChars };

const refuse = (message: string) => Object.assign(new Error(message), { statusCode: 422 });
const count = (value: number) => value.toLocaleString('en-US');

export function detectFormat(bytes: Buffer, name: string): DatasetFormat {
  if (bytes.length >= 4 && bytes.readUInt32LE(0) === 0x04034b50) return 'xlsx';
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  if (extension === 'tsv' || extension === 'tab') return 'tsv';
  if (extension === 'json') return 'json';
  const head = bytes.subarray(0, 64).toString('utf8').replace(/^﻿/, '').trimStart();
  if (extension !== 'csv' && (head.startsWith('[') || head.startsWith('{'))) return 'json';
  return 'csv';
}

export async function readDatasetFile(bytes: Buffer, name: string, read: Partial<DatasetRead> = {}, limits: ReadLimits = DEFAULT_LIMITS): Promise<DatasetReadResult> {
  if (!bytes.length) throw refuse('The file is empty.');
  if (bytes.length > DATASET_LIMITS.fileBytes) throw refuse(`The file is ${count(Math.round(bytes.length / 1048576))} MB; a live dataset file can be at most ${DATASET_LIMITS.fileBytes / 1048576} MB.`);
  const format = read.format ?? detectFormat(bytes, name);
  const headerRow = read.headerRow ?? 1;
  if (format === 'xlsx') return readWorkbook(bytes, read.sheet, headerRow, limits);
  const notes: string[] = [];
  const text = decodeText(bytes, notes);
  if (format === 'json') return { format, sheets: [], ...readJson(text, limits, notes), notes };
  const delimiter = format === 'tsv' ? '\t' : detectDelimiter(text, headerRow);
  if (format === 'csv' && delimiter !== ',') notes.push(delimiter === ';' ? 'Fields are separated by semicolons.' : 'Fields are separated by tabs.');
  return { format, sheets: [], ...readDelimited(text, delimiter, headerRow, limits, notes), notes };
}

// ---------- text ----------

function decodeText(bytes: Buffer, notes: string[]): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  const body = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(body); } catch {
    notes.push('The file is not UTF-8 text; it was read as Windows-1252.');
    return new TextDecoder('windows-1252').decode(body);
  }
}

/** Comma, semicolon or tab: the one that splits the lines from the header row on into the same number (more than one)
 * of fields. */
function detectDelimiter(text: string, headerRow: number): ',' | ';' | '\t' {
  const lines = sampleRecords(text, headerRow + 20).slice(headerRow - 1);
  let best: ',' | ';' | '\t' = ',', bestScore = -1;
  for (const delimiter of [',', ';', '\t'] as const) {
    const counts = lines.map(line => fieldCount(line, delimiter));
    if (!counts.length || counts[0] < 2) continue;
    const consistent = counts.filter(value => value === counts[0]).length;
    const score = consistent * 1000 + counts[0];
    if (score > bestScore) { best = delimiter; bestScore = score; }
  }
  return best;
}
function sampleRecords(text: string, limit: number): string[] {
  const out: string[] = [];
  let start = 0, quoted = false;
  for (let index = 0; index < text.length && out.length < limit; index++) {
    const char = text[index];
    if (char === '"') quoted = !quoted;
    else if (char === '\n' && !quoted) { out.push(text.slice(start, index)); start = index + 1; }
  }
  if (out.length < limit && start < text.length) out.push(text.slice(start));
  return out.filter(line => line.trim());
}
function fieldCount(line: string, delimiter: string): number {
  let fields = 1, quoted = false;
  for (const char of line) { if (char === '"') quoted = !quoted; else if (char === delimiter && !quoted) fields++; }
  return fields;
}

class TableBuilder {
  headers: string[] | null = null;
  rows: RawCell[][] = [];
  totalRows = 0;
  cells = 0;
  long = 0;
  constructor(private readonly limits: ReadLimits) {}
  cell(text: string): string {
    if (text.length <= this.limits.cellChars) return text;
    this.long++;
    return text.slice(0, this.limits.cellChars);
  }
  width(columns: number) {
    if (columns > this.limits.columns) throw refuse(`The table has ${count(columns)} columns; a live dataset holds at most ${count(this.limits.columns)}.`);
  }
  header(cells: string[]) { this.width(cells.length); this.headers = cells.map(cell => this.cell(cell).trim()); }
  row(cells: RawCell[]) {
    this.totalRows++;
    if (this.totalRows > this.limits.rows) throw refuse(`The table has more than ${count(this.limits.rows)} rows, the most a live dataset holds. Split it or keep fewer rows.`);
    this.width(cells.length);
    this.cells += cells.length;
    if (this.cells > this.limits.cells) throw refuse(`The table has more than ${count(this.limits.cells)} cells, the most one live dataset revision holds.`);
    this.rows.push(cells);
  }
  finish(notes: string[]): { table: RawTable; totalRows: number } {
    const headers = this.headers ?? [];
    let width = headers.length;
    for (const row of this.rows) if (row.length > width) width = row.length;
    this.width(width);
    // A field past the last header gets a header of its own; suggestColumns names it from its position.
    if (width > headers.length) notes.push(`${count(width - headers.length)} column${width - headers.length === 1 ? '' : 's'} have values but no header.`);
    while (headers.length < width) headers.push('');
    for (const row of this.rows) while (row.length < width) row.push(null);
    if (this.long) notes.push(`${count(this.long)} cell${this.long === 1 ? ' was' : 's were'} longer than ${count(this.limits.cellChars)} characters and ${this.long === 1 ? 'was' : 'were'} shortened to that length.`);
    return { table: { headers, rows: this.rows }, totalRows: this.totalRows };
  }
}

/** RFC 4180: quoted fields may hold the delimiter, line breaks and doubled quotes; CRLF and LF both end a record. */
function readDelimited(text: string, delimiter: string, headerRow: number, limits: ReadLimits, notes: string[]) {
  const builder = new TableBuilder(limits);
  let record = 0;
  let field = '', fields: string[] = [], quoted = false, sawQuote = false;
  const endRecord = () => {
    fields.push(field); field = '';
    record++;
    const values = fields; fields = [];
    if (record < headerRow) return;
    if (record === headerRow) { builder.header(values); return; }
    if (values.length === 1 && values[0] === '') return;
    builder.row(values.map(value => builder.cell(value)));
  };
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') { field += '"'; index++; } else quoted = false;
      } else field += char;
      continue;
    }
    if (char === '"' && field === '' && !sawQuote) { quoted = true; sawQuote = true; continue; }
    if (char === delimiter) { fields.push(field); field = ''; sawQuote = false; continue; }
    if (char === '\r' && text[index + 1] === '\n') continue;
    if (char === '\n' || char === '\r') { endRecord(); sawQuote = false; continue; }
    field += char;
  }
  if (quoted) notes.push('The last quoted field has no closing quote; it was read to the end of the file.');
  if (field !== '' || fields.length) endRecord();
  if (builder.headers === null) throw refuse(record ? `The file has ${count(record)} line${record === 1 ? '' : 's'}; there is no row ${headerRow} to read headers from.` : 'The file has no rows.');
  return builder.finish(notes);
}

// ---------- JSON ----------

function readJson(text: string, limits: ReadLimits, notes: string[]) {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw refuse('The file is not valid JSON.'); }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const holder = parsed as Record<string, unknown>;
    const key = ['rows', 'data', 'records', 'items', 'results'].find(name => Array.isArray(holder[name]));
    if (!key) throw refuse('The JSON is not a list of rows. Use an array of objects, an array of arrays, or an object with a "rows" array.');
    notes.push(`Rows were read from the "${key}" list.`);
    parsed = holder[key];
  }
  if (!Array.isArray(parsed)) throw refuse('The JSON is not a list of rows.');
  const builder = new TableBuilder(limits);
  let nested = 0;
  const cell = (value: unknown): RawCell => {
    if (value === null || value === undefined) return null;
    if (typeof value === 'string') return builder.cell(value);
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'boolean') return value;
    nested++;
    return builder.cell(JSON.stringify(value));
  };
  if (parsed.every(item => Array.isArray(item))) {
    const [first, ...rest] = parsed as unknown[][];
    builder.header((first ?? []).map(value => value === null || value === undefined ? '' : String(value)));
    for (const row of rest) builder.row(row.map(cell));
  } else {
    const names: string[] = [];
    const index = new Map<string, number>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      for (const name of Object.keys(item)) if (!index.has(name)) { index.set(name, names.length); names.push(name); builder.width(names.length); }
    }
    builder.header(names);
    for (const item of parsed) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) { builder.row([cell(item)]); continue; }
      const row: RawCell[] = new Array(names.length).fill(null);
      for (const [name, value] of Object.entries(item)) row[index.get(name)!] = cell(value);
      builder.row(row);
    }
  }
  if (nested) notes.push(`${count(nested)} nested value${nested === 1 ? ' is' : 's are'} kept as JSON text.`);
  return builder.finish(notes);
}

// ---------- XLSX ----------

const XML_ENTITY = /&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi;
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function xmlText(value: string): string {
  return value.replace(XML_ENTITY, (_, hex: string | undefined, decimal: string | undefined, name: string | undefined) => {
    if (name) return NAMED[name.toLowerCase()];
    const code = hex ? parseInt(hex, 16) : Number(decimal);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
}
/** Excel escapes control characters as _xHHHH_ in strings (ECMA-376 Part 1, 22.4.2.4). */
function unescapeOoxml(value: string): string {
  return value.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}
function attribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(tag);
  return match ? xmlText(match[2] ?? match[3] ?? '') : undefined;
}
function xmlPart(entries: ZipEntryInfo[], bytes: Buffer, name: string): string | undefined {
  const entry = findZipEntry(entries, name);
  if (!entry) return undefined;
  if (entry.size > 64 * 1024 * 1024) throw refuse(`The workbook part ${name} is too large to read.`);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(readZipEntry(bytes, entry));
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw refuse('The workbook uses XML entity declarations, which are not read.');
  return text;
}
/** Text of a string item: its <t> runs, without phonetic guide runs (<rPh>). */
function itemText(inner: string): string {
  const visible = inner.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let text = '';
  for (const match of visible.matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)) text += match[1] ?? '';
  return unescapeOoxml(xmlText(text));
}
function columnIndex(reference: string): number {
  let index = 0;
  for (const char of reference) {
    const code = char.charCodeAt(0);
    if (code < 65 || code > 90) break;
    index = index * 26 + code - 64;
  }
  return index - 1;
}

async function* xmlElements(bytes: Buffer, entry: ZipEntryInfo, element: string): AsyncGenerator<string> {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const open = `<${element}`, close = `</${element}>`;
  let buffer = '';
  for await (const chunk of streamZipEntry(bytes, entry)) {
    buffer += decoder.decode(chunk, { stream: true });
    if (buffer.length < 1024 && /<!DOCTYPE|<!ENTITY/i.test(buffer)) throw refuse('The workbook uses XML entity declarations, which are not read.');
    let consumed = 0;
    for (;;) {
      let start = buffer.indexOf(open, consumed);
      while (start >= 0 && /[\w:.-]/.test(buffer[start + open.length] ?? '')) start = buffer.indexOf(open, start + 1);
      if (start < 0) { consumed = Math.max(consumed, buffer.length - open.length); break; }
      const tagEnd = buffer.indexOf('>', start);
      if (tagEnd < 0) { consumed = start; break; }
      if (buffer[tagEnd - 1] === '/') { yield buffer.slice(start, tagEnd + 1); consumed = tagEnd + 1; continue; }
      const end = buffer.indexOf(close, tagEnd);
      if (end < 0) { consumed = start; break; }
      yield buffer.slice(start, end + close.length);
      consumed = end + close.length;
    }
    buffer = buffer.slice(consumed);
    if (buffer.length > 32 * 1024 * 1024) throw refuse(`One <${element}> element in the workbook is larger than 32 MB.`);
  }
}

type SheetRef = { name: string; part: string };

function workbookSheets(entries: ZipEntryInfo[], bytes: Buffer): { sheets: SheetRef[]; date1904: boolean } {
  const workbook = xmlPart(entries, bytes, 'xl/workbook.xml');
  if (!workbook) throw refuse('The file is a ZIP archive but not an Excel workbook (.xlsx).');
  const rels = xmlPart(entries, bytes, 'xl/_rels/workbook.xml.rels') ?? '';
  const targets = new Map<string, string>();
  for (const match of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attribute(match[0], 'Id'), target = attribute(match[0], 'Target');
    if (id && target) targets.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`);
  }
  const sheets: SheetRef[] = [];
  for (const match of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    const name = attribute(match[0], 'name'), rid = attribute(match[0], 'r:id');
    const part = rid ? targets.get(rid) : undefined;
    if (name && part && findZipEntry(entries, part)) sheets.push({ name, part });
  }
  const pr = /<workbookPr\b[^>]*>/.exec(workbook)?.[0] ?? '';
  return { sheets, date1904: /^(?:1|true)$/i.test(attribute(pr, 'date1904') ?? '') };
}

function cellFormats(entries: ZipEntryInfo[], bytes: Buffer): Array<CellNumberFormat | undefined> {
  const styles = xmlPart(entries, bytes, 'xl/styles.xml');
  if (!styles) return [];
  const codes = new Map<number, string>();
  for (const match of styles.matchAll(/<numFmt\b[^>]*>/g)) {
    const id = Number(attribute(match[0], 'numFmtId'));
    if (Number.isInteger(id)) codes.set(id, attribute(match[0], 'formatCode') ?? '');
  }
  const section = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? '';
  const formats: Array<CellNumberFormat | undefined> = [];
  for (const match of section.matchAll(/<xf\b[^>]*>/g)) {
    if (formats.length >= 65_536) break;
    const id = Number(attribute(match[0], 'numFmtId') ?? 0);
    formats.push(Number.isInteger(id) ? classifySpreadsheetFormat(id, codes.get(id)) : undefined);
  }
  return formats;
}

async function sharedStrings(entries: ZipEntryInfo[], bytes: Buffer, limits: ReadLimits): Promise<string[]> {
  const entry = findZipEntry(entries, 'xl/sharedStrings.xml');
  if (!entry) return [];
  const strings: string[] = [];
  for await (const item of xmlElements(bytes, entry, 'si')) {
    if (strings.length >= limits.cells) throw refuse(`The workbook has more than ${count(limits.cells)} shared strings.`);
    strings.push(itemText(item));
  }
  return strings;
}

/** Macros (xl/vbaProject.bin) are never run; only the values saved in the file are read. */
async function readWorkbook(bytes: Buffer, sheetName: string | undefined, headerRow: number, limits: ReadLimits): Promise<DatasetReadResult> {
  const entries = listZipEntries(bytes, { entries: 20_000, entryBytes: 1_500 * 1024 * 1024 });
  const { sheets, date1904 } = workbookSheets(entries, bytes);
  if (!sheets.length) throw refuse('The workbook has no worksheets.');
  const chosen = sheetName === undefined ? sheets[0] : sheets.find(sheet => sheet.name === sheetName);
  if (!chosen) throw refuse(`The workbook has no sheet named “${sheetName}”. Its sheets: ${sheets.map(sheet => sheet.name).join(', ')}.`);
  const formats = cellFormats(entries, bytes);
  const strings = await sharedStrings(entries, bytes, limits);
  const notes: string[] = [];
  const builder = new TableBuilder(limits);
  let errors = 0, uncached = 0, nextRow = 1;
  const entry = findZipEntry(entries, chosen.part)!;
  for await (const row of xmlElements(bytes, entry, 'row')) {
    const tagEnd = row.indexOf('>');
    const rowNumber = Number(attribute(row.slice(0, tagEnd), 'r')) || nextRow;
    nextRow = rowNumber + 1;
    if (rowNumber < headerRow) continue;
    const cells: RawCell[] = [];
    let nextColumn = 0;
    for (const match of row.slice(tagEnd + 1).matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attributes = match[1], inner = match[2] ?? '';
      const reference = attribute(attributes, 'r');
      const column = reference ? columnIndex(reference) : nextColumn;
      nextColumn = column + 1;
      if (column < 0) continue;
      if (column >= limits.columns) throw refuse(`The sheet has values past column ${count(limits.columns)}; a live dataset holds at most ${count(limits.columns)} columns.`);
      const type = attribute(attributes, 't') ?? 'n';
      const value = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let cell: RawCell = null;
      if (type === 'inlineStr') cell = itemText(/<is\b[^>]*>([\s\S]*?)<\/is>/.exec(inner)?.[1] ?? '');
      else if (value === undefined) { if (/<f\b/.test(inner)) uncached++; }
      else if (type === 's') cell = strings[Number(value)] ?? null;
      else if (type === 'str') cell = unescapeOoxml(xmlText(value));
      else if (type === 'b') cell = value.trim() === '1';
      else if (type === 'e') errors++;
      else if (type === 'd') cell = xmlText(value).trim();
      else {
        const number = Number(value);
        if (Number.isFinite(number)) {
          const format = formats[Number(attribute(attributes, 's') ?? 0)];
          cell = format?.kind === 'date' ? { serial: number, date1904 } : format?.kind === 'percent' ? { percent: number } : number;
        }
      }
      if (typeof cell === 'string') cell = builder.cell(cell);
      while (cells.length < column) cells.push(null);
      cells[column] = cell;
    }
    if (rowNumber === headerRow) builder.header(cells.map(cell => cell === null || cell === undefined ? '' : typeof cell === 'object' ? String('serial' in cell ? cell.serial : cell.percent) : String(cell)));
    else if (cells.some(cell => cell !== null && cell !== '')) builder.row(cells);
  }
  if (builder.headers === null) throw refuse(`Sheet “${chosen.name}” has no row ${headerRow} to read headers from.`);
  if (errors) notes.push(`${count(errors)} cell${errors === 1 ? ' shows' : 's show'} a formula error (such as #DIV/0!) and ${errors === 1 ? 'is' : 'are'} read as blank.`);
  if (uncached) notes.push(`${count(uncached)} formula cell${uncached === 1 ? ' has' : 's have'} no saved value (the file was saved without calculating) and ${uncached === 1 ? 'is' : 'are'} read as blank.`);
  if (sheets.length > 1 && sheetName === undefined) notes.push(`Read sheet “${chosen.name}”; the workbook has ${sheets.length} sheets.`);
  return { format: 'xlsx', sheets: sheets.map(sheet => sheet.name), sheet: chosen.name, ...builder.finish(notes), notes };
}
