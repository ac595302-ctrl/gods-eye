import type { GraphReference } from '../../../shared/graphReference';
import { checkGraphWorksheet } from './sheetGraphReference';
import { columnIndex, columnName, ERROR_CODES, FormulaError, isError, MAX_COLUMNS, MAX_ROWS, type ErrorCode, type Scalar } from './formula/values';
import type { TableShape } from './formula/tables';
import type { ColumnMeaning } from '../../datasets/shared/datasetMeanings';
import { Workbook, type WorkbookOptions } from './workbook';

/** Our Sheet document (F-407 C1b): the source of truth for a workbook made or opened in Report Studio. Files (xlsx, ods,
 * csv) are translations of it, each reporting what it kept. Cells are stored sparsely by address; styles once in a
 * table. Plain JSON, so it is kept in Unified Memory with revisions and read the same in the server, a window and a
 * worker. */

export const SHEET_DOCUMENT_FORMAT = 'gods-eye.sheet.v1' as const;

/** An error value as stored: { e: '#N/A' }. */
export type StoredError = { e: ErrorCode };
export type StoredScalar = number | string | boolean | StoredError | null;

export type SheetCell = {
  /** The value typed, or for a formula the result saved with it (shown until the engine computes). */
  v?: StoredScalar;
  /** The formula as a person reads it, without "=". */
  f?: string;
  /** The formula came from an older file: it computes one value per cell (implicit intersection). */
  legacy?: true;
  /** A formula's result kept from its file, shown while the engine lacks a function it calls (or cannot read it). */
  kept?: StoredScalar | StoredScalar[][];
  /** The cell's style: a place in the document's styles table (0, the default, is left out). */
  s?: number;
  /** A link: a web address, or a place in the workbook ("#'Sheet 2'!A1"). */
  link?: string;
  /** A note on the cell (F-407 C1d-3b). */
  note?: SheetNote;
};
/** A note on a cell, as both suites have them (not a comment thread): its text, and who wrote it when a file says so. */
export type SheetNote = { text: string; author?: string };

/** A column or row's own settings. Column size is in characters of the default font; row size in points. A row is
 * hidden by hand (hidden) or by the sheet's filter (filtered); both suites count the two apart in SUBTOTAL. A row's
 * size with fit was fitted to its text (it changes with the text); without fit it was set by hand and stays. */
export type SheetLine = { size?: number; hidden?: true; filtered?: true; style?: number; fit?: true };

/** One test of a filter rule (F-407 C1c-3). Values are kept as the person typed them ("10", "2026-03-01", "5%") and
 * read as typed input when the rule runs. Text tests ignore case, as both suites do. */
export type FilterCondition =
  | { kind: 'empty' } | { kind: 'notEmpty' }
  | { kind: 'contains' | 'notContains' | 'startsWith' | 'endsWith' | 'textIs'; text: string }
  /** Equal and not equal read * and ? as wildcards in text (~ before one keeps it literal). */
  | { kind: 'eq' | 'ne' | 'gt' | 'ge' | 'lt' | 'le'; value: string }
  | { kind: 'between' | 'notBetween'; value: string; value2: string }
  | { kind: 'top' | 'bottom'; count: number; percent?: true }
  | { kind: 'aboveAverage' | 'belowAverage' };
/** A column's filter rule: the shown values to keep, or one or two tests (both must pass, or either with any). */
export type FilterRule = { values?: string[]; blanks?: true; conditions?: FilterCondition[]; any?: true };

/** What a table keeps for one of its columns (F-407 C1d-2): the column's filter rule, and what the column means to the
 * other features (plan section 12) once the person has chosen or confirmed it; a meaning the app only suggests is not
 * kept. */
export type TableField = { filter?: FilterRule; meaning?: ColumnMeaning };

/** A table (Excel's "Format as Table", Google Sheets' "Convert to table"): an area with a name, a header row of
 * column names, banded rows and an optional totals row. Formulas name it and its columns (Orders[Amount]). A table with
 * a header row has its own filter buttons, as in both suites, unless `buttons` is false. `fields` is by column name in
 * lower case (names are unique in a table, ignoring case), so a field follows its column when columns move, and a
 * renamed column takes its field along. */
export type SheetTable = {
  /** The table's identity in the document (F-407 C1d-2b), kept when it is renamed, so what follows the table (its live
   * dataset) still finds it. A table without one is known by its name until it is renamed; renaming writes it in. */
  id?: string;
  name: string; ref: string; header: boolean; totals?: boolean; columns: string[]; style?: string;
  buttons?: false;
  fields?: Record<string, TableField>;
};

/** A table's identity in the document: its own, or one from its name ("n:" and the name in lower case). */
export const tableId = (table: Pick<SheetTable, 'id' | 'name'>) => table.id ?? `n:${table.name.toLowerCase()}`;
/** The identity a new table called `name` must keep, when its name's identity belongs to another table already (a
 * table renamed from that name); undefined when the name's identity is free. Table names cannot hold "~". */
export function freeTableId(doc: { sheets: ReadonlyArray<{ tables?: readonly SheetTable[] }> }, name: string): string | undefined {
  const taken = new Set(doc.sheets.flatMap(sheet => (sheet.tables ?? []).map(tableId)));
  const own = `n:${name.toLowerCase()}`;
  if (!taken.has(own)) return undefined;
  for (let n = 2; ; n++) if (!taken.has(`${own}~${n}`)) return `${own}~${n}`;
}

/** A table as the formula engine sees it; null when its area cannot be read. */
export function tableShape(table: SheetTable): Omit<TableShape, 'sheet'> | null {
  const area = parseArea(table.ref);
  return area ? { name: table.name, ...area, header: table.header, totals: table.totals === true, columns: table.columns } : null;
}
export const tableShapes = (tables: readonly SheetTable[] | undefined) => (tables ?? []).flatMap(table => { const shape = tableShape(table); return shape ? [shape] : []; });

/** How a cell rule compares a value with its one or two values (both suites' data validation operators). */
export type ValidationOperator = 'between' | 'notBetween' | 'equal' | 'notEqual' | 'greater' | 'less' | 'greaterOrEqual' | 'lessOrEqual';
/** A rule for what cells take (F-407 C1d-4a): Excel's and Google Sheets' data validation. A list gives the values to
 * choose from (its own items, or `source`: the cells or name that hold them); whole numbers, numbers, dates, times and
 * text lengths compare with `first` (and `second`); a custom rule's `first` is a formula that must be TRUE. Values and
 * formulas are kept as formulas without "=" (a date as its serial number), written for the top-left cell of the first
 * area and moved for each other cell, as files keep them. An empty cell always passes (both suites let a cell be
 * cleared). */
export type SheetValidation = {
  /** The cells it covers ("A2:A200"). One cell has at most one rule. */
  areas: string[];
  kind: 'list' | 'whole' | 'decimal' | 'date' | 'time' | 'length' | 'custom';
  items?: string[];
  source?: string;
  operator?: ValidationOperator;
  first?: string;
  second?: string;
  /** What a value that breaks the rule does: refused (no field: Excel's Stop, Google Sheets' Reject input), or kept and
   * marked (with a warning or a note as the file says; quiet keeps it without a message, as a file whose rule shows no
   * alert). */
  invalid?: 'warning' | 'information' | 'quiet';
  /** A list cell shows no button to open its list (the file says so). */
  arrow?: false;
  /** Kept from a file that says an empty value does not pass (Excel's Ignore blank unchecked). */
  blank?: false;
  /** Text shown while a covered cell is selected. Hidden: kept from a file that does not show it. */
  help?: { title?: string; text: string; hidden?: true };
  /** The message for a value that breaks the rule, in place of the app's own. */
  error?: { title?: string; text: string };
};

/** What a format rule lays over a cell's own look where its test passes (F-407 C1d-4b): both suites' conditional
 * formats set text style and colours and a fill; Excel also a number format and a border (one colour all round). */
export type RuleStyle = { bold?: true; italic?: true; underline?: true; strike?: true; color?: string; fill?: string; numFmt?: string; border?: string };
/** The time a date test covers, from today (Excel's "A date occurring"). Weeks start on Sunday, as in Excel. */
export type DatePeriod = 'yesterday' | 'today' | 'tomorrow' | 'last7Days' | 'lastWeek' | 'thisWeek' | 'nextWeek' | 'lastMonth' | 'thisMonth' | 'nextMonth';
/** A format rule's test of each cell. Values and formulas are kept as formulas without "=" (a date as its serial
 * number), written for the top-left cell of the rule's first area and moved for each other cell, as files keep them.
 * Text tests read the text as typed, ignoring case; "contains" and "does not contain" take * and ? as wildcards (~ before
 * one keeps it literal), the others compare the text as written. */
export type FormatTest =
  | { kind: 'value'; operator: ValidationOperator; first: string; second?: string }
  | { kind: 'text'; operator: 'contains' | 'notContains' | 'startsWith' | 'endsWith' | 'is'; text: string }
  | { kind: 'date'; period: DatePeriod }
  | { kind: 'empty' | 'notEmpty' | 'error' | 'notError' | 'duplicate' | 'unique' }
  /** The highest or lowest `count` values, or `count` percent of them (ties included, as both suites). */
  | { kind: 'top' | 'bottom'; count: number; percent?: true }
  /** Values above or below the average of the rule's cells; `equal` takes the average too; `deviations` (1 to 3) sets
   * the bar that many standard deviations away. */
  | { kind: 'above' | 'below'; equal?: true; deviations?: number }
  | { kind: 'formula'; formula: string };
/** A point of a colour scale or the end of a data bar: the lowest or highest value, a number, a percent of the way from
 * lowest to highest, a percentile, or a formula's value (a formula without "=", written for the rule's first cell). */
export type RulePoint = { type: 'min' | 'max' | 'number' | 'percent' | 'percentile' | 'formula'; value?: string };
/** Excel's icon sets by their file names, each from its lowest icon to its highest. */
export type IconSetName = '3Arrows' | '3ArrowsGray' | '3Flags' | '3TrafficLights1' | '3TrafficLights2' | '3Signs' | '3Symbols' | '3Symbols2' | '3Stars' | '3Triangles'
  | '4Arrows' | '4ArrowsGray' | '4RedToBlack' | '4Rating' | '4TrafficLights' | '5Arrows' | '5ArrowsGray' | '5Rating' | '5Quarters' | '5Boxes';
/** A format rule (F-407 C1d-4b): both suites' conditional formatting. Rules are kept in priority order, the first
 * winning where two set the same thing; rules that set different things all apply (Excel's order; Google Sheets lets
 * only the first rule that passes apply). A rule's look wins over the cell's own. `stop` keeps later rules off a cell
 * this rule's test passes. */
export type SheetFormatRule = { areas: string[] } & (
  | { kind: 'cells'; test: FormatTest; style: RuleStyle; stop?: true }
  /** Each number's fill from a scale of two or three colours (#rrggbb). */
  | { kind: 'scale'; points: Array<RulePoint & { color: string }> }
  /** A bar in each number's cell, as long as its place between the two ends; `barOnly` hides the number. Negative
   * numbers grow left from an axis in `negative` (red when not set). */
  | { kind: 'bar'; min: RulePoint; max: RulePoint; color: string; gradient?: true; barOnly?: true; negative?: string }
  /** An icon in each number's cell: the highest step the number reaches (a step is passed at or above its value, or
   * above it with `over`); the lowest icon for the rest. `steps` has one fewer item than the set has icons. */
  | { kind: 'icons'; set: IconSetName; steps: Array<RulePoint & { over?: true }>; reverse?: true; iconOnly?: true }
);

export type SheetData = {
  graphReference?: GraphReference;
  /** Stable within the document (survives renaming). */
  id: string;
  name: string;
  state?: 'hidden' | 'veryHidden';
  /** Cells by address ("B12"). */
  cells: Record<string, SheetCell>;
  /** Columns and rows with their own settings, by zero-based index. */
  columns?: Record<string, SheetLine>;
  rows?: Record<string, SheetLine>;
  merges?: string[];
  freeze?: { rows: number; columns: number };
  gridlines?: false;
  zoom?: number;
  /** Tab colour, #rrggbb. */
  tabColor?: string;
  /** The area with filter buttons ("A1:D20"); its first row is the header. */
  filter?: string;
  /** The filter's rules by column index (zero-based, on the sheet). */
  filterRules?: Record<string, FilterRule>;
  tables?: SheetTable[];
  /** Rules for what cells take (data validation). */
  validations?: SheetValidation[];
  /** Format rules (conditional formatting), first rule first. */
  formatRules?: SheetFormatRule[];
  /** Embedded charts linked to sheet ranges. */
  charts?: Array<{ id: string; title: string; kind: 'bar' | 'line' | 'area' | 'pie'; source: string; anchor?: { column: number; row: number }; size?: { width: number; height: number } }>;
  defaultColumnWidth?: number;
  defaultRowHeight?: number;
};

export type BorderLine = { style: string; color?: string };
export type CellStyle = {
  /** The number format code ("#,##0.00", "yyyy-mm-dd"). */
  numFmt?: string;
  /** For a format the file gave by its built-in number (14 is the reader's own short date): kept to write back. */
  numFmtId?: number;
  font?: { name?: string; size?: number; bold?: true; italic?: true; underline?: 'single' | 'double'; strike?: true; color?: string };
  fill?: { color: string };
  border?: { top?: BorderLine; right?: BorderLine; bottom?: BorderLine; left?: BorderLine };
  align?: { horizontal?: string; vertical?: string; wrap?: true; indent?: number; rotation?: number; shrink?: true };
};

/** A defined name: its formula as a person reads it (without "="), for the workbook or one sheet. */
export type DefinedName = { name: string; formula: string; sheet?: string; hidden?: true };

/** What a translation kept: kept, kept to view only, or not kept (with what and how many). */
export type FidelityNote = { part: string; status: 'kept' | 'read-only' | 'not-kept'; detail: string; count?: number };

export type SheetDocument = {
  format: typeof SHEET_DOCUMENT_FORMAT;
  id: string;
  title: string;
  sheets: SheetData[];
  names: DefinedName[];
  /** Styles by place; 0 is the default ({}). */
  styles: CellStyle[];
  /** The default font of the workbook. */
  font?: { name: string; size: number };
  /** The sheet shown first, by place. */
  active?: number;
  /** Where the document came from, when it was opened from a file. */
  /** originalId: the file itself, kept in Unified Memory's originals when the document was opened in the app. */
  source?: { format: 'xlsx' | 'ods' | 'csv'; name?: string; sha256?: string; documentId?: string; originalId?: string };
  /** What the last file translation kept and did not keep. */
  fidelity?: FidelityNote[];
  /** Other people have written in it (edited together): set by this app, never by them. A file made from it holds a
   * formula that asks for something outside as text (outsideFormulas.ts). */
  others?: true;
};

// ---------- addresses and values ----------
export const cellAddress = (row: number, column: number) => `${columnName(column)}${row + 1}`;
export function parseAddress(address: string): { row: number; column: number } | null {
  const match = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(address);
  if (!match) return null;
  const row = Number(match[2]) - 1, column = columnIndex(match[1]);
  return row >= 0 && row < MAX_ROWS && column >= 0 && column < MAX_COLUMNS ? { row, column } : null;
}
/** An area "A1:C3" (or one cell "A1") as its corners. */
export function parseArea(text: string): { top: number; left: number; bottom: number; right: number } | null {
  const [first, second = first] = text.split(':');
  const a = parseAddress(first), b = parseAddress(second);
  if (!a || !b) return null;
  return { top: Math.min(a.row, b.row), left: Math.min(a.column, b.column), bottom: Math.max(a.row, b.row), right: Math.max(a.column, b.column) };
}
export const areaText = (area: { top: number; left: number; bottom: number; right: number }) =>
  area.top === area.bottom && area.left === area.right ? cellAddress(area.top, area.left) : `${cellAddress(area.top, area.left)}:${cellAddress(area.bottom, area.right)}`;

const ERROR_SET = new Set<string>(ERROR_CODES);
export const isStoredError = (value: unknown): value is StoredError =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && ERROR_SET.has((value as StoredError).e);
export const storedToScalar = (value: StoredScalar | undefined): Scalar =>
  value === undefined ? null : isStoredError(value) ? new FormulaError(value.e) : value;
export const scalarToStored = (value: Scalar): StoredScalar => (isError(value) ? { e: value.code as ErrorCode } : value);

// ---------- making and checking ----------
export function emptySheetDocument(id: string, title: string): SheetDocument {
  return { format: SHEET_DOCUMENT_FORMAT, id, title, sheets: [{ id: 's1', name: 'Sheet1', cells: {} }], names: [], styles: [{}], active: 0 };
}

/** A stored document checked at the boundary (persisted state, a window's message): throws with the first problem. */
export function checkSheetDocument(input: unknown): SheetDocument {
  const fail = (message: string): never => { throw new Error(`The sheet document cannot be read: ${message}`); };
  if (typeof input !== 'object' || input === null) fail('it is not an object.');
  const doc = input as SheetDocument;
  if (doc.format !== SHEET_DOCUMENT_FORMAT) fail(`its format is ${JSON.stringify(doc.format)}.`);
  if (typeof doc.id !== 'string' || !doc.id) fail('it has no id.');
  if (typeof doc.title !== 'string') fail('it has no title.');
  if (!Array.isArray(doc.sheets) || !doc.sheets.length) fail('it has no sheets.');
  if (!Array.isArray(doc.styles) || !doc.styles.length) fail('it has no styles table.');
  if (!Array.isArray(doc.names)) fail('its names are not a list.');
  const names = new Set<string>(), ids = new Set<string>();
  for (const sheet of doc.sheets) {
    if (typeof sheet?.name !== 'string' || !sheet.name.trim() || sheet.name.length > 31 || /[\\/?*[\]:]/.test(sheet.name)) fail(`a sheet name is not usable (${JSON.stringify(sheet?.name)}).`);
    if (names.has(sheet.name.toLowerCase())) fail(`two sheets are called “${sheet.name}”.`);
    if (typeof sheet.id !== 'string' || ids.has(sheet.id)) fail(`the sheet “${sheet.name}” has no unique id.`);
    names.add(sheet.name.toLowerCase()); ids.add(sheet.id);
    if (typeof sheet.cells !== 'object' || sheet.cells === null) fail(`the sheet “${sheet.name}” has no cells.`);
    checkGraphWorksheet(doc,sheet);
    for (const [address, cell] of Object.entries(sheet.cells)) {
      if (!parseAddress(address)) fail(`“${address}” on “${sheet.name}” is not a cell address.`);
      if (typeof cell !== 'object' || cell === null) fail(`${address} on “${sheet.name}” is not a cell.`);
      if (cell.v !== undefined && !isStoredValue(cell.v)) fail(`${address} on “${sheet.name}” holds a value that is not stored as a cell value.`);
      if (cell.f !== undefined && typeof cell.f !== 'string') fail(`${address} on “${sheet.name}” has a formula that is not text.`);
      if (cell.s !== undefined && (!Number.isInteger(cell.s) || cell.s < 0 || cell.s >= doc.styles.length)) fail(`${address} on “${sheet.name}” points at a style that does not exist.`);
      if (cell.note !== undefined && (typeof cell.note !== 'object' || cell.note === null || typeof cell.note.text !== 'string' || (cell.note.author !== undefined && typeof cell.note.author !== 'string'))) fail(`${address} on “${sheet.name}” has a note that is not text.`);
    }
    if (sheet.validations !== undefined) {
      if (!Array.isArray(sheet.validations)) fail(`the cell rules on “${sheet.name}” are not a list.`);
      for (const rule of sheet.validations) {
        if (typeof rule !== 'object' || rule === null || !VALIDATION_KINDS.has(rule.kind)) fail(`a cell rule on “${sheet.name}” has no kind this Sheet knows.`);
        if (!Array.isArray(rule.areas) || !rule.areas.length || rule.areas.some(area => typeof area !== 'string' || !parseArea(area))) fail(`a cell rule on “${sheet.name}” does not say which cells it covers.`);
        const texts = [rule.source, rule.first, rule.second, rule.help?.text, rule.help?.title, rule.error?.text, rule.error?.title];
        if (texts.some(text => text !== undefined && typeof text !== 'string') || (rule.items !== undefined && (!Array.isArray(rule.items) || rule.items.some(item => typeof item !== 'string')))) fail(`a cell rule on “${sheet.name}” holds something that is not text.`);
      }
    }
    if (sheet.formatRules !== undefined) {
      if (!Array.isArray(sheet.formatRules)) fail(`the format rules on “${sheet.name}” are not a list.`);
      for (const rule of sheet.formatRules) {
        if (typeof rule !== 'object' || rule === null || !FORMAT_KINDS.has(rule.kind)) fail(`a format rule on “${sheet.name}” has no kind this Sheet knows.`);
        if (!Array.isArray(rule.areas) || !rule.areas.length || rule.areas.some(area => typeof area !== 'string' || !parseArea(area))) fail(`a format rule on “${sheet.name}” does not say which cells it covers.`);
        const problem = formatRuleProblem(rule);
        if (problem) fail(`a format rule on “${sheet.name}” ${problem}.`);
      }
    }
  }
  return doc;
}
const VALIDATION_KINDS = new Set<string>(['list', 'whole', 'decimal', 'date', 'time', 'length', 'custom']);
const FORMAT_KINDS = new Set<string>(['cells', 'scale', 'bar', 'icons']);
const TEST_KINDS = new Set<string>(['value', 'text', 'date', 'empty', 'notEmpty', 'error', 'notError', 'duplicate', 'unique', 'top', 'bottom', 'above', 'below', 'formula']);
const POINT_TYPES = new Set<string>(['min', 'max', 'number', 'percent', 'percentile', 'formula']);
const isText = (value: unknown) => typeof value === 'string';
const isColor = (value: unknown) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
const pointProblem = (point: RulePoint | undefined) => !point || typeof point !== 'object' || !POINT_TYPES.has(point.type) || (point.value !== undefined && !isText(point.value)) || ((point.type !== 'min' && point.type !== 'max') && point.value === undefined);
/** What is wrong with a stored format rule, in words that follow "a format rule … ", or null. */
function formatRuleProblem(rule: SheetFormatRule): string | null {
  if (rule.kind === 'cells') {
    const test = rule.test as FormatTest | undefined;
    if (!test || typeof test !== 'object' || !TEST_KINDS.has(test.kind)) return 'has a test this Sheet does not know';
    if (test.kind === 'value' && (!isText(test.first) || (test.second !== undefined && !isText(test.second)))) return 'compares with something that is not a formula';
    if (test.kind === 'text' && !isText(test.text)) return 'looks for something that is not text';
    if (test.kind === 'formula' && !isText(test.formula)) return 'has a formula that is not text';
    if ((test.kind === 'top' || test.kind === 'bottom') && (!Number.isInteger(test.count) || test.count < 1 || test.count > (test.percent ? 100 : 1000))) return 'ranks a count outside 1 to 1,000 (or 1 to 100 percent)';
    if (typeof rule.style !== 'object' || rule.style === null) return 'has no look to lay over cells';
    if ([rule.style.color, rule.style.fill, rule.style.border].some(color => color !== undefined && !isColor(color))) return 'has a colour that is not #rrggbb';
    return null;
  }
  if (rule.kind === 'scale') {
    if (!Array.isArray(rule.points) || rule.points.length < 2 || rule.points.length > 3 || rule.points.some(point => pointProblem(point) || !isColor(point.color))) return 'has a colour scale without two or three points with colours';
    return null;
  }
  if (rule.kind === 'bar') return pointProblem(rule.min) || pointProblem(rule.max) || !isColor(rule.color) || (rule.negative !== undefined && !isColor(rule.negative)) ? 'has a data bar without two ends and a colour' : null;
  if (!ICON_COUNTS[rule.set] || !Array.isArray(rule.steps) || rule.steps.length !== ICON_COUNTS[rule.set] - 1 || rule.steps.some(pointProblem)) return 'has an icon set without a step for each icon';
  return null;
}
/** How many icons each set has. */
export const ICON_COUNTS: Record<IconSetName, number> = {
  '3Arrows': 3, '3ArrowsGray': 3, '3Flags': 3, '3TrafficLights1': 3, '3TrafficLights2': 3, '3Signs': 3, '3Symbols': 3, '3Symbols2': 3, '3Stars': 3, '3Triangles': 3,
  '4Arrows': 4, '4ArrowsGray': 4, '4RedToBlack': 4, '4Rating': 4, '4TrafficLights': 4, '5Arrows': 5, '5ArrowsGray': 5, '5Rating': 5, '5Quarters': 5, '5Boxes': 5,
};
const isStoredValue = (value: unknown) => value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) || isStoredError(value);

/** A style's place in the table, adding it when new (equal styles share one place). */
export function styleIndex(styles: CellStyle[], style: CellStyle, known?: Map<string, number>): number {
  const key = styleKey(style);
  if (key === '{}') return 0;
  const cache = known ?? new Map(styles.map((item, index) => [styleKey(item), index]));
  const found = cache.get(key);
  if (found !== undefined) return found;
  styles.push(style);
  cache.set(key, styles.length - 1);
  return styles.length - 1;
}
/** The same text for equal styles, whatever order their keys were written in. */
export function styleKey(style: CellStyle): string {
  const sort = (value: unknown): unknown => (value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, sort(item)]))
    : value);
  return JSON.stringify(sort(style));
}

// ---------- computing ----------
/** The engine loaded with a document: every value, formula, number format, hidden row and defined name. */
export function sheetDocumentWorkbook(doc: SheetDocument, options: WorkbookOptions = {}): Workbook {
  const workbook = new Workbook(options);
  for (const sheet of doc.sheets) workbook.addSheet(sheet.name);
  for (const name of doc.names) workbook.defineName(name.name, name.formula, name.sheet);
  for (const sheet of doc.sheets) if (sheet.tables?.length) workbook.setTables(sheet.name, tableShapes(sheet.tables));
  for (const sheet of doc.sheets) {
    for (const [address, cell] of Object.entries(sheet.cells)) {
      const at = parseAddress(address);
      if (!at) continue;
      const format = cell.s ? doc.styles[cell.s]?.numFmt : undefined;
      if (cell.f !== undefined) {
        const kept = cell.kept === undefined ? undefined : Array.isArray(cell.kept) ? cell.kept.map(line => line.map(storedToScalar)) : storedToScalar(cell.kept);
        workbook.setCell(sheet.name, at.row, at.column, { formula: cell.f, format, kept }, { legacy: cell.legacy === true });
      } else if (cell.v !== undefined || format) {
        workbook.setCell(sheet.name, at.row, at.column, { value: storedToScalar(cell.v), format });
      }
    }
    // Rows the filter hides are filtered out; SUBTOTAL 1-11 still counts rows hidden by hand.
    for (const [rowText, line] of Object.entries(sheet.rows ?? {})) {
      if (line.filtered || line.hidden) workbook.setRowHidden(sheet.name, Number(rowText), line.filtered ? 'filtered' : 'hidden');
    }
  }
  workbook.recalculate();
  return workbook;
}
