import { DEFAULT_ROW_POINTS } from '../sheetGeometry';
import { hasCalendarDate } from '../format';
import { sheetLiteral } from '../formula/print';
import { ERROR_CODES, msToSerial, type ErrorCode } from '../formula/values';
import {
  areaText, cellAddress, parseArea, SHEET_DOCUMENT_FORMAT, styleIndex,
  type BorderLine, type CellStyle, type DefinedName, type RuleStyle, type SheetCell, type SheetData, type SheetDocument, type SheetLine, type SheetTable, type StoredScalar,
} from '../sheetDocument';
import type { Area } from '../sheetGeometry';
import { formulaNeeds } from '../workbook';
import { xmlAttrNs, xmlChild, xmlChildren, xmlScan, xmlTree, type XmlElement, type XmlOpen } from '../xml';
import { durationDays, isoDateSerial, lengthPoints, ODF, ODS_MEDIA_TYPE, ODS_TEMPLATE_MEDIA_TYPE, ParagraphText, widthCharacters } from './odf';
import { dataStyleCode } from './odfNumberStyles';
import { fromOpenFormula, parseRangeAddress, translateReference } from './openFormula';
import { odsRules, type OdsFilterNode } from './filterRules';
import { readOdsConditionalFormats, readOdsStyleMaps, type OdsStyleMapEntry } from './formatRuleFiles';
import { odsRule, OdsRuleCells, type OdsRuleText } from './validationRules';
import { Notes, SheetFileError, type PackageSource } from './xlsxRead';

/** Our own reader of OpenDocument spreadsheets (.ods, .ots; OASIS ODF 1.3), F-407 C1b. It turns the package's parts
 * into our Sheet document and reports what it kept, kept to view only, and did not keep. Values, formulas (OpenFormula,
 * translated; array formulas spill here), number formats, fonts, fills, borders, alignment, sizes, hidden rows and
 * columns, merged cells, frozen panes, named ranges and expressions, links, filter areas and named data ranges are
 * kept. A formula this engine cannot compute keeps the result saved in the file. Nothing in the file runs. */

export type OdsReadOptions = { id: string; name?: string; maxCells?: number };

const DEFAULT_MAX_CELLS = 2_000_000;
const ERRORS = new Set<string>(ERROR_CODES);
/** Styled empty cells repeated over more than this many places are formatting of a whole area, not of cells. */
const STYLED_RUN_LIMIT = 5_000;
/** Row settings are kept this far below the last row with content. */
const ROW_SETTINGS_REACH = 1_000;

const textOf = (pkg: PackageSource, name: string) => { const bytes = pkg.read(name); return bytes ? new TextDecoder('utf-8').decode(bytes) : undefined; };
const at = (element: Pick<XmlOpen, 'attrs' | 'scope'>, ns: keyof typeof ODF, local: string) => xmlAttrNs(element, ODF[ns], local);
const whole = (text: string | undefined, fallback: number) => { const value = Number(text); return Number.isInteger(value) && value > 0 ? value : fallback; };

// ---------- styles ----------
type Accumulated = {
  dataStyle?: string;
  font: NonNullable<CellStyle['font']>;
  fill?: string | null;
  border: { top?: BorderLine | null; right?: BorderLine | null; bottom?: BorderLine | null; left?: BorderLine | null };
  align: NonNullable<CellStyle['align']>;
  alignSource?: string;
  horizontal?: string;
  rotation?: number;
  diagonal?: boolean;
};

/** A border ("0.06pt solid #000000") as one of the line kinds our documents keep. */
function borderLine(text: string | undefined): BorderLine | null | undefined {
  if (text === undefined) return undefined;
  const value = text.trim();
  if (!value || /^(none|hidden)$/i.test(value)) return null;
  let width = 0.75, kind = 'solid', color: string | undefined;
  for (const part of value.split(/\s+/)) {
    if (/^#[0-9a-f]{6}$/i.test(part)) color = part.toLowerCase();
    else if (/^(none|hidden|solid|dotted|dashed|double|groove|ridge|inset|outset|fine-dashed|dash-dot|dash-dot-dot)$/i.test(part)) kind = part.toLowerCase();
    else { const points = lengthPoints(part) ?? (part === 'thin' ? 0.75 : part === 'medium' ? 1.75 : part === 'thick' ? 2.5 : null); if (points !== null) width = points; }
  }
  if (kind === 'none' || kind === 'hidden') return null;
  const style = kind === 'double' ? 'double' : kind === 'dotted' ? 'dotted'
    : kind === 'dashed' || kind === 'fine-dashed' ? (width >= 1.25 ? 'mediumDashed' : 'dashed')
    : kind === 'dash-dot' ? (width >= 1.25 ? 'mediumDashDot' : 'dashDot') : kind === 'dash-dot-dot' ? 'dashDotDot'
    : width >= 2.25 ? 'thick' : width >= 1.25 ? 'medium' : 'thin';
  return color && color !== '#000000' ? { style, color } : { style };
}

class OdsStyles {
  private readonly fonts = new Map<string, string>();
  private readonly automatic = new Map<string, XmlElement>();
  private readonly common = new Map<string, XmlElement>();
  private readonly data = new Map<string, XmlElement>();
  private defaultStyle?: XmlElement;
  private readonly codes = new Map<string, string | null>();
  private readonly indexes = new Map<string, number>();
  private readonly cache = new Map<string, number>([['{}', 0]]);
  font?: { name: string; size: number };

  constructor(private readonly doc: SheetDocument, private readonly notes: Notes) {}

  addFontFaces(container: XmlElement | undefined) {
    for (const face of xmlChildren(container, 'font-face', ODF.style)) {
      const name = at(face, 'style', 'name');
      const family = at(face, 'svg', 'font-family');
      if (name) this.fonts.set(name, (family ?? name).replace(/^['"]|['"]$/g, ''));
    }
  }
  /** office:styles (common) or office:automatic-styles of either part. */
  addStyles(container: XmlElement | undefined, kind: 'common' | 'automatic') {
    for (const child of container?.children ?? []) {
      const name = at(child, 'style', 'name');
      if (child.ns === ODF.number && name) { this.data.set(name, child); continue; }
      if (child.ns !== ODF.style) continue;
      if (child.local === 'default-style' && at(child, 'style', 'family') === 'table-cell') { this.defaultStyle = child; continue; }
      if (child.local === 'style' && name) (kind === 'common' ? this.common : this.automatic).set(`${at(child, 'style', 'family')}\u0000${name}`, child);
    }
  }
  /** The workbook's base font: the default cell style and the "Default" style. */
  settleBase() {
    const base = this.accumulate([this.defaultStyle, this.common.get('table-cell\u0000Default')].filter((item): item is XmlElement => !!item));
    if (base.font.name || base.font.size) this.font = { name: base.font.name ?? 'Liberation Sans', size: base.font.size ?? 10 };
    if (this.font) this.doc.font = this.font;
  }
  styleOf(family: string, name: string | undefined): XmlElement | undefined {
    if (!name) return undefined;
    return this.automatic.get(`${family}\u0000${name}`) ?? this.common.get(`${family}\u0000${name}`);
  }
  /** A data style as a format code (cached; null for none). */
  formatCode(name: string | undefined): string | null {
    if (!name) return null;
    let code = this.codes.get(name);
    if (code === undefined) {
      const read = dataStyleCode(name, item => this.data.get(item));
      code = read?.code ?? null;
      if (read?.approximate) this.notes.add('Number formats', 'read-only', 'Some number formats use parts a format code here cannot hold (a quarter, a week number, a colour outside the format palette); they show the nearest form.');
      this.codes.set(name, code);
    }
    return code;
  }
  /** A table-cell style (with its parents) as a place in the document's styles table; 0 for the default. */
  cellStyle(name: string | undefined, extraFormat?: string): number {
    if (!name && !extraFormat) return 0;
    const key = `${name ?? ''}\u0000${extraFormat ?? ''}`;
    const known = this.indexes.get(key);
    if (known !== undefined) return known;
    const chain: XmlElement[] = [];
    let element = this.styleOf('table-cell', name);
    for (let depth = 0; element && depth < 20; depth++) {
      chain.unshift(element);
      const parent = at(element, 'style', 'parent-style-name');
      element = parent && parent !== 'Default' ? this.common.get(`table-cell\u0000${parent}`) : undefined;
    }
    const acc = this.accumulate(chain);
    const style: CellStyle = {};
    const own = this.formatCode(acc.dataStyle);
    const code = own && own !== 'General' ? own : extraFormat;
    if (code && code !== 'General') style.numFmt = code;
    const font = { ...acc.font };
    if (this.font && font.name === this.font.name) delete font.name;
    if (this.font && font.size === this.font.size) delete font.size;
    if (Object.keys(font).length) style.font = font;
    if (acc.fill) style.fill = { color: acc.fill };
    const border: NonNullable<CellStyle['border']> = {};
    for (const side of ['top', 'right', 'bottom', 'left'] as const) { const line = acc.border[side]; if (line) border[side] = line; }
    if (Object.keys(border).length) style.border = border;
    const align = { ...acc.align };
    if (acc.horizontal && acc.alignSource !== 'value-type') {
      const horizontal = { start: 'left', left: 'left', end: 'right', right: 'right', center: 'center', justify: 'justify' }[acc.horizontal];
      if (horizontal) align.horizontal = horizontal;
    }
    if (acc.rotation !== undefined) {
      const angle = ((acc.rotation % 360) + 360) % 360;
      if (angle > 0 && angle <= 90) align.rotation = angle;
      else if (angle >= 270) align.rotation = 90 + (360 - angle);
      else if (angle) this.notes.add('Text rotation', 'not-kept', 'Text turned more than a quarter turn is shown level.');
    }
    if (Object.keys(align).length) style.align = align;
    if (acc.diagonal) this.notes.add('Diagonal borders', 'not-kept', 'Diagonal lines across cells are not kept yet.');
    const index = Object.keys(style).length ? styleIndex(this.doc.styles, style, this.cache) : 0;
    this.indexes.set(key, index);
    return index;
  }
  /** A common/automatic table-cell style as a conditional formatting RuleStyle (without workbook default font). */
  ruleStyle(name: string): RuleStyle | null {
    const start = this.styleOf('table-cell', name);
    if (!start) return null;
    const chain: XmlElement[] = [];
    let element: XmlElement | undefined = start;
    for (let depth = 0; element && depth < 20; depth++) {
      chain.unshift(element);
      const parent = at(element, 'style', 'parent-style-name');
      element = parent && parent !== 'Default' ? this.common.get(`table-cell\u0000${parent}`) : undefined;
    }
    const acc = this.accumulate(chain);
    const out: RuleStyle = {};
    if (acc.fill) out.fill = acc.fill;
    if (acc.font.bold) out.bold = true;
    if (acc.font.italic) out.italic = true;
    if (acc.font.underline) out.underline = true;
    if (acc.font.strike) out.strike = true;
    if (acc.font.color) out.color = acc.font.color;
    const borderSide = (['top', 'right', 'bottom', 'left'] as const).map(side => acc.border[side]).find((line): line is BorderLine => !!line);
    if (borderSide) out.border = borderSide.color ?? '#000000';
    const code = this.formatCode(acc.dataStyle);
    if (code && code !== 'General') out.numFmt = code;
    return out;
  }
  /** Standard ODF 1.3 `<style:map>` entries on a cell style (or its parents). */
  styleMaps(name: string | undefined): OdsStyleMapEntry[] {
    if (!name || name === 'Default') return [];
    const chain: XmlElement[] = [];
    let element = this.styleOf('table-cell', name);
    for (let depth = 0; element && depth < 20; depth++) {
      chain.unshift(element);
      const parent = at(element, 'style', 'parent-style-name');
      element = parent && parent !== 'Default' ? this.common.get(`table-cell\u0000${parent}`) : undefined;
    }
    const maps: OdsStyleMapEntry[] = [];
    for (const style of chain) {
      for (const map of xmlChildren(style, 'map', ODF.style)) {
        const condition = at(map, 'style', 'condition');
        const applyStyleName = at(map, 'style', 'apply-style-name');
        const baseCellAddress = at(map, 'style', 'base-cell-address');
        if (condition && applyStyleName) maps.push({ condition, applyStyleName, ...(baseCellAddress ? { baseCellAddress } : {}) });
      }
    }
    return maps;
  }
  private accumulate(chain: XmlElement[]): Accumulated {
    const acc: Accumulated = { font: {}, border: {}, align: {} };
    for (const style of chain) {
      acc.dataStyle = at(style, 'style', 'data-style-name') ?? acc.dataStyle;
      const cell = xmlChild(style, 'table-cell-properties', ODF.style);
      if (cell) {
        const background = at(cell, 'fo', 'background-color');
        if (background) acc.fill = /^#[0-9a-f]{6}$/i.test(background) ? background.toLowerCase() : null;
        const all = borderLine(at(cell, 'fo', 'border'));
        if (all !== undefined) acc.border = { top: all, right: all, bottom: all, left: all };
        for (const side of ['top', 'right', 'bottom', 'left'] as const) { const line = borderLine(at(cell, 'fo', `border-${side}`)); if (line !== undefined) acc.border[side] = line; }
        for (const diagonal of ['diagonal-bl-tr', 'diagonal-tl-br']) { const line = at(cell, 'style', diagonal); if (line && borderLine(line)) acc.diagonal = true; }
        const wrap = at(cell, 'fo', 'wrap-option');
        if (wrap === 'wrap') acc.align.wrap = true; else if (wrap === 'no-wrap') delete acc.align.wrap;
        const vertical = at(cell, 'style', 'vertical-align');
        if (vertical === 'top' || vertical === 'bottom') acc.align.vertical = vertical;
        else if (vertical === 'middle') acc.align.vertical = 'center';
        else if (vertical === 'automatic') delete acc.align.vertical;
        const rotation = at(cell, 'style', 'rotation-angle');
        if (rotation !== undefined && Number.isFinite(parseFloat(rotation))) acc.rotation = parseFloat(rotation);
        if (at(cell, 'style', 'shrink-to-fit') === 'true') acc.align.shrink = true;
        acc.alignSource = at(cell, 'style', 'text-align-source') ?? acc.alignSource;
      }
      const paragraph = xmlChild(style, 'paragraph-properties', ODF.style);
      if (paragraph) {
        acc.horizontal = at(paragraph, 'fo', 'text-align') ?? acc.horizontal;
        const margin = lengthPoints(at(paragraph, 'fo', 'margin-left'));
        if (margin !== null) { const indent = Math.round(margin / 10); if (indent > 0) acc.align.indent = indent; else delete acc.align.indent; }
      }
      const text = xmlChild(style, 'text-properties', ODF.style);
      if (text) {
        const fontName = at(text, 'style', 'font-name');
        const family = fontName ? this.fonts.get(fontName) ?? fontName : at(text, 'fo', 'font-family')?.replace(/^['"]|['"]$/g, '');
        if (family) acc.font.name = family;
        const size = lengthPoints(at(text, 'fo', 'font-size'));
        if (size !== null && size > 0) acc.font.size = Math.round(size * 100) / 100;
        const weight = at(text, 'fo', 'font-weight');
        if (weight !== undefined) { if (weight === 'bold' || Number(weight) >= 600) acc.font.bold = true; else delete acc.font.bold; }
        const posture = at(text, 'fo', 'font-style');
        if (posture !== undefined) { if (posture === 'italic' || posture === 'oblique') acc.font.italic = true; else delete acc.font.italic; }
        const underline = at(text, 'style', 'text-underline-style');
        if (underline !== undefined) { if (underline === 'none') delete acc.font.underline; else acc.font.underline = at(text, 'style', 'text-underline-type') === 'double' ? 'double' : 'single'; }
        const strike = at(text, 'style', 'text-line-through-style');
        if (strike !== undefined) { if (strike === 'none') delete acc.font.strike; else acc.font.strike = true; }
        const color = at(text, 'fo', 'color');
        if (color && /^#[0-9a-f]{6}$/i.test(color)) acc.font.color = color.toLowerCase();
      }
    }
    return acc;
  }
  /** A column style's width in characters, a row style's height in points (when set by hand). */
  columnWidth(name: string | undefined): number | undefined {
    const properties = xmlChild(this.styleOf('table-column', name), 'table-column-properties', ODF.style);
    const points = properties ? lengthPoints(at(properties, 'style', 'column-width')) : null;
    return points === null ? undefined : widthCharacters(points);
  }
  /** A row's height: set by hand, or fitted to its text (optimal) when that is taller than the default row. */
  rowHeight(name: string | undefined): { size: number; fit?: true } | undefined {
    const properties = xmlChild(this.styleOf('table-row', name), 'table-row-properties', ODF.style);
    if (!properties) return undefined;
    const points = lengthPoints(at(properties, 'style', 'row-height'));
    if (points === null) return undefined;
    const size = Math.round(points * 100) / 100;
    if (at(properties, 'style', 'use-optimal-row-height') !== 'true') return { size };
    return size > DEFAULT_ROW_POINTS + 0.01 && size <= 409 ? { size, fit: true } : undefined;
  }
  tableProperties(name: string | undefined) {
    const properties = xmlChild(this.styleOf('table', name), 'table-properties', ODF.style);
    if (!properties) return {};
    const color = at(properties, 'tableooo', 'tab-color') ?? at(properties, 'table', 'tab-color') ?? at(properties, 'loext', 'tab-color');
    return {
      hidden: at(properties, 'table', 'display') === 'false',
      tabColor: color && /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : undefined,
      rightToLeft: (at(properties, 'style', 'writing-mode') ?? '').startsWith('rl'),
    };
  }
}

/** Builds small trees (the styles in content.xml) while the rest of the part is read in one pass. */
class Subtree {
  private stack: XmlElement[] = [];
  get active() { return this.stack.length > 0; }
  open(element: XmlOpen) {
    const node: XmlElement = { name: element.name, local: element.local, ns: element.ns, attrs: element.attrs, scope: element.scope, children: [], text: '' };
    if (this.stack.length) this.stack[this.stack.length - 1].children.push(node);
    this.stack.push(node);
  }
  close(): XmlElement | null { const node = this.stack.pop()!; return this.stack.length ? null : node; }
  text(value: string) { if (this.stack.length) this.stack[this.stack.length - 1].text += value; }
}

// ---------- cells ----------
type PendingCell = {
  open: XmlOpen;
  covered: boolean;
  repeat: number;
  paragraphs: string[];
  paragraph: ParagraphText | null;
  link?: string;
  /** Inside a drawing: its text is not the cell's. */
  skipAt: number;
  depth: number;
  rich: boolean;
  /** The cell's note (office:annotation): its paragraphs and who wrote it; open while the reader is inside it. */
  note?: { depth: number; open: boolean; paragraphs: string[]; paragraph: ParagraphText | null; creator: string; inCreator: boolean };
};
type ColumnRun = { start: number; count: number; width?: number; hidden: boolean; style: number; defaultStyleName?: string };
type RowRun = { start: number; count: number; line: SheetLine };
type PendingArray = { sheet: SheetData; anchor: string; area: { top: number; left: number; bottom: number; right: number }; values: Map<string, StoredScalar> };
type FormulaCell = { sheet: SheetData; address: string; cell: SheetCell; array?: PendingArray };

/** Reads an .ods package into our Sheet document with its fidelity table. */
export function readOds(pkg: PackageSource, options: OdsReadOptions): SheetDocument {
  const mimetype = textOf(pkg, 'mimetype')?.trim();
  if (mimetype && mimetype !== ODS_MEDIA_TYPE && mimetype !== ODS_TEMPLATE_MEDIA_TYPE) {
    const kind = /text/.test(mimetype) ? 'a text document' : /presentation/.test(mimetype) ? 'a presentation' : /graphics|drawing/.test(mimetype) ? 'a drawing' : 'not a spreadsheet';
    throw new SheetFileError(`This OpenDocument file is ${kind}, not a spreadsheet.`);
  }
  if (/encryption-data/.test(textOf(pkg, 'META-INF/manifest.xml') ?? '')) throw new SheetFileError('This file is locked with a password. Open it in the app that made it, remove the password, and open it here again.');
  const content = textOf(pkg, 'content.xml');
  if (!content) throw new SheetFileError('This file has no content part: it is not an OpenDocument spreadsheet.');
  const notes = new Notes();
  const doc: SheetDocument = { format: SHEET_DOCUMENT_FORMAT, id: options.id, title: '', sheets: [], names: [], styles: [{}] };
  const styles = new OdsStyles(doc, notes);
  const stylesText = textOf(pkg, 'styles.xml');
  if (stylesText) {
    const root = xmlTree(stylesText);
    styles.addFontFaces(xmlChild(root, 'font-face-decls', ODF.office));
    styles.addStyles(xmlChild(root, 'styles', ODF.office), 'common');
    styles.addStyles(xmlChild(root, 'automatic-styles', ODF.office), 'automatic');
  }
  styles.settleBase();
  const maxCells = options.maxCells ?? DEFAULT_MAX_CELLS;
  let cellCount = 0;
  const counts = { comments: 0, drawings: 0, validations: 0, rules: 0, conditional: 0, outlined: 0, rich: 0, unknownErrors: 0, unreadable: 0, arrays: 0, printRanges: 0, protectedSheets: 0, filterCriteria: 0, pivots: 0, styledAreas: 0, farRows: 0, linkedSheets: 0, rightToLeft: 0 };
  const formulaCells: FormulaCell[] = [];
  const arrays: PendingArray[] = [];
  const names: DefinedName[] = [];
  const databaseRanges: Array<{ name: string; target: string; buttons: boolean; header: boolean; filter?: OdsFilterNode }> = [];
  // The filter of the data range being read: its groups and conditions, innermost last.
  let filterStack: OdsFilterNode[] = [];
  const calculation: Record<string, string> = {};
  let nullDate: string | undefined;
  let nullDateMs: number | null = null;

  const subtree = new Subtree();
  // The sheet being read and its position.
  let sheet: SheetData | null = null;
  let tableDepth = 0;
  let row = 0, column = 0, rowRepeat = 1;
  let rowOpen: XmlOpen | null = null;
  let columnRuns: ColumnRun[] = [], rowRuns: RowRun[] = [];
  let merges: string[] = [];
  let active: PendingArray[] = [];
  let links: Array<{ address: string; link: string }> = [];
  let lastContentRow = -1;
  let cell: PendingCell | null = null;
  let databaseRange: (typeof databaseRanges)[number] | null = null;
  const filterLost = new Set<string>();
  // Cell rules: the content validation being read (with the paragraph of its message), each rule by name, and the
  // cells that name each one.
  let ruleText: OdsRuleText | null = null;
  let ruleParagraph: { block: { paragraphs: string[] }; paragraph: ParagraphText | null } | null = null;
  const ruleTexts = new Map<string, OdsRuleText>();
  const ruleCells = new OdsRuleCells();
  // Conditional formatting: LibreOffice calcext blocks per sheet, plus ODF 1.3 style:map fallback per cell.
  const sheetConditionalFormats = new Map<string, XmlElement[]>();
  const mapCells = new OdsRuleCells();
  const mapDefs = new Map<string, OdsStyleMapEntry>();
  const formatRuleChanged = new Set<string>();
  const formatRuleLeft = new Set<string>();

  const columnDefault = (index: number) => columnRuns.find(run => index >= run.start && index < run.start + run.count)?.defaultStyleName;

  const startSheet = (element: XmlOpen) => {
    const name = at(element, 'table', 'name') ?? `Sheet${doc.sheets.length + 1}`;
    sheet = { id: `s${doc.sheets.length + 1}`, name, cells: {} };
    const properties = styles.tableProperties(at(element, 'table', 'style-name'));
    if (properties.hidden) sheet.state = 'hidden';
    if (properties.tabColor) sheet.tabColor = properties.tabColor;
    if (properties.rightToLeft) counts.rightToLeft++;
    if (at(element, 'table', 'protected') === 'true') counts.protectedSheets++;
    if (at(element, 'table', 'print-ranges')) counts.printRanges++;
    row = 0; column = 0; columnRuns = []; rowRuns = []; merges = []; active = []; links = []; lastContentRow = -1;
  };

  const finishSheet = () => {
    if (!sheet) return;
    const current = sheet;
    // Columns: the most common width is the sheet's default; others are kept per column.
    const widths = new Map<number, number>();
    for (const run of columnRuns) if (run.width !== undefined) widths.set(run.width, (widths.get(run.width) ?? 0) + run.count);
    const common = [...widths.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (common !== undefined) current.defaultColumnWidth = common;
    const columns: Record<string, SheetLine> = {};
    for (const run of columnRuns) {
      const line: SheetLine = {};
      if (run.width !== undefined && run.width !== common) line.size = run.width;
      if (run.hidden) line.hidden = true;
      if (run.style) line.style = run.style;
      if (!Object.keys(line).length) continue;
      for (let index = run.start; index < Math.min(run.start + run.count, 16_384); index++) columns[String(index)] = line;
    }
    if (Object.keys(columns).length) current.columns = columns;
    // Rows: settings are kept up to a little past the last row with content.
    const reach = Math.max(lastContentRow, 0) + ROW_SETTINGS_REACH;
    const rows: Record<string, SheetLine> = {};
    for (const run of rowRuns) {
      if (!Object.keys(run.line).length) continue;
      const end = Math.min(run.start + run.count, reach, 1_048_576);
      if (run.start + run.count > end) counts.farRows++;
      for (let index = run.start; index < end; index++) rows[String(index)] = run.line;
    }
    if (Object.keys(rows).length) current.rows = rows;
    if (merges.length) current.merges = merges;
    for (const { address, link } of links) (current.cells[address] ??= {}).link = link;
    doc.sheets.push(current);
    sheet = null;
  };

  const store = (target: SheetData, r: number, c: number, item: SheetCell) => {
    cellCount++;
    if (cellCount > maxCells) throw new SheetFileError(`This file has more than ${maxCells.toLocaleString('en-US')} cells, more than one document here holds.`);
    target.cells[cellAddress(r, c)] = item;
    if (item.v !== undefined || item.f !== undefined) lastContentRow = Math.max(lastContentRow, r);
  };

  /** A cell's value as stored, from its value type and attributes. */
  const cellValue = (pending: PendingCell): StoredScalar | undefined => {
    const element = pending.open;
    const text = () => pending.paragraphs.join('\n');
    if (at(element, 'calcext', 'value-type') === 'error') {
      const code = (at(element, 'office', 'string-value') || pending.paragraphs[0] || '').trim();
      if (ERRORS.has(code)) return { e: code as ErrorCode };
      counts.unknownErrors++;
      return { e: '#VALUE!' };
    }
    const type = at(element, 'office', 'value-type');
    switch (type) {
      case 'float': case 'percentage': case 'currency': {
        const number = Number(at(element, 'office', 'value'));
        return Number.isFinite(number) ? number : pending.paragraphs.length ? text() : undefined;
      }
      case 'date': { const serial = isoDateSerial(at(element, 'office', 'date-value') ?? ''); return serial ?? (pending.paragraphs.length ? text() : undefined); }
      case 'time': { const days = durationDays(at(element, 'office', 'time-value') ?? ''); return days ?? (pending.paragraphs.length ? text() : undefined); }
      case 'boolean': { const value = (at(element, 'office', 'boolean-value') ?? '').toLowerCase(); return value === 'true' || value === '1'; }
      case 'string': return at(element, 'office', 'string-value') ?? text();
      default: return pending.paragraphs.length && text() !== '' ? text() : undefined;
    }
  };

  const finishCell = (pending: PendingCell) => {
    const target = sheet!;
    const element = pending.open;
    const repeat = pending.repeat;
    const value = cellValue(pending);
    const type = at(element, 'office', 'value-type');
    // A cell without its own style uses its row's, then its column's default style.
    const styleName = at(element, 'table', 'style-name') ?? (rowOpen ? at(rowOpen, 'table', 'default-cell-style-name') : undefined) ?? columnDefault(column);
    const cellMaps = styles.styleMaps(styleName);
    if (cellMaps.length) {
      for (const map of cellMaps) {
        const key = `${map.condition}\u0000${map.applyStyleName}\u0000${map.baseCellAddress ?? ''}`;
        if (!mapDefs.has(key)) mapDefs.set(key, map);
        mapCells.add(target.id, key, row, column, rowRepeat, repeat);
      }
    }
    const defaultFormat = typeof value === 'number' && type === 'date' ? (value % 1 ? 'yyyy-mm-dd hh:mm:ss' : 'yyyy-mm-dd') : typeof value === 'number' && type === 'time' ? '[h]:mm:ss' : undefined;
    const s = styles.cellStyle(styleName === 'Default' ? undefined : styleName, defaultFormat);
    let stored = value;
    // A number shown as a date counts days from the file's own null date (when it is not the usual 30 December 1899).
    if (typeof stored === 'number' && type === 'float' && nullDateMs !== null && s && doc.styles[s].numFmt && hasCalendarDate(doc.styles[s].numFmt!)) stored = msToSerial(nullDateMs + stored * 86_400_000);
    const out: SheetCell = {};
    if (s) out.s = s;
    const formulaText = at(element, 'table', 'formula');
    let matrix: { rows: number; columns: number } | null = null;
    if (formulaText && !pending.covered) {
      const prefix = /^\s*([A-Za-z][\w.-]*):=/.exec(formulaText)?.[1];
      const ns = prefix ? element.scope.get(prefix) : undefined;
      const known = !prefix || ns === ODF.of || ns === ODF.oooc || ns === ODF.msoxl || ['of', 'oooc', 'msoxl'].includes(prefix);
      const translated = known ? fromOpenFormula(ns === ODF.msoxl ? `msoxl:=${formulaText.slice(formulaText.indexOf(':=') + 2)}` : formulaText) : null;
      if (translated === null || !translated.trim()) { counts.unreadable++; out.f = formulaText.trim(); }
      else out.f = translated.trim();
      const columns = whole(at(element, 'table', 'number-matrix-columns-spanned'), 0), rows = whole(at(element, 'table', 'number-matrix-rows-spanned'), 0);
      if (columns && rows) { matrix = { rows, columns }; counts.arrays++; }
      else out.legacy = true;
    }
    if (stored !== undefined) out.v = stored;
    if (pending.link) {
      const internal = /^#(.+)$/.exec(pending.link);
      const range = internal ? parseRangeAddress(internal[1].replace(/!/, '.')) : null;
      out.link = internal && range ? `#${range.sheet !== null ? `${sheetLiteral(range.sheet)}!` : ''}${range.start}${range.end ? `:${range.end}` : ''}` : pending.link;
    }
    const noteText = pending.note?.paragraphs.join('\n').replace(/\s+$/, '') ?? '';
    if (noteText.trim()) {
      const author = pending.note!.creator.trim();
      out.note = { text: noteText, ...(author ? { author } : {}) };
      counts.comments += repeat * rowRepeat;
    }
    const spanColumns = whole(at(element, 'table', 'number-columns-spanned'), 1), spanRows = whole(at(element, 'table', 'number-rows-spanned'), 1);
    const hasContent = out.v !== undefined || out.f !== undefined || out.link !== undefined || out.note !== undefined;
    if (!hasContent && !out.s) {
      // An empty merged area is only its size.
      if ((spanColumns > 1 || spanRows > 1) && repeat * rowRepeat === 1) merges.push(areaText({ top: row, left: column, bottom: row + spanRows - 1, right: column + spanColumns - 1 }));
      return;
    }
    // Styled empty cells over a large area are the formatting of that area: kept only when the area is small.
    if (!hasContent && repeat * rowRepeat > STYLED_RUN_LIMIT) { counts.styledAreas++; return; }
    for (let k = 0; k < rowRepeat; k++) {
      for (let j = 0; j < repeat; j++) {
        const r = row + k, c = column + j;
        const address = cellAddress(r, c);
        // A value inside an array formula's area belongs to that formula's result.
        const owner = !formulaText ? active.find(item => item.sheet === target && r >= item.area.top && r <= item.area.bottom && c >= item.area.left && c <= item.area.right && item.anchor !== address) : undefined;
        const item: SheetCell = { ...out };
        if (owner) { if (item.v !== undefined) owner.values.set(address, item.v); delete item.v; if (item.s === undefined) continue; }
        if (spanColumns > 1 || spanRows > 1) merges.push(areaText({ top: r, left: c, bottom: r + spanRows - 1, right: c + spanColumns - 1 }));
        if (item.link) { links.push({ address, link: item.link }); delete item.link; if (item.v === undefined && item.f === undefined && item.s === undefined && item.note === undefined) continue; }
        store(target, r, c, item);
        if (item.f !== undefined) {
          let array: PendingArray | undefined;
          if (matrix) {
            array = { sheet: target, anchor: address, area: { top: r, left: c, bottom: r + matrix.rows - 1, right: c + matrix.columns - 1 }, values: new Map([[address, item.v ?? null]]) };
            arrays.push(array);
            if (matrix.rows > 1 || matrix.columns > 1) active.push(array);
          }
          formulaCells.push({ sheet: target, address, cell: item, array });
        }
      }
    }
    if (pending.rich) counts.rich++;
  };

  xmlScan(content, {
    open(element) {
      if (subtree.active) { subtree.open(element); return; }
      const { local, ns } = element;
      if (ns === ODF.office && (local === 'automatic-styles' || local === 'font-face-decls') && !sheet) { subtree.open(element); return; }
      if (cell) {
        cell.depth++;
        if (cell.skipAt >= 0) return;
        const note = cell.note;
        if (note?.open) {
          if (ns === ODF.dc && local === 'creator') note.inCreator = true;
          else if (ns === ODF.text && (local === 'p' || local === 'h')) note.paragraph = new ParagraphText();
          else if (ns === ODF.text && local === 's') note.paragraph?.exact(' '.repeat(whole(at(element, 'text', 'c'), 1)));
          else if (ns === ODF.text && local === 'tab') note.paragraph?.exact('\t');
          else if (ns === ODF.text && local === 'line-break') note.paragraph?.exact('\n');
          return;
        }
        if (ns === ODF.office && local === 'annotation') { cell.note = { depth: cell.depth, open: true, paragraphs: [], paragraph: null, creator: '', inCreator: false }; return; }
        if (ns === 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0' || (ns === ODF.table && local === 'table')) {
          if (local !== 'table') counts.drawings++;
          cell.skipAt = cell.depth;
          return;
        }
        if (ns !== ODF.text) return;
        if (local === 'p' || local === 'h') cell.paragraph = new ParagraphText();
        else if (local === 'a') { const href = at(element, 'xlink', 'href'); if (href) cell.link = href; }
        else if (local === 's') cell.paragraph?.exact(' '.repeat(whole(at(element, 'text', 'c'), 1)));
        else if (local === 'tab') cell.paragraph?.exact('\t');
        else if (local === 'line-break') cell.paragraph?.exact('\n');
        else if (local === 'span' && at(element, 'text', 'style-name')) cell.rich = true;
        return;
      }
      if (ruleText) {
        if (ns === ODF.table && (local === 'help-message' || local === 'error-message')) {
          const block = { title: at(element, 'table', 'title'), display: at(element, 'table', 'display'), paragraphs: [] as string[] };
          if (local === 'help-message') ruleText.help = block; else ruleText.error = { ...block, type: at(element, 'table', 'message-type') };
          ruleParagraph = { block: local === 'help-message' ? ruleText.help! : ruleText.error!, paragraph: null };
        } else if (ruleParagraph && ns === ODF.text) {
          if (local === 'p' || local === 'h') ruleParagraph.paragraph = new ParagraphText();
          else if (local === 's') ruleParagraph.paragraph?.exact(' '.repeat(whole(at(element, 'text', 'c'), 1)));
          else if (local === 'tab') ruleParagraph.paragraph?.exact('\t');
          else if (local === 'line-break') ruleParagraph.paragraph?.exact('\n');
        }
        return;
      }
      if (databaseRange && ns === ODF.table && (local === 'filter' || filterStack.length)) {
        const parent = filterStack[filterStack.length - 1];
        if (local === 'filter') { filterStack = [{ kind: 'and', children: [] }]; return; }
        if (local === 'filter-and' || local === 'filter-or') {
          const node: OdsFilterNode = { kind: local === 'filter-and' ? 'and' : 'or', children: [] };
          if (parent && parent.kind !== 'condition') parent.children.push(node);
          filterStack.push(node);
        } else if (local === 'filter-condition') {
          const node: OdsFilterNode = { kind: 'condition', field: Number(at(element, 'table', 'field-number') ?? 0), value: at(element, 'table', 'value') ?? '', operator: at(element, 'table', 'operator') ?? '=', number: at(element, 'table', 'data-type') === 'number', items: [] };
          if (parent && parent.kind !== 'condition') parent.children.push(node);
          filterStack.push(node);
        } else {
          if (local === 'filter-set-item' && parent?.kind === 'condition') parent.items.push(at(element, 'table', 'value') ?? '');
          filterStack.push(parent);
        }
        return;
      }
      if (ns !== ODF.table && !(ns === ODF.calcext && local === 'conditional-formats')) return;
      switch (local) {
        case 'conditional-formats':
          if (tableDepth === 1 && sheet) subtree.open(element);
          break;
        case 'content-validation':
          ruleText = { name: at(element, 'table', 'name') ?? '', condition: at(element, 'table', 'condition') ?? '', base: at(element, 'table', 'base-cell-address'), allowEmpty: at(element, 'table', 'allow-empty-cell'), displayList: at(element, 'table', 'display-list') };
          break;
        case 'calculation-settings': for (const [name, value] of Object.entries(element.attrs)) calculation[name.replace(/^[^:]*:/, '')] = value; break;
        case 'null-date': {
          nullDate = at(element, 'table', 'date-value');
          const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(nullDate ?? '');
          const ms = match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : NaN;
          nullDateMs = Number.isFinite(ms) && ms !== Date.UTC(1899, 11, 30) ? ms : null;
          break;
        }
        case 'iteration': if (at(element, 'table', 'status') === 'enable') notes.add('Iterative calculation', 'not-kept', 'Circular formulas are not computed in rounds here; they show an error.'); break;
        case 'table': tableDepth++; if (tableDepth === 1) startSheet(element); break;
        case 'table-source': counts.linkedSheets++; break;
        case 'table-column': {
          if (!sheet) break;
          const start = columnRuns.reduce((sum, run) => Math.max(sum, run.start + run.count), 0);
          const count = Math.min(whole(at(element, 'table', 'number-columns-repeated'), 1), Math.max(0, 16_384 - start));
          const defaultStyleName = at(element, 'table', 'default-cell-style-name');
          columnRuns.push({ start, count, width: styles.columnWidth(at(element, 'table', 'style-name')), hidden: (at(element, 'table', 'visibility') ?? 'visible') !== 'visible', style: defaultStyleName && defaultStyleName !== 'Default' ? styles.cellStyle(defaultStyleName) : 0, ...(defaultStyleName ? { defaultStyleName } : {}) });
          break;
        }
        case 'table-row-group': case 'table-column-group': counts.outlined++; break;
        case 'table-row': {
          if (!sheet) break;
          rowOpen = element;
          rowRepeat = Math.min(whole(at(element, 'table', 'number-rows-repeated'), 1), Math.max(1, 1_048_576 - row));
          column = 0;
          break;
        }
        case 'table-cell': case 'covered-table-cell': {
          if (!sheet || !rowOpen) break;
          cell = { open: element, covered: local === 'covered-table-cell', repeat: Math.min(whole(at(element, 'table', 'number-columns-repeated'), 1), Math.max(1, 16_384 - column)), paragraphs: [], paragraph: null, skipAt: -1, depth: 0, rich: false };
          const ruleName = at(element, 'table', 'content-validation-name');
          if (ruleName) ruleCells.add((sheet as SheetData).id, ruleName, row, column, rowRepeat, cell.repeat);
          break;
        }
        case 'named-range': case 'named-expression': {
          const name = at(element, 'table', 'name');
          if (!name) break;
          const scope = tableDepth === 1 && sheet ? (sheet as SheetData).name : undefined;
          let formula: string | null = null;
          if (local === 'named-range') {
            const parts = (at(element, 'table', 'cell-range-address') ?? '').trim().split(/\s+/).filter(Boolean).map(translateReference);
            formula = parts.length && parts.every(part => part !== null) ? (parts.length > 1 ? parts.join(',') : parts[0]) : null;
            if (/print-range/.test(at(element, 'table', 'range-usable-as') ?? '')) counts.printRanges++;
          } else formula = fromOpenFormula(at(element, 'table', 'expression') ?? '');
          if (formula) names.push({ name, formula, ...(scope ? { sheet: scope } : {}) });
          else notes.add('Names not read', 'not-kept', 'Names whose ranges span sheets or other files are not kept yet.');
          break;
        }
        case 'database-range': {
          databaseRange = { name: at(element, 'table', 'name') ?? '', target: at(element, 'table', 'target-range-address') ?? '', buttons: at(element, 'table', 'display-filter-buttons') === 'true', header: at(element, 'table', 'contains-header') !== 'false' };
          databaseRanges.push(databaseRange);
          break;
        }
        case 'data-pilot-table': counts.pivots++; break;
        case 'shapes': counts.drawings++; break;
        default: break;
      }
    },
    close(local, ns) {
      if (subtree.active) {
        const done = subtree.close();
        if (done) {
          if (done.local === 'font-face-decls') styles.addFontFaces(done);
          else if (done.ns === ODF.calcext && done.local === 'conditional-formats' && sheet) {
            const list = sheetConditionalFormats.get(sheet.id) ?? [];
            list.push(done);
            sheetConditionalFormats.set(sheet.id, list);
          } else styles.addStyles(done, 'automatic');
        }
        return;
      }
      if (cell) {
        if (ns === ODF.table && (local === 'table-cell' || local === 'covered-table-cell') && cell.depth === 0) {
          const pending = cell;
          cell = null;
          finishCell(pending);
          column += pending.repeat;
          return;
        }
        if (cell.skipAt >= 0) { if (cell.depth === cell.skipAt) cell.skipAt = -1; cell.depth--; return; }
        const note = cell.note;
        if (note?.open) {
          if (cell.depth === note.depth) note.open = false;
          else if (ns === ODF.dc && local === 'creator') note.inCreator = false;
          else if (ns === ODF.text && (local === 'p' || local === 'h') && note.paragraph) { note.paragraphs.push(note.paragraph.text); note.paragraph = null; }
          cell.depth--;
          return;
        }
        if (ns === ODF.text && (local === 'p' || local === 'h') && cell.paragraph) { cell.paragraphs.push(cell.paragraph.text); cell.paragraph = null; }
        cell.depth--;
        return;
      }
      if (ruleText) {
        if (ns === ODF.text && (local === 'p' || local === 'h') && ruleParagraph?.paragraph) { ruleParagraph.block.paragraphs.push(ruleParagraph.paragraph.text); ruleParagraph.paragraph = null; }
        else if (ns === ODF.table && (local === 'help-message' || local === 'error-message')) ruleParagraph = null;
        else if (ns === ODF.table && local === 'content-validation') { if (ruleText.name) ruleTexts.set(ruleText.name, ruleText); ruleText = null; ruleParagraph = null; }
        return;
      }
      if (ns !== ODF.table) return;
      if (filterStack.length) {
        if (local === 'filter') {
          const root = filterStack[0];
          if (databaseRange && root.kind === 'and' && root.children.length) databaseRange.filter = root.children.length === 1 ? root.children[0] : root;
          filterStack = [];
        } else filterStack.pop();
        return;
      }
      if (local === 'table-row' && sheet && rowOpen) {
        const line: SheetLine = {};
        const height = styles.rowHeight(at(rowOpen, 'table', 'style-name'));
        if (height) { line.size = height.size; if (height.fit) line.fit = true; }
        // Rows the file's filter hid are filtered; rows hidden by hand (collapse) stay hidden.
        const visibility = at(rowOpen, 'table', 'visibility') ?? 'visible';
        if (visibility === 'filter') line.filtered = true; else if (visibility !== 'visible') line.hidden = true;
        const defaultStyle = at(rowOpen, 'table', 'default-cell-style-name');
        if (defaultStyle && defaultStyle !== 'Default') { const index = styles.cellStyle(defaultStyle); if (index) line.style = index; }
        rowRuns.push({ start: row, count: rowRepeat, line });
        row += rowRepeat;
        rowRepeat = 1;
        rowOpen = null;
      } else if (local === 'table') {
        tableDepth--;
        if (tableDepth === 0) finishSheet();
      } else if (local === 'database-range') databaseRange = null;
    },
    text(value) {
      if (subtree.active) { subtree.text(value); return; }
      if (ruleParagraph?.paragraph) { ruleParagraph.paragraph.markup(value); return; }
      if (cell?.note?.open && cell.skipAt < 0) {
        if (cell.note.inCreator) cell.note.creator += value; else cell.note.paragraph?.markup(value);
        return;
      }
      if (cell && cell.skipAt < 0 && cell.paragraph) cell.paragraph.markup(value);
    },
  });
  if (!doc.sheets.length) throw new SheetFileError('This file has no sheets to open.');

  // Names first: a formula calling a name that holds a LAMBDA is not calling a missing function.
  const nameSet = new Set(names.map(item => item.name.toUpperCase()));
  doc.names = names;
  const missing = new Set<string>();
  let keptCount = 0;
  for (const item of formulaCells) {
    const needs = formulaNeeds(item.cell.f!);
    const lacking = needs.missing.filter(fn => !nameSet.has(fn));
    lacking.forEach(fn => missing.add(fn));
    if (needs.readable && !lacking.length) continue;
    keptCount++;
    if (item.array) {
      const kept: StoredScalar[][] = [];
      for (let r = item.array.area.top; r <= item.array.area.bottom; r++) {
        const line: StoredScalar[] = [];
        for (let c = item.array.area.left; c <= item.array.area.right; c++) line.push(item.array.values.get(cellAddress(r, c)) ?? null);
        kept.push(line);
      }
      item.cell.kept = kept.length === 1 && kept[0].length === 1 ? kept[0][0] : kept;
    } else if (item.cell.v !== undefined) item.cell.kept = item.cell.v;
  }

  // Filter areas and named data ranges.
  for (const range of databaseRanges) {
    const area = parseRangeAddress(range.target);
    const target = area ? doc.sheets.find(item => item.name === area.sheet) ?? (area.sheet === null ? doc.sheets[0] : undefined) : undefined;
    if (!area || !target) continue;
    const ref = `${area.start.replace(/\$/g, '')}${area.end ? `:${area.end.replace(/\$/g, '')}` : ''}`;
    if (/^__Anonymous_Sheet_DB__\d+$/.test(range.name) || !range.name) {
      if (!range.buttons) continue;
      target.filter = ref;
      const start = /^([A-Z]+)/.exec(ref);
      if (range.filter && start) {
        const { rules, lost } = odsRules(range.filter, columnNumber(start[1]));
        if (Object.keys(rules).length) target.filterRules = rules;
        if (lost.length) { counts.filterCriteria += lost.length; for (const item of lost) filterLost.add(item); }
      }
      continue;
    }
    const bounds = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(ref);
    if (!bounds) continue;
    const top = Number(bounds[2]) - 1;
    const left = columnNumber(bounds[1]), right = columnNumber(bounds[3] ?? bounds[1]);
    const columns: string[] = [];
    for (let c = left; c <= right; c++) {
      const header = range.header ? target.cells[cellAddress(top, c)]?.v : undefined;
      columns.push(header !== undefined && header !== null && typeof header !== 'object' ? String(header) : `Column${c - left + 1}`);
    }
    const table: SheetTable = { name: range.name, ref, header: range.header, columns };
    if (range.header && !range.buttons) table.buttons = false;
    // The range's own filter: its rules by column name (the rows it hid are read as filtered).
    if (range.header && range.buttons && range.filter) {
      const { rules, lost } = odsRules(range.filter, left);
      const fields: NonNullable<SheetTable['fields']> = {};
      for (const [key, rule] of Object.entries(rules)) { const name = columns[Number(key) - left]; if (name !== undefined) fields[name.toLowerCase()] = { filter: rule }; }
      if (Object.keys(fields).length) table.fields = fields;
      if (lost.length) { counts.filterCriteria += lost.length; for (const item of lost) filterLost.add(item); }
    }
    (target.tables ??= []).push(table);
  }

  // Cell rules, by the cells that name them (a rule's dates move with the file's own start date).
  const dateShift = nullDateMs !== null ? msToSerial(nullDateMs) : 0;
  const ruleOrder = new Map([...ruleTexts.keys()].map((name, index) => [name, index]));
  const sheetOrder = new Map(doc.sheets.map((item, index) => [item.id, index]));
  // In the file's order (sheet by sheet, each sheet's rules as the file lists them).
  const ruleEntries = [...ruleCells.entries()].sort((a, b) => (sheetOrder.get(a.sheet) ?? 0) - (sheetOrder.get(b.sheet) ?? 0) || (ruleOrder.get(a.name) ?? Infinity) - (ruleOrder.get(b.name) ?? Infinity));
  for (const { sheet: sheetId, name, areas } of ruleEntries) {
    const target = doc.sheets.find(item => item.id === sheetId);
    const text = ruleTexts.get(name);
    const rule = target && text ? odsRule(text, areas, dateShift) : null;
    if (rule && target) (target.validations ??= []).push(rule);
    else counts.validations++;
    if (rule) counts.rules++;
  }

  // Conditional formatting: LibreOffice calcext blocks per sheet, falling back to ODF 1.3 style:map when absent.
  const mapEntriesBySheet = new Map<string, Array<{ map: OdsStyleMapEntry; areas: Area[] }>>();
  for (const { sheet: sheetId, name, areas } of mapCells.entries()) {
    const map = mapDefs.get(name);
    if (!map) continue;
    const parsed = areas.map(parseArea).filter((area): area is Area => !!area);
    if (!parsed.length) continue;
    const list = mapEntriesBySheet.get(sheetId) ?? [];
    list.push({ map, areas: parsed });
    mapEntriesBySheet.set(sheetId, list);
  }
  const datesAt = (target: SheetData) => (areas: string[]) => {
    for (const ref of areas) {
      const area = parseArea(ref);
      if (!area) continue;
      for (const [address, item] of Object.entries(target.cells)) {
        const atCell = /^([A-Z]+)(\d+)$/.exec(address);
        if (!atCell) continue;
        const r = Number(atCell[2]) - 1, c = columnNumber(atCell[1]);
        if (r < area.top || r > area.bottom || c < area.left || c > area.right) continue;
        const numFmt = item.s ? doc.styles[item.s]?.numFmt : undefined;
        if (numFmt && hasCalendarDate(numFmt)) return true;
      }
    }
    return false;
  };
  for (const target of doc.sheets) {
    const blocks = sheetConditionalFormats.get(target.id);
    if (blocks?.length) {
      for (const block of blocks) {
        const parsed = readOdsConditionalFormats(block, name => styles.ruleStyle(name), dateShift, datesAt(target));
        if (parsed.rules.length) {
          (target.formatRules ??= []).push(...parsed.rules);
          counts.conditional += parsed.rules.length;
        }
        parsed.changed.forEach(item => formatRuleChanged.add(item));
        parsed.left.forEach(item => formatRuleLeft.add(item));
      }
      continue;
    }
    const maps = mapEntriesBySheet.get(target.id);
    if (maps?.length) {
      const parsed = readOdsStyleMaps(maps, name => styles.ruleStyle(name), dateShift, datesAt(target));
      if (parsed.rules.length) {
        (target.formatRules ??= []).push(...parsed.rules);
        counts.conditional += parsed.rules.length;
      }
      parsed.changed.forEach(item => formatRuleChanged.add(item));
      parsed.left.forEach(item => formatRuleLeft.add(item));
    }
  }

  // View settings: frozen panes, zoom, grid lines and the sheet shown first.
  readSettings(textOf(pkg, 'settings.xml'), doc);

  // Title and our document ID (when the file was written here before).
  const meta = textOf(pkg, 'meta.xml');
  const metaRoot = meta ? xmlChild(xmlTree(meta), 'meta', ODF.office) : undefined;
  doc.title = xmlChild(metaRoot, 'title', ODF.dc)?.text.trim() || (options.name ?? 'Workbook').replace(/\.[^.]+$/, '');
  const documentId = xmlChildren(metaRoot, 'user-defined', ODF.meta).find(item => at(item, 'meta', 'name') === 'GodsEyeDocumentId')?.text.trim();
  doc.source = { format: 'ods', ...(options.name ? { name: options.name } : {}), ...(documentId ? { documentId } : {}) };

  // What was kept.
  const hasFormulas = formulaCells.length > 0;
  if (hasFormulas && calculation['case-sensitive'] !== 'false') notes.add('Text comparisons', 'read-only', 'This file compares text with upper and lower case kept apart. Here, as in the other suite, "a" equals "A"; formulas that compare text may give other results.');
  if (hasFormulas && calculation['use-regular-expressions'] !== 'false' && calculation['use-wildcards'] !== 'true') notes.add('Criteria patterns', 'read-only', 'This file reads criteria (in COUNTIF, MATCH and similar) as regular expressions. Here they use the wildcards * and ?.');
  if (calculation['precision-as-shown'] === 'true') notes.add('Precision as shown', 'not-kept', 'Numbers keep their full precision here, not only the digits shown.');
  if (missing.size) notes.add('Functions not here yet', 'read-only', `Formulas that call ${[...missing].sort().join(', ')} keep the values saved in the file until these are available.`, keptCount - counts.unreadable);
  if (counts.unreadable) notes.add('Formula forms not read yet', 'read-only', 'Formulas that read other sheets in one range, other files, or use a rounding mode set by a cell keep the values saved in the file.', counts.unreadable);
  if (counts.arrays) notes.add('Array formulas', 'kept', 'Array formulas over a fixed area compute here as formulas that spill.', counts.arrays);
  if (counts.comments) notes.add('Notes', 'kept', 'Notes on cells (this format calls them comments) are kept with their text and the name of who wrote them.', counts.comments);
  if (counts.drawings) notes.add('Charts, pictures and shapes', 'not-kept', 'Charts, pictures and shapes on sheets are not kept yet.', counts.drawings);
  if (counts.rules) notes.add('Data validation', 'kept', 'Lists to choose from and rules for what cells take are kept, with their help and error messages.', counts.rules);
  if (counts.validations) notes.add('Data validation not read', 'not-kept', 'Rules this app cannot keep yet (a test of another form, or one a macro checks) are left out.', counts.validations);
  if (counts.conditional) notes.add('Conditional formatting', 'kept', 'Rules that colour cells, draw bars, colour scales and icons by cell values are kept and update as cells change.', counts.conditional);
  if (formatRuleChanged.size) notes.add('Conditional formatting details', 'kept', `Some rule details show in a simpler form here (${[...formatRuleChanged].join('; ')}).`, formatRuleChanged.size);
  if (formatRuleLeft.size) notes.add('Conditional formatting not read', 'not-kept', `Some rules were left out (${[...formatRuleLeft].join('; ')}).`, formatRuleLeft.size);
  if (counts.outlined) notes.add('Outline groups', 'not-kept', 'Grouped rows and columns are shown ungrouped (hidden ones stay hidden).', counts.outlined);
  if (counts.rich) notes.add('Mixed formatting inside cells', 'not-kept', 'Cells whose text mixes fonts or colours keep their text with the cell’s own format.', counts.rich);
  if (counts.unknownErrors) notes.add('Errors not known here', 'read-only', 'Error values this app does not know show as #VALUE!.', counts.unknownErrors);
  if (counts.printRanges) notes.add('Print ranges', 'not-kept', 'Print ranges are not kept yet; printing uses the app’s own page layout.', counts.printRanges);
  if (counts.protectedSheets) notes.add('Sheet protection', 'not-kept', 'Locked sheets open unlocked here; the lock is not written back.', counts.protectedSheets);
  if (counts.filterCriteria) notes.add('Filter rules', 'not-kept', `Some filter tests are not kept (${[...filterLost].join('; ')}). The rows the file hid stay hidden until the filter is applied again.`, counts.filterCriteria);
  if (counts.pivots) notes.add('Pivot tables', 'read-only', 'Their cells keep the values saved in the file; the pivot itself is not kept yet.', counts.pivots);
  if (counts.styledAreas) notes.add('Formatting of large empty areas', 'not-kept', 'Formats set on large empty areas (beyond rows and columns) are not kept.', counts.styledAreas);
  if (counts.farRows) notes.add('Settings of rows far below the data', 'not-kept', 'Row heights and hidden rows far below the last row with content are not kept.', counts.farRows);
  if (counts.linkedSheets) notes.add('Sheets linked to other files', 'read-only', 'They keep the values saved in the file.', counts.linkedSheets);
  if (counts.rightToLeft) notes.add('Right-to-left sheets', 'not-kept', 'Sheets laid out right to left are shown left to right.', counts.rightToLeft);
  if (pkg.names.some(name => /^(Basic|Scripts)\//i.test(name))) notes.add('Macros', 'not-kept', 'Macros are left out; nothing in a file runs here.');
  if (nullDate && nullDateMs !== null) notes.add('Date origin', 'kept', 'This file counted days from another start date. Dates were moved to the count used here, so they show the same days.');
  notes.add('Sheets', 'kept', 'Values, formulas, number formats, fonts, fills, borders, alignment, sizes, hidden rows and columns, merged cells, frozen panes, names and links.', doc.sheets.length);
  doc.fidelity = notes.list();
  return doc;
}

const columnNumber = (letters: string) => [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;

/** The view settings apps keep in settings.xml (the view's items by sheet): frozen panes, zoom, grid lines, the active sheet. */
function readSettings(text: string | undefined, doc: SheetDocument) {
  if (!text) return;
  const root = xmlTree(text);
  const settings = xmlChild(root, 'settings', ODF.office);
  const view = xmlChildren(settings, 'config-item-set', ODF.config).find(item => at(item, 'config', 'name') === 'ooo:view-settings');
  const views = xmlChildren(view, 'config-item-map-indexed', ODF.config).find(item => at(item, 'config', 'name') === 'Views');
  const entry = xmlChild(views, 'config-item-map-entry', ODF.config);
  if (!entry) return;
  const items = (element: XmlElement | undefined) => new Map(xmlChildren(element, 'config-item', ODF.config).map(item => [at(item, 'config', 'name') ?? '', item.text.trim()]));
  const global = items(entry);
  const tables = xmlChildren(entry, 'config-item-map-named', ODF.config).find(item => at(item, 'config', 'name') === 'Tables');
  for (const table of xmlChildren(tables, 'config-item-map-entry', ODF.config)) {
    const sheet = doc.sheets.find(item => item.name === at(table, 'config', 'name'));
    if (!sheet) continue;
    const own = items(table);
    const value = (name: string) => own.get(name) ?? global.get(name);
    const rows = value('VerticalSplitMode') === '2' ? Number(value('VerticalSplitPosition') ?? 0) : 0;
    const columns = value('HorizontalSplitMode') === '2' ? Number(value('HorizontalSplitPosition') ?? 0) : 0;
    if (rows > 0 || columns > 0) sheet.freeze = { rows: Math.max(0, rows), columns: Math.max(0, columns) };
    const zoom = Number(value('ZoomValue'));
    if (zoom && zoom !== 100) sheet.zoom = zoom;
    if (value('ShowGrid') === 'false') sheet.gridlines = false;
  }
  const activeName = global.get('ActiveTable');
  const active = doc.sheets.findIndex(item => item.name === activeName);
  doc.active = active > 0 ? active : 0;
}
