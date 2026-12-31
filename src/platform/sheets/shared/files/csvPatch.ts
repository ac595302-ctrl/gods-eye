import type { SaveLoss } from '../../../studio/originals/shared/packageParts';
import { cellAddress, sheetDocumentWorkbook, type SheetCell, type SheetDocument } from '../sheetDocument';
import { decodeCsvBytes, detectDelimiter, readCsv, writeCsv, type CsvDelimiter } from './csv';
import { lineMaps } from './xlsxPatch';
import { stableKey } from './xlsxStylePatch';

/** Saving a sheet back into the .csv or .tsv file it came from (21 Dec 2026). The file keeps its delimiter, its
 * encoding and mark, its line ends and the way each field nobody changed is written ("0012", "1,50", quotes); only
 * changed fields are written anew. */

/** The records of a CSV text as written: each field with its quotes, and the line end after the record. */
export function csvSource(text: string, delimiter: CsvDelimiter): Array<{ fields: string[]; end: string }> {
  const out: Array<{ fields: string[]; end: string }> = [];
  let fields: string[] = [], from = 0, at = 0, quoted = false, started = false;
  while (at < text.length) {
    const char = text[at];
    if (quoted) { if (char === '"') { if (text[at + 1] === '"') at++; else quoted = false; } at++; continue; }
    if (char === '"' && !started) { quoted = started = true; at++; continue; }
    if (char === delimiter) { fields.push(text.slice(from, at)); from = ++at; started = false; continue; }
    if (char === '\r' || char === '\n') {
      const end = char === '\r' && text[at + 1] === '\n' ? '\r\n' : char;
      fields.push(text.slice(from, at)); out.push({ fields, end }); fields = []; at += end.length; from = at; started = false; continue;
    }
    started = true; at++;
  }
  if (from < text.length || fields.length) { fields.push(text.slice(from)); out.push({ fields, end: '' }); }
  return out;
}
/** Windows-1252 for the characters above 127 that are not at their own number. */
const HIGH = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';
function windows1252(text: string): Uint8Array | null {
  const out = new Uint8Array(text.length);
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at), high = HIGH.indexOf(text[at]);
    if (code < 128 || (code >= 160 && code < 256)) out[at] = code; else if (high >= 0) out[at] = 128 + high; else return null;
  }
  return out;
}
function encode(text: string, like: Uint8Array, encoding: string, lose: (what: string, detail: string) => void): Uint8Array {
  if (encoding === 'UTF-16') {
    const big = like[0] === 0xfe, out = new Uint8Array(2 + text.length * 2), view = new DataView(out.buffer);
    view.setUint16(0, 0xfeff, !big);
    for (let at = 0; at < text.length; at++) view.setUint16(2 + at * 2, text.charCodeAt(at), !big);
    return out;
  }
  if (encoding === 'Windows-1252') {
    const out = windows1252(text);
    if (out) return out;
    lose('Letters', 'The file’s old letter code cannot hold some letters you typed. The file is written in UTF-8, which every current app reads.');
    return new TextEncoder().encode(`\ufeff${text}`);
  }
  return new TextEncoder().encode(like[0] === 0xef && like[1] === 0xbb ? `\ufeff${text}` : text);
}

export function patchCsv(bytes: Uint8Array, name: string, doc: SheetDocument, options: { sheetIds?: readonly string[] } = {}): { bytes: Uint8Array; losses: SaveLoss[]; before: SheetDocument } {
  const { text, encoding } = decodeCsvBytes(bytes), delimiter = /\.tsv$/i.test(name) ? '\t' as const : detectDelimiter(text);
  const before = readCsv(bytes, { id: doc.id, name, delimiter }), losses: SaveLoss[] = [], lose = (what: string, detail: string) => { losses.push({ what, detail }); };
  if (options.sheetIds?.[0]) before.sheets[0].id = options.sheetIds[0];
  const sheet = doc.sheets.find(item => item.id === before.sheets[0].id) ?? doc.sheets[0], old = before.sheets[0];
  const oldKeys = before.styles.map(style => stableKey(style)), newKeys = doc.styles.map(style => stableKey(style)), maps = lineMaps(old, sheet, { keyBefore: style => oldKeys[style ?? 0], newKeys });
  const source = csvSource(text, delimiter), lineEnd = source.find(item => item.end)?.end ?? '\r\n', allQuoted = source.length > 0 && source.slice(0, 200).every(item => item.fields.every(field => field.startsWith('"')));
  // Every value as our writer shows it; only the changed ones are used.
  const written = csvSource(writeCsv({ ...doc, sheets: [sheet], active: 0 }, { delimiter, sheet: 0, workbook: sheetDocumentWorkbook(doc) }).text.replace(/^\ufeff/, ''), delimiter);
  const content = (cell: SheetCell | undefined, keys: string[], styles: SheetDocument['styles']) => (cell ? `${cell.f ?? ''}\u0000${stableKey(cell.v)}\u0000${styles[cell.s ?? 0]?.numFmt ?? ''}` : `\u0000${stableKey(undefined)}\u0000`);
  const rows = Math.max(written.length, maps.rows.same ? source.length : 0), out: string[] = [];
  let lastRow = -1;
  const lines: string[][] = [];
  for (let row = 0; row < rows; row++) {
    const from = maps.rows.before(row), own = from >= 0 ? source[from] : undefined, fields: string[] = [], width = Math.max(own ? own.fields.length : 0, written[row]?.fields.length ?? 0) + (maps.columns.same ? 0 : 8);
    let used = 0;
    for (let column = 0; column < width; column++) {
      const fromColumn = maps.columns.before(column), had = own && fromColumn >= 0 ? own.fields[fromColumn] : undefined;
      const cell = sheet.cells[cellAddress(row, column)], was = from >= 0 && fromColumn >= 0 ? old.cells[cellAddress(from, fromColumn)] : undefined;
      let field = had !== undefined && content(cell, newKeys, doc.styles) === content(was, oldKeys, before.styles) ? had : written[row]?.fields[column] ?? '';
      if (field !== had && allQuoted && field && !field.startsWith('"')) field = `"${field}"`;
      fields.push(field);
      if (field !== '' || (had !== undefined && maps.columns.same)) used = column + 1;
    }
    lines.push(fields.slice(0, used));
    if (used) lastRow = row;
  }
  for (let row = 0; row <= Math.max(lastRow, 0) && row < lines.length; row++) { const from = maps.rows.before(row); out.push(lines[row].join(delimiter) + ((from >= 0 ? source[from]?.end : undefined) || (row < lastRow || !source.length || source[source.length - 1].end ? lineEnd : ''))); }
  if (doc.sheets.length > 1) lose('Other sheets', `A CSV file holds one sheet. Only “${sheet.name}” is written; the other sheets stay in this app.`);
  if (Object.values(sheet.cells).some(cell => cell.f !== undefined)) lose('Formulas', 'A CSV file holds values only. Formulas are written as their results; they stay in this app.');
  if (doc.styles.some(style => style.font || style.fill || style.border || style.align) || sheet.merges?.length || sheet.charts?.length || Object.values(sheet.cells).some(cell => cell.note || cell.link)) lose('Looks and notes', 'Colours, fonts, borders, merged cells, notes, links and charts are not part of a CSV file. They stay in this app.');
  return { bytes: encode(out.join(''), bytes, encoding, lose), losses, before };
}
