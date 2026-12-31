import { editText, shownCell } from '../shared/sheetDisplay';
import { normalArea, pixelCharacters, type Area } from '../shared/sheetGeometry';
import {
  applyPatch, clearAreas, combinePatches, copyArea, duplicateSheet, enterText, lineStyle, mergeArea, mergeLoses, moveSheet, pasteClip, setEachLineSize, setFreeze, setGridlines, setLineSizes, setLinesHidden,
  setSheetHidden, setTabColor, sheetById,
  styleAreas, typedClip, unmergeAreas, pasteLinks, type Clip, type PasteOptions, type PasteWhat, type PasteResult, type SheetPatch,
} from '../shared/sheetOps';
import { clampZoom, keepZoom, keptZooms, stepZoom, type ViewStorage } from './sheetView';
import {
  filterAreaFor, filterAt, filterCounts, filterOf, filterValues, filterViews, grownFilterArea, guessHeader, ruleIsEmpty, setFilter, setTableFilter, shownText, sortArea, currentRegion, type FilterView, type SortKey, type ValueAt,
} from '../shared/sheetData';
import { edgeFill, fillArea, fillProblem, seriesFill, type FillDirection, type FillMode } from '../shared/sheetFill';
import { findCells, replaceCells, type FindHit, type FindOptions, type FindResult, type ReplaceOutcome } from '../shared/sheetFind';
import { borderAreas, formatPattern, paintPattern, type BorderKind, type FormatPattern } from '../shared/sheetFormatting';
import { DEFAULT_FONT, MAX_FONT_SIZE, MIN_FONT_SIZE, stepFontSize, widthsForNumbers } from '../shared/sheetText';
import { shiftCells, type Shift, type ShiftAxis } from '../shared/sheetStructure';
import { deleteNotes as removeNotes, noteAt as sheetNoteAt, notedCells, setNote } from '../shared/sheetNotes';
import { duplicatesDoneText, duplicatesProblem, removeDuplicateRows, repeatedRows, splitPlan, splitText, trimSpaces, type DuplicateOptions, type SplitOptions, type SplitPlan } from '../shared/sheetCleanup';
import { cleanMeaning, meaningSentence, setTableMeanings, tableMeanings, type TableColumnMeaning } from '../shared/sheetMeanings';
import type { ColumnMeaning } from '../../datasets/shared/datasetMeanings';
import { areaText, cellAddress, parseAddress, parseArea, storedToScalar, type BorderLine, type DefinedName, type CellStyle, type FilterRule, type SheetCell, type SheetData, type SheetFormatRule, type SheetNote, type SheetTable, type SheetValidation, type StoredScalar } from '../shared/sheetDocument';
import { checkValue, listItems, passes, ruleAnchor, ruleAt as sheetRuleAt, ruleFormula, ruleReason, rulesIn, setRule, type ListCache, type ListItem } from '../shared/sheetValidation';
import { addFormatRule, changeFormatRule, clearFormatRules, deleteFormatRule, formatRulesIn, FormatRuleLooks, moveFormatRule, todaySerial, type LookSource, type RuleLook } from '../shared/sheetFormatRules';
import { readTyped } from '../shared/input';
import { isDateFormat } from '../shared/format';
import { addName, areaFormula, changeName, deleteNames, findName, nameFor, nameProblem, nameTarget, nameUseCounts, NAME_RULE, sameName, shownNames, type NameInput } from '../shared/sheetNames';
import { convertToRange, findTable, followTables, makeTable, makeTableProblem, nextTableName, renameTable, setTotalsRow, tableAt, tableNameProblem } from '../shared/sheetTables';
import { FormulaSyntaxError, parseFormula } from '../shared/formula/parse';
import { cycleAbsolute, referencePieces, sheetPrefix } from '../shared/formula/references';
import { MAX_COLUMNS, MAX_ROWS, columnName } from '../shared/formula/values';
import type { SheetSession } from './sheetSession';

/** A new sheet's id: unique within a workbook, never shown. */
export const newSheetId = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** What a person does in a Sheet (F-407 C1c), without the screen: selecting, moving, typing, pointing at cells while
 * writing a formula, copying and pasting, formatting. The grid draws this state and sends keys and pointer events here.
 * Keys follow both office suites; where they differ, the more common one is chosen and named below. */

export type Cell = { row: number; column: number };
export type Selection = { active: Cell; focus: Cell; ranges: Area[]; index: number };
export type EditMode = 'enter' | 'edit';
export type EditState = {
  row: number; column: number; sheetId: string;
  text: string; caret: number; mode: EditMode; source: 'cell' | 'bar';
  /** The reference being pointed at while writing a formula: where it sits in the text, and its cells. */
  point?: { start: number; end: number; sheetId: string; anchor: Cell; focus: Cell };
  problem?: string;
};
export type ClipboardPayload = { text: string; html: string };
export type KeyInput = { key: string; shift?: boolean; meta?: boolean; ctrl?: boolean; alt?: boolean };
export type Direction = 'up' | 'down' | 'left' | 'right';

const STEP: Record<Direction, Cell> = { up: { row: -1, column: 0 }, down: { row: 1, column: 0 }, left: { row: 0, column: -1 }, right: { row: 0, column: 1 } };
const clampRow = (row: number) => Math.max(0, Math.min(MAX_ROWS - 1, row));
const clampColumn = (column: number) => Math.max(0, Math.min(MAX_COLUMNS - 1, column));
/** After these characters a formula expects a value, so an arrow key or a click points at a cell. */
const POINT_AFTER = new Set(['=', '(', ',', ';', '+', '-', '*', '/', '^', '&', '<', '>', ':']);
/** At most this many cells with rules and values are checked for the grid's marks on one sheet. */
export const MARK_LIMIT = 50_000;
/** Format rule looks are worked out in blocks of this many rows and columns. */
const LOOK_ROWS = 64, LOOK_COLUMNS = 32;
const lookTile = (row: number, column: number) => Math.floor(row / LOOK_ROWS) * Math.ceil(MAX_COLUMNS / LOOK_COLUMNS) + Math.floor(column / LOOK_COLUMNS);
function lookTileArea(tile: number): Area {
  const across = Math.ceil(MAX_COLUMNS / LOOK_COLUMNS);
  const top = Math.floor(tile / across) * LOOK_ROWS, left = (tile % across) * LOOK_COLUMNS;
  return { top, left, bottom: Math.min(MAX_ROWS - 1, top + LOOK_ROWS - 1), right: Math.min(MAX_COLUMNS - 1, left + LOOK_COLUMNS - 1) };
}
type LooksState = { key: string; sheetId: string; evaluator: FormatRuleLooks; tiles: Map<number, Map<number, RuleLook>>; pending: Set<number>; running: boolean };
/** The last copy in this window, shared by every open workbook, so formulas and styles paste between them too. */
let lastClip: { clip: Clip; text: string } | null = null;

export class SheetController {
  readonly selections = new Map<string, Selection>();
  private readonly listeners = new Set<() => void>();
  edit: EditState | null = null;
  /** The copied area shown with a moving border until the next edit or Escape. */
  marquee: { sheetId: string; area: Area; cut: boolean } | null = null;
  /** Where a run of Tab started, so Enter returns to that column on the next row (both suites). */
  private tabStart: number | null = null;
  /** Something to tell the person (a refused paste, a formula problem); the screen shows it and clears it. */
  message: string | null = null;
  version = 0;
  dayFirst = false;

  /** Zooms changed in the last moments, kept on this device after a short rest (a pinch writes once). */
  private readonly zoomsToKeep = new Map<string, number>();
  private zoomTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(readonly session: SheetSession, private readonly views?: ViewStorage | null) {
    // Each sheet opens at the zoom it was left at on this device, else at the zoom its file gives.
    for (const [sheetId, percent] of Object.entries(keptZooms(session.doc.id, views))) {
      const sheet = session.doc.sheets.find(item => item.id === sheetId);
      if (!sheet) continue;
      if (percent === 100) delete sheet.zoom; else sheet.zoom = percent;
    }
  }

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  getVersion = () => this.version;
  private notify() { this.version++; for (const listener of this.listeners) listener(); }
  private say(message: string) { this.message = message; this.notify(); }
  clearMessage() { if (this.message) { this.message = null; this.notify(); } }
  /** A message from the editor about the sheet (the clipboard, for one): shown with the sheet's own messages. */
  notice(message: string) { this.say(message); }

  // ---------- sheets and selection ----------
  get doc() { return this.session.doc; }
  get sheetId(): string {
    const sheets = this.doc.sheets;
    const index = Math.min(Math.max(0, this.doc.active ?? 0), sheets.length - 1);
    return sheets[index].id;
  }
  get sheet() { return sheetById(this.doc, this.sheetId); }
  /** The selection made by the name box: the grid shows its active cell (the area's first cell), not its far corner. */
  private goneTo: Selection | null = null;
  get showsActiveCell() { return this.goneTo !== null && this.goneTo === this.selection; }
  get selection(): Selection {
    let selection = this.selections.get(this.sheetId);
    if (!selection) {
      const start = { row: 0, column: 0 };
      selection = { active: start, focus: start, ranges: [{ top: 0, left: 0, bottom: 0, right: 0 }], index: 0 };
      this.selections.set(this.sheetId, selection);
    }
    return selection;
  }
  /** The marked cells after others changed the sheet; `lost`: what was being written in a cell that is gone. */
  put(selections: Map<string, Selection>, edit: EditState | null, lost?: string) {
    this.selections.clear(); for (const [id, selection] of selections) this.selections.set(id, selection);
    this.edit = edit; this.goneTo = null;
    if (lost) this.say(lost); else this.notify();
  }
  /** Shows another sheet. The choice is part of the document (the file opens on it) but not a change to undo. */
  showSheet(sheetId: string) {
    const index = this.doc.sheets.findIndex(sheet => sheet.id === sheetId);
    if (index < 0 || this.doc.sheets[index].state) return;
    if (this.edit && !this.edit.text.startsWith('=')) this.commitEdit(null);
    if (this.doc.active !== index) { this.doc.active = index; this.notify(); }
  }
  // ---------- zoom: a view setting (not a step to undo, nothing sent to Memory); a file written from here keeps it ----------
  /** The shown sheet's zoom in percent. */
  get zoom(): number { return this.sheet.zoom ?? 100; }
  setZoom(percent: number) {
    const next = clampZoom(percent);
    const sheet = this.sheet;
    if ((sheet.zoom ?? 100) === next) return;
    if (next === 100) delete sheet.zoom; else sheet.zoom = next;
    this.notify();
    this.zoomsToKeep.set(sheet.id, next);
    if (this.zoomTimer) clearTimeout(this.zoomTimer);
    this.zoomTimer = setTimeout(() => this.keepZooms(), 400);
  }
  /** The status bar's − and +: the next multiple of ten down or up. */
  stepZoom(direction: 1 | -1) { this.setZoom(stepZoom(this.zoom, direction)); }
  /** Keeps the zooms changed since the last time (also when the editor closes). */
  keepZooms() {
    if (this.zoomTimer) { clearTimeout(this.zoomTimer); this.zoomTimer = null; }
    for (const [sheetId, percent] of this.zoomsToKeep) keepZoom(this.doc.id, sheetId, percent, this.views);
    this.zoomsToKeep.clear();
  }
  /** The selected area as far as the data goes (a whole column or row stops at the last value): what Zoom to selection
   * fits in the window. */
  get zoomArea(): Area { return this.usedPart(this.range); }

  private set(selection: Selection) { this.selections.set(this.sheetId, selection); this.notify(); }
  private geometry() { return this.session.geometry(this.sheetId); }
  /** The area of a cell: its merged area when it has one. */
  private areaOf(cell: Cell): Area { return this.geometry().mergeAt(cell.row, cell.column) ?? { top: cell.row, left: cell.column, bottom: cell.row, right: cell.column }; }

  select(cell: Cell, options: { extend?: boolean; add?: boolean } = {}) {
    const target = { row: clampRow(cell.row), column: clampColumn(cell.column) };
    if (this.edit && this.pointing(target, options.extend)) return;
    if (this.edit) this.commitEdit(null);
    const current = this.selection;
    if (options.extend) {
      const ranges = [...current.ranges];
      ranges[current.index] = this.geometry().expand(normalArea(current.active, target));
      this.set({ ...current, focus: target, ranges });
      return;
    }
    const area = this.areaOf(target);
    const active = { row: area.top, column: area.left };
    this.tabStart = null;
    if (options.add) this.set({ active, focus: active, ranges: [...current.ranges, area], index: current.ranges.length });
    else this.set({ active, focus: active, ranges: [area], index: 0 });
  }
  /** Selects an area. add keeps the other areas (Ctrl/Cmd); last replaces only the area being made (a drag after Ctrl/Cmd). */
  selectArea(area: Area, options: { add?: boolean; active?: Cell; last?: boolean } = {}) {
    if (this.edit) this.commitEdit(null);
    // Whole columns or rows stay as chosen: a merged cell crossing them does not widen them (both suites).
    const expanded = this.isWholeColumns(area) || this.isWholeRows(area) ? area : this.geometry().expand(area);
    const active = options.active ?? { row: expanded.top, column: expanded.left };
    const current = this.selection;
    const corner = { row: active.row === expanded.top ? expanded.bottom : expanded.top, column: active.column === expanded.left ? expanded.right : expanded.left };
    this.tabStart = null;
    if (options.last) {
      const ranges = [...current.ranges];
      ranges[current.index] = expanded;
      this.set({ active, focus: corner, ranges, index: current.index });
      return;
    }
    this.set(options.add ? { active, focus: corner, ranges: [...current.ranges, expanded], index: current.ranges.length } : { active, focus: corner, ranges: [expanded], index: 0 });
  }
  selectColumns(from: number, to: number, options: { add?: boolean; extend?: boolean; last?: boolean } = {}) {
    const first = options.extend ? this.selection.active.column : from;
    const left = Math.min(first, to), right = Math.max(first, to);
    this.selectArea({ top: 0, left, bottom: MAX_ROWS - 1, right }, { add: options.add, last: options.last, active: { row: options.extend ? this.selection.active.row : this.firstShownRow(), column: first } });
  }
  selectRows(from: number, to: number, options: { add?: boolean; extend?: boolean; last?: boolean } = {}) {
    const first = options.extend ? this.selection.active.row : from;
    const top = Math.min(first, to), bottom = Math.max(first, to);
    this.selectArea({ top, left: 0, bottom, right: MAX_COLUMNS - 1 }, { add: options.add, last: options.last, active: { row: first, column: options.extend ? this.selection.active.column : this.firstShownColumn() } });
  }
  selectAll() { this.selectArea({ top: 0, left: 0, bottom: MAX_ROWS - 1, right: MAX_COLUMNS - 1 }, { active: this.selection.active }); }
  private firstShownRow() { return this.geometry().rows.firstShown(0); }
  private firstShownColumn() { return this.geometry().columns.firstShown(0); }
  /** The selected area holding the active cell. */
  get range(): Area { const selection = this.selection; return selection.ranges[selection.index]; }
  isWholeColumns(area = this.range) { return area.top === 0 && area.bottom === MAX_ROWS - 1; }
  isWholeRows(area = this.range) { return area.left === 0 && area.right === MAX_COLUMNS - 1; }

  /** Moves the active cell (or, with extend, the far corner of the selection) one step or, with jump, to the edge of
   * the data: the next filled cell after a gap, or the last filled cell before one. Hidden lines are skipped. */
  move(direction: Direction, options: { extend?: boolean; jump?: boolean } = {}) {
    if (this.edit) this.commitEdit(null);
    const selection = this.selection;
    const from = options.extend ? selection.focus : selection.active;
    const target = options.jump ? this.edge(from, direction) : this.step(from, direction);
    this.select(target, { extend: options.extend });
  }
  private step(from: Cell, direction: Direction): Cell {
    const geometry = this.geometry();
    // Out of a merged cell from its far side.
    const area = this.areaOf(from);
    const base = direction === 'down' ? { row: area.bottom, column: from.column } : direction === 'right' ? { row: from.row, column: area.right } : direction === 'up' ? { row: area.top, column: from.column } : { row: from.row, column: area.left };
    const sign = (STEP[direction].row || STEP[direction].column) as 1 | -1;
    if (STEP[direction].row) return { row: geometry.rows.step(base.row, sign), column: from.column };
    return { row: from.row, column: geometry.columns.step(base.column, sign) };
  }
  /** Ctrl/Cmd+arrow: the edge of the data region. */
  private edge(from: Cell, direction: Direction): Cell {
    const filled = (cell: Cell) => this.filled(cell.row, cell.column);
    let at = from;
    const next = this.step(at, direction);
    if (next.row === at.row && next.column === at.column) return at;
    if (filled(at) && filled(next)) {
      // Along the data to its last filled cell.
      for (;;) { const ahead = this.step(at, direction); if ((ahead.row === at.row && ahead.column === at.column) || !filled(ahead)) return at; at = ahead; }
    }
    // Over the gap to the next filled cell, or to the sheet's edge.
    const limit = STEP[direction].row ? this.extent().rows : this.extent().columns;
    for (let count = 0; ; count++) {
      const ahead = this.step(at, direction);
      if (ahead.row === at.row && ahead.column === at.column) return at;
      at = ahead;
      if (filled(at)) return at;
      if (count > limit + 2) return direction === 'down' ? { row: MAX_ROWS - 1, column: at.column } : direction === 'right' ? { row: at.row, column: MAX_COLUMNS - 1 } : direction === 'up' ? { row: 0, column: at.column } : { row: at.row, column: 0 };
    }
  }
  /** A cell with a formula counts as filled whatever it shows (both suites). */
  filled(row: number, column: number) {
    if (this.sheet.cells[cellAddress(row, column)]?.f !== undefined) return true;
    const value = this.session.value(this.sheetId, row, column);
    return value !== undefined && value !== null && value !== '';
  }
  /** The used part of the sheet (the last row and column holding something, plus one). */
  extent(): { rows: number; columns: number } {
    let rows = 0, columns = 0;
    for (const address of Object.keys(this.sheet.cells)) {
      const match = /^([A-Z]+)(\d+)$/.exec(address);
      if (!match) continue;
      rows = Math.max(rows, Number(match[2]));
      columns = Math.max(columns, [...match[1]].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0));
    }
    for (const key of this.session.engine.sheetResults(this.sheetId).keys()) { rows = Math.max(rows, Math.floor(key / MAX_COLUMNS) + 1); columns = Math.max(columns, (key % MAX_COLUMNS) + 1); }
    return { rows, columns };
  }
  /** Enter and Tab: within a selection of several cells they move inside it (wrapping), as in both suites. */
  advance(direction: Direction) {
    const selection = this.selection;
    const area = selection.ranges[selection.index];
    const own = this.areaOf(selection.active);
    const single = selection.ranges.length === 1 && own.top === area.top && own.bottom === area.bottom && own.left === area.left && own.right === area.right;
    if (single) {
      if (direction === 'right' && this.tabStart === null) this.tabStart = selection.active.column;
      let target = this.step(selection.active, direction);
      if (direction === 'down' && this.tabStart !== null) target = { row: target.row, column: this.tabStart };
      const keepTab = direction === 'right' || direction === 'left' ? this.tabStart : null;
      this.select(target);
      this.tabStart = keepTab;
      return;
    }
    // Inside the selection: down/up by rows then columns (Enter), right/left by columns then rows (Tab).
    let { row, column } = selection.active;
    const merged = this.areaOf(selection.active);
    const vertical = direction === 'down' || direction === 'up';
    const forward = direction === 'down' || direction === 'right';
    for (let guard = 0; guard < 4; guard++) {
      if (vertical) {
        row = forward ? merged.bottom + 1 : merged.top - 1;
        if (row > area.bottom) { row = area.top; column = column + 1 > area.right ? area.left : column + 1; }
        if (row < area.top) { row = area.bottom; column = column - 1 < area.left ? area.right : column - 1; }
      } else {
        column = forward ? merged.right + 1 : merged.left - 1;
        if (column > area.right) { column = area.left; row = row + 1 > area.bottom ? area.top : row + 1; }
        if (column < area.left) { column = area.right; row = row - 1 < area.top ? area.bottom : row - 1; }
      }
      const cellArea = this.areaOf({ row, column });
      if (cellArea.top === row && cellArea.left === column) break;
    }
    this.set({ ...selection, active: { row, column } });
  }

  // ---------- typing ----------
  /** Starts writing in the active cell: with text (a key typed, which replaces the content) or with the content (F2,
   * double-click, a click in the formula bar). */
  beginEdit(options: { text?: string; source?: 'cell' | 'bar'; mode?: EditMode } = {}) {
    const { row, column } = this.selection.active;
    const cell = this.sheet.cells[cellAddress(row, column)];
    const text = options.text ?? editText(cell, this.styleOf(row, column));
    this.marquee = null;
    this.edit = { row, column, sheetId: this.sheetId, text, caret: text.length, mode: options.mode ?? (options.text !== undefined ? 'enter' : 'edit'), source: options.source ?? 'cell' };
    this.notify();
  }
  setEditText(text: string, caret = text.length) {
    if (!this.edit) return;
    // Typing after a pointed reference ends pointing: the next arrow moves the caret's reference afresh.
    const point = this.edit.point && caret === this.edit.point.end && text.length === this.edit.text.length ? this.edit.point : undefined;
    this.edit = { ...this.edit, text, caret, point, problem: undefined };
    this.notify();
  }
  /** The caret moved (a click, an arrow in Edit mode): pointing goes on only from the end of the pointed reference. */
  setCaret(caret: number) {
    if (!this.edit || this.edit.caret === caret) return;
    this.edit = { ...this.edit, caret, point: this.edit.point && caret === this.edit.point.end ? this.edit.point : undefined };
    this.notify();
  }
  /** F4: the reference at the caret becomes absolute, then mixed, then relative again. */
  cycleReference(): boolean {
    const edit = this.edit;
    if (!edit || !edit.text.startsWith('=')) return false;
    const pieces = referencePieces(edit.text.slice(1));
    const piece = pieces?.find(item => edit.caret - 1 >= item.start && edit.caret - 1 <= item.end);
    if (!piece) return false;
    const next = cycleAbsolute(piece.text);
    const text = `=${edit.text.slice(1, piece.at + 1)}${next}${edit.text.slice(piece.end + 1)}`;
    const caret = piece.at + 1 + next.length;
    this.edit = { ...edit, text, caret, point: edit.point ? { ...edit.point, end: caret } : undefined };
    this.notify();
    return true;
  }
  /** Writing moves between the cell and the formula bar (a click in the other one); the text stays. */
  editFrom(source: 'cell' | 'bar') {
    if (!this.edit || this.edit.source === source) return;
    this.edit = { ...this.edit, source, mode: 'edit', point: undefined };
    this.notify();
  }
  toggleEditMode() { if (this.edit) { this.edit = { ...this.edit, mode: this.edit.mode === 'enter' ? 'edit' : 'enter', point: undefined }; this.notify(); } }
  cancelEdit() {
    if (!this.edit) return;
    const sheetId = this.edit.sheetId;
    this.edit = null;
    if (this.doc.sheets.some(sheet => sheet.id === sheetId)) this.doc.active = this.doc.sheets.findIndex(sheet => sheet.id === sheetId);
    this.notify();
  }
  /** Writes the text to the cell (or, with all, to every selected cell: Ctrl/Cmd+Enter) and moves. A formula that does
   * not read stays open with the problem shown; missing closing brackets are added, as both suites do. */
  commitEdit(direction: Direction | null, options: { all?: boolean } = {}): boolean {
    const edit = this.edit;
    if (!edit) return false;
    let text = edit.text;
    if (text.startsWith('=') && text.length > 1) {
      const checked = checkFormula(text.slice(1));
      if (typeof checked === 'object') { this.edit = { ...edit, problem: checked.problem }; this.notify(); return false; }
      text = `=${checked}`;
    }
    const targets = options.all ? this.selectedCells(100_000) : [{ row: edit.row, column: edit.column }];
    // A table's header row holds its column names (formulas name columns by them), so a formula cannot go there.
    if (text.startsWith('=') && text.length > 1) {
      const header = targets.map(cell => tableAt(sheetById(this.doc, edit.sheetId), cell.row, cell.column)).find((found, at) => found?.table.header && targets[at].row === found.area.top);
      if (header) { this.edit = { ...edit, problem: `The top row of the table ${header.table.name} holds its column names, not formulas. Type a name, or put the formula in a cell below.` }; this.notify(); return false; }
    }
    // A cell's rule refuses a value that breaks it (the editor stays open and says why), or keeps it and says so.
    const sheet = sheetById(this.doc, edit.sheetId);
    const ruled = sheet.validations?.length ? this.checkTyped(sheet, targets, text) : null;
    if (ruled?.refuse) { this.edit = { ...edit, problem: ruled.refuse }; this.notify(); return false; }
    this.edit = null;
    // A formula written while pointing at another sheet goes back to its own.
    const index = this.doc.sheets.findIndex(item => item.id === edit.sheetId);
    if (index >= 0) this.doc.active = index;
    const patch = enterText(this.doc, edit.sheetId, targets.map(cell => ({ ...cell, raw: text })), { dayFirst: this.dayFirst });
    const written = this.appliedWritten(patch, edit.sheetId, targets);
    if (ruled?.warn) this.message = ruled.warn;
    if (written && ruled?.later.length) void this.checkLater(edit.sheetId, ruled.later, this.session.lastChange);
    if (direction && !options.all) this.advance(direction); else this.notify();
    return true;
  }
  /** The cells of the selection, top-left first; at most limit. Rows the filter hides are left out. */
  selectedCells(limit: number): Cell[] {
    const out: Cell[] = [];
    const hidden = new Set(this.filteredIn(0, MAX_ROWS - 1));
    for (const area of this.selection.ranges) {
      const bottom = Math.min(area.bottom, area.top + limit), right = Math.min(area.right, area.left + limit);
      for (let row = area.top; row <= bottom; row++) for (let column = area.left; column <= right; column++) {
        if (hidden.has(row)) continue;
        if (out.length >= limit) return out;
        const merged = this.areaOf({ row, column });
        if (merged.top === row && merged.left === column) out.push({ row, column });
      }
    }
    return out;
  }

  /** AutoSum (the Σ button, Alt+=): one cell opens =SUM( of the numbers just above it, or else just left of it ) for
   * the person to check, with that reference ready to change by arrow or click; a block gets a total under each of its
   * columns (in its last row when that row is empty), as both suites do. */
  autoSum() {
    if (this.edit) return;
    const selection = this.selection, range = this.range;
    const own = this.areaOf(selection.active);
    const single = selection.ranges.length === 1 && own.top === range.top && own.bottom === range.bottom && own.left === range.left && own.right === range.right;
    const numberAt = (row: number, column: number) => typeof this.session.value(this.sheetId, row, column) === 'number';
    if (single) {
      const { row, column } = selection.active;
      let area: Area | null = null;
      let top = row - 1;
      while (top >= 0 && numberAt(top, column)) top--;
      if (top < row - 1) area = { top: top + 1, left: column, bottom: row - 1, right: column };
      else {
        let left = column - 1;
        while (left >= 0 && numberAt(row, left)) left--;
        if (left < column - 1) area = { top: row, left: left + 1, bottom: row, right: column - 1 };
      }
      const reference = area ? areaText(area) : '';
      this.beginEdit({ text: `=SUM(${reference})`, mode: 'edit' });
      const at = 5;
      this.edit = { ...this.edit!, caret: at + reference.length, point: area ? { start: at, end: at + reference.length, sheetId: this.sheetId, anchor: { row: area.top, column: area.left }, focus: { row: area.bottom, column: area.right } } : undefined };
      this.notify();
      return;
    }
    if (selection.ranges.length > 1 || this.isWholeColumns(range) || this.isWholeRows(range)) { this.say('AutoSum works on one cell or one block of cells. Select one and try again.'); return; }
    // Empty: nothing typed and no formula there, and not filled by another formula's spill.
    const blank = (row: number, column: number) => {
      const cell = this.sheet.cells[cellAddress(row, column)];
      const typed = cell && (cell.f !== undefined || (cell.v !== undefined && cell.v !== null && cell.v !== ''));
      return !typed && !this.session.engine.result(this.sheetId, row, column)?.from;
    };
    const lastEmpty = range.bottom > range.top && Array.from({ length: range.right - range.left + 1 }, (_, i) => blank(range.bottom, range.left + i)).every(Boolean);
    const totalRow = lastEmpty ? range.bottom : range.bottom + 1;
    const lastData = lastEmpty ? range.bottom - 1 : range.bottom;
    if (totalRow >= MAX_ROWS) { this.say('There is no row below the selection for the totals.'); return; }
    const entries = Array.from({ length: range.right - range.left + 1 }, (_, i) => ({ row: totalRow, column: range.left + i, raw: `=SUM(${areaText({ top: range.top, left: range.left + i, bottom: lastData, right: range.left + i })})` }));
    const patch = enterText(this.doc, this.sheetId, entries, { dayFirst: this.dayFirst });
    if (this.session.apply(patch ? { ...patch, label: 'AutoSum' } : null)) this.selectArea({ top: totalRow, left: range.left, bottom: totalRow, right: range.right });
    this.notify();
  }

  // ---------- pointing at cells while writing a formula ----------
  /** True when the caret is where a reference may go: after "=", "(", ",", an operator, or on a pointed reference. */
  canPoint(): boolean {
    const edit = this.edit;
    if (!edit || !edit.text.startsWith('=')) return false;
    if (edit.point && edit.caret === edit.point.end) return true;
    if (edit.mode === 'edit' && edit.source === 'cell') return false;
    const before = edit.text.slice(0, edit.caret).replace(/\s+$/, '');
    return POINT_AFTER.has(before.at(-1) ?? '');
  }
  /** A click or an arrow while writing a formula: puts (or moves) a reference to the cell at the caret. */
  private pointing(target: Cell, extend?: boolean): boolean {
    if (!this.canPoint()) return false;
    const edit = this.edit!;
    const pointSheet = this.sheetId;
    const anchor = extend && edit.point ? edit.point.anchor : target;
    const area = this.geometry().expand(normalArea(anchor, target));
    const prefix = pointSheet !== edit.sheetId ? sheetPrefix(sheetById(this.doc, pointSheet).name) : '';
    const reference = prefix + areaText(area);
    const start = edit.point && edit.caret === edit.point.end ? edit.point.start : edit.caret;
    const end = edit.point && edit.caret === edit.point.end ? edit.point.end : edit.caret;
    const text = edit.text.slice(0, start) + reference + edit.text.slice(end);
    this.edit = { ...edit, text, caret: start + reference.length, point: { start, end: start + reference.length, sheetId: pointSheet, anchor, focus: target }, problem: undefined };
    this.notify();
    return true;
  }
  /** An arrow key while writing: points when it can; otherwise false (the caret moves, or Enter mode commits). */
  pointMove(direction: Direction, extend: boolean): boolean {
    if (!this.canPoint()) return false;
    const edit = this.edit!;
    const from = edit.point ? edit.point.focus : { row: edit.row, column: edit.column };
    const target = this.step(from, direction);
    return this.pointing(target, extend);
  }

  // ---------- clearing, formats, merging, sizes ----------
  /** Clears the selection. Where the filter hides rows only the rows shown are cleared, as in Excel; whole
   * columns keep their column formats then (only their cells' contents are cleared row by row). */
  clear(what: 'contents' | 'formats' | 'all' = 'contents') {
    if (this.edit) return;
    const filtered = this.filteredIn(0, MAX_ROWS - 1).length > 0;
    const areas = !filtered ? this.selection.ranges
      : this.selection.ranges.flatMap(area => (this.isWholeColumns(area) ? (what === 'contents' ? this.shownParts(this.usedPart(area)) : [area]) : this.shownParts(area)));
    this.session.apply(clearAreas(this.doc, this.sheetId, areas, what));
    this.notify();
  }
  styleOf(row: number, column: number): CellStyle | undefined {
    const cell = this.sheet.cells[cellAddress(row, column)];
    const s = cell?.s ?? lineStyle(this.sheet, row, column);
    return s ? this.doc.styles[s] : undefined;
  }
  get activeStyle(): CellStyle { const { row, column } = this.selection.active; return this.styleOf(row, column) ?? {}; }
  restyle(change: (style: CellStyle) => CellStyle, label: string) {
    if (this.edit) this.commitEdit(null);
    // Rows the filter hides keep their look; whole columns are styled as columns.
    const areas = this.selection.ranges.flatMap(area => (this.isWholeColumns(area) ? [area] : this.shownParts(area)));
    this.session.apply(styleAreas(this.doc, this.sheetId, areas, change, label));
    this.notify();
  }
  /** Bold, italic, underline and strike follow the active cell: on when it lacks them, off when it has them. */
  toggleFont(part: 'bold' | 'italic' | 'underline' | 'strike') {
    const on = part === 'underline' ? !this.activeStyle.font?.underline : !this.activeStyle.font?.[part];
    const label = { bold: 'Bold', italic: 'Italic', underline: 'Underline', strike: 'Strikethrough' }[part];
    this.restyle(style => {
      const font = { ...style.font };
      if (part === 'underline') { if (on) font.underline = 'single'; else delete font.underline; }
      else if (on) font[part] = true; else delete font[part];
      return { ...style, font: Object.keys(font).length ? font : undefined };
    }, label);
  }
  setNumberFormat(code: string | undefined, label = 'Number format') {
    this.restyle(style => ({ ...style, numFmt: code, numFmtId: undefined }), label);
  }
  /** More or fewer decimal places on the active cell's format (General becomes 0 or 0.0 from the value shown). */
  changeDecimals(delta: 1 | -1) {
    const { row, column } = this.selection.active;
    const code = this.activeStyle.numFmt || 'General';
    let next: string;
    if (code === 'General') {
      const value = this.session.value(this.sheetId, row, column);
      const places = typeof value === 'number' ? (String(value).split('.')[1]?.length ?? 0) : 0;
      const count = Math.max(0, places + delta);
      next = count ? `0.${'0'.repeat(count)}` : '0';
    } else next = adjustDecimals(code, delta);
    if (next !== code) this.setNumberFormat(next, delta > 0 ? 'More decimals' : 'Fewer decimals');
  }
  setAlign(part: 'horizontal' | 'vertical', value: string | undefined) {
    this.restyle(style => {
      const align = { ...style.align, [part]: value };
      if (value === undefined) delete align[part];
      return { ...style, align: Object.keys(align).length ? align : undefined };
    }, 'Align');
  }
  toggleWrap() {
    const on = !this.activeStyle.align?.wrap;
    this.restyle(style => { const align = { ...style.align }; if (on) align.wrap = true; else delete align.wrap; return { ...style, align: Object.keys(align).length ? align : undefined }; }, on ? 'Wrap text' : 'Stop wrapping text');
  }
  setColor(part: 'text' | 'fill', color: string | undefined) {
    this.restyle(style => {
      if (part === 'fill') return { ...style, fill: color ? { color } : undefined };
      const font = { ...style.font, color };
      if (!color) delete font.color;
      return { ...style, font: Object.keys(font).length ? font : undefined };
    }, part === 'fill' ? 'Fill colour' : 'Text colour');
  }
  /** Borders on the selected areas by position, line style and colour (thin and automatic colour unless chosen). */
  setBorders(kind: BorderKind, line: BorderLine = { style: 'thin' }) {
    if (this.edit) this.commitEdit(null);
    const done = borderAreas(this.doc, this.sheetId, this.selection.ranges, kind, line);
    if (isProblem(done)) this.say(done.problem); else this.applied(done);
  }

  // ---------- fonts ----------
  /** The active cell's font: its own name and size, or the workbook's. */
  get activeFont(): { name: string; size: number; ownName: boolean } {
    const base = this.doc.font ?? DEFAULT_FONT;
    const font = this.activeStyle.font;
    return { name: font?.name ?? base.name, size: font?.size ?? base.size, ownName: font?.name !== undefined };
  }
  /** A font for the selection; undefined returns it to the workbook's font. */
  setFontName(name: string | undefined) {
    const clean = name?.trim().slice(0, 31) || undefined;
    this.restyle(style => {
      const font = { ...style.font, name: clean };
      if (!clean) delete font.name;
      return { ...style, font: Object.keys(font).length ? font : undefined };
    }, 'Font');
  }
  /** A font size in points for the selection (1 to 409, to the half point); a problem when the size is not one. */
  setFontSize(size: number): string | null {
    if (!Number.isFinite(size) || size < MIN_FONT_SIZE || size > MAX_FONT_SIZE) {
      const problem = `A font size is a number from ${MIN_FONT_SIZE} to ${MAX_FONT_SIZE}.`;
      this.say(problem);
      return problem;
    }
    const points = Math.round(size * 2) / 2;
    const base = (this.doc.font ?? DEFAULT_FONT).size;
    this.restyle(style => {
      const font = { ...style.font, size: points };
      if (points === base) delete font.size;
      return { ...style, font: Object.keys(font).length ? font : undefined };
    }, 'Font size');
    return null;
  }
  /** The next size up or down from the active cell's, for the whole selection (as the desktop suite's Grow Font). */
  stepFontSize(direction: 1 | -1) {
    const now = this.activeFont.size;
    const next = stepFontSize(now, direction);
    if (next !== now) this.setFontSize(next);
  }

  // ---------- copying formatting (the format painter) ----------
  /** The look picked up to give to other cells; sticky stays on after each use until it is stopped. */
  painter: { pattern: FormatPattern; sticky: boolean } | null = null;
  startPainter(sticky = false) {
    if (this.edit) this.commitEdit(null);
    const pattern = formatPattern(this.doc, this.sheetId, this.range);
    if ('problem' in pattern) { this.say(pattern.problem); return; }
    this.painter = { pattern, sticky };
    this.notify();
  }
  stopPainter() { if (this.painter) { this.painter = null; this.notify(); } }
  /** Gives the selected area the look picked up (called when a selection ends while the painter is on). */
  paintFormats(): boolean {
    const painter = this.painter;
    if (!painter) return false;
    if (!painter.sticky) this.painter = null;
    const done = paintPattern(this.doc, this.sheetId, this.range, painter.pattern, MAX_ROWS - 1, MAX_COLUMNS - 1);
    if ('problem' in done) { this.say(done.problem); return false; }
    const changed = this.session.apply(done.patch);
    this.selectArea(done.area, { active: this.selection.active });
    if (done.skippedMerges) this.say(`${done.skippedMerges === 1 ? 'One merged area was' : `${done.skippedMerges} merged areas were`} not copied: merging there would lose what the cells hold.`);
    else this.notify();
    return changed;
  }

  /** Merges the selection, or unmerges it when it is merged. Returns the number of cells whose content a merge would
   * lose, without merging, when confirm is not set (the screen asks first). */
  toggleMerge(confirm = false): { needsConfirm: number } | null {
    if (this.edit) this.commitEdit(null);
    const area = this.range;
    const merged = this.geometry().merges.some(item => item.top <= area.bottom && item.bottom >= area.top && item.left <= area.right && item.right >= area.left);
    if (merged) { this.session.apply(unmergeAreas(this.doc, this.sheetId, [area])); this.notify(); return null; }
    const loses = mergeLoses(this.sheet, area);
    if (loses && !confirm) return { needsConfirm: loses };
    if (this.applied(mergeArea(this.doc, this.sheetId, area))) this.selectArea(area);
    return null;
  }
  private applied(patch: SheetPatch | null) { const done = this.session.apply(patch); this.notify(); return done; }
  /** Applies cells just written (typed, pasted or filled) with what tables do after them, in the same step: a header
   * cell renames its column, a row or column written next to a table joins it, new rows take the column formulas. A
   * formula typed into an empty table column fills it as a step of its own, so one undo keeps it in one cell. */
  private appliedWritten(patch: SheetPatch | null, sheetId: string, written: ReadonlyArray<Cell> | (() => Cell[])): boolean {
    if (!patch) return false;
    // Most sheets have no table: the written cells are not even listed then.
    if (!sheetById(this.doc, sheetId).tables?.length) return this.session.apply(patch);
    const follow = followTables(this.doc, sheetId, typeof written === 'function' ? written() : written, this.writtenText(sheetId));
    const done = this.session.apply(follow.patch ? combinePatches(patch.label ?? 'Edit', [patch, follow.patch]) : patch);
    if (done && follow.fill && this.session.apply(follow.fill) && follow.message) this.message = follow.message;
    return done;
  }
  /** What a cell shows now: its own value when it holds one (the engine has not seen a value just typed), else its
   * computed result. */
  private writtenText(sheetId: string) {
    const sheet = sheetById(this.doc, sheetId);
    return (row: number, column: number) => {
      const cell = sheet.cells[cellAddress(row, column)];
      const value = cell && cell.f === undefined ? cell.v : this.session.value(sheetId, row, column);
      return shownText(this.doc, sheet, row, column, () => value);
    };
  }

  // ---------- tables ----------
  /** The table holding the active cell, and its area. */
  get tableHere(): { table: SheetTable; area: Area } | null {
    const { row, column } = this.selection.active;
    return tableAt(this.sheet, row, column);
  }
  /** What Insert > Table offers: the selection, or the block of data around the active cell, and whether its first
   * row looks like column names. Null (said) when it cannot be a table. */
  tableTarget(): { area: Area; header: boolean; name: string } | null {
    if (this.edit) this.commitEdit(null);
    if (this.selection.ranges.length > 1) { this.say('A table is made from one area. Select one area, then try again.'); return null; }
    const here = this.tableHere;
    if (here) { this.say(`This cell is in the table ${here.table.name} already. Its options are in Data > Table.`); return null; }
    const range = this.range, own = this.areaOf(this.selection.active);
    const single = range.top === own.top && range.bottom === own.bottom && range.left === own.left && range.right === own.right;
    const area = single ? currentRegion(this.sheet, own.top, own.left, this.valueAt) : this.usedPart(range);
    return { area, header: guessHeader(this.doc, this.sheet, area, this.valueAt), name: nextTableName(this.doc) };
  }
  /** Why an area cannot be a table, or a table name cannot be used; null when both can. */
  tableProblem(area: Area, name: string): string | null {
    return makeTableProblem(this.doc, this.sheetId, area) ?? (name.trim() ? tableNameProblem(this.doc, name.trim()) : null);
  }
  /** Makes a table, as one step to undo, and selects it. False (said) when it cannot be made. */
  makeTable(area: Area, header: boolean, name?: string): boolean {
    if (this.edit) this.commitEdit(null);
    try {
      const patch = makeTable(this.doc, this.sheetId, area, { header, name, text: this.writtenText(this.sheetId) });
      if (!this.applied({ ...patch, label: 'Make table' })) return false;
      const made = this.tableHere ?? findTable(this.doc, patch.sheets?.[0]?.after.tables?.at(-1)?.name ?? '');
      if (made) this.selectArea(made.area, { active: { row: made.area.top, column: made.area.left } });
      return true;
    } catch (problem) { this.say((problem as Error).message); return false; }
  }
  /** Renames a table and the formulas that name it; the reason when it cannot. */
  renameTable(from: string, to: string): string | null {
    try { this.applied(renameTable(this.doc, from, to)); return null; } catch (problem) { return (problem as Error).message; }
  }
  /** Shows or hides the totals row of the table holding the active cell. */
  setTotalsRow(shown: boolean) {
    if (this.edit) this.commitEdit(null);
    const here = this.tableHere;
    if (!here) return;
    try {
      this.applied(setTotalsRow(this.doc, this.sheetId, here.table.name, shown, column => this.holdsNumbers(here, column)));
    } catch (problem) { this.say((problem as Error).message); }
  }
  /** Turns the table holding the active cell back into plain cells; formulas that named it name its cells. */
  convertTableToRange() {
    if (this.edit) this.commitEdit(null);
    const here = this.tableHere;
    if (!here) return;
    this.applied(convertToRange(this.doc, this.sheetId, here.table.name, this.valueAt));
    this.say(`${here.table.name} is plain cells now. Formulas that named it name its cells; undo brings the table back.`);
  }
  /** Each column of a table with what it means to the other features: the kept meaning, or the app's suggestion
   * (read again only when the sheet changed). */
  tableMeanings(name: string): TableColumnMeaning[] {
    const key = `${this.sheetId}\u0000${name.toLowerCase()}`;
    const version = this.session.version;
    if (this.meaningCache?.key === key && this.meaningCache.version === version) return this.meaningCache.meanings;
    const table = this.sheet.tables?.find(item => item.name.toLowerCase() === name.toLowerCase());
    const meanings = table ? tableMeanings(this.doc, this.sheet, table, this.valueAt) : [];
    this.meaningCache = { key, version, meanings };
    return meanings;
  }
  private meaningCache: { key: string; version: number; meanings: TableColumnMeaning[] } | null = null;
  /** Keeps (or, with null, forgets) what some columns of a table mean, by column name, as one step to undo. */
  setColumnMeanings(table: string, meanings: Record<string, ColumnMeaning | null>, label?: string): boolean {
    if (this.edit) this.commitEdit(null);
    const count = Object.keys(meanings).length;
    try {
      return this.applied(setTableMeanings(this.doc, this.sheetId, table, meanings, label ?? (count === 1 ? 'Column meaning' : 'Column meanings')));
    } catch (problem) { this.say((problem as Error).message); return false; }
  }
  /** What a table column means, said for its name cell ("Calls is a number (count), suggested."); null elsewhere. */
  meaningAt(row: number, column: number): string | null {
    const found = tableAt(this.sheet, row, column);
    if (!found || !found.table.header || row !== found.area.top) return null;
    const item = this.tableMeanings(found.table.name).find(entry => entry.column === column);
    if (!item) return null;
    return `${item.name}: ${meaningSentence(item.meaning)}${item.confirmed ? '' : ' (suggested; confirm it in the column’s menu)'}.`;
  }
  /** Keeps every suggested meaning of a table as it is (Confirm all). */
  confirmMeanings(table: string): boolean {
    const open = this.tableMeanings(table).filter(item => !item.confirmed);
    if (!open.length) return false;
    return this.setColumnMeanings(table, Object.fromEntries(open.map(item => [item.name, item.meaning])), 'Confirm column meanings');
  }
  /** A table column whose data holds numbers and nothing else (its total is a sum; otherwise a count). */
  private holdsNumbers(found: { table: SheetTable; area: Area }, column: number): boolean {
    const top = found.area.top + (found.table.header ? 1 : 0), bottom = found.area.bottom - (found.table.totals ? 1 : 0);
    let numbers = 0;
    for (let row = top; row <= bottom; row++) {
      const value = this.session.value(this.sheetId, row, column);
      if (typeof value === 'number') numbers++;
      else if (value !== undefined && value !== null && value !== '') return false;
    }
    return numbers > 0;
  }
  /** Whether the shown sheet draws its gridlines. */
  get gridlines() { return this.sheet.gridlines !== false; }
  setGridlines(shown: boolean) { this.applied(setGridlines(this.doc, this.sheetId, shown)); }

  // ---------- sheet tabs: order, copies, colour, hiding; each one step to undo ----------
  /** Makes a change to the workbook's sheets: a cell being typed in is entered first; a refusal is said. */
  private sheetChange(make: () => SheetPatch | null): boolean {
    if (this.edit) this.commitEdit(null);
    try { return this.applied(make()); } catch (error) { this.say((error as Error).message); return false; }
  }
  /** Moves a sheet to a place among all the sheets (hidden ones count). */
  moveSheet(sheetId: string, to: number) { return this.sheetChange(() => moveSheet(this.doc, sheetId, to)); }
  /** Moves a sheet past the next shown tab on one side (hidden sheets keep their places). */
  moveSheetBy(sheetId: string, step: 1 | -1) {
    const at = this.doc.sheets.findIndex(sheet => sheet.id === sheetId);
    const next = this.neighbour(at, step);
    return next < 0 ? false : this.moveSheet(sheetId, next);
  }
  /** Whether a sheet has a shown tab on that side to move past. */
  canMoveSheet(sheetId: string, step: 1 | -1) { return this.neighbour(this.doc.sheets.findIndex(sheet => sheet.id === sheetId), step) >= 0; }
  private neighbour(at: number, step: 1 | -1) {
    if (at < 0) return -1;
    for (let index = at + step; index >= 0 && index < this.doc.sheets.length; index += step) if (!this.doc.sheets[index].state) return index;
    return -1;
  }
  /** Copies a sheet after itself and shows the copy. Returns the copy's id. */
  duplicateSheet(sheetId: string, newId = newSheetId()): string | null {
    return this.sheetChange(() => duplicateSheet(this.doc, sheetId, newId)) ? newId : null;
  }
  setTabColor(sheetId: string, color: string | undefined) { return this.sheetChange(() => setTabColor(this.doc, sheetId, color)); }
  setSheetHidden(sheetId: string, hidden: boolean) { return this.sheetChange(() => setSheetHidden(this.doc, sheetId, hidden)); }
  /** The sheets a person can show again (a sheet hidden by the file's own code is not one). */
  get hiddenSheets() { return this.doc.sheets.filter(sheet => sheet.state === 'hidden'); }
  /** Freezes the rows above and the columns left of the active cell (or the top row / first column). */
  freeze(kind: 'here' | 'row' | 'column' | 'none') {
    const { row, column } = this.selection.active;
    const [rows, columns] = kind === 'here' ? [row, column] : kind === 'row' ? [1, 0] : kind === 'column' ? [0, 1] : [0, 0];
    this.applied(setFreeze(this.doc, this.sheetId, rows, columns));
  }
  /** Sets the width (pixels) of columns: the selected whole columns when the dragged one is among them. */
  resizeColumns(columns: number[], pixels: number) { this.applied(setLineSizes(this.doc, this.sheetId, 'columns', columns, pixelCharacters(Math.max(0, pixels)))); }
  /** Sets rows' height by hand, or (undefined) lets them follow their text again: fitted now, as both suites do. */
  resizeRows(rows: number[], points: number | undefined) {
    const patch = setLineSizes(this.doc, this.sheetId, 'rows', rows, points);
    if (patch) { this.applied(patch); return; }
    if (points === undefined) { this.session.fitRowsNow(this.sheetId, rows); this.notify(); }
  }
  /** Autofit: each column to its own width (pixels), as one change. */
  fitColumns(widths: ReadonlyMap<number, number>) {
    this.applied(setEachLineSize(this.doc, this.sheetId, 'columns', new Map([...widths].map(([column, pixels]) => [column, pixelCharacters(Math.max(0, pixels))]))));
  }
  /** The columns a resize applies to: all selected whole columns when the one dragged is selected, else that one. */
  resizeTargets(axis: 'columns' | 'rows', index: number): number[] {
    const areas = this.selection.ranges.filter(area => (axis === 'columns' ? this.isWholeColumns(area) && index >= area.left && index <= area.right : this.isWholeRows(area) && index >= area.top && index <= area.bottom));
    if (!areas.length) return [index];
    const out = new Set<number>();
    for (const area of areas) for (let i = axis === 'columns' ? area.left : area.top; i <= (axis === 'columns' ? area.right : area.bottom) && out.size < 20_000; i++) out.add(i);
    return [...out];
  }

  // ---------- rows, columns and cells ----------
  /** The one selected area a structure change acts on, or null (said to the person) when several are selected. */
  private oneArea(action: string): Area | null {
    if (this.edit) this.commitEdit(null);
    if (this.selection.ranges.length > 1) { this.say(`${action} works on one selected area. Select one area, then try again.`); return null; }
    return this.range;
  }
  /** The lines of an area on an axis. An area that spans every line on that axis (rows asked for while whole columns
   * are selected) means the active cell's line, which is what a person intends. */
  lineSpan(axis: ShiftAxis, area = this.range): [number, number] {
    const active = this.selection.active;
    if (axis === 'rows') return this.isWholeColumns(area) ? [active.row, active.row] : [area.top, area.bottom];
    return this.isWholeRows(area) ? [active.column, active.column] : [area.left, area.right];
  }
  private shifted(shift: Shift): boolean {
    try {
      const patch = shiftCells(this.doc, shift);
      if (patch) this.marquee = null;
      return this.applied(patch);
    } catch (problem) { this.say((problem as Error).message); return false; }
  }
  /** Inserts as many rows (above or below) or columns (left or right) as the selection spans. */
  insertLines(axis: ShiftAxis, side: 'before' | 'after') {
    const area = this.oneArea('Inserting');
    if (!area) return;
    const [from, to] = this.lineSpan(axis, area);
    const at = side === 'before' ? from : to + 1;
    if (at >= (axis === 'rows' ? MAX_ROWS : MAX_COLUMNS)) { this.say(axis === 'rows' ? 'There is no room below the last row.' : 'There is no room right of the last column.'); return; }
    this.shifted({ sheet: this.sheetId, axis, at, count: to - from + 1 });
  }
  deleteLines(axis: ShiftAxis) {
    const area = this.oneArea('Deleting');
    if (!area) return;
    const [from, to] = this.lineSpan(axis, area);
    const hidden = axis === 'rows' ? this.filteredIn(from, to) : [];
    if (!hidden.length) { this.shifted({ sheet: this.sheetId, axis, at: from, count: -(to - from + 1) }); return; }
    // Rows the filter hides stay: only the rows shown are deleted (as in Excel), one block at a time from the bottom so
    // the blocks above keep their places, and undone as one change.
    const blocks = this.shownParts({ top: from, left: 0, bottom: to, right: 0 }).reverse();
    const count = blocks.reduce((sum, block) => sum + block.bottom - block.top + 1, 0);
    this.grouped(count === 1 ? 'Delete row' : 'Delete rows', blocks.map(block => () => shiftCells(this.doc, { sheet: this.sheetId, axis: 'rows', at: block.top, count: -(block.bottom - block.top + 1) })));
  }
  /** Changes made one after another as one undo step; when one fails, those made are taken back and the reason said. */
  private grouped(label: string, steps: Array<() => SheetPatch | null>): boolean {
    const done: SheetPatch[] = [];
    try {
      for (const step of steps) { const patch = step(); if (patch) done.push(patch); }
    } catch (problem) {
      for (const patch of done.reverse()) applyPatch(this.doc, patch, true);
      this.say((problem as Error).message);
      return false;
    }
    const patch = combinePatches(label, done);
    if (patch) this.marquee = null;
    return this.applied(patch);
  }
  /** Inserts empty cells where the selection is, moving the cells below down (or those to the right, right). With whole
   * rows or columns selected it inserts those lines, as both suites do. */
  insertCells(direction: 'down' | 'right') {
    const area = this.oneArea('Inserting');
    if (!area) return;
    if (this.isWholeRows(area)) { this.insertLines('rows', 'before'); return; }
    if (this.isWholeColumns(area)) { this.insertLines('columns', 'before'); return; }
    this.shifted(direction === 'down' ? this.cellShift('rows', area, area.bottom - area.top + 1) : this.cellShift('columns', area, area.right - area.left + 1));
  }
  /** Deletes the selected cells, moving the cells below up (or those to the right, left). */
  deleteCells(direction: 'up' | 'left') {
    const area = this.oneArea('Deleting');
    if (!area) return;
    if (this.isWholeRows(area)) { this.deleteLines('rows'); return; }
    if (this.isWholeColumns(area)) { this.deleteLines('columns'); return; }
    this.shifted(direction === 'up' ? this.cellShift('rows', area, -(area.bottom - area.top + 1)) : this.cellShift('columns', area, -(area.right - area.left + 1)));
  }
  private cellShift(axis: ShiftAxis, area: Area, count: number): Shift {
    return { sheet: this.sheetId, axis, at: axis === 'rows' ? area.top : area.left, count, band: axis === 'rows' ? { from: area.left, to: area.right } : { from: area.top, to: area.bottom } };
  }
  /** Hides the rows (or columns) of every selected area. */
  hideLines(axis: ShiftAxis) {
    if (this.edit) this.commitEdit(null);
    const lines = new Set<number>();
    for (const area of this.selection.ranges) {
      const [from, to] = this.lineSpan(axis, area);
      if (lines.size + to - from + 1 > 100_000) { this.say(`That hides more than 100,000 ${axis}. Select fewer, then try again.`); return; }
      for (let line = from; line <= to; line++) lines.add(line);
    }
    this.applied(setLinesHidden(this.doc, this.sheetId, axis, [...lines], true));
  }
  /** The hidden rows (or columns) inside the selection and in the runs that touch its edges. */
  hiddenNear(axis: ShiftAxis): number[] {
    const hidden = new Set(Object.entries(this.sheet[axis] ?? {}).filter(([, line]) => line.hidden).map(([key]) => Number(key)));
    if (!hidden.size) return [];
    const out = new Set<number>();
    for (const area of this.selection.ranges) {
      let from = axis === 'rows' ? area.top : area.left, to = axis === 'rows' ? area.bottom : area.right;
      while (from > 0 && hidden.has(from - 1)) from--;
      while (hidden.has(to + 1)) to++;
      for (const line of hidden) if (line >= from && line <= to) out.add(line);
    }
    return [...out].sort((a, b) => a - b);
  }
  showLines(axis: ShiftAxis) {
    if (this.edit) this.commitEdit(null);
    const lines = this.hiddenNear(axis);
    if (!lines.length) { this.say(`No hidden ${axis} in or next to the selection.`); return; }
    this.applied(setLinesHidden(this.doc, this.sheetId, axis, lines, false));
  }

  // ---------- filling ----------
  /** Fill down, right, up or left: copies the edge line of the selection (or the line next to a single line). */
  fill(direction: FillDirection) {
    const area = this.oneArea('Fill');
    if (!area) return;
    const areas = edgeFill(area, direction);
    if (!areas) { this.say({ down: 'There is no row above to copy.', up: 'There is no row below to copy.', right: 'There is no column to the left to copy.', left: 'There is no column to the right to copy.' }[direction]); return; }
    this.filledFrom(areas.source, areas.target, 'copy');
  }
  /** Series: continues the filled cells at the start of the selection into the rest of it. */
  fillSeries() {
    const area = this.oneArea('Series');
    if (!area) return;
    const areas = seriesFill(this.doc, this.sheetId, area);
    if (!areas) { this.say('Select the first values of a series and the empty cells after them, then choose Series.'); return; }
    this.filledFrom(areas.source, areas.target, 'series');
  }
  /** The fill handle: grows the selection to the target, continuing a series where the cells make one (toggle swaps
   * series and copies). The target becomes the selection. */
  fillTo(target: Area, toggle: boolean) {
    const area = this.oneArea('Fill');
    if (!area || !this.filledFrom(area, target, toggle ? 'toggle' : 'auto')) return;
    this.selectArea(target, { active: this.selection.active });
  }
  /** True when the fill could be made (it may change nothing); otherwise the reason is said. */
  private filledFrom(source: Area, target: Area, mode: FillMode): boolean {
    const problem = fillProblem(this.doc, this.sheetId, source, target);
    if (problem) { this.say(problem); return false; }
    const hidden = new Set(this.filteredIn(Math.min(source.top, target.top), Math.max(source.bottom, target.bottom)));
    const patch = fillArea(this.doc, this.sheetId, source, target, mode, hidden.size ? { skipRow: row => hidden.has(row) } : {});
    if (patch) this.marquee = null;
    this.appliedWritten(patch, this.sheetId, () => areaCells(target));
    this.notify();
    return true;
  }

  // ---------- undo ----------
  // A message about the last change (a count, a refusal) no longer describes the sheet after undo or redo, so it goes.
  undo() { if (this.edit) { this.cancelEdit(); return; } this.marquee = null; const patch = this.session.undo(); if (patch) { this.message = null; this.reveal(patch); } this.notify(); }
  redo() { if (this.edit) return; const patch = this.session.redo(); if (patch) { this.message = null; this.reveal(patch); } this.notify(); }
  /** After undo/redo, the sheet the change was on is shown. */
  private reveal(patch: SheetPatch) {
    const sheet = patch.cells[0]?.sheet ?? patch.sheets?.[0]?.sheet;
    if (sheet && sheet !== this.sheetId) this.showSheet(sheet);
  }

  // ---------- copy and paste ----------
  /** Copies the selection: the text and an HTML table both suites paste, and our own block (with formulas and styles)
   * for a paste in this app. Several separate areas cannot be copied together (as in both suites). */
  copy(cut = false): ClipboardPayload | null {
    if (this.edit) return null;
    // A new copy, cut or paste makes the last clipboard message old.
    this.clearMessage();
    if (this.selection.ranges.length > 1) { this.say('That command cannot be used on several separate areas. Select one area and copy again.'); return null; }
    const area = this.usedPart(this.range);
    if ((area.bottom - area.top + 1) * (area.right - area.left + 1) > 2_000_000) { this.say('That area is too large to copy (more than two million cells). Copy a smaller area.'); return null; }
    const parts = this.shownParts(area);
    const skips = parts.length !== 1 || parts[0].top !== area.top || parts[0].bottom !== area.bottom;
    if (skips && cut) { this.say('The filter hides some of these rows, and cutting would move them too. Copy the rows shown instead, or clear the filter first.'); return null; }
    if (skips && !parts.length) { this.say('The filter hides every row of the selection: there is nothing shown to copy.'); return null; }
    // Rows the filter hides are not copied (as in Excel); each formula still moves from its own row.
    const clip = skips ? this.shownClip(parts) : copyArea(this.doc, this.sheetId, area, this.valueAt);
    if (cut) clip.cut = true;
    const payload = this.clipboardText(clip, area);
    lastClip = { clip, text: payload.text };
    this.marquee = { sheetId: this.sheetId, area, cut };
    this.notify();
    return payload;
  }
  private shownClip(parts: Area[]): Clip {
    const pieces = parts.map(part => copyArea(this.doc, this.sheetId, part, this.valueAt));
    const rowsFrom = parts.flatMap(part => Array.from({ length: part.bottom - part.top + 1 }, (_, i) => part.top + i));
    // Each part's rules sit where its rows land in the copied block.
    let offset = 0;
    const rules = pieces.flatMap((piece, index) => {
      const at = offset;
      offset += parts[index].bottom - parts[index].top + 1;
      return (piece.rules ?? []).map(rule => ({ ...rule, rows: rule.rows + at }));
    });
    return { rows: pieces.flatMap(piece => piece.rows), origin: pieces[0].origin, rowsFrom, columns: pieces[0].columns, ...(rules.length ? { rules } : {}) };
  }
  /** A whole column or row copies only as far as the data goes. */
  private usedPart(area: Area): Area {
    if (!this.isWholeColumns(area) && !this.isWholeRows(area)) return area;
    const used = this.extent();
    return { top: area.top, left: area.left, bottom: this.isWholeColumns(area) ? Math.max(area.top, used.rows - 1) : area.bottom, right: this.isWholeRows(area) ? Math.max(area.left, used.columns - 1) : area.right };
  }
  private clipboardText(clip: Clip, area: Area): ClipboardPayload {
    const geometry = this.geometry();
    const lines: string[] = [], rows: string[] = [];
    clip.rows.forEach(line => {
      const texts = line.map((item, j) => {
        const width = pixelCharacters(geometry.columns.size(area.left + j));
        return item.value === undefined || item.value === null ? '' : shownCell(item.value as never, item.style, Math.max(width, 255)).text;
      });
      lines.push(texts.map(tsvField).join('\t'));
      rows.push(`<tr>${line.map((item, j) => `<td${cellCss(item.style)}>${escapeHtml(texts[j])}</td>`).join('')}</tr>`);
    });
    return { text: lines.join('\r\n') + (lines.length ? '\r\n' : ''), html: `<meta charset="utf-8"><table data-source="gods-eye-sheet">${rows.join('')}</table>` };
  }
  /** What the clipboard holds: a copy or a cut made in a sheet of this app (recognised by its text), or text from
   * another app. */
  clipboardKind(text: string): 'copy' | 'cut' | 'text' {
    if (lastClip && text === lastClip.text) return lastClip.clip.cut ? 'cut' : 'copy';
    return 'text';
  }
  /** The clipboard's block: whether it is a copy or a cut from a sheet here, or text from another app, and its size;
   * null when it holds nothing to paste. */
  clipboardShape(payload: { text: string; cells?: string[][] }): { kind: 'copy' | 'cut' | 'text'; rows: number; columns: number } | null {
    const kind = this.clipboardKind(payload.text);
    if (kind !== 'text' && lastClip) {
      const rows = lastClip.clip.rows;
      return rows.length ? { kind, rows: rows.length, columns: Math.max(0, ...rows.map(line => line.length)) } : null;
    }
    const grid = payload.cells ?? parseTsv(payload.text);
    if (!grid.length || (grid.length === 1 && grid[0].every(item => item === ''))) return null;
    return { kind, rows: grid.length, columns: Math.max(...grid.map(line => line.length)) };
  }
  /** Pastes at the selection. Our own copy (recognised by its text) keeps formulas and styles; anything else is read as
   * typed text, cell by cell, from its HTML table or its tab-separated text. Paste special options (what to paste, a
   * sum with the cells there, skipping empty cells, transposing) apply to a copy, not a cut, as in Excel. */
  paste(payload: { text: string; html?: string; cells?: string[][] }, mode: PasteWhat | PasteOptions = 'all') {
    if (this.edit) return;
    this.clearMessage();
    const options: PasteOptions = typeof mode === 'string' ? { what: mode } : mode;
    const special = options.what !== 'all' || Boolean(options.operation || options.skipBlanks || options.transpose);
    const target = this.range;
    if (lastClip && payload.text === lastClip.text) {
      const clip = lastClip.clip;
      const ownCut = Boolean(clip.cut) && clip.origin?.doc === this.doc.id;
      if (ownCut && special) { this.say('Paste special works on a copy: a cut moves its cells as they are. Copy the cells, then paste special.'); return; }
      // A cut from another workbook pastes as a copy: its cells stay where they were.
      const result = pasteClip(this.doc, this.sheetId, target, clip.cut && !ownCut ? { ...clip, cut: false } : clip, options);
      if (clip.cut) { lastClip = null; this.marquee = null; }
      this.finishPaste(result);
      return;
    }
    const grid = payload.cells ?? parseTsv(payload.text);
    if (!grid.length) return;
    if (options.what === 'formats' || options.what === 'columnWidths' || options.what === 'notes') {
      this.say(`${options.what === 'formats' ? 'Formats' : options.what === 'notes' ? 'Notes' : 'Column widths'} can be pasted only from cells copied in a sheet here: this came from another app, which gives only its text.`);
      return;
    }
    const height = grid.length, width = Math.max(...grid.map(line => line.length));
    if (height * width > 2_000_000) { this.say('That paste is too large (more than two million cells). Paste a smaller block.'); return; }
    const top = target.top, left = target.left;
    const rows = options.transpose ? width : height, columns = options.transpose ? height : width;
    if (top + rows > MAX_ROWS || left + columns > MAX_COLUMNS) { this.say('That paste does not fit: it would go past the last row or column.'); return; }
    const valuesOnly = options.what === 'values' || options.what === 'valuesAndNumbers';
    if (options.operation || options.skipBlanks || options.transpose) {
      this.finishPaste(pasteClip(this.doc, this.sheetId, target, typedClip(grid, valuesOnly, { dayFirst: this.dayFirst }), options));
      return;
    }
    const entries: Array<{ row: number; column: number; raw: string }> = [];
    grid.forEach((line, i) => line.forEach((raw, j) => entries.push({ row: top + i, column: left + j, raw: valuesOnly && raw.startsWith('=') ? `'${raw}` : raw })));
    const patch = enterText(this.doc, this.sheetId, entries, { dayFirst: this.dayFirst });
    if (this.appliedWritten(patch ? { ...patch, label: 'Paste' } : null, this.sheetId, entries)) this.selectArea({ top, left, bottom: top + height - 1, right: left + width - 1 });
    this.notify();
  }
  /** Pastes formulas that show the copied cells (Paste link). */
  pasteLinks(payload: { text: string }) {
    if (this.edit) return;
    this.clearMessage();
    if (!lastClip || payload.text !== lastClip.text) { this.say('Links can be pasted only to cells copied from this workbook.'); return; }
    const done = pasteLinks(this.doc, this.sheetId, this.range, lastClip.clip);
    if ('problem' in done) { this.say(done.problem); return; }
    this.finishPaste(done);
  }
  private finishPaste(result: PasteResult) {
    if (this.appliedWritten(result.patch, this.sheetId, () => areaCells(result.area))) this.selectArea(result.area, { active: { row: result.area.top, column: result.area.left } });
    if (result.leftText) {
      this.say(`${result.leftText === 1 ? 'One cell was' : `${result.leftText.toLocaleString('en-US')} cells were`} left as ${result.leftText === 1 ? 'it was' : 'they were'}: a sum works on numbers, and ${result.leftText === 1 ? 'it holds' : 'they hold'} text, TRUE or FALSE, or an error.`);
    }
    this.notify();
  }
  clearMarquee() { if (this.marquee) { this.marquee = null; this.notify(); } }

  // ---------- rows the filter hides ----------
  /** The rows the filter hides from top to bottom, in order. */
  private filteredIn(top: number, bottom: number): number[] {
    const out: number[] = [];
    for (const [key, line] of Object.entries(this.sheet.rows ?? {})) { const row = Number(key); if (line.filtered && row >= top && row <= bottom) out.push(row); }
    return out.sort((a, b) => a - b);
  }
  /** An area as the runs of rows the filter shows (the whole area when it hides none of them). */
  private shownParts(area: Area): Area[] {
    const hidden = this.filteredIn(area.top, area.bottom);
    if (!hidden.length) return [area];
    const parts: Area[] = [];
    let top = area.top;
    for (const row of hidden) { if (row > top) parts.push({ ...area, top, bottom: row - 1 }); top = row + 1; }
    if (top <= area.bottom) parts.push({ ...area, top });
    return parts;
  }

  // ---------- sort ----------
  private readonly valueAt: ValueAt = (row, column) => this.session.value(this.sheetId, row, column);
  /** The area a sort acts on, and whether its first row is a header: the filter's area when the active cell is in it,
   * else the block of data around the active cell, else the selection. When the selection is part of a wider block, the
   * block is taken (widened is true) so rows stay together; the screen shows that choice before sorting. Null (said)
   * when there is nothing to sort. */
  sortTarget(): { area: Area; header: boolean; widened?: true } | null {
    if (this.edit) this.commitEdit(null);
    if (this.selection.ranges.length > 1) { this.say('Sorting works on one selected area. Select one area, then try again.'); return null; }
    const active = this.selection.active;
    // In a table: its data rows, under its header (a totals row stays put).
    const table = this.tableHere;
    if (table) {
      const top = table.area.top + (table.table.header ? 1 : 0), bottom = table.area.bottom - (table.table.totals ? 1 : 0);
      if (bottom < top) { this.say(`The table ${table.table.name} has no data rows to sort.`); return null; }
      return { area: { ...table.area, top: table.table.header ? table.area.top : top, bottom }, header: table.table.header };
    }
    const filter = this.filterArea;
    if (filter && active.row >= filter.top && active.row <= filter.bottom && active.column >= filter.left && active.column <= filter.right) return { area: filter, header: true };
    const range = this.range, own = this.areaOf(active);
    const single = range.top === own.top && range.bottom === own.bottom && range.left === own.left && range.right === own.right;
    const area = single ? currentRegion(this.sheet, active.row, active.column, this.valueAt) : this.usedPart(range);
    if (area.top === area.bottom && area.left === area.right && !this.filled(area.top, area.left)) { this.say('There is nothing here to sort. Select a cell in your data, then sort.'); return null; }
    if (!single && !this.isWholeRows(range)) {
      // Sorting some columns of a table alone would split its rows: take in the block when it reaches past them.
      const block = currentRegion(this.sheet, area.top, area.left, this.valueAt);
      const wider = block.left < area.left || block.right > area.right;
      if (wider && block.top <= area.top && block.bottom >= area.bottom) {
        const widened = { top: Math.min(block.top, area.top), left: block.left, bottom: block.bottom, right: block.right };
        return { area: widened, header: guessHeader(this.doc, this.sheet, widened, this.valueAt), widened: true };
      }
    }
    return { area, header: guessHeader(this.doc, this.sheet, area, this.valueAt) };
  }

  /** Sorts an area by its keys. True when it could be sorted (it may already be in order). */
  sortWith(area: Area, keys: SortKey[], header: boolean): boolean {
    if (this.edit) this.commitEdit(null);
    try {
      const patch = sortArea(this.doc, this.sheetId, area, keys, header, this.valueAt);
      if (patch) this.marquee = null;
      this.applied(patch);
      return true;
    } catch (problem) { this.say((problem as Error).message); return false; }
  }
  // ---------- data cleanup (C1d-3) ----------
  /** How many rows under the header repeat an earlier one, for the dialog to say before anything is removed. */
  duplicateCount(area: Area, options: DuplicateOptions): { rows: number; repeats: number } | { problem: string } {
    const problem = duplicatesProblem(this.doc, this.sheetId, area, options, this.valueAt);
    if (problem) return { problem };
    const { rows, repeats } = repeatedRows(this.doc, this.sheetId, area, options, this.valueAt);
    return { rows, repeats: repeats.length };
  }
  /** Removes the repeated rows; says how many went and how many stay. False (said) when it cannot be done. */
  removeDuplicates(area: Area, options: DuplicateOptions): boolean {
    if (this.edit) this.commitEdit(null);
    try {
      const done = removeDuplicateRows(this.doc, this.sheetId, area, options, this.valueAt);
      if (done.patch) this.marquee = null;
      this.applied(done.patch);
      this.say(duplicatesDoneText(done.removed, done.kept));
      return true;
    } catch (problem) { this.say((problem as Error).message); return false; }
  }
  /** The cells Split text acts on: the selected cells of one column; one cell selected takes the block of data around
   * it in that column. Null (said) when the selection is not one column. */
  splitTarget(): Area | null {
    if (this.edit) this.commitEdit(null);
    if (this.selection.ranges.length > 1) { this.say('Split text works on one selected area. Select cells in one column, then try again.'); return null; }
    const range = this.range, active = this.selection.active;
    if (range.left !== range.right) { this.say('Select cells in one column to split their text.'); return null; }
    if (range.top === range.bottom) {
      const block = currentRegion(this.sheet, active.row, active.column, this.valueAt);
      return { top: block.top, bottom: block.bottom, left: active.column, right: active.column };
    }
    // A whole column splits as far as the data goes.
    return this.usedPart(range);
  }
  /** What splitting would do, or why it cannot be done. */
  splitPreview(area: Area, options: SplitOptions): SplitPlan | { problem: string } {
    try { return splitPlan(this.doc, this.sheetId, area, { ...options, dayFirst: this.dayFirst }, this.valueAt); }
    catch (problem) { return { problem: (problem as Error).message }; }
  }
  /** Splits the text; false (said) when it cannot be done. */
  splitText(area: Area, options: SplitOptions): boolean {
    if (this.edit) this.commitEdit(null);
    try {
      const done = splitText(this.doc, this.sheetId, area, { ...options, dayFirst: this.dayFirst }, this.valueAt);
      if (!done.patch) return true;
      this.marquee = null;
      // New number and date columns are made wide enough to read at once, in the same step to undo: a split writes many
      // values the person has not typed, and a row of ####### would hide what it did.
      const written = done.patch.cells.flatMap(change => {
        const at = change.sheet === this.sheetId ? parseAddress(change.address) : null;
        return at ? [{ row: at.row, column: at.column, cell: change.after }] : [];
      });
      const widths = widthsForNumbers(this.doc, this.sheet, written, this.session.measure);
      const widen = widths.size ? setEachLineSize(this.doc, this.sheetId, 'columns', new Map([...widths].map(([column, pixels]) => [column, pixelCharacters(pixels)]))) : null;
      this.applied(combinePatches(done.patch.label, [done.patch, widen]));
      const { rows, width } = done.plan;
      const cells = `${rows.length.toLocaleString('en-US')} ${rows.length === 1 ? 'cell' : 'cells'}`;
      this.say(`${cells} split into ${width} columns, ${columnName(area.left)} to ${columnName(area.left + width - 1)}.`);
      return true;
    } catch (problem) { this.say((problem as Error).message); return false; }
  }
  /** Trims spaces in the selected cells' text: at the ends, and runs of spaces inside made one. */
  trimSpaces(): void {
    if (this.edit) this.commitEdit(null);
    const areas = this.selection.ranges.map(range => this.usedPart(range));
    const done = trimSpaces(this.doc, this.sheetId, areas);
    this.applied(done.patch);
    this.say(done.changed ? `Spaces were trimmed in ${done.changed.toLocaleString('en-US')} ${done.changed === 1 ? 'cell' : 'cells'}.` : 'No cell here has extra spaces.');
  }

  // ---------- notes ----------
  /** The note at a place on the shown sheet (a merged area's note is on its first cell). */
  noteAt(row: number, column: number): SheetNote | undefined { return sheetNoteAt(this.sheet, row, column); }

  // ---------- cell rules (data validation, F-407 C1d-4a) ----------
  private readonly read = (sheetId: string, row: number, column: number) => this.session.value(sheetId, row, column);
  /** The rule on a cell of the shown sheet. */
  ruleAt(row: number, column: number): SheetValidation | undefined { return this.sheet.validations?.length ? sheetRuleAt(this.sheet, row, column) : undefined; }
  /** The rules on any cell of the selection. */
  get selectionRules(): SheetValidation[] { return rulesIn(this.sheet, this.selection.ranges); }
  /** Sets one rule on the selected cells, or on `areas` (their other rules give way), or removes the rules from them
   * (null). */
  setRule(rule: Omit<SheetValidation, 'areas'> | null, areas: Area[] = this.selection.ranges): boolean {
    const where = areas.map(area => areaText(area)).join(', ');
    const patch = setRule(this.doc, this.sheetId, areas, rule);
    if (!patch) { this.say(rule ? `${where} already ${areas.length === 1 && areas[0].top === areas[0].bottom && areas[0].left === areas[0].right ? 'has' : 'have'} this rule.` : `${where} has no rule to remove.`); return false; }
    this.session.apply(patch);
    this.say(rule ? `${where} now ${rule.kind === 'list' ? 'offers a list' : 'checks what is typed'}. Undo takes it back.` : `Removed the rules from ${where}. Undo takes them back.`);
    return true;
  }
  /** Checks a typed value against the rules of the cells it goes to: the reason to refuse it, a warning to show, and the
   * cells the engine must check once it has computed (formulas, and rules with formulas). */
  private checkTyped(sheet: SheetData, targets: ReadonlyArray<Cell>, text: string): { refuse?: string; warn?: string; later: Cell[] } {
    const formula = text.startsWith('=') && text.length > 1;
    const value = formula ? null : readTyped(text, { formulas: false, dayFirst: this.dayFirst }).value;
    const raw = typeof value === 'string' ? undefined : text.trim();
    const later: Cell[] = [];
    const lists: ListCache = new Map();
    let refuse: string | undefined, warn: string | undefined;
    for (const cell of targets) {
      const rule = sheetRuleAt(sheet, cell.row, cell.column);
      if (!rule) continue;
      if (formula) { later.push(cell); continue; }
      const verdict = checkValue(this.doc, sheet, rule, cell.row, cell.column, value, this.read, raw, lists);
      if (verdict === null) { later.push(cell); continue; }
      if (verdict) continue;
      const reason = ruleReason(this.doc, sheet, rule, cell.row, cell.column, this.read);
      const where = targets.length > 1 ? `${cellAddress(cell.row, cell.column)}: ` : '';
      if (!rule.invalid) { refuse = `${where}${reason} Escape keeps the cell as it was.`; break; }
      if (rule.invalid !== 'quiet') warn ??= `${cellAddress(cell.row, cell.column)} keeps a value its rule does not take. ${reason}`;
    }
    return { refuse, warn, later };
  }
  /** Checks written cells once the engine has computed them. A refused value is taken back when nothing was changed
   * after it; otherwise it stays, marked, and the message says so. */
  private async checkLater(sheetId: string, cells: ReadonlyArray<Cell>, patch: SheetPatch | undefined) {
    try {
      await this.session.engine.whenIdle();
      const sheet = this.doc.sheets.find(item => item.id === sheetId);
      if (!sheet) return;
      const failed: Array<{ cell: Cell; rule: SheetValidation }> = [];
      for (const cell of cells) {
        const rule = sheetRuleAt(sheet, cell.row, cell.column);
        if (!rule) continue;
        const value = storedToScalar(this.session.value(sheetId, cell.row, cell.column));
        let verdict = checkValue(this.doc, sheet, rule, cell.row, cell.column, value, this.read);
        if (verdict === null) {
          const anchor = ruleAnchor(rule);
          const [result] = await this.session.engine.probe(sheetId, ruleFormula(rule), [anchor.row, anchor.column], [[cell.row, cell.column]]);
          verdict = passes(result);
        }
        if (!verdict) failed.push({ cell, rule });
      }
      if (!failed.length) return;
      const first = failed.find(item => !item.rule.invalid) ?? failed.find(item => item.rule.invalid !== 'quiet');
      if (!first) return;
      const where = cellAddress(first.cell.row, first.cell.column);
      const reason = ruleReason(this.doc, sheet, first.rule, first.cell.row, first.cell.column, this.read);
      if (!first.rule.invalid && patch && this.session.retract(patch)) { this.say(`${where} was not changed: its rule does not take that value. ${reason}`); return; }
      this.say(`${where} keeps a value its rule does not take. ${reason}`);
    } catch {
      // The engine stopped: the status line says so; the value stays as written.
    }
  }

  /** Cells whose values their rules do not take, by sheet, found after each change for the grid's marks. */
  private readonly marks = new Map<string, { version: number; invalid: Set<number>; cut: boolean }>();
  private marking = new Set<string>();
  /** Whether a cell of the shown sheet holds a value its rule does not take (the grid marks it). Found in the
   * background after each change; until then the last marks show. */
  invalidAt(row: number, column: number): boolean {
    const sheet = this.sheet;
    if (!sheet.validations?.length) return false;
    const known = this.marks.get(sheet.id);
    if ((!known || known.version !== this.session.version) && !this.marking.has(sheet.id)) {
      this.marking.add(sheet.id);
      setTimeout(() => { void this.findInvalid(sheet.id); }, 0);
    }
    return known?.invalid.has(row * MAX_COLUMNS + column) ?? false;
  }
  /** Whether the marks stop short of the sheet's last cells (more than MARK_LIMIT cells have rules and values). */
  get marksCut(): boolean { return this.marks.get(this.sheetId)?.cut ?? false; }
  /** Why a cell's value does not pass its rule, or undefined when it passes (or is not checked yet). */
  invalidReason(row: number, column: number): string | undefined {
    const rule = this.ruleAt(row, column);
    return rule && this.invalidAt(row, column) ? ruleReason(this.doc, this.sheet, rule, row, column, this.read) : undefined;
  }
  /** Settles when the shown sheet's marks are current (for tests and for a check before a file is written). */
  async marksReady(): Promise<void> {
    for (let round = 0; round < 20; round++) {
      await this.session.engine.whenIdle();
      const known = this.marks.get(this.sheetId);
      if (!this.sheet.validations?.length || (known && known.version === this.session.version && !this.marking.has(this.sheetId))) return;
      if (!this.marking.has(this.sheetId)) { this.marking.add(this.sheetId); await this.findInvalid(this.sheetId); }
      else await new Promise(resolve => setTimeout(resolve, 5));
    }
  }
  private async findInvalid(sheetId: string) {
    try {
      await this.session.engine.whenIdle();
      const version = this.session.version;
      const sheet = this.doc.sheets.find(item => item.id === sheetId);
      if (!sheet) { this.marks.delete(sheetId); return; }
      const invalid = new Set<number>();
      const lists: ListCache = new Map();
      const asks = new Map<SheetValidation, Array<[number, number]>>();
      let checked = 0, cut = false;
      for (const [address, cell] of Object.entries(sheet.validations?.length ? sheet.cells : {})) {
        if (cell.v === undefined && cell.f === undefined) continue;
        const at = parseAddress(address);
        const rule = at ? sheetRuleAt(sheet, at.row, at.column) : undefined;
        if (!at || !rule) continue;
        if (++checked > MARK_LIMIT) { cut = true; break; }
        const value = storedToScalar(this.session.value(sheetId, at.row, at.column));
        const verdict = checkValue(this.doc, sheet, rule, at.row, at.column, value, this.read, undefined, lists);
        if (verdict === false) invalid.add(at.row * MAX_COLUMNS + at.column);
        if (verdict === null) { const list = asks.get(rule) ?? []; list.push([at.row, at.column]); asks.set(rule, list); }
      }
      for (const [rule, cells] of asks) {
        const anchor = ruleAnchor(rule);
        const results = await this.session.engine.probe(sheetId, ruleFormula(rule), [anchor.row, anchor.column], cells);
        cells.forEach(([row, column], index) => { if (!passes(results[index])) invalid.add(row * MAX_COLUMNS + column); });
      }
      const before = this.marks.get(sheetId);
      this.marks.set(sheetId, { version, invalid, cut });
      if (!before || before.cut !== cut || before.invalid.size !== invalid.size || [...invalid].some(key => !before.invalid.has(key))) this.notify();
    } catch {
      // The engine stopped: nothing is marked until it computes again.
      this.marks.set(sheetId, { version: this.session.version, invalid: new Set(), cut: false });
    } finally {
      this.marking.delete(sheetId);
    }
  }

  // ---------- format rules (F-407 C1d-4b) ----------
  /** The rule being written in the format rules panel, shown on the grid as it will look: in place of the rule at
   * `index`, or first (a new rule). It changes nothing until it is saved. */
  private draftRule: { sheetId: string; index: number | null; rule: SheetFormatRule } | null = null;
  private draftSerial = 0;
  /** The rules a sheet shows: its own, with the draft in its place. */
  formatRulesOf(sheet: SheetData = this.sheet): readonly SheetFormatRule[] {
    const rules = sheet.formatRules ?? [];
    const draft = this.draftRule;
    if (!draft || draft.sheetId !== sheet.id) return rules;
    if (draft.index === null) return [draft.rule, ...rules];
    return rules.map((rule, index) => (index === draft.index ? draft.rule : rule));
  }
  /** Shows a rule being written on the grid (null stops). */
  previewFormatRule(draft: { index: number | null; rule: SheetFormatRule } | null) {
    const next = draft ? { sheetId: this.sheetId, ...draft } : null;
    if (JSON.stringify(next) === JSON.stringify(this.draftRule)) return;
    this.draftRule = next;
    this.draftSerial++;
    this.notify();
  }
  /** The format rules that cover any cell of the selection, with their places in the sheet's list. */
  get selectionFormatRules(): Array<{ rule: SheetFormatRule; index: number }> { return formatRulesIn(this.sheet, this.selection.ranges); }
  /** Whether a rule's cells show dates (its first cell has a date format), so its values read back as dates. */
  holdsDates(areas: readonly string[]): boolean {
    const area = areas.length ? parseArea(areas[0]) : null;
    const code = area ? this.styleOf(area.top, area.left)?.numFmt : undefined;
    return Boolean(code && isDateFormat(code));
  }
  private formatPatch(patch: SheetPatch | null, done: string): boolean {
    if (!patch) return false;
    this.session.apply(patch);
    this.say(`${done} Undo takes it back.`);
    return true;
  }
  addFormatRule(rule: SheetFormatRule): boolean { return this.formatPatch(addFormatRule(this.doc, this.sheetId, rule), `Added a format rule on ${rule.areas.join(', ')}.`); }
  changeFormatRule(index: number, rule: SheetFormatRule): boolean { return this.formatPatch(changeFormatRule(this.doc, this.sheetId, index, rule), 'Changed the format rule.'); }
  deleteFormatRule(index: number): boolean { return this.formatPatch(deleteFormatRule(this.doc, this.sheetId, index), 'Deleted the format rule.'); }
  moveFormatRule(index: number, to: number): boolean { return this.formatPatch(moveFormatRule(this.doc, this.sheetId, index, to), to < index ? 'Moved the format rule up: it wins over the rules below it.' : 'Moved the format rule down.'); }
  /** Takes the selected cells out of every format rule, or removes every rule from the sheet. */
  clearFormatRules(scope: 'selection' | 'sheet'): boolean {
    const patch = clearFormatRules(this.doc, this.sheetId, scope === 'sheet' ? null : this.selection.ranges);
    if (!patch) { this.say(scope === 'sheet' ? 'This sheet has no format rules.' : 'The selected cells have no format rules.'); return false; }
    return this.formatPatch(patch, scope === 'sheet' ? 'Cleared the format rules from this sheet.' : 'Cleared the format rules from the selected cells.');
  }

  /** Looks worked out for one state of a sheet (its version, the draft and the day), in blocks of cells. */
  private looks: LooksState | null = null;
  /** The last state's looks, shown while the current one's blocks are worked out (no flash after an edit). */
  private looksBefore: LooksState | null = null;
  private todayKnown = { serial: todaySerial(), at: Date.now() };
  private get today(): number {
    if (Date.now() - this.todayKnown.at > 30_000) this.todayKnown = { serial: todaySerial(), at: Date.now() };
    return this.todayKnown.serial;
  }
  private looksState(sheet: SheetData): LooksState {
    const today = this.today;
    const key = `${sheet.id}|${this.session.version}|${this.draftSerial}|${today}`;
    if (this.looks?.key === key) return this.looks;
    if (this.looks?.tiles.size && this.looks.sheetId === sheet.id) this.looksBefore = this.looks;
    else if (this.looksBefore?.sheetId !== sheet.id) this.looksBefore = null;
    const source: LookSource = {
      doc: this.doc, sheet, rules: this.formatRulesOf(sheet), read: this.read, today,
      valueCells: () => this.valueCells(sheet.id),
      probe: (formula, anchor, cells) => this.session.engine.probe(sheet.id, formula, anchor, cells),
    };
    this.looks = { key, sheetId: sheet.id, evaluator: new FormatRuleLooks(source, MAX_COLUMNS), tiles: new Map(), pending: new Set(), running: false };
    return this.looks;
  }
  /** The cells of a sheet that hold values: written cells, and the cells formulas spill into. */
  private *valueCells(sheetId: string): Generator<readonly [number, number]> {
    const sheet = this.doc.sheets.find(item => item.id === sheetId);
    if (!sheet) return;
    for (const [address, cell] of Object.entries(sheet.cells)) {
      if (cell.v === undefined && cell.f === undefined) continue;
      const at = parseAddress(address);
      if (at) yield [at.row, at.column];
    }
    for (const [key, result] of this.session.engine.sheetResults(sheetId)) if (result.from) yield [Math.floor(key / MAX_COLUMNS), key % MAX_COLUMNS];
  }
  /** The look the format rules give a cell of the shown sheet. Worked out in the background, a block at a time, after
   * each change; until a block is ready, its last look shows. */
  ruleLook(row: number, column: number): RuleLook | undefined {
    const sheet = this.sheet;
    if (!sheet.formatRules?.length && this.draftRule?.sheetId !== sheet.id) return undefined;
    const state = this.looksState(sheet);
    const tile = lookTile(row, column);
    const ready = state.tiles.get(tile);
    if (ready) return ready.get(row * MAX_COLUMNS + column);
    if (!state.pending.has(tile)) { state.pending.add(tile); this.runLooks(state); }
    return this.looksBefore?.tiles.get(tile)?.get(row * MAX_COLUMNS + column);
  }
  private runLooks(state: LooksState) {
    if (state.running) return;
    state.running = true;
    setTimeout(() => { void this.workLooks(state); }, 0);
  }
  private async workLooks(state: LooksState) {
    try {
      await this.session.engine.whenIdle();
      while (this.looks === state) {
        const tile = [...state.pending].find(item => !state.tiles.has(item));
        if (tile === undefined) break;
        let found: Map<number, RuleLook>;
        try { found = await state.evaluator.block(lookTileArea(tile)); } catch { found = new Map(); }
        state.tiles.set(tile, found);
        state.pending.delete(tile);
      }
    } finally {
      state.running = false;
    }
    if (this.looks === state) {
      if (state.pending.size) this.runLooks(state);
      else this.notify();
    }
  }
  /** Settles when the looks of the blocks drawn so far are worked out (for tests and captures). */
  async ruleLooksReady(): Promise<void> {
    for (let round = 0; round < 400; round++) {
      await this.session.engine.whenIdle();
      const state = this.looks;
      if (!state || (!state.pending.size && !state.running)) return;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  }

  /** The list of the active cell (a merged area's first cell), when its rule is a list: its items, or null when they
   * come from a formula the window cannot list. */
  get listHere(): { rule: SheetValidation; items: ListItem[] | null; cell: Cell } | null {
    const area = this.areaOf(this.selection.active);
    const rule = this.ruleAt(area.top, area.left);
    if (!rule || rule.kind !== 'list') return null;
    return { rule, items: listItems(this.doc, this.sheet, rule, area.top, area.left, this.read), cell: { row: area.top, column: area.left } };
  }
  /** The cell whose list button shows: the active cell (a merged area's first cell) when its rule is a list that shows
   * its button, and no cell is being written. Cheap: the grid asks on each frame. */
  get listButtonHere(): Cell | null {
    if (this.edit || !this.sheet.validations?.length) return null;
    const area = this.areaOf(this.selection.active);
    const rule = this.ruleAt(area.top, area.left);
    return rule?.kind === 'list' && rule.arrow !== false ? { row: area.top, column: area.left } : null;
  }
  /** Writes a list item in the active cell (a choice from its list: it passes by itself). */
  chooseListItem(item: ListItem): boolean {
    const here = this.listHere;
    if (!here) return false;
    if (this.edit) this.cancelEdit();
    const { row, column } = here.cell;
    let raw: string;
    if (typeof item.value === 'number') {
      const typed = readTyped(item.text, { formulas: false, dayFirst: this.dayFirst }).value;
      raw = typeof typed === 'number' && Math.abs(typed - item.value) < 1e-9 * Math.max(1, Math.abs(item.value)) ? item.text : String(item.value);
    } else if (typeof item.value === 'boolean') raw = item.value ? 'TRUE' : 'FALSE';
    else {
      const text = typeof item.value === 'string' ? item.value : item.text;
      raw = readTyped(text, { formulas: false }).value === text ? text : `'${text}`;
    }
    const patch = enterText(this.doc, this.sheetId, [{ row, column, raw }], { dayFirst: this.dayFirst });
    if (!patch) { this.notify(); return false; }
    const written = this.appliedWritten({ ...patch, label: `Choose from the list in ${cellAddress(row, column)}` }, this.sheetId, [{ row, column }]);
    this.notify();
    return written;
  }
  /** The help text of the active cell's rule (shown while the cell is selected), if it has one. */
  get ruleHelpHere(): { title?: string; text: string } | null {
    const area = this.areaOf(this.selection.active);
    const help = this.ruleAt(area.top, area.left)?.help;
    return help && !help.hidden && (help.text || help.title) ? { title: help.title, text: help.text } : null;
  }
  /** Writes a cell's note (on this sheet, or the sheet a note box was opened on); text with only spaces deletes it.
   * False (said) when the text is too long to keep. */
  writeNote(row: number, column: number, text: string, sheetId = this.sheetId): boolean {
    if (this.edit) this.commitEdit(null);
    try { this.applied(setNote(this.doc, sheetId, row, column, text)); return true; }
    catch (problem) { this.say((problem as Error).message); return false; }
  }
  /** How many cells of the selection hold a note. */
  get selectedNotes(): number { return notedCells(this.sheet, this.selection.ranges).length; }
  /** Deletes the notes in the selection (Clear > Notes), and says how many went. */
  deleteNotes(): void {
    if (this.edit) this.commitEdit(null);
    const done = removeNotes(this.doc, this.sheetId, this.selection.ranges);
    this.applied(done.patch);
    this.say(done.removed ? `${done.removed.toLocaleString('en-US')} ${done.removed === 1 ? 'note was' : 'notes were'} deleted.` : 'No cell here has a note.');
  }

  /** The text of an area's first row, cell by cell, to name the columns of a sort (empty where a cell is empty). */
  headerTexts(area: Area): string[] {
    return Array.from({ length: area.right - area.left + 1 }, (_, i) => shownText(this.doc, this.sheet, area.top, area.left + i, this.valueAt));
  }

  // ---------- filter ----------
  /** The sheet's own filter area (a table's filter is not it). */
  get filterArea(): Area | null { return this.sheet.filter ? parseArea(this.sheet.filter) : null; }
  get filterRules(): Record<string, FilterRule> { return this.sheet.filterRules ?? {}; }
  /** The sheet's filter (no table given) or a table's, with its area and rules by column. */
  filterOf(table?: string): FilterView | null { return filterOf(this.sheet, table); }
  /** The filter a cell is in: its table's, else the sheet's. */
  filterAt(row: number, column: number): FilterView | null { return filterAt(this.sheet, row, column); }
  /** The filter the menus act on: the active cell's table's (with or without its buttons shown), else the sheet's. */
  get filterHere(): { table?: string; view: FilterView | null } {
    const here = this.tableHere;
    if (here) return { table: here.table.name, view: this.filterOf(here.table.name) };
    return { view: this.filterOf() };
  }
  /** How many rows a filter shows, of how many (null when no rule hides anything). */
  filterCounts(table?: string) { return filterCounts(this.sheet, table); }
  /** What the status line counts: the active cell's filter when its rules hide rows, else the first filter on the
   * sheet that hides any (the sheet's own, then each table's). */
  get filterStatus(): { table?: string; shown: number; total: number } | null {
    const here = this.filterHere;
    const own = here.view ? this.filterCounts(here.table) : null;
    if (own) return { ...(here.table ? { table: here.table } : {}), ...own };
    for (const view of filterViews(this.sheet)) {
      const counts = this.filterCounts(view.table);
      if (counts) return { ...(view.table ? { table: view.table } : {}), ...counts };
    }
    return null;
  }
  /** The values a filter column shows, for its list. */
  filterValues(column: number, table?: string) { return filterValues(this.doc, this.sheetId, column, this.valueAt, table); }
  /** Makes a filter on the selection (or the data around the active cell), or removes the sheet's filter. In a table it
   * shows or hides the table's filter buttons (Excel's Ctrl+Shift+L in a table); hiding them shows every row again. */
  toggleFilter() {
    if (this.edit) this.commitEdit(null);
    const here = this.tableHere;
    if (here) {
      if (!here.table.header) { this.say(`The table ${here.table.name} has no header row, so it has no filter buttons.`); return; }
      const shown = here.table.buttons !== false;
      this.applied(setTableFilter(this.doc, this.sheetId, here.table.name, shown ? null : {}, this.valueAt, shown ? 'Hide filter buttons' : 'Show filter buttons'));
      return;
    }
    if (this.sheet.filter) { this.applied(setFilter(this.doc, this.sheetId, null, {}, this.valueAt, 'Remove filter')); return; }
    if (this.selection.ranges.length > 1) { this.say('A filter works on one area. Select one area, then try again.'); return; }
    const area = filterAreaFor(this.sheet, this.usedPart(this.range), this.selection.active, this.valueAt);
    if (!area) { this.say('There is nothing here to filter. Select a cell in your data, then make the filter.'); return; }
    const table = this.tablesIn(area);
    if (table) { this.say(`This area holds the table ${table}, which has filter buttons of its own. Select a cell outside it, or use the table’s buttons.`); return; }
    this.applied(setFilter(this.doc, this.sheetId, area, {}, this.valueAt, 'Create filter'));
  }
  private tablesIn(area: Area): string | null {
    for (const table of this.sheet.tables ?? []) {
      const other = parseArea(table.ref);
      if (other && other.left <= area.right && area.left <= other.right && other.top <= area.bottom && area.top <= other.bottom) return table.name;
    }
    return null;
  }
  /** Sets (or, with no rule, removes) one column's rule of a filter (the sheet's, or the named table's), and hides the
   * rows the rules leave out. */
  setFilterRule(column: number, rule: FilterRule | undefined, table?: string) {
    const view = this.filterOf(table);
    if (!view) return;
    const rules = { ...view.rules };
    const same = JSON.stringify(rules[String(column)]) === JSON.stringify(rule);
    if (ruleIsEmpty(rule)) delete rules[String(column)]; else rules[String(column)] = rule!;
    // The same rule again applies it to the values now.
    this.setRules(view, rules, same ? 'Reapply filter' : ruleIsEmpty(rule) ? 'Clear filter' : 'Filter');
  }
  /** Applies a table column's menu as one step: its filter rule (undefined keeps it; null clears it) and what the
   * column means (undefined keeps it). False when nothing changed. */
  applyTableColumn(table: string, column: number, change: { rule?: FilterRule | null; meaning?: ColumnMeaning }): boolean {
    if (this.edit) this.commitEdit(null);
    const view = this.filterOf(table);
    const name = this.sheet.tables?.find(item => item.name.toLowerCase() === table.toLowerCase())?.columns[column - (view?.area.left ?? 0)];
    if (!view || !name) return false;
    const rules = { ...view.rules };
    if (change.rule !== undefined) { if (ruleIsEmpty(change.rule ?? undefined)) delete rules[String(column)]; else rules[String(column)] = change.rule!; }
    const meanings = change.meaning ? { [name]: cleanMeaning(change.meaning) } : undefined;
    const label = change.rule === undefined ? (meanings ? 'Column meaning' : 'Reapply filter')
      : meanings ? 'Filter and column meaning' : ruleIsEmpty(change.rule ?? undefined) ? 'Clear filter' : 'Filter';
    try {
      return this.applied(setTableFilter(this.doc, this.sheetId, table, rules, this.valueAt, label, meanings));
    } catch (problem) { this.say((problem as Error).message); return false; }
  }
  private setRules(view: FilterView, rules: Record<string, FilterRule>, label: string, area = view.area) {
    try {
      this.applied(view.table ? setTableFilter(this.doc, this.sheetId, view.table, rules, this.valueAt, label) : setFilter(this.doc, this.sheetId, area, rules, this.valueAt, label));
    } catch (problem) { this.say((problem as Error).message); }
  }
  /** Applies a filter's rules again to the values now; the sheet's filter also takes in rows typed just under it (as in
   * Excel; a table takes them in as it grows). */
  reapplyFilter(table?: string) {
    const view = this.filterOf(table);
    if (!view) return;
    this.setRules(view, view.rules, 'Reapply filter', view.table ? view.area : grownFilterArea(this.sheet, view.area, this.valueAt));
  }
  /** Shows every row a filter hides again and keeps the filter. */
  clearFilterRules(table?: string) {
    const view = this.filterOf(table);
    if (view) this.setRules(view, {}, 'Clear filter');
  }
  /** Keeps only the rows whose value in this column is the active cell's: in the cell's table, or the sheet's filter
   * (made first when there is none). */
  filterByActiveValue() {
    if (this.edit) this.commitEdit(null);
    const { row, column } = this.selection.active;
    const here = this.tableHere;
    let view: FilterView | null = here ? this.filterOf(here.table.name) : this.filterOf();
    if (here && !view) {
      if (!here.table.header) { this.say(`The table ${here.table.name} has no header row, so it cannot be filtered.`); return; }
      // Its buttons are hidden: they come back with the rule.
      view = { table: here.table.name, area: { ...here.area, bottom: here.area.bottom - (here.table.totals ? 1 : 0) }, rules: {} };
    }
    if (!view) {
      const area = filterAreaFor(this.sheet, this.areaOf({ row, column }), { row, column }, this.valueAt);
      if (!area || area.top === area.bottom) { this.say('There is no data around this cell to filter.'); return; }
      // The block's first row becomes its header, as when a filter is made; a cell in it has no value to filter by.
      view = { area, rules: {} };
    }
    const { area } = view;
    if (row <= area.top || row > area.bottom || column < area.left || column > area.right) {
      this.say(row === area.top && column >= area.left && column <= area.right ? (view.table ? 'That cell holds a column name. Choose a cell below it.' : 'That cell is the filter’s header. Choose a cell below it.')
        : view.table ? 'That cell is in the totals row. Choose a cell in the table’s data rows.' : 'That cell is outside the filter. Choose a cell in the filtered rows.');
      return;
    }
    const text = shownText(this.doc, this.sheet, row, column, this.valueAt);
    const rule: FilterRule = text ? { values: [text] } : { values: [], blanks: true };
    this.setRules(view, { ...view.rules, [String(column)]: rule }, 'Filter by this value');
  }

  // ---------- the name box ----------
  /** Goes to an address, an area, "Sheet!A1" or a defined name. A message when it is none of those. */
  // ---------- find and replace ----------
  /** Whether a search should look only in the selection: it covers more than one cell (as in Excel). */
  get selectionIsArea(): boolean {
    const ranges = this.selection.ranges;
    if (ranges.length > 1) return true;
    const merged = this.areaOf(this.selection.active), range = ranges[0];
    return !(range.top === merged.top && range.bottom === merged.bottom && range.left === merged.left && range.right === merged.right);
  }
  /** The matches in this sheet, in its selection, or in every sheet of the workbook. */
  find(options: FindOptions, within: 'sheet' | 'selection' | 'workbook', limit?: number): FindResult | { problem: string } {
    const sheets = within === 'workbook' ? this.doc.sheets.map(sheet => sheet.id) : [this.sheetId];
    const areas = within === 'selection' ? this.selection.ranges : undefined;
    return findCells(this.doc, options, { sheets, areas },
      sheetId => (row, column) => this.session.value(sheetId, row, column),
      sheetId => this.session.engine.sheetResults(sheetId).keys(), limit);
  }
  /** Shows a match: its sheet, and the cell selected (the selection a search looks in is kept when it is there). */
  goToHit(hit: FindHit, keepSelection = false) {
    if (hit.sheetId !== this.sheetId) this.showSheet(hit.sheetId);
    const selection = this.selection;
    if (keepSelection && selection.ranges.some(area => hit.row >= area.top && hit.row <= area.bottom && hit.column >= area.left && hit.column <= area.right)) {
      const index = selection.ranges.findIndex(area => hit.row >= area.top && hit.row <= area.bottom && hit.column >= area.left && hit.column <= area.right);
      this.set({ ...selection, active: { row: hit.row, column: hit.column }, index });
      return;
    }
    this.select({ row: hit.row, column: hit.column });
  }
  /** Replaces the matches in these cells (one undo step) and says what could not be replaced. */
  replace(hits: FindHit[], options: FindOptions, replacement: string): ReplaceOutcome | { problem: string } {
    if (this.edit) this.cancelEdit();
    const outcome = replaceCells(this.doc, hits, options, replacement, checkFormula, { dayFirst: this.dayFirst });
    if ('problem' in outcome) return outcome;
    if (outcome.patch) { this.marquee = null; this.applied(outcome.patch); }
    return outcome;
  }

  goTo(text: string): string | null {
    const trimmed = text.trim();
    if (!trimmed) return null;
    const bang = trimmed.lastIndexOf('!');
    const sheetName = bang > 0 ? trimmed.slice(0, bang).replace(/^'(.*)'$/, '$1').replace(/''/g, "'") : null;
    const where = bang > 0 ? trimmed.slice(bang + 1) : trimmed;
    const sheet = sheetName ? this.doc.sheets.find(item => item.name.toLowerCase() === sheetName.toLowerCase()) : undefined;
    if (sheetName && !sheet) return `There is no sheet called “${sheetName}”.`;
    const area = parseArea(where.replace(/\$/g, '').toUpperCase());
    if (area) { if (sheet) this.showSheet(sheet.id); this.selectArea(area); this.goneTo = this.selection; return null; }
    const table = !sheetName ? findTable(this.doc, trimmed) : null;
    if (table) {
      const data = { ...table.area, top: table.area.top + (table.table.header ? 1 : 0), bottom: table.area.bottom - (table.table.totals ? 1 : 0) };
      this.showSheet(table.sheet.id);
      this.selectArea(data.bottom >= data.top ? data : table.area);
      this.goneTo = this.selection;
      return null;
    }
    // A name: this sheet's own first, then the workbook's, then another sheet's own (when only one sheet has it).
    const own = !sheetName ? findName(this.doc, trimmed, this.sheet.name) : sheet ? findName(this.doc, where, sheet.name) : undefined;
    const elsewhere = !sheetName && !own ? this.doc.names.filter(item => item.sheet && item.name.toLowerCase() === trimmed.toLowerCase()) : [];
    const name = own ?? (elsewhere.length === 1 ? elsewhere[0] : undefined);
    if (name) return this.goToName(name);
    return `“${trimmed}” is not a cell, an area, a table or a defined name.`;
  }
  /** Selects the cells a name stands for (said when it stands for a value or a formula). */
  goToName(item: DefinedName): string | null {
    const target = nameTarget(this.doc, item);
    if (!target) return `The name “${item.name}” stands for ${item.formula.replace(/^=/, '')}, not for cells.`;
    if (target.sheet.id !== this.sheetId) this.showSheet(target.sheet.id);
    this.selectArea(target.area);
    this.goneTo = this.selection;
    return null;
  }
  /** Enter in the name box: go to a cell, an area, a table or a name; a new name names the selected cells (Excel's
   * name box). The problem to show, or null. */
  nameBoxEnter(text: string): string | null {
    if (this.edit) this.commitEdit(null);
    const trimmed = text.trim();
    const gone = this.goTo(trimmed);
    if (!gone || /[!:$]/.test(trimmed) || parseArea(trimmed.toUpperCase())) return gone;
    const problem = nameProblem(this.doc, trimmed);
    if (problem === NAME_RULE) return `${gone} To name the selected cells, use a name that starts with a letter or an underscore and has no spaces.`;
    if (problem) return problem;
    if (this.selection.ranges.length > 1) return 'A name stands for one area. Select one area, then type the name.';
    const area = this.range;
    if (!this.addName({ name: trimmed, refersTo: areaFormula(this.sheet.name, area) })) return this.message;
    this.say(`“${trimmed}” now stands for ${areaText(area)}. Use it in formulas, or type it in the name box to come back here.`);
    return null;
  }

  // ---------- named ranges (F-407 C1d-3c) ----------
  /** The names people manage, A to Z. */
  get definedNames(): DefinedName[] { return shownNames(this.doc).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || (a.sheet ?? '').localeCompare(b.sheet ?? '')); }
  /** How many formulas use each name. */
  nameUseCounts(): Map<DefinedName, number> { return nameUseCounts(this.doc); }
  /** Cells as a name's formula writes them, for the selection (one area). */
  get selectionFormula(): string { return areaFormula(this.sheet.name, this.range); }
  addName(input: NameInput): boolean {
    if (this.edit) this.commitEdit(null);
    try {
      const { patch, item } = addName(this.doc, input, this.sheet.name);
      if (!this.applied(patch)) return false;
      this.say(`Added the name “${item.name}”. Undo takes it back.`);
      return true;
    } catch (problem) { this.say((problem as Error).message); return false; }
  }
  /** Renames a name or changes what it stands for; formulas that use it follow a new name. */
  changeName(old: DefinedName, next: { name: string; refersTo: string }): boolean {
    if (this.edit) this.commitEdit(null);
    try {
      const done = changeName(this.doc, old, next, this.sheet.name);
      if (!done.patch) { this.say('Nothing changed.'); return true; }
      if (!this.applied(done.patch)) return false;
      const formulas = (n: number) => `${n.toLocaleString('en-US')} formula${n === 1 ? '' : 's'}`;
      const renamed = done.item.name !== old.name;
      this.say(renamed
        ? `Renamed “${old.name}” to “${done.item.name}”${done.renamed ? ` in ${formulas(done.renamed)}` : ''}.${done.kept ? ` ${formulas(done.kept)} that give${done.kept === 1 ? 's' : ''} itself “${done.item.name}” as a LET or LAMBDA name kept “${old.name}”.` : ''} Undo takes it back.`
        : `“${done.item.name}” now stands for ${done.item.formula}. Undo takes it back.`);
      return true;
    } catch (problem) { this.say((problem as Error).message); return false; }
  }
  deleteName(item: DefinedName): boolean {
    if (this.edit) this.commitEdit(null);
    const patch = deleteNames(this.doc, [item]);
    if (!patch) { this.say(`The name “${item.name}” is no longer in this workbook.`); return false; }
    if (!this.applied(patch)) return false;
    this.say(`Deleted the name “${item.name}”. Undo takes it back.`);
    return true;
  }
  /** The same name in the workbook as it is now (after an undo or a change behind a dialog), or undefined. */
  currentName(item: Pick<DefinedName, 'name' | 'sheet'>): DefinedName | undefined { return this.doc.names.find(entry => sameName(entry, item)); }
  get nameBoxText(): string {
    const range = this.range;
    // A name that stands for exactly the selected cells is shown, as in both suites.
    if (this.selection.ranges.length === 1 && this.doc.names.length) { const named = nameFor(this.doc, this.sheet.name, range); if (named) return named.name; }
    const merged = this.areaOf(this.selection.active);
    const single = range.top === merged.top && range.bottom === merged.bottom && range.left === merged.left && range.right === merged.right;
    if (single) return cellAddress(this.selection.active.row, this.selection.active.column);
    if (this.isWholeColumns(range) && !this.isWholeRows(range)) return `${areaText(range).replace(/\d+/g, '')}`;
    if (this.isWholeRows(range) && !this.isWholeColumns(range)) return `${range.top + 1}:${range.bottom + 1}`;
    return areaText(range);
  }

  // ---------- the status line ----------
  /** Sum, average and counts of the selection, from the cells that hold something (so whole columns cost what they hold). */
  stats(): { count: number; numbers: number; sum: number; average?: number; min?: number; max?: number } | null {
    const ranges = this.selection.ranges;
    const single = ranges.length === 1 && ranges[0].top === ranges[0].bottom && ranges[0].left === ranges[0].right;
    if (single) return null;
    let count = 0, numbers = 0, sum = 0, min = Infinity, max = -Infinity;
    const seen = new Set<number>();
    const visit = (row: number, column: number, value: StoredScalar | undefined) => {
      const key = row * MAX_COLUMNS + column;
      if (seen.has(key) || !ranges.some(area => row >= area.top && row <= area.bottom && column >= area.left && column <= area.right)) return;
      seen.add(key);
      if (value === undefined || value === null || value === '') return;
      count++;
      if (typeof value === 'number') { numbers++; sum += value; min = Math.min(min, value); max = Math.max(max, value); }
    };
    for (const [key, result] of this.session.engine.sheetResults(this.sheetId)) visit(Math.floor(key / MAX_COLUMNS), key % MAX_COLUMNS, result.v);
    for (const [address, cell] of Object.entries(this.sheet.cells)) {
      const match = /^([A-Z]+)(\d+)$/.exec(address);
      if (!match) continue;
      const column = [...match[1]].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1;
      visit(Number(match[2]) - 1, column, cell.f !== undefined ? this.session.value(this.sheetId, Number(match[2]) - 1, column) : cell.v);
    }
    return numbers ? { count, numbers, sum, average: sum / numbers, min, max } : { count, numbers, sum };
  }

  /** The cell under edit's stored content, for the formula bar when not editing. */
  activeCell(): SheetCell | undefined { const { row, column } = this.selection.active; return this.sheet.cells[cellAddress(row, column)]; }
}

/** A formula checked before it is written: the text to write (with missing closing brackets added) or the problem. */
export function checkFormula(text: string): string | { problem: string } {
  const attempt = (candidate: string) => { try { parseFormula(candidate); return null; } catch (problem) { return problem instanceof FormulaSyntaxError ? problem : problem as Error; } };
  const first = attempt(text);
  if (!first) return text;
  let open = 0, quoted = false, sheetQuoted = false;
  for (const char of text) {
    if (char === '"' && !sheetQuoted) quoted = !quoted;
    else if (char === "'" && !quoted) sheetQuoted = !sheetQuoted;
    else if (!quoted && !sheetQuoted && char === '(') open++;
    else if (!quoted && !sheetQuoted && char === ')') open--;
  }
  if (open > 0 && open < 50) {
    const closed = text + ')'.repeat(open);
    if (!attempt(closed)) return closed;
  }
  return { problem: `There is a problem with this formula: ${first.message}` };
}

/** One more or one fewer decimal place in each part of a number format. */
export function adjustDecimals(code: string, delta: 1 | -1): string {
  return code.split(';').map(section => {
    if (/[dmyhs]/i.test(section.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, ''))) return section;
    const match = /([0#?])(?:\.([0#?]*))?(?=[^0#?.]*$|E|%|\s|_|\)|"|$)/.exec(section);
    if (!match) return section;
    const places = match[2] ?? '';
    const next = delta > 0 ? `${places}0` : places.slice(0, -1);
    const replacement = `${match[1]}${next ? `.${next}` : ''}`;
    return section.slice(0, match.index) + replacement + section.slice(match.index + match[0].length);
  }).join(';');
}

const isProblem = (value: unknown): value is { problem: string } => typeof value === 'object' && value !== null && typeof (value as { problem?: unknown }).problem === 'string';

// ---------- clipboard text ----------
/** A cell's text in tab-separated text: quoted when it holds a tab, a line break or a quote (as both suites write). */
const tsvField = (text: string) => (/[\t\r\n"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
/** Tab-separated text as rows of cells, reading quoted cells with line breaks; a last empty line is dropped. */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', i = 0, quoted = false, fieldStart = true;
  while (i < text.length) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { field += '"'; i += 2; continue; }
      if (char === '"') { quoted = false; i++; continue; }
      field += char; i++; continue;
    }
    if (char === '"' && fieldStart) { quoted = true; fieldStart = false; i++; continue; }
    if (char === '\t') { row.push(field); field = ''; fieldStart = true; i++; continue; }
    if (char === '\r' || char === '\n') {
      row.push(field); rows.push(row); row = []; field = ''; fieldStart = true;
      i += char === '\r' && text[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    field += char; fieldStart = false; i++;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}
const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** The few styles both suites read from a pasted table: weight, slant, colours, alignment. */
function cellCss(style: CellStyle | undefined): string {
  if (!style) return '';
  const parts: string[] = [];
  if (style.font?.bold) parts.push('font-weight:bold');
  if (style.font?.italic) parts.push('font-style:italic');
  if (style.font?.underline) parts.push('text-decoration:underline');
  if (style.font?.color && /^#[0-9a-f]{6}$/i.test(style.font.color)) parts.push(`color:${style.font.color}`);
  if (style.fill?.color && /^#[0-9a-f]{6}$/i.test(style.fill.color)) parts.push(`background-color:${style.fill.color}`);
  const horizontal = style.align?.horizontal;
  if (horizontal === 'left' || horizontal === 'right' || horizontal === 'center') parts.push(`text-align:${horizontal}`);
  return parts.length ? ` style="${parts.join(';')}"` : '';
}
/** Reads an HTML table from the clipboard as rows of cell text, honouring merged cells (colspan/rowspan). */
export function htmlTableCells(html: string, parse: (html: string) => Document): string[][] | null {
  if (!/<table/i.test(html)) return null;
  const table = parse(html).querySelector('table');
  if (!table) return null;
  const grid: string[][] = [];
  const taken: boolean[][] = [];
  Array.from(table.querySelectorAll('tr')).forEach((tr, rowIndex) => {
    grid[rowIndex] ??= []; taken[rowIndex] ??= [];
    let column = 0;
    for (const cell of Array.from(tr.children)) {
      if (!/^t[dh]$/i.test(cell.tagName)) continue;
      while (taken[rowIndex][column]) column++;
      const text = (cell as HTMLElement).innerText ?? cell.textContent ?? '';
      const colspan = Math.max(1, Math.min(1000, Number(cell.getAttribute('colspan')) || 1)), rowspan = Math.max(1, Math.min(1000, Number(cell.getAttribute('rowspan')) || 1));
      grid[rowIndex][column] = text.replace(/ /g, ' ').replace(/\r\n?/g, '\n').trim();
      for (let r = 0; r < rowspan; r++) for (let c = 0; c < colspan; c++) {
        grid[rowIndex + r] ??= []; taken[rowIndex + r] ??= [];
        taken[rowIndex + r][column + c] = true;
        if (r || c) grid[rowIndex + r][column + c] = '';
      }
      column += colspan;
    }
  });
  return grid.map(line => Array.from(line, item => item ?? ''));
}

/** Every cell of an area, top row first. */
function areaCells(area: Area): Cell[] {
  const out: Cell[] = [];
  for (let row = area.top; row <= area.bottom; row++) for (let column = area.left; column <= area.right; column++) out.push({ row, column });
  return out;
}
