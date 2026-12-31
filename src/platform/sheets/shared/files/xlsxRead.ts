import { DEFAULT_ROW_POINTS, type Area } from '../sheetGeometry';
import { hasCalendarDate } from '../format';
import { displayFormula, printFormula } from '../formula/print';
import { parseFormula } from '../formula/parse';
import { tableAt } from '../sheetTables';
import { moveFormula } from '../formula/references';
import { ERROR_CODES, type ErrorCode } from '../formula/values';
import {
  cellAddress, parseAddress, parseArea, SHEET_DOCUMENT_FORMAT, styleIndex,
  type BorderLine, type CellStyle, type FidelityNote, type RuleStyle, type SheetCell, type SheetData, type SheetDocument, type SheetLine, type SheetTable, type SheetValidation, type StoredScalar,
} from '../sheetDocument';
import { formulaNeeds } from '../workbook';
import { xmlAttrNs, xmlChild, xmlChildren, xmlScan, xmlTree, type XmlElement } from '../xml';
import { BUILT_IN_FORMATS, colorOf, decodeXString, DEFAULT_THEME, NS, REL_TYPE, relsPathOf, resolvePartPath, type ThemeColors } from './spreadsheetMl';
import { newXlsxFilterColumn, xlsxColumnRule, type XlsxFilterColumn } from './filterRules';
import { xlsxRule, type XlsxRuleText } from './validationRules';
import { dxfStyle, XlsxFormatRules, type ColorReader } from './formatRuleFiles';

/** Our own reader of SpreadsheetML workbooks (.xlsx, .xlsm; ECMA-376 Part 1), F-407 C1b. It turns a file's parts into
 * our Sheet document and reports, part by part, what it kept, kept to view only, and did not keep. Values, formulas
 * (shared, array and dynamic), number formats, fonts, fills, borders, alignment, sizes, hidden rows and columns,
 * merged cells, frozen panes, defined names, links, filter areas and tables are kept. A formula calling a function
 * this engine does not have keeps the result saved in the file. Nothing in the file runs. */

/** The parts of a package, already unzipped (the server or a worker does the unzipping, with its own limits). */
export type PackageSource = { names: readonly string[]; read(name: string): Uint8Array | undefined };
export type XlsxReadOptions = { id: string; name?: string; maxCells?: number; trace?: XlsxTrace };
/** Where each piece of the document stands in the file, filled while reading (for saving back into the same file). */
export type XlsxTrace = {
  workbook: string;
  /** The part of each sheet of the document, in the document's order, with its relation from the workbook. */
  sheets: Array<{ path: string; relation: string }>;
  styles?: string;
  /** The first cell format of the file for each style of the document. */
  formats: Map<number, number>;
  /** The document's style for a cell format of the file. */
  styleOf(format: number): number;
  /** Dates in this file count from 1904. */
  date1904: boolean;
};
export const newXlsxTrace = (): XlsxTrace => ({ workbook: '', sheets: [], formats: new Map([[0, 0]]), styleOf: () => 0, date1904: false });

export class SheetFileError extends Error {
  constructor(message: string) { super(message); this.name = 'SheetFileError'; }
}

const DEFAULT_MAX_CELLS = 2_000_000;
const ERRORS = new Set<string>(ERROR_CODES);

function partText(pkg: PackageSource, name: string): string | undefined {
  const bytes = pkg.read(name) ?? pkg.read(pkg.names.find(item => item.toLowerCase() === name.toLowerCase()) ?? '');
  if (!bytes) return undefined;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  return new TextDecoder('utf-8').decode(bytes);
}
const isRel = (ns: string) => ns === NS.rel || ns === NS.strictRel;
type Relationship = { type: string; target: string; external: boolean };
function relationships(pkg: PackageSource, part: string): Map<string, Relationship> {
  const out = new Map<string, Relationship>();
  const text = partText(pkg, relsPathOf(part));
  if (!text) return out;
  for (const rel of xmlChildren(xmlTree(text), 'Relationship')) {
    const external = rel.attrs.TargetMode === 'External';
    // Strict files use other namespace addresses for the same relationship kinds: compare by their last word.
    out.set(rel.attrs.Id, { type: rel.attrs.Type ?? '', target: external ? rel.attrs.Target ?? '' : resolvePartPath(part, rel.attrs.Target ?? ''), external });
  }
  return out;
}
const relKind = (type: string) => type.slice(type.lastIndexOf('/') + 1);
const relId = (element: Pick<XmlElement, 'attrs' | 'scope'>) => xmlAttrNs(element, NS.rel, 'id') ?? xmlAttrNs(element, NS.strictRel, 'id');

/** Notes gathered while reading, merged by part (shared by the file readers). */
export class Notes {
  private readonly items = new Map<string, FidelityNote>();
  add(part: string, status: FidelityNote['status'], detail: string, count = 1) {
    const key = `${status}\u0000${part}`;
    const note = this.items.get(key);
    if (note) note.count = (note.count ?? 0) + count; else this.items.set(key, { part, status, detail, count });
  }
  list(): FidelityNote[] {
    const order: Record<FidelityNote['status'], number> = { 'not-kept': 0, 'read-only': 1, kept: 2 };
    return [...this.items.values()].sort((a, b) => order[a.status] - order[b.status] || a.part.localeCompare(b.part));
  }
}

// ---------- styles ----------
type StyleTables = {
  xfs: CellStyle[]; defaultFont?: { name: string; size: number };
  /** The look of a format rule's differential format by its number. */
  dxf(index: number, changed: (what: string) => void): RuleStyle | undefined;
  /** Colours as the file's styles read them (its theme and palette). */
  color: ColorReader;
};
function readTheme(pkg: PackageSource, path: string | undefined): ThemeColors {
  const text = path ? partText(pkg, path) : undefined;
  if (!text) return DEFAULT_THEME;
  const scheme = xmlChild(xmlChild(xmlTree(text), 'themeElements'), 'clrScheme');
  if (!scheme) return DEFAULT_THEME;
  const color = (local: string, fallback: string) => {
    const entry = xmlChild(scheme, local)?.children[0];
    const value = entry?.local === 'srgbClr' ? entry.attrs.val : entry?.local === 'sysClr' ? entry.attrs.lastClr : undefined;
    return value && /^[0-9A-Fa-f]{6}$/.test(value) ? `#${value.toLowerCase()}` : fallback;
  };
  const names = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
  return names.map((name, index) => color(name, DEFAULT_THEME[index]));
}

function readStyles(pkg: PackageSource, path: string | undefined, theme: ThemeColors, notes: Notes): StyleTables {
  const text = path ? partText(pkg, path) : undefined;
  if (!text) return { xfs: [], dxf: () => undefined, color: element => colorOf(element?.attrs, theme) };
  const root = xmlTree(text);
  const palette = xmlChildren(xmlChild(xmlChild(root, 'colors'), 'indexedColors'), 'rgbColor').map(item => (item.attrs.rgb ?? '').slice(-6));
  const color = (element: XmlElement | undefined) => colorOf(element?.attrs, theme, palette.length ? palette : undefined);
  const dxfs = xmlChildren(xmlChild(root, 'dxfs'), 'dxf');
  const formats = new Map<number, string>(Object.entries(BUILT_IN_FORMATS).map(([id, code]) => [Number(id), code]));
  for (const item of xmlChildren(xmlChild(root, 'numFmts'), 'numFmt')) formats.set(Number(item.attrs.numFmtId), item.attrs.formatCode ?? 'General');
  const fonts = xmlChildren(xmlChild(root, 'fonts'), 'font').map(font => {
    const flag = (local: string) => { const item = xmlChild(font, local); return item && item.attrs.val !== '0' && item.attrs.val !== 'false' ? true as const : undefined; };
    const underline = xmlChild(font, 'u');
    const size = Number(xmlChild(font, 'sz')?.attrs.val);
    return {
      name: xmlChild(font, 'name')?.attrs.val, size: Number.isFinite(size) && size > 0 ? size : undefined,
      bold: flag('b'), italic: flag('i'), strike: flag('strike'),
      underline: underline && underline.attrs.val !== 'none' ? (underline.attrs.val === 'double' || underline.attrs.val === 'doubleAccounting' ? 'double' as const : 'single' as const) : undefined,
      color: color(xmlChild(font, 'color')),
    };
  });
  const fills = xmlChildren(xmlChild(root, 'fills'), 'fill').map(fill => {
    const pattern = xmlChild(fill, 'patternFill');
    if (xmlChild(fill, 'gradientFill')) return { gradient: true };
    const type = pattern?.attrs.patternType ?? (pattern && xmlChild(pattern, 'fgColor') ? 'solid' : 'none');
    if (type === 'none') return {};
    // gray125 is the format's second required fill and shows nothing in a cell that does not ask for it.
    if (type === 'gray125' && !pattern) return {};
    const fg = color(xmlChild(pattern, 'fgColor'));
    return type === 'solid' ? (fg ? { color: fg } : {}) : { pattern: true, color: fg ?? color(xmlChild(pattern, 'bgColor')) };
  });
  const borders = xmlChildren(xmlChild(root, 'borders'), 'border').map(border => {
    const side = (local: string): BorderLine | undefined => {
      const item = xmlChild(border, local);
      const style = item?.attrs.style;
      return item && style && style !== 'none' ? { style, color: color(xmlChild(item, 'color')) } : undefined;
    };
    const diagonal = side('diagonal');
    return { top: side('top'), right: side('right'), bottom: side('bottom'), left: side('left'), diagonal: Boolean(diagonal && (border.attrs.diagonalUp === '1' || border.attrs.diagonalDown === '1')) };
  });
  const named = xmlChildren(xmlChild(root, 'cellStyles'), 'cellStyle').filter(item => item.attrs.builtinId !== '0');
  if (named.length) notes.add('Named cell styles', 'not-kept', 'Named styles, such as Heading, Good and Bad, are kept as the formats they give each cell, not as names.', named.length);
  const xfs = xmlChildren(xmlChild(root, 'cellXfs'), 'xf').map(xf => {
    const style: CellStyle = {};
    const formatId = Number(xf.attrs.numFmtId ?? 0);
    if (formatId) {
      style.numFmt = formats.get(formatId) ?? 'General';
      if (formatId < 164) style.numFmtId = formatId;
      if (style.numFmt === 'General') { delete style.numFmt; delete style.numFmtId; }
    }
    const font = fonts[Number(xf.attrs.fontId ?? 0)];
    const base = fonts[0];
    if (font) {
      const own: NonNullable<CellStyle['font']> = {};
      if (font.name && font.name !== base?.name) own.name = font.name;
      if (font.size && font.size !== base?.size) own.size = font.size;
      if (font.bold) own.bold = true;
      if (font.italic) own.italic = true;
      if (font.strike) own.strike = true;
      if (font.underline) own.underline = font.underline;
      if (font.color && font.color !== '#000000') own.color = font.color;
      if (Object.keys(own).length) style.font = own;
    }
    const fill = fills[Number(xf.attrs.fillId ?? 0)] as { color?: string; pattern?: boolean; gradient?: boolean } | undefined;
    if (fill?.gradient) notes.add('Gradient fills', 'not-kept', 'Cells with a gradient fill show no fill.');
    else if (fill?.color) {
      style.fill = { color: fill.color };
      if (fill.pattern) notes.add('Pattern fills', 'not-kept', 'Cells with a patterned fill show its main colour.');
    }
    const border = borders[Number(xf.attrs.borderId ?? 0)];
    if (border) {
      const sides = Object.fromEntries((['top', 'right', 'bottom', 'left'] as const).filter(side => border[side]).map(side => [side, border[side]]));
      if (Object.keys(sides).length) style.border = sides;
      if (border.diagonal) notes.add('Diagonal borders', 'not-kept', 'Diagonal lines across cells are not drawn.');
    }
    const alignment = xmlChild(xf, 'alignment');
    if (alignment) {
      const align: NonNullable<CellStyle['align']> = {};
      const { horizontal, vertical, wrapText, indent, textRotation, shrinkToFit } = alignment.attrs;
      if (horizontal && horizontal !== 'general') align.horizontal = horizontal;
      if (vertical && vertical !== 'bottom') align.vertical = vertical;
      if (wrapText === '1' || wrapText === 'true') align.wrap = true;
      if (Number(indent) > 0) align.indent = Number(indent);
      if (Number(textRotation)) align.rotation = Number(textRotation);
      if (shrinkToFit === '1' || shrinkToFit === 'true') align.shrink = true;
      if (Object.keys(align).length) style.align = align;
    }
    return style;
  });
  const base = fonts[0];
  const dxf = (index: number, changed: (what: string) => void) => (dxfs[index] ? dxfStyle(dxfs[index], color, changed) : undefined);
  return { xfs, defaultFont: base?.name ? { name: base.name, size: base.size ?? 11 } : undefined, dxf, color };
}

// ---------- shared strings ----------
function readSharedStrings(pkg: PackageSource, path: string | undefined, notes: Notes): string[] {
  const text = path ? partText(pkg, path) : undefined;
  if (!text) return [];
  const out: string[] = [];
  const stack: string[] = [];
  let current = '', rich = false, richCount = 0;
  xmlScan(text, {
    open(element) {
      stack.push(element.local);
      if (element.local === 'si') { current = ''; rich = false; }
      else if (element.local === 'r' && stack[stack.length - 2] === 'si') rich = true;
    },
    close(local) {
      stack.pop();
      if (local === 'si') { out.push(decodeXString(current)); if (rich) richCount++; }
    },
    text(value) {
      // Text runs (t) directly in the item or in its runs; phonetic guides (rPh) are left out.
      if (stack[stack.length - 1] === 't' && !stack.includes('rPh')) current += value;
    },
  });
  if (richCount) notes.add('Mixed formatting inside a cell', 'not-kept', 'Text with several fonts or colours in one cell is shown in the cell’s own style.', richCount);
  return out;
}

// ---------- the workbook ----------
/** Reads an .xlsx package into our Sheet document with its fidelity table. */
export function readXlsx(pkg: PackageSource, options: XlsxReadOptions): SheetDocument {
  const notes = new Notes();
  const rootRels = relationships(pkg, '');
  const officeRel = [...rootRels.values()].find(rel => relKind(rel.type) === 'officeDocument');
  const workbookPath = officeRel?.target ?? 'xl/workbook.xml';
  const workbookText = partText(pkg, workbookPath);
  if (!workbookText) throw new SheetFileError('This file has no workbook part: it is not a spreadsheet in the Office Open XML format.');
  const workbook = xmlTree(workbookText);
  if (workbook.ns === NS.strictMain) notes.add('Strict format', 'kept', 'The file uses the strict form of the format; it is read the same way.');
  const rels = relationships(pkg, workbookPath);
  const relOfKind = (kind: string) => [...rels.values()].find(rel => relKind(rel.type) === kind)?.target;
  const date1904 = ['1', 'true'].includes(xmlChild(workbook, 'workbookPr')?.attrs.date1904 ?? '');
  const theme = readTheme(pkg, relOfKind('theme'));
  const styles = readStyles(pkg, relOfKind('styles'), theme, notes);
  const shared = readSharedStrings(pkg, relOfKind('sharedStrings'), notes);
  const persons = readPersons(pkg, relOfKind('person'));
  const doc: SheetDocument = { format: SHEET_DOCUMENT_FORMAT, id: options.id, title: '', sheets: [], names: [], styles: [{}] };
  const styleCache = new Map<string, number>([['{}', 0]]);
  const xfStyle: Array<number | undefined> = [];
  const docStyle = (xf: number) => {
    if (!xf) return 0;
    let index = xfStyle[xf];
    if (index === undefined) { index = styles.xfs[xf] ? styleIndex(doc.styles, styles.xfs[xf], styleCache) : 0; xfStyle[xf] = index; }
    return index;
  };
  if (styles.defaultFont) doc.font = styles.defaultFont;
  const trace = options.trace;
  if (trace) { trace.workbook = workbookPath; trace.styles = relOfKind('styles'); trace.styleOf = docStyle; trace.date1904 = date1904; }

  const sheetEntries = xmlChildren(xmlChild(workbook, 'sheets'), 'sheet');
  const definedNames = xmlChildren(xmlChild(workbook, 'definedNames'), 'definedName');
  const nameSet = new Set(definedNames.map(item => (item.attrs.name ?? '').toUpperCase()));
  const view = xmlChild(xmlChild(workbook, 'bookViews'), 'workbookView');
  const maxCells = options.maxCells ?? DEFAULT_MAX_CELLS;
  let cellCount = 0;
  const localNames: string[] = [];
  for (const entry of sheetEntries) {
    const rel = rels.get(relId(entry) ?? '');
    const name = entry.attrs.name ?? `Sheet${doc.sheets.length + 1}`;
    localNames.push(name);
    if (!rel || relKind(rel.type) !== 'worksheet') {
      notes.add(rel && relKind(rel.type) === 'chartsheet' ? 'Chart sheets' : 'Other sheet kinds', 'not-kept', 'Sheets that hold only a chart, or old macro and dialog sheets, are left out.');
      continue;
    }
    const sheet = readWorksheet(pkg, rel.target, name, `s${doc.sheets.length + 1}`, { shared, docStyle, notes, theme, date1904, styles: doc.styles, ruleStyles: styles, names: nameSet, persons, count: () => cellCount, add: (n: number) => { cellCount += n; if (cellCount > maxCells) throw new SheetFileError(`This file has more than ${maxCells.toLocaleString('en-US')} cells, more than one document here holds.`); } });
    if (entry.attrs.state === 'hidden' || entry.attrs.state === 'veryHidden') sheet.state = entry.attrs.state;
    doc.sheets.push(sheet);
    trace?.sheets.push({ path: rel.target, relation: relId(entry) ?? '' });
  }
  if (!doc.sheets.length) throw new SheetFileError('This file has no worksheets to open.');
  if (trace) xfStyle.forEach((style, format) => { if (style !== undefined && !trace.formats.has(style)) trace.formats.set(style, format); });
  const activeTab = Number(view?.attrs.activeTab ?? 0);
  const activeName = localNames[activeTab];
  const activeIndex = doc.sheets.findIndex(sheet => sheet.name === activeName);
  if (activeIndex > 0) doc.active = activeIndex; else doc.active = 0;

  for (const item of definedNames) {
    const name = item.attrs.name;
    if (!name || /^_xlnm\._FilterDatabase$/i.test(name)) continue;
    const local = item.attrs.localSheetId !== undefined ? localNames[Number(item.attrs.localSheetId)] : undefined;
    const formula = displayFormula(item.text.trim());
    doc.names.push({ name, formula, ...(local ? { sheet: local } : {}), ...(item.attrs.hidden === '1' || item.attrs.hidden === 'true' ? { hidden: true as const } : {}) });
  }
  if (doc.names.some(name => /^_xlnm\.(Print_Area|Print_Titles)$/i.test(name.name))) notes.add('Print areas and titles', 'read-only', 'Kept as names; printing uses the app’s own page layout.');

  // Title and our document ID (when the file was written here before).
  const core = partText(pkg, [...rootRels.values()].find(rel => relKind(rel.type) === 'core-properties')?.target ?? 'docProps/core.xml');
  const title = core ? xmlChild(xmlTree(core), 'title')?.text.trim() : undefined;
  doc.title = title || (options.name ?? 'Workbook').replace(/\.[^.]+$/, '');
  const custom = partText(pkg, [...rootRels.values()].find(rel => relKind(rel.type) === 'custom-properties')?.target ?? 'docProps/custom.xml');
  const documentId = custom ? xmlChildren(xmlTree(custom), 'property').find(item => item.attrs.name === 'GodsEyeDocumentId')?.children[0]?.text.trim() : undefined;
  doc.source = { format: 'xlsx', ...(options.name ? { name: options.name } : {}), ...(documentId ? { documentId } : {}) };
  // Files write a this-row reference as Orders[[#This Row],[Amount]]; it reads as Excel shows it: [@Amount] inside its
  // own table, Orders[@Amount] elsewhere.
  for (const sheet of doc.sheets) for (const [address, cell] of Object.entries(sheet.cells)) {
    if (cell.f === undefined || !/\[#this row\]/i.test(cell.f)) continue;
    const at = parseAddress(address);
    try { cell.f = printFormula(parseFormula(cell.f), { mode: 'display', table: at ? tableAt(sheet, at.row, at.column)?.table.name : undefined }); } catch { /* left as the file wrote it */ }
  }

  if (pkg.names.some(name => /(^|\/)vbaProject\.bin$/i.test(name))) notes.add('Macros', 'not-kept', 'Macros are left out; nothing in a file runs here.');
  const pivots = pkg.names.filter(name => /^xl\/pivotTables\/[^/]+\.xml$/i.test(name)).length;
  if (pivots) notes.add('Pivot tables', 'read-only', 'Their cells keep the values saved in the file; the pivot itself is not kept yet.', pivots);
  if (pkg.names.some(name => /^xl\/externalLinks\//i.test(name))) notes.add('Links to other workbooks', 'read-only', 'Formulas that read another workbook keep the values saved in the file.');
  if (date1904) notes.add('1904 date system', 'kept', 'This file counted dates from 1904. Dates were moved to the 1900 count, so they show the same days.');
  notes.add('Sheets', 'kept', 'Values, formulas, number formats, fonts, fills, borders, alignment, sizes, hidden rows and columns, merged cells, frozen panes, defined names and links.', doc.sheets.length);
  doc.fidelity = notes.list();
  return doc;
}

type SheetContext = {
  shared: string[];
  docStyle(xf: number): number;
  notes: Notes;
  theme: ThemeColors;
  date1904: boolean;
  styles: CellStyle[];
  /** The differential formats and colours format rules read. */
  ruleStyles: Pick<StyleTables, 'dxf' | 'color'>;
  /** Defined names (upper case): calling one that holds a LAMBDA is not calling a missing function. */
  names: ReadonlySet<string>;
  /** The people who wrote comment threads (id → name), from the workbook's persons part. */
  persons: ReadonlyMap<string, string>;
  count(): number;
  add(cells: number): void;
};

type PendingArray = { anchor: string; area: { top: number; left: number; bottom: number; right: number }; values: Map<string, StoredScalar>; keep: boolean };

function readWorksheet(pkg: PackageSource, path: string, name: string, id: string, context: SheetContext): SheetData {
  const text = partText(pkg, path);
  const sheet: SheetData = { id, name, cells: {} };
  if (!text) { context.notes.add('Missing sheet parts', 'not-kept', `A sheet’s part is missing from the file; “${name}” opens empty.`); return sheet; }
  const rels = relationships(pkg, path);
  const { notes } = context;
  const stack: string[] = [];
  let row = -1, column = -1;
  let cell: { address: string; row: number; column: number; type: string; style: number; value: string; inline: string; formula?: { attrs: Record<string, string>; text: string }; richValue: boolean; dynamic: boolean } | null = null;
  let collect: 'v' | 'f' | 't' | null = null;
  const sharedFormulas = new Map<string, { row: number; column: number; text: string }>();
  const arrays: PendingArray[] = [];
  // Array formulas over several cells whose area is still ahead of the reader (cells come row by row).
  let active: PendingArray[] = [];
  let viewSeen = false;
  const columns: Record<string, SheetLine> = {}, rows: Record<string, SheetLine> = {};
  // The autoFilter column being read, whether the filter had any columns, and what its rules could not keep.
  let filterColumn: XlsxFilterColumn | null = null, filterHadColumns = false;
  const filterLost = new Set<string>();
  let outlined = 0, filterCriteria = 0, validations = 0, drawings = 0, legacyDrawings = 0, dataTables = 0, unknownErrors = 0, richValues = 0, olderArrays = 0;
  const merges: string[] = [];
  // The data validation being read (its formulas and cells come as child elements in the x14 form), and the rules read.
  let ruleText: (XlsxRuleText & { collect: 'formula1' | 'formula2' | 'sqref' | null }) | null = null;
  const rulesRead: SheetValidation[] = [];
  const tableIds: string[] = [];
  const links: Array<{ ref: string; link: string }> = [];
  const metadataDynamic = dynamicArrayMetadata(pkg);
  // Conditional formatting (both forms) is read as small trees: each conditionalFormatting element with what is inside.
  const formatRules = new XlsxFormatRules({ dxf: context.ruleStyles.dxf, color: context.ruleStyles.color });
  let capture: XmlElement[] | null = null;

  const finishCell = () => {
    if (!cell) return;
    const c = cell;
    cell = null;
    const out: SheetCell = {};
    if (c.style) out.s = c.style;
    let value: StoredScalar | undefined;
    switch (c.type) {
      case 's': { const index = Number(c.value); value = c.value !== '' && Number.isInteger(index) && index >= 0 && index < context.shared.length ? context.shared[index] : ''; break; }
      case 'str': value = decodeXString(c.value); break;
      case 'inlineStr': value = decodeXString(c.inline); break;
      case 'b': value = c.value === '1' || c.value.toLowerCase() === 'true'; break;
      case 'e': {
        const code = c.value.trim();
        if (ERRORS.has(code)) value = { e: code as ErrorCode };
        else { value = { e: '#N/A' }; unknownErrors++; }
        break;
      }
      case 'd': value = c.value ? isoSerial(c.value) ?? c.value : undefined; break;
      default: {
        if (c.value !== '') {
          const number = Number(c.value);
          value = Number.isFinite(number) ? number : c.value;
        }
      }
    }
    if (typeof value === 'number' && context.date1904 && c.style && c.type === 'n') {
      const code = context.styles[c.style]?.numFmt;
      if (code && hasCalendarDate(code)) value += 1462;
    }
    if (c.richValue) richValues++;
    const f = c.formula;
    if (f) {
      const kind = f.attrs.t ?? 'normal';
      let formulaText: string | undefined;
      if (kind === 'shared') {
        const si = f.attrs.si ?? '';
        if (f.text.trim()) { formulaText = f.text; sharedFormulas.set(si, { row: c.row, column: c.column, text: f.text }); }
        else {
          const master = sharedFormulas.get(si);
          if (master) formulaText = moveFormula(master.text, c.row - master.row, c.column - master.column);
        }
      } else if (kind === 'dataTable') {
        dataTables++;
      } else formulaText = f.text;
      if (formulaText !== undefined && formulaText.trim()) {
        out.f = displayFormula(formulaText.trim());
        const needs = formulaNeeds(out.f);
        const keep = !needs.readable || needs.missing.some(fn => !context.names.has(fn));
        if (kind === 'array') {
          const area = parseArea(f.attrs.ref ?? c.address) ?? { top: c.row, left: c.column, bottom: c.row, right: c.column };
          if (!c.dynamic) olderArrays++;
          const pending = { anchor: c.address, area, values: new Map([[c.address, value ?? null]]), keep };
          arrays.push(pending);
          if (area.bottom > area.top || area.right > area.left) active.push(pending);
        } else {
          out.legacy = true;
          if (keep && value !== undefined) out.kept = value;
        }
        if (value !== undefined) out.v = value;
      } else if (value !== undefined) out.v = value;
    } else if (value !== undefined) out.v = value;
    // A value inside an array formula's area belongs to that formula's result (it is recomputed or kept with it).
    const owner = !f && value !== undefined ? active.find(item => c.row >= item.area.top && c.row <= item.area.bottom && c.column >= item.area.left && c.column <= item.area.right) : undefined;
    if (owner) { owner.values.set(c.address, value!); delete out.v; }
    if (out.v === undefined && out.f === undefined && out.s === undefined) return;
    context.add(1);
    sheet.cells[c.address] = out;
  };

  xmlScan(text, {
    open(element) {
      const local = element.local;
      const parent = stack[stack.length - 1];
      stack.push(local);
      if (capture || local === 'conditionalFormatting') {
        const node: XmlElement = { name: element.name, local, ns: element.ns, attrs: element.attrs, scope: element.scope, children: [], text: '' };
        if (capture) capture[capture.length - 1].children.push(node);
        (capture ??= []).push(node);
        return;
      }
      const a = element.attrs;
      switch (local) {
        case 'row': {
          row = a.r ? Number(a.r) - 1 : row + 1;
          column = -1;
          if (active.length) active = active.filter(item => item.area.bottom >= row);
          const line: SheetLine = {};
          if (a.ht && (a.customHeight === '1' || a.customHeight === 'true')) line.size = Number(a.ht);
          // A height without customHeight was fitted to the row's text (wrapped, larger fonts): kept as fitted when it is
          // taller than the default row, so the text shows whole until the row is fitted again.
          else if (a.ht && Number(a.ht) > (sheet.defaultRowHeight ?? DEFAULT_ROW_POINTS) + 0.01 && Number(a.ht) <= 409) { line.size = Number(a.ht); line.fit = true; }
          if (a.hidden === '1' || a.hidden === 'true') line.hidden = true;
          if (a.s && (a.customFormat === '1' || a.customFormat === 'true')) { const style = context.docStyle(Number(a.s)); if (style) line.style = style; }
          if (Number(a.outlineLevel) > 0) outlined++;
          if (Object.keys(line).length) rows[String(row)] = line;
          break;
        }
        case 'c': {
          const at = a.r ? parseAddress(a.r) : { row, column: column + 1 };
          if (!at) break;
          column = at.column;
          if (at.row !== row && a.r) row = at.row;
          cell = { address: cellAddress(at.row, at.column), row: at.row, column: at.column, type: a.t ?? 'n', style: context.docStyle(Number(a.s ?? 0)), value: '', inline: '', richValue: a.vm !== undefined, dynamic: a.cm !== undefined && metadataDynamic.has(Number(a.cm)) };
          break;
        }
        case 'v': if (cell) { collect = 'v'; cell.value = ''; } break;
        case 'f': if (cell) { collect = 'f'; cell.formula = { attrs: { ...a }, text: '' }; } break;
        case 't': if (cell && stack.includes('is') && !stack.includes('rPh')) collect = 't'; break;
        case 'col': {
          const min = Number(a.min), max = Number(a.max);
          if (!(min >= 1 && max >= min)) break;
          const line: SheetLine = {};
          if (a.width && (a.customWidth === '1' || a.customWidth === 'true' || !a.style)) line.size = Number(a.width);
          if (a.hidden === '1' || a.hidden === 'true') line.hidden = true;
          if (a.style) { const style = context.docStyle(Number(a.style)); if (style) line.style = style; }
          if (Number(a.outlineLevel) > 0) outlined++;
          // A run of columns (often to the last column of the sheet) is kept for the columns it can reach.
          if (Object.keys(line).length) for (let index = min - 1; index <= Math.min(max - 1, 16_383); index++) columns[String(index)] = line;
          break;
        }
        case 'sheetFormatPr': {
          if (a.defaultColWidth) sheet.defaultColumnWidth = Number(a.defaultColWidth);
          if (a.defaultRowHeight && a.customHeight === '1') sheet.defaultRowHeight = Number(a.defaultRowHeight);
          break;
        }
        case 'tabColor': if (parent === 'sheetPr') { const color = colorOf(a, context.theme); if (color) sheet.tabColor = color; } break;
        case 'sheetView': {
          if (viewSeen) break;
          viewSeen = true;
          if (a.showGridLines === '0' || a.showGridLines === 'false') sheet.gridlines = false;
          const zoom = Number(a.zoomScale);
          if (zoom && zoom !== 100) sheet.zoom = zoom;
          break;
        }
        case 'pane': {
          if (stack[stack.length - 2] !== 'sheetView' || sheet.freeze) break;
          if (a.state === 'frozen' || a.state === 'frozenSplit') {
            const rowsFrozen = Math.round(Number(a.ySplit ?? 0)), columnsFrozen = Math.round(Number(a.xSplit ?? 0));
            if (rowsFrozen > 0 || columnsFrozen > 0) sheet.freeze = { rows: Math.max(0, rowsFrozen), columns: Math.max(0, columnsFrozen) };
          } else notes.add('Split panes', 'not-kept', 'A window split that is not frozen is not kept.');
          break;
        }
        case 'mergeCell': if (a.ref && parseArea(a.ref)) merges.push(a.ref.toUpperCase()); break;
        case 'hyperlink': {
          const target = rels.get(relId(element) ?? '');
          const link = target?.external ? target.target : a.location ? `#${a.location}` : undefined;
          if (a.ref && link) links.push({ ref: a.ref, link });
          break;
        }
        case 'autoFilter': if (parent === 'worksheet' && a.ref) sheet.filter = a.ref.toUpperCase(); break;
        case 'filterColumn': if (stack.includes('autoFilter') && stack[stack.length - 3] === 'worksheet') { filterColumn = newXlsxFilterColumn(Number(a.colId ?? 0)); filterHadColumns = true; } break;
        case 'filters': if (filterColumn) { filterColumn.list = true; filterColumn.blank = a.blank === '1' || a.blank === 'true'; } break;
        case 'filter': if (filterColumn) filterColumn.values.push(a.val ?? ''); break;
        case 'dateGroupItem': if (filterColumn) filterColumn.lost.push('dates chosen by year, month or day'); break;
        case 'customFilters': if (filterColumn) filterColumn.and = a.and === '1' || a.and === 'true'; break;
        case 'customFilter': if (filterColumn) filterColumn.customs.push({ operator: a.operator ?? 'equal', val: a.val ?? '' }); break;
        case 'top10': if (filterColumn) filterColumn.top = { top: a.top !== '0' && a.top !== 'false', percent: a.percent === '1' || a.percent === 'true', val: Number(a.val) }; break;
        case 'dynamicFilter': if (filterColumn) filterColumn.dynamic = a.type ?? 'unknown'; break;
        case 'colorFilter': case 'iconFilter': if (filterColumn) filterColumn.lost.push('colours and icons'); break;
        case 'dataValidation': validations++; ruleText = { attrs: { ...a }, sqref: a.sqref ?? '', collect: null }; break;
        case 'formula1': case 'formula2': if (ruleText) { ruleText.collect = local; ruleText[local] = ''; } break;
        case 'sqref': if (ruleText) { ruleText.collect = 'sqref'; ruleText.sqref = ''; } break;
        case 'drawing': drawings++; break;
        case 'legacyDrawing': legacyDrawings++; break;
        case 'tablePart': { const relation = relId(element); if (relation) tableIds.push(relation); break; }
        case 'sheetProtection': notes.add('Sheet protection', 'not-kept', 'Locked sheets open unlocked here; the lock is not written back.'); break;
        case 'pageSetup': case 'headerFooter': if (parent === 'worksheet') notes.add('Print settings', 'not-kept', 'Page setup, headers and footers are not kept yet.'); break;
        default: break;
      }
    },
    close(local) {
      stack.pop();
      if (capture) {
        const node = capture.pop()!;
        if (!capture.length) { capture = null; formatRules.add(node); }
        return;
      }
      if (local === 'v' || local === 'f' || local === 't') collect = null;
      if (local === 'c') finishCell();
      if (ruleText && (local === 'formula1' || local === 'formula2' || local === 'sqref')) ruleText.collect = null;
      if (local === 'dataValidation' && ruleText) {
        const rule = xlsxRule(ruleText, context.date1904);
        if (rule) { rulesRead.push(rule); validations--; }
        ruleText = null;
      }
      if (local === 'filterColumn' && filterColumn) {
        const area = sheet.filter ? parseArea(sheet.filter) : null;
        const { rule, lost } = xlsxColumnRule(filterColumn);
        if (rule && area && filterColumn.colId >= 0 && area.left + filterColumn.colId <= area.right) (sheet.filterRules ??= {})[String(area.left + filterColumn.colId)] = rule;
        if (lost.length || !rule) { filterCriteria++; for (const item of lost) filterLost.add(item); }
        filterColumn = null;
      }
    },
    text(value) {
      if (capture) { capture[capture.length - 1].text += value; return; }
      if (ruleText?.collect) { ruleText[ruleText.collect] = (ruleText[ruleText.collect] ?? '') + value; return; }
      if (!cell || !collect) return;
      if (collect === 'v') cell.value += value;
      else if (collect === 'f' && cell.formula) cell.formula.text += value;
      else if (collect === 't') cell.inline += value;
    },
  });

  // Array formulas: the anchor computes the whole area; cached values stay only where the engine cannot compute.
  for (const pending of arrays) {
    const anchor = sheet.cells[pending.anchor];
    if (!anchor) continue;
    if (pending.keep) {
      const kept: StoredScalar[][] = [];
      for (let r = pending.area.top; r <= pending.area.bottom; r++) {
        const line: StoredScalar[] = [];
        for (let c = pending.area.left; c <= pending.area.right; c++) line.push(pending.values.get(cellAddress(r, c)) ?? null);
        kept.push(line);
      }
      anchor.kept = kept.length === 1 && kept[0].length === 1 ? kept[0][0] : kept;
    }
  }
  for (const { ref, link } of links) {
    const area = parseArea(ref);
    if (!area) continue;
    for (let r = area.top; r <= Math.min(area.bottom, area.top + 999); r++) for (let c = area.left; c <= Math.min(area.right, area.left + 99); c++) {
      const address = cellAddress(r, c);
      (sheet.cells[address] ??= {}).link = link;
    }
  }
  // Notes: the comments part names each note's cell, author and text. A file with comment threads also keeps a note on
  // each thread's cell for apps without threads; the thread itself is read over it, so the note holds the thread's own
  // words and names ([MS-XLSX] threaded comments). The legacy drawing only places the notes' boxes.
  let notesRead = 0, threads = 0, noteParts = 0;
  const own = [...rels.values()].filter(rel => !rel.external);
  const hasThreads = own.some(rel => relKind(rel.type) === 'threadedComment');
  for (const rel of own) if (relKind(rel.type) === 'comments') { noteParts++; notesRead += readNotes(pkg, rel.target, sheet, hasThreads); }
  for (const rel of own) if (relKind(rel.type) === 'threadedComment') threads += readThreads(pkg, rel.target, sheet, context.persons);
  if (legacyDrawings && !noteParts) drawings += legacyDrawings;
  if (notesRead) notes.add('Notes', 'kept', 'Notes on cells are kept with their text and the name of who wrote them.', notesRead);
  if (threads) notes.add('Comment threads', 'not-kept', 'Each comment thread is kept as a note: its first comment, then each reply with its writer’s name. Saving writes a note, not a thread, and a thread marked resolved is not marked here.', threads);
  if (merges.length) sheet.merges = merges;
  if (Object.keys(columns).length) sheet.columns = columns;
  // A filter with rules hid its rows itself: they are filtered, not hidden by hand. A table's filter does the same.
  const filterAreas: Area[] = [];
  const filterArea = sheet.filter ? parseArea(sheet.filter) : null;
  if (filterArea && filterHadColumns) filterAreas.push(filterArea);
  for (const relation of tableIds) {
    const target = rels.get(relation);
    const read = target && !target.external ? readTable(pkg, target.target) : null;
    if (!read) continue;
    (sheet.tables ??= []).push(read.table);
    if (read.filterArea) filterAreas.push(read.filterArea);
    if (read.unread) { filterCriteria += read.unread; for (const item of read.lost) filterLost.add(item); }
  }
  for (const area of filterAreas) {
    for (const [key, line] of Object.entries(rows)) {
      const r = Number(key);
      if (!line.hidden || r <= area.top || r > area.bottom) continue;
      delete line.hidden;
      line.filtered = true;
    }
  }
  if (Object.keys(rows).length) sheet.rows = rows;
  if (outlined) notes.add('Outline groups', 'not-kept', 'Grouped rows and columns are shown ungrouped (hidden ones stay hidden).', outlined);
  if (filterCriteria) notes.add('Filter rules', 'not-kept', `Some filter tests are not kept (${[...filterLost].join('; ') || 'tests with nothing to keep'}). The rows the file hid stay hidden until the filter is applied again.`, filterCriteria);
  const read = formatRules.finish({
    date1904: context.date1904,
    datesAt: (r, c) => { const style = sheet.cells[cellAddress(r, c)]?.s; return Boolean(style && hasCalendarDate(context.styles[style]?.numFmt ?? 'General')); },
  });
  if (read.rules.length) { sheet.formatRules = read.rules; notes.add('Conditional formatting', 'kept', 'Rules that colour cells by their values are kept in their order: value, text and date tests, blanks, errors, duplicates, top and bottom, averages and formulas, with colour scales, data bars and icon sets.', read.rules.length); }
  if (read.unread) notes.add('Conditional formatting not read', 'not-kept', `Some rules are left out (${read.left.join('; ')}).`, read.unread);
  if (read.changed.length) notes.add('Conditional formatting details', 'not-kept', `Rules are kept with these differences: ${read.changed.join('; ')}.`);
  if (rulesRead.length) { sheet.validations = rulesRead; notes.add('Data validation', 'kept', 'Lists to choose from and rules for what cells take are kept, with their help and error messages.', rulesRead.length); }
  if (validations) notes.add('Data validation not read', 'not-kept', 'Rules this app cannot keep yet (help shown on cells that take any value, or a test of another form) are left out.', validations);
  if (drawings) notes.add('Charts, pictures and shapes', 'not-kept', 'Charts, pictures and shapes on sheets are not kept yet.', drawings);
  if (dataTables) notes.add('What-if data tables', 'read-only', 'Their cells keep the values saved in the file.', dataTables);
  if (unknownErrors) notes.add('Errors not known here', 'read-only', 'Error values this app does not know show as #N/A.', unknownErrors);
  if (richValues) notes.add('Pictures in cells and linked data types', 'read-only', 'These cells keep the plain value saved with them.', richValues);
  if (olderArrays) notes.add('Older array formulas', 'kept', 'Fixed-area array formulas (shown in braces by older apps) compute here as formulas that spill.', olderArrays);
  const keptFormulas = Object.values(sheet.cells).filter(item => item.f !== undefined && item.kept !== undefined);
  if (keptFormulas.length) {
    const missing = new Set<string>();
    let unreadable = 0;
    for (const item of keptFormulas) { const needs = formulaNeeds(item.f!); if (!needs.readable) unreadable++; needs.missing.filter(fn => !context.names.has(fn)).forEach(fn => missing.add(fn)); }
    if (missing.size) notes.add('Functions not here yet', 'read-only', `Formulas that call ${[...missing].sort().join(', ')} keep the values saved in the file until these are available.`, keptFormulas.length - unreadable);
    if (unreadable) notes.add('Formula forms not read yet', 'read-only', 'Formulas that use other workbooks keep the values saved in the file.', unreadable);
  }
  return sheet;
}

/** Cell metadata entries (cm="n", counted from 1) that mark a dynamic-array formula, from xl/metadata.xml. */
function dynamicArrayMetadata(pkg: PackageSource): Set<number> {
  const out = new Set<number>();
  const text = partText(pkg, 'xl/metadata.xml');
  if (!text) return out;
  const root = xmlTree(text);
  const types = xmlChildren(xmlChild(root, 'metadataTypes'), 'metadataType').map(item => item.attrs.name);
  const futures = xmlChildren(root, 'futureMetadata').find(item => item.attrs.name === 'XLDAPR');
  const dynamicBlocks = new Set<number>();
  xmlChildren(futures, 'bk').forEach((bk, index) => {
    const props = findLocal(bk, 'dynamicArrayProperties');
    if (props && (props.attrs.fDynamic === '1' || props.attrs.fDynamic === 'true')) dynamicBlocks.add(index);
  });
  xmlChildren(xmlChild(root, 'cellMetadata'), 'bk').forEach((bk, index) => {
    const rc = xmlChild(bk, 'rc');
    if (!rc) return;
    if (types[Number(rc.attrs.t) - 1] === 'XLDAPR' && dynamicBlocks.has(Number(rc.attrs.v))) out.add(index + 1);
  });
  return out;
}
function findLocal(element: XmlElement, local: string): XmlElement | undefined {
  for (const child of element.children) { if (child.local === local) return child; const found = findLocal(child, local); if (found) return found; }
  return undefined;
}

/** A sheet's notes from its comments part, written on their cells; returns how many were read. Text runs are joined
 * (their fonts are not kept); a note with no text is left out. When the sheet has comment threads, their stand-in notes
 * are left to the thread part. */
function readNotes(pkg: PackageSource, path: string, sheet: SheetData, threads: boolean): number {
  const text = partText(pkg, path);
  if (!text) return 0;
  const root = xmlTree(text);
  const authors = xmlChildren(xmlChild(root, 'authors'), 'author').map(author => decodeXString(author.text));
  let read = 0;
  for (const comment of xmlChildren(xmlChild(root, 'commentList'), 'comment')) {
    const area = parseArea(comment.attrs.ref ?? '');
    const body = xmlChild(comment, 'text');
    if (!area || !body) continue;
    const runs = [xmlChild(body, 't')?.text ?? '', ...xmlChildren(body, 'r').map(run => xmlChild(run, 't')?.text ?? '')];
    const value = decodeXString(runs.join('')).replace(/\r\n?/g, '\n');
    if (!value.trim()) continue;
    // A thread's stand-in note names its writer by a thread id ("tc={…}"), not a name; the thread part gives the name.
    const named = authors[Number(comment.attrs.authorId)] ?? '';
    const standIn = /^tc=\{/.test(named);
    if (standIn && threads) continue;
    const author = standIn ? '' : named;
    (sheet.cells[cellAddress(area.top, area.left)] ??= {}).note = { text: value, ...(author.trim() ? { author } : {}) };
    read++;
  }
  return read;
}

/** The people named in comment threads: id → display name ([MS-XLSX] persons part). */
function readPersons(pkg: PackageSource, path: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  const text = path ? partText(pkg, path) : undefined;
  if (!text) return out;
  for (const person of xmlChildren(xmlTree(text), 'person')) {
    const name = (person.attrs.displayName ?? '').trim();
    if (person.attrs.id && name) out.set(person.attrs.id, name);
  }
  return out;
}

/** A sheet's comment threads, each written as its cell's note: the first comment's text, then each reply on its own
 * lines ("Reply from Name: text"), in the file's order. The thread's first writer is the note's author. Returns how many
 * threads were read. */
function readThreads(pkg: PackageSource, path: string, sheet: SheetData, persons: ReadonlyMap<string, string>): number {
  const text = partText(pkg, path);
  if (!text) return 0;
  type Thread = { at: string; author: string; parts: string[] };
  const byId = new Map<string, Thread>();
  const threads: Thread[] = [];
  for (const item of xmlChildren(xmlTree(text), 'threadedComment')) {
    const words = (xmlChild(item, 'text')?.text ?? '').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
    const name = persons.get(item.attrs.personId ?? '') ?? '';
    const parent = item.attrs.parentId ? byId.get(item.attrs.parentId) : undefined;
    if (parent) { if (words.trim()) parent.parts.push(`${name ? `Reply from ${name}` : 'Reply'}: ${words}`); continue; }
    const area = parseArea(item.attrs.ref ?? '');
    if (!area) continue;
    const thread: Thread = { at: cellAddress(area.top, area.left), author: name, parts: words.trim() ? [words] : [] };
    if (item.attrs.id) byId.set(item.attrs.id, thread);
    threads.push(thread);
  }
  let read = 0;
  for (const thread of threads) {
    if (!thread.parts.length) continue;
    (sheet.cells[thread.at] ??= {}).note = { text: thread.parts.join('\n\n'), ...(thread.author ? { author: thread.author } : {}) };
    read++;
  }
  return read;
}

/** A table part: its area, header and totals rows, column names and look, and its own filter: whether its buttons
 * show (an autoFilter in the part) and its rules by column name. `filterArea` is set when the filter had rules (the
 * rows it hid are filtered, not hidden by hand). */
function readTable(pkg: PackageSource, path: string): { table: SheetTable; filterArea: Area | null; unread: number; lost: string[] } | null {
  const text = partText(pkg, path);
  if (!text) return null;
  const root = xmlTree(text);
  const ref = root.attrs.ref;
  const area = ref ? parseArea(ref) : null;
  if (!ref || !area) return null;
  const header = root.attrs.headerRowCount !== '0';
  const columns = xmlChildren(xmlChild(root, 'tableColumns'), 'tableColumn').map(column => decodeXString(column.attrs.name ?? ''));
  const table: SheetTable = {
    name: root.attrs.displayName ?? root.attrs.name ?? 'Table',
    ref: ref.toUpperCase(),
    header,
    ...(Number(root.attrs.totalsRowCount) > 0 ? { totals: true } : {}),
    columns,
    ...(xmlChild(root, 'tableStyleInfo')?.attrs.name ? { style: xmlChild(root, 'tableStyleInfo')!.attrs.name } : {}),
  };
  const autoFilter = xmlChild(root, 'autoFilter');
  if (header && !autoFilter) table.buttons = false;
  let unread = 0, hadRules = false;
  const lost: string[] = [];
  const fields: NonNullable<SheetTable['fields']> = {};
  for (const element of xmlChildren(autoFilter, 'filterColumn')) {
    hadRules = true;
    const column = treeFilterColumn(element);
    const name = columns[column.colId];
    const { rule, lost: missed } = xlsxColumnRule(column);
    if (rule && name !== undefined) fields[name.toLowerCase()] = { filter: rule };
    if (missed.length || !rule) { unread++; lost.push(...missed); }
  }
  if (Object.keys(fields).length) table.fields = fields;
  return { table, filterArea: hadRules ? { ...area, bottom: area.bottom - (table.totals ? 1 : 0) } : null, unread, lost };
}
/** An autoFilter column read from a parsed part (a table's), as the worksheet reader reads one. */
function treeFilterColumn(element: XmlElement): XlsxFilterColumn {
  const column = newXlsxFilterColumn(Number(element.attrs.colId ?? 0));
  for (const child of element.children) {
    switch (child.local) {
      case 'filters':
        column.list = true;
        column.blank = child.attrs.blank === '1' || child.attrs.blank === 'true';
        for (const item of child.children) {
          if (item.local === 'filter') column.values.push(item.attrs.val ?? '');
          else if (item.local === 'dateGroupItem') column.lost.push('dates chosen by year, month or day');
        }
        break;
      case 'customFilters':
        column.and = child.attrs.and === '1' || child.attrs.and === 'true';
        for (const item of xmlChildren(child, 'customFilter')) column.customs.push({ operator: item.attrs.operator ?? 'equal', val: item.attrs.val ?? '' });
        break;
      case 'top10': column.top = { top: child.attrs.top !== '0' && child.attrs.top !== 'false', percent: child.attrs.percent === '1' || child.attrs.percent === 'true', val: Number(child.attrs.val) }; break;
      case 'dynamicFilter': column.dynamic = child.attrs.type ?? 'unknown'; break;
      case 'colorFilter': case 'iconFilter': column.lost.push('colours and icons'); break;
      default: break;
    }
  }
  return column;
}

/** An ISO 8601 date or date-time (cells of type d) as a 1900-system serial number. */
function isoSerial(text: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?)?/.exec(text.trim());
  if (!match) return null;
  const day = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  let serial = Math.round((day - Date.UTC(1899, 11, 30)) / 86_400_000);
  if (serial < 61) serial -= 1;
  const seconds = (Number(match[4] ?? 0) * 3600) + (Number(match[5] ?? 0) * 60) + Number(match[6] ?? 0);
  return serial + seconds / 86_400;
}
