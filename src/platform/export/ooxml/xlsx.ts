/** A spreadsheet in Office Open XML (ECMA-376 Part 1, SpreadsheetML), written by hand (F-407 A5): typed cells (numbers,
 * text, true/false, dates as real date values), a bold header row that stays in view, a filter on the header, column
 * widths from the content, and document properties. No package and nothing sent anywhere; Excel, Numbers, LibreOffice
 * and Google Sheets open it. The parts are plain strings, so the server can stream a large sheet row by row
 * (`xlsxSheetHead` + `xlsxRow`... + `xlsxSheetTail`) and a window can build a small workbook in memory (`xlsxWorkbook`). */
import { storedZip } from '../../../shared/storedZip';

export type XlsxKind = 'number' | 'text' | 'boolean' | 'date' | 'datetime';
export type XlsxValue = string | number | boolean | null | undefined;
export type XlsxColumn = { name: string; kind: XlsxKind; width?: number };
export type XlsxSheet = { name: string; columns: XlsxColumn[]; rows: XlsxValue[][]; header?: boolean; wrap?: boolean };

/** Cell styles, by their place in styles.xml. */
export const XLSX_STYLE = Object.freeze({ normal: 0, header: 1, date: 2, datetime: 3, wrap: 4 });
/** The most rows and columns one sheet holds. */
export const XLSX_MAX_ROWS = 1_048_576, XLSX_MAX_COLUMNS = 16_384, XLSX_MAX_CELL_CHARS = 32_767;

const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Text as XML: characters XML 1.0 cannot hold are left out (control characters, U+FFFE/U+FFFF, half surrogate pairs). */
export const xlsxText = (text: string) => text
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
  .replace(/[<>&"]/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[char] as string));

/** A, B, …, Z, AA, AB, … for the column at a zero-based index. */
export function xlsxColumnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** A sheet name Excel accepts: at most 31 characters, none of : \ / ? * [ ], not blank, not starting or ending with '. */
export function xlsxSheetName(name: string, taken: ReadonlySet<string> = new Set()): string {
  const base = (name.replace(/[:\\/?*[\]]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^'+|'+$/g, '') || 'Sheet').slice(0, 31).trim();
  let candidate = base, n = 2;
  while ([...taken].some(other => other.toLowerCase() === candidate.toLowerCase())) { const suffix = ` ${n++}`; candidate = base.slice(0, 31 - suffix.length).trim() + suffix; }
  return candidate;
}

const EXCEL_EPOCH = Date.UTC(1899, 11, 30), FIRST_SAFE_DAY = Date.UTC(1900, 2, 1);
/** The date value Excel stores for a date ("2026-12-01") or a time ("2026-12-01T10:30:00Z", read in UTC), or null when
 * the text is not one, or falls before 1 March 1900 (Excel's dates are off by one day before then: it keeps it as text). */
export function xlsxDateSerial(text: string, kind: 'date' | 'datetime'): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(text.trim());
  if (!match) return null;
  const at = kind === 'date' ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : Date.parse(text.trim().replace(' ', 'T'));
  if (!Number.isFinite(at) || at < FIRST_SAFE_DAY) return null;
  if (kind === 'date' && new Date(at).toISOString().slice(0, 10) !== match[0].slice(0, 10)) return null; // 2026-02-30
  const serial = (at - EXCEL_EPOCH) / 86_400_000;
  return kind === 'date' ? Math.round(serial) : Math.round(serial * 86_400_000) / 86_400_000;
}

/** One cell's XML, or '' for an empty one (an empty cell is left out). A value that does not fit its column's kind is
 * kept as text, never dropped or turned into zero. */
export function xlsxCell(ref: string, value: XlsxValue, kind: XlsxKind, style: number = XLSX_STYLE.normal): string {
  if (value === null || value === undefined || value === '') return '';
  const styled = (extra: number) => (extra ? ` s="${extra}"` : '');
  if (typeof value === 'number') return Number.isFinite(value) ? `<c r="${ref}"${styled(style)}><v>${value}</v></c>` : '';
  if (typeof value === 'boolean') return `<c r="${ref}" t="b"${styled(style)}><v>${value ? 1 : 0}</v></c>`;
  if (kind === 'date' || kind === 'datetime') {
    const serial = xlsxDateSerial(value, kind);
    if (serial !== null) return `<c r="${ref}" s="${kind === 'date' ? XLSX_STYLE.date : XLSX_STYLE.datetime}"><v>${serial}</v></c>`;
  }
  if (kind === 'number' && /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()) && Number.isFinite(Number(value))) return `<c r="${ref}"${styled(style)}><v>${Number(value)}</v></c>`;
  return `<c r="${ref}" t="inlineStr"${styled(style)}><is><t xml:space="preserve">${xlsxText(value.slice(0, XLSX_MAX_CELL_CHARS))}</t></is></c>`;
}

/** One row (`index` counts from 1, as the sheet does). */
export function xlsxRow(index: number, values: readonly XlsxValue[], columns: readonly XlsxColumn[], style?: number): string {
  let cells = '';
  for (let column = 0; column < columns.length; column++) cells += xlsxCell(`${xlsxColumnName(column)}${index}`, values[column], columns[column].kind, style);
  return `<row r="${index}">${cells}</row>`;
}

/** A column's width in characters from its header and some of its values: wide enough to read, never wider than 60. */
export function xlsxWidth(header: string, values: Iterable<XlsxValue>, kind: XlsxKind): number {
  let longest = header.length + 3; // room for the filter button
  if (kind === 'date') longest = Math.max(longest, 11);
  if (kind === 'datetime') longest = Math.max(longest, 20);
  for (const value of values) if (value !== null && value !== undefined) longest = Math.max(longest, String(value).length + 1);
  return Math.min(60, Math.max(8, longest));
}

/** The start of a sheet: column widths, and the header row kept in view when the sheet has one. */
export function xlsxSheetHead(columns: readonly XlsxColumn[], options: { frozenHeader?: boolean } = {}): string {
  const view = options.frozenHeader ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>' : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  const cols = columns.length ? `<cols>${columns.map((column, index) => `<col min="${index + 1}" max="${index + 1}" width="${(column.width ?? 12).toFixed(1)}" customWidth="1"/>`).join('')}</cols>` : '';
  return `${HEAD}<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">${view}<sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>`;
}

/** The end of a sheet, with the header's filter over the rows written (`lastRow` counts the header). */
export function xlsxSheetTail(columns: number, lastRow: number, options: { filter?: boolean } = {}): string {
  const filter = options.filter && columns && lastRow >= 1 ? `<autoFilter ref="A1:${xlsxColumnName(columns - 1)}${lastRow}"/>` : '';
  return `</sheetData>${filter}</worksheet>`;
}

export type XlsxSheetEntry = { name: string; filter?: { columns: number; lastRow: number } };
/** Every part of the package except the sheets themselves (xl/worksheets/sheet1.xml, sheet2.xml, … in this order). */
export function xlsxPackageParts(sheets: readonly XlsxSheetEntry[], properties: { title: string; created?: Date; description?: string }): Array<[string, string]> {
  const created = (properties.created ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const quoted = (name: string) => `'${name.replace(/'/g, "''")}'`;
  const filters = sheets.map((sheet, index) => sheet.filter && sheet.filter.columns && sheet.filter.lastRow >= 1
    ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${index}" hidden="1">${xlsxText(quoted(sheet.name))}!$A$1:$${xlsxColumnName(sheet.filter.columns - 1)}$${sheet.filter.lastRow}</definedName>` : '').join('');
  return [
    ['[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`],
    ['_rels/.rels', `${HEAD}<Relationships xmlns="${NS_PKG}"><Relationship Id="rId1" Type="${NS_REL}/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${NS_REL}/extended-properties" Target="docProps/app.xml"/></Relationships>`],
    ['docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xlsxText(properties.title)}</dc:title>${properties.description ? `<dc:description>${xlsxText(properties.description)}</dc:description>` : ''}<dc:creator>God's Eye</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${created}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${created}</dcterms:modified></cp:coreProperties>`],
    ['docProps/app.xml', `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>God's Eye</Application></Properties>`],
    ['xl/workbook.xml', `${HEAD}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><bookViews><workbookView/></bookViews><sheets>${sheets.map((sheet, index) => `<sheet name="${xlsxText(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets>${filters ? `<definedNames>${filters}</definedNames>` : ''}</workbook>`],
    ['xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="${NS_PKG}">${sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="${NS_REL}/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${NS_REL}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${HEAD}<styleSheet xmlns="${NS_MAIN}"><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="165" formatCode="yyyy\\-mm\\-dd\\ hh:mm:ss"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
  ];
}

/** A small workbook built in memory (a report's table, a window's selection), as the bytes of an .xlsx file. */
export function xlsxWorkbook(sheets: readonly XlsxSheet[], properties: { title: string; created?: Date; description?: string }): ArrayBuffer {
  const taken = new Set<string>();
  const named = sheets.map(sheet => { const name = xlsxSheetName(sheet.name, taken); taken.add(name); return { ...sheet, name }; });
  const entries: Array<[string, string]> = [];
  const parts = named.map((sheet, index) => {
    if (sheet.columns.length > XLSX_MAX_COLUMNS || sheet.rows.length + 1 > XLSX_MAX_ROWS) throw new Error(`“${sheet.name}” has more rows or columns than one sheet holds.`);
    const header = sheet.header !== false;
    const columns = sheet.columns.map((column, at) => ({ ...column, width: column.width ?? xlsxWidth(header ? column.name : '', sheet.rows.slice(0, 500).map(row => row[at]), column.kind) }));
    let xml = xlsxSheetHead(columns, { frozenHeader: header });
    if (header) xml += xlsxRow(1, columns.map(column => column.name), columns.map(() => ({ name: '', kind: 'text' as const })), XLSX_STYLE.header);
    sheet.rows.forEach((row, at) => { xml += xlsxRow(at + (header ? 2 : 1), row, columns, sheet.wrap ? XLSX_STYLE.wrap : undefined); });
    const lastRow = sheet.rows.length + (header ? 1 : 0);
    xml += xlsxSheetTail(columns.length, lastRow, { filter: header });
    entries.push([`xl/worksheets/sheet${index + 1}.xml`, xml]);
    return { name: sheet.name, ...(header ? { filter: { columns: columns.length, lastRow } } : {}) };
  });
  return storedZip([...xlsxPackageParts(parts, properties), ...entries]);
}
