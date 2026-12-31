import { applyPatch, copyName, moveSheet, removeSheet, renameSheet, setSheetFields, sheetNameProblem, styleAt, writeCells, type SheetPatch } from '../../../sheets/shared/sheetOps';
import { cellAddress, parseAddress, parseArea, tableId, type CellStyle, type DefinedName, type SheetCell, type SheetData, type SheetDocument, type SheetLine, type SheetNote, type SheetTable, type StoredScalar } from '../../../sheets/shared/sheetDocument';
import { shiftCells } from '../../../sheets/shared/sheetStructure';
import { referencePieces } from '../../../sheets/shared/formula/references';
import { stableKey } from '../../../sheets/shared/files/xlsxStylePatch';
import { diffText } from '../../shared/textDiff';
import {
  FIRST_LINES, itemOf, lineId, lineIndex, linePlace, linesOf, LIMIT, liveLine, nameArea, nameRule, nameText, placeArea, placeAreaText, placeRule, placeText, sheetIn,
  type Axis, type GridState, type LineId, type Lines, type NamedArea, type NamedRule, type Ref, type SheetNames,
} from './gridNames';
import { putAfter, rangesIn, settled, takeOut, type ItemId, type ItemRange, type Seq } from './sequence';
import type { SharedAdapter, StepContext } from './sharedLog';

/** Sheets, edited together (21 Dec 2026). A change says what it is about by name: the row and column of a cell, the
 * lines a formula reads, the sheet. So it means the same wherever it lands in the common order. What two people do at
 * once is joined as finely as it can be: a cell's content, each part of its look, its link and its note apart; text
 * typed in one cell by both letter by letter; a table's name and its size apart. The later change of one thing stays.
 * Which tab is shown, the zoom and the file a sheet came from are each person's own. */

type Content = { v?: StoredScalar; f?: string; r?: Ref[]; legacy?: true; kept?: SheetCell['kept'] };
/** What changed in a cell: its content (null: emptied; `w` the text that stood there, to join two people's typing), its
 * look (a place in the change's list of looks), its link and its note. */
type Parts = { c?: Content | null; w?: string; s?: number; link?: string | null; note?: SheetNote | null };
type CellLine = [row: LineId, column: LineId, parts: Parts];
/** The keys of a style that changed ("font.bold", "fill"), null for one that was taken away. */
type StyleSet = Record<string, unknown>;
type LineSet = { size?: number | null; hidden?: true | null; filtered?: true | null; fit?: true | null; style?: number };
type ListKey = 'merges' | 'validations' | 'formatRules';
type NamedItem = NamedArea | NamedRule;
export type GridOp =
  | ['cells', sheet: string, cells: CellLine[], looks: StyleSet[], names: SheetNames]
  | ['lines', sheet: string, axis: Axis, lines: Array<[LineId, LineSet]>, looks: StyleSet[]]
  /** `bare`: lines that come back, as they were. */
  | ['put', sheet: string, axis: Axis, after: LineId | null, lines: ItemRange[], bare?: 1]
  | ['take', sheet: string, axis: Axis, lines: ItemRange[]]
  | ['sheet', id: string, after: string | null, name: string, lines?: Lines]
  | ['unsheet', id: string]
  | ['place', id: string, after: string | null]
  /** One setting: of the workbook (sheet null), a sheet, or one of its tables or charts ("table/<id>/name"). */
  | ['set', sheet: string | null, key: string, value: unknown, names: SheetNames]
  /** One item of a list without names: merged areas, cell rules, colour rules. */
  | ['swap', sheet: string, list: ListKey, was: NamedItem | null, now: NamedItem | null, at: number, names: SheetNames];
/** An op that takes a change back, and what I made: it is only taken back while that still stands. */
export type GridUndo = { op: GridOp; mine?: unknown };

type NamedTable = Partial<Omit<SheetTable, 'ref' | 'columns' | 'fields'>> & { ref: NamedArea; columns: Array<[LineId, string]>; fields?: SheetTable['fields'] };
type NamedName = { name: string; text: string; refs?: Ref[]; sheet?: string; hidden?: true };
type SheetChart = NonNullable<SheetData['charts']>[number];
type NamedChart = Partial<Omit<SheetChart, 'source' | 'anchor'>> & { source: { text: string; refs?: Ref[] }; anchor?: [row: LineId, column: LineId] };

const PLAIN = ['state', 'freeze', 'gridlines', 'tabColor', 'defaultColumnWidth', 'defaultRowHeight'] as const;
const LISTS: ListKey[] = ['merges', 'validations', 'formatRules'];
const LINE_KEYS = ['size', 'hidden', 'filtered', 'fit'] as const;
const CHART_KEYS = ['title', 'kind', 'source', 'anchor', 'size'] as const;
const TABLE_KEYS = ['id', 'name', 'header', 'totals', 'style', 'buttons'] as const;
const EMPTY_NAMES: SheetNames = Object.freeze({}) as SheetNames;
const same = (a: unknown, b: unknown) => a === b || stableKey(a ?? null) === stableKey(b ?? null);
/** As it reads: a sheet's name with quotes it does not need is the same name. */
const readKey = (value: unknown) => stableKey(value ?? null).replace(/'([A-Za-z_]\w*)'!/g, '$1!');
const sameRead = (a: unknown, b: unknown) => a === b || readKey(a) === readKey(b);
const isText = (value: unknown): value is string => typeof value === 'string';

// ---------- looks ----------
function flat(style: CellStyle | undefined): StyleSet {
  const out: StyleSet = {};
  for (const [key, value] of Object.entries(style ?? {})) {
    if (value === undefined || value === null) continue;
    if (key === 'font' || key === 'border' || key === 'align') { for (const [name, item] of Object.entries(value as object)) if (item !== undefined) out[`${key}.${name}`] = item; } else out[key] = value;
  }
  return out;
}
function styled(style: CellStyle | undefined, set: StyleSet): CellStyle {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries({ ...flat(style), ...set })) {
    if (value === null || value === undefined) continue;
    const at = key.indexOf('.');
    if (at < 0) out[key] = value; else out[key.slice(0, at)] = { ...(out[key.slice(0, at)] as object | undefined), [key.slice(at + 1)]: value };
  }
  return out as CellStyle;
}
/** A list of looks where equal changes share one place, for one change of many cells. */
class Looks {
  readonly list: StyleSet[] = [];
  private readonly known = new Map<string, number>();
  /** The place of the change from one style to another; -1 when they look the same. */
  between(a: CellStyle | undefined, b: CellStyle | undefined, key: string): number {
    let place = this.known.get(key);
    if (place === undefined) {
      const x = flat(a), y = flat(b), set: StyleSet = {};
      for (const name of new Set([...Object.keys(x), ...Object.keys(y)])) if (!same(x[name], y[name])) set[name] = y[name] ?? null;
      // A number format goes with its built-in number.
      if ('numFmt' in set || 'numFmtId' in set) { set.numFmt = y.numFmt ?? null; set.numFmtId = y.numFmtId ?? null; }
      place = Object.keys(set).length ? this.list.push(set) - 1 : -1;
      this.known.set(key, place);
    }
    return place;
  }
  add(set: StyleSet): number { const key = `=${stableKey(set)}`; let place = this.known.get(key); if (place === undefined) this.known.set(key, place = this.list.push(set) - 1); return place; }
}

// ---------- naming what a document holds ----------
const contentOf = (state: GridState, sheet: SheetData, cell: SheetCell | undefined, names: SheetNames, always = false): Content | null => {
  if (!cell || (cell.f === undefined && cell.v === undefined)) return null;
  if (cell.f === undefined) return { v: cell.v };
  const named = nameText(state, cell.f, sheet, names, always);
  return { ...(cell.v !== undefined ? { v: cell.v } : {}), f: named.text, ...(named.refs ? { r: named.refs } : {}), ...(cell.legacy ? { legacy: true } : {}), ...(cell.kept !== undefined ? { kept: cell.kept } : {}) };
};
/** A formula's stored result is only what it last gave: two cells with the same formula hold the same. */
const sameContent = (a: SheetCell | undefined, b: SheetCell | undefined) => sameRead(a?.f, b?.f) && Boolean(a?.legacy) === Boolean(b?.legacy) && (a?.f !== undefined ? same(a.kept, b?.kept) : a?.v === b?.v || same(a?.v, b?.v));
function nameTable(state: GridState, sheet: SheetData, table: SheetTable, always = false): NamedTable {
  const { ref, columns, fields, ...plain } = table, area = parseArea(ref), seq = linesOf(state, sheet.id).columns;
  return { ...plain, ref: nameArea(state, sheet.id, ref, always), columns: columns.map((name, at) => [lineId(seq, (area?.left ?? 0) + at), name]), ...(fields ? { fields } : {}) };
}
const nameChart = (state: GridState, sheet: SheetData, chart: SheetChart, names: SheetNames, always = false): NamedChart => ({ ...chart, source: nameText(state, chart.source, sheet, names, always), anchor: nameAnchor(state, sheet, chart.anchor) });
/** The cell a chart stands at. */
const nameAnchor = (state: GridState, sheet: SheetData, at: SheetChart['anchor']): [LineId, LineId] | undefined => { const { rows, columns } = linesOf(state, sheet.id); return at && [lineId(rows, at.row), lineId(columns, at.column)]; };
const placeAnchor = (state: GridState, sheet: SheetData, at: [LineId, LineId] | null | undefined): SheetChart['anchor'] => { const { rows, columns } = linesOf(state, sheet.id); return at ? { row: Math.min(LIMIT.rows - 1, linePlace(rows, at[0])?.index ?? 0), column: Math.min(LIMIT.columns - 1, linePlace(columns, at[1])?.index ?? 0) } : undefined; };
const sheetByName = (doc: SheetDocument, name: string | undefined) => (name === undefined ? undefined : doc.sheets.find(sheet => sheet.name.toLowerCase() === name.toLowerCase()));
const nameKey = (doc: SheetDocument, item: DefinedName) => `defined/${sheetByName(doc, item.sheet)?.id ?? ''}/${item.name.toLowerCase()}`;
function nameName(state: GridState, item: DefinedName, names: SheetNames, always = false): NamedName {
  const own = sheetByName(state.doc, item.sheet);
  return { name: item.name, ...nameText(state, item.formula, own, names, always), ...(own ? { sheet: own.id } : {}), ...(item.hidden ? { hidden: true } : {}) };
}
const nameItem = (state: GridState, sheet: SheetData, list: ListKey, item: unknown, names: SheetNames, always = false): NamedItem => (list === 'merges' ? nameArea(state, sheet.id, item as string, always) : nameRule(state, sheet, list, item as never, names, always));
const placeItem = (state: GridState, sheet: SheetData, list: ListKey, item: NamedItem, names: SheetNames): unknown => (list === 'merges' ? placeAreaText(state, sheet.id, item as NamedArea) : placeRule(state, sheet, list, item as NamedRule, names));

/** A setting as it is now, and by name for a change. */
function settingNow(state: GridState, sheetId: string | null, key: string): unknown {
  const { doc } = state, [kind, id, sub, ...rest] = key.split('/');
  if (sheetId === null) return kind === 'defined' ? doc.names.find(item => nameKey(doc, item) === key) : (doc as Record<string, unknown>)[key];
  const sheet = sheetIn(state, sheetId);
  if (!sheet) return undefined;
  if (kind === 'rule') { const at = lineIndex(linesOf(state, sheetId).columns, readId(id), 'columns'); return at < 0 ? undefined : sheet.filterRules?.[String(at)]; }
  if (kind !== 'table' && kind !== 'chart') return (sheet as Record<string, unknown>)[key];
  const item = kind === 'table' ? sheet.tables?.find(table => encodeURIComponent(tableId(table)) === id) : sheet.charts?.find(chart => encodeURIComponent(chart.id) === id);
  if (!item || sub === undefined) return item;
  if (kind === 'table' && sub === 'column') { const table = item as SheetTable, at = lineIndex(linesOf(state, sheetId).columns, readId(rest.join('/')), 'columns') - (parseArea(table.ref)?.left ?? 0); return table.columns[at]; }
  if (kind === 'table' && sub === 'field') return (item as SheetTable).fields?.[decodeURIComponent(rest.join('/'))];
  return (item as Record<string, unknown>)[sub];
}
const readId = (text: string): LineId => { const plain = decodeURIComponent(text); return /^\d+$/.test(plain) ? Number(plain) : plain; };
const writeId = (id: LineId) => encodeURIComponent(String(id));
function nameSetting(state: GridState, sheetId: string | null, key: string, value: unknown, names: SheetNames, always = false): unknown {
  if (value === undefined || value === null) return null;
  const [kind, , sub] = key.split('/'), sheet = sheetId === null ? undefined : sheetIn(state, sheetId);
  if (kind === 'defined') return nameName(state, value as DefinedName, names, always);
  if (!sheet) return value;
  if (key === 'filter' || (kind === 'table' && sub === 'ref')) return nameArea(state, sheet.id, value as string, always);
  if (kind === 'table' && sub === undefined) return nameTable(state, sheet, value as SheetTable, always);
  if (kind === 'chart' && sub === undefined) return nameChart(state, sheet, value as SheetChart, names, always);
  if (kind === 'chart' && sub === 'source') return nameText(state, value as string, sheet, names, always);
  if (kind === 'chart' && sub === 'anchor') return nameAnchor(state, sheet, value as SheetChart['anchor']);
  return value;
}
/** A named setting as it stands in the document now (undefined: nothing of it is left). */
function placeSetting(state: GridState, sheetId: string | null, key: string, value: unknown, names: SheetNames): unknown {
  if (value === null || value === undefined) return undefined;
  const [kind, , sub] = key.split('/'), sheet = sheetId === null ? undefined : sheetIn(state, sheetId);
  if (kind === 'defined') {
    const item = value as NamedName, own = item.sheet === undefined ? undefined : sheetIn(state, item.sheet);
    return item.sheet !== undefined && !own ? undefined : { name: item.name, formula: placeText(state, item, own, names), ...(own ? { sheet: own.name } : {}), ...(item.hidden ? { hidden: true } : {}) } satisfies DefinedName;
  }
  if (!sheet) return value;
  if (key === 'filter' || (kind === 'table' && sub === 'ref')) return placeAreaText(state, sheet.id, value as NamedArea) ?? undefined;
  if (kind === 'chart' && sub === 'source') return placeText(state, value as { text: string }, sheet, names);
  if (kind === 'chart' && sub === 'anchor') return placeAnchor(state, sheet, value as [LineId, LineId]);
  if (kind === 'chart' && sub === undefined) { const chart = value as NamedChart; return { ...chart, source: placeText(state, chart.source, sheet, names), anchor: placeAnchor(state, sheet, chart.anchor) }; }
  if (kind === 'table' && sub === undefined) {
    const { ref, columns, fields, ...plain } = value as NamedTable, area = placeArea(state, sheet.id, ref);
    if (!area) return undefined;
    const names = tableColumns(area.left, area.right, new Map(columns.map(([id, name]) => [lineIndex(linesOf(state, sheet.id).columns, id, 'columns'), name]))), kept = Object.entries(fields ?? {}).filter(([name]) => names.some(item => item.toLowerCase() === name));
    return { ...plain, ref: placeAreaText(state, sheet.id, ref)!, columns: names, ...(kept.length ? { fields: Object.fromEntries(kept) } : {}) };
  }
  return value;
}
/** The names of a table's columns by their place; one that has none, or one taken twice, is named as both suites do. */
function tableColumns(left: number, right: number, known: ReadonlyMap<number, string>): string[] {
  const out: string[] = [], used = new Set<string>();
  for (let column = left; column <= right; column++) { const name = known.get(column); if (name && !used.has(name.toLowerCase())) { used.add(name.toLowerCase()); out[column - left] = name; } }
  for (let at = 0; at <= right - left; at++) { if (out[at]) continue; let n = 1; while (used.has(`column${n}`)) n++; used.add(`column${n}`); out[at] = `Column${n}`; }
  return out;
}

/** Two people's typing in one text: both changes of what stood there. */
export function joinText(was: string, now: string, current: string): string {
  let seq: Seq = was ? [{ by: '', from: 0, count: was.length }] : [], text = was;
  for (const [by, next] of [['a', current], ['b', now]] as const) {
    let made = 0;
    for (const hunk of diffText(was, next)) {
      if (hunk.text) { const placed = putAfter(seq, hunk.start ? ['', hunk.start - 1] : null, [by, made, hunk.text.length]); seq = placed.seq; made += hunk.text.length; text = text.slice(0, placed.index) + hunk.text + text.slice(placed.index); }
      if (hunk.end > hunk.start) { const taken = takeOut(seq, ['', hunk.start, hunk.end - hunk.start]); seq = taken.seq; for (const [index, count] of taken.cuts) text = text.slice(0, index) + text.slice(index + count); }
    }
  }
  return text;
}

// ---------- applying ----------
class Work {
  readonly back: Array<() => void> = [];
  readonly undo: GridUndo[] = [];
  constructor(readonly state: GridState, private readonly own: boolean) {}
  private did(patch: SheetPatch | null) {
    if (!patch) return;
    const { state } = this;
    this.back.push(() => { applyPatch(state.doc, patch, true); state.changes?.push({ patch, back: true }); });
    state.changes?.push({ patch, back: false });
  }
  private setLines(sheet: string, axis: Axis, seq: Seq) { this.keepLines(sheet, { ...linesOf(this.state, sheet), [axis]: seq }); }
  private keepLines(sheet: string, lines: Lines | undefined) {
    const { state } = this, was = state.lines.get(sheet);
    this.back.push(() => { if (was) state.lines.set(sheet, was); else state.lines.delete(sheet); });
    if (lines) state.lines.set(sheet, lines); else state.lines.delete(sheet);
  }
  private setDoc(after: NonNullable<SheetPatch['doc']>['after'], reload = true) {
    const { doc } = this.state, patch: SheetPatch = { label: 'Change', cells: [], doc: { before: Object.fromEntries(Object.keys(after).map(key => [key, (doc as Record<string, unknown>)[key]])), after }, ...(reload ? { reload: true } : {}) };
    applyPatch(doc, patch); this.did(patch);
  }

  run(op: GridOp) {
    const { state } = this, { doc } = state;
    switch (op[0]) {
      case 'cells': return this.cells(op);
      case 'lines': return this.sizes(op);
      case 'put': return this.put(op);
      case 'take': return this.take(op);
      case 'sheet': {
        const [, id, after, wanted, lines] = op;
        if (sheetIn(state, id)) return;
        const name = sheetNameProblem(doc, wanted) ? copyName(doc, wanted.slice(0, 31) || 'Sheet') : wanted, at = after === null ? 0 : doc.sheets.findIndex(sheet => sheet.id === after) + 1, sheets = [...doc.sheets];
        sheets.splice(after !== null && !at ? sheets.length : at, 0, { id, name, cells: {} });
        this.keepLines(id, lines);
        this.setDoc({ sheets });
        this.undo.unshift({ op: ['unsheet', id] });
        return;
      }
      case 'unsheet': return this.unsheet(op[1]);
      case 'place': {
        const [, id, after] = op, from = doc.sheets.findIndex(sheet => sheet.id === id), before = after === null ? 0 : doc.sheets.findIndex(sheet => sheet.id === after) + 1;
        if (from < 0 || id === after || (after !== null && !before)) return;
        this.undo.unshift({ op: ['place', id, doc.sheets[from - 1]?.id ?? null] });
        this.did(moveSheet(doc, id, before > from ? before - 1 : before));
        return;
      }
      case 'set': return this.set(op);
      case 'swap': return this.swap(op);
    }
  }

  private cells([, sheetId, cells, looks, names]: Extract<GridOp, ['cells', ...unknown[]]>) {
    const { state, own } = this, { doc } = state, sheet = sheetIn(state, sheetId);
    if (!sheet) return;
    const lines = linesOf(state, sheetId), places: Record<Axis, Map<LineId, number>> = { rows: new Map(), columns: new Map() };
    const place = (axis: Axis, id: LineId) => { let at = places[axis].get(id); if (at === undefined) places[axis].set(id, at = lineIndex(lines[axis], id, axis)); return at; };
    const styles = new Map<string, number>(), writes: Array<{ row: number; column: number; cell: SheetCell | undefined }> = [];
    const was: CellLine[] = [], mine: CellLine[] = [], wasLooks = new Looks(), mineLooks = new Looks(), wasNames: SheetNames = {}, seen = new Set<string>();
    for (const [rowId, columnId, parts] of cells) {
      const row = place('rows', rowId), column = place('columns', columnId);
      if (row < 0 || column < 0) continue;
      const address = cellAddress(row, column), current = sheet.cells[address], next: SheetCell = { ...current };
      if (seen.has(address)) continue;
      seen.add(address);
      const before: Parts = {}, made: Parts = {};
      if (parts.c !== undefined) {
        const { c, w } = parts, joined = w !== undefined && isText(c?.v) && c.f === undefined && current?.f === undefined && isText(current?.v) ? (current.v === w ? c.v : joinText(w, c.v, current.v)) : null;
        delete next.v; delete next.f; delete next.legacy; delete next.kept;
        if (joined !== null) next.v = joined;
        else if (c) {
          if (c.v !== undefined) next.v = c.v;
          if (c.f !== undefined) { next.f = placeText(state, { text: c.f, refs: c.r }, sheet, names); if (c.legacy) next.legacy = true; if (c.kept !== undefined) next.kept = c.kept; }
        }
        if (own) { before.c = contentOf(state, sheet, current, wasNames); if (isText(current?.v) && isText(next.v) && next.f === undefined && current.f === undefined) before.w = next.v; made.c = contentOf(state, sheet, next, wasNames); }
      }
      if (parts.s !== undefined) {
        const from = current?.s ?? 0, key = `${from}|${parts.s}`, set = looks[parts.s];
        let style = styles.get(key);
        if (style === undefined) styles.set(key, style = styleAt(doc, styled(doc.styles[from], set)));
        if (own) { const old = flat(doc.styles[from]); before.s = wasLooks.add(Object.fromEntries(Object.keys(set).map(name => [name, old[name] ?? null]))); made.s = mineLooks.add(set); }
        next.s = style;
      }
      if (parts.link !== undefined) { if (own) { before.link = current?.link ?? null; made.link = parts.link; } if (parts.link) next.link = parts.link; else delete next.link; }
      if (parts.note !== undefined) { if (own) { before.note = current?.note ?? null; made.note = parts.note; } if (parts.note) next.note = parts.note; else delete next.note; }
      writes.push({ row, column, cell: next });
      if (own) { was.push([rowId, columnId, before]); mine.push([rowId, columnId, made]); }
    }
    if (own && was.length) this.undo.unshift({ op: ['cells', sheetId, was, wasLooks.list, wasNames], mine: { cells: mine, looks: mineLooks.list } });
    this.did(writeCells(doc, sheetId, writes, 'Change cells'));
  }

  private sizes([, sheetId, axis, list, looks]: Extract<GridOp, ['lines', ...unknown[]]>) {
    const { state, own } = this, { doc } = state, sheet = sheetIn(state, sheetId);
    if (!sheet) return;
    const lines: Record<string, SheetLine> = { ...sheet[axis] }, seq = linesOf(state, sheetId)[axis], was: Array<[LineId, LineSet]> = [], mine: Array<[LineId, LineSet]> = [], wasLooks = new Looks(), mineLooks = new Looks();
    let hides = false;
    for (const [id, set] of list) {
      const at = lineIndex(seq, id, axis);
      if (at < 0) continue;
      const line: Record<string, unknown> = { ...lines[String(at)] }, before: Record<string, unknown> = {}, made: Record<string, unknown> = {};
      for (const key of LINE_KEYS) { const value = set[key]; if (value === undefined) continue; before[key] = line[key] ?? null; made[key] = value; if (value === null) delete line[key]; else line[key] = value; hides ||= key === 'hidden' || key === 'filtered'; }
      if (set.style !== undefined) {
        const old = flat(doc.styles[(line.style as number | undefined) ?? 0]), look = looks[set.style], style = styleAt(doc, styled(doc.styles[(line.style as number | undefined) ?? 0], look));
        before.style = wasLooks.add(Object.fromEntries(Object.keys(look).map(name => [name, old[name] ?? null]))); made.style = mineLooks.add(look);
        if (style) line.style = style; else delete line.style;
      }
      was.push([id, before as LineSet]); mine.push([id, made as LineSet]);
      if (Object.keys(line).length) lines[String(at)] = line as SheetLine; else delete lines[String(at)];
    }
    if (own && was.length) this.undo.unshift({ op: ['lines', sheetId, axis, was, wasLooks.list], mine: { lines: mine, looks: mineLooks.list } });
    const patch = setSheetFields(doc, sheetId, { [axis]: Object.keys(lines).length ? lines : undefined }, 'Rows and columns');
    // Hidden rows change what SUBTOTAL and AGGREGATE count.
    if (patch && hides && axis === 'rows') patch.reload = true;
    this.did(patch);
  }

  private put([, sheetId, axis, after, ranges, bare]: Extract<GridOp, ['put', ...unknown[]]>) {
    const { state } = this, { doc } = state;
    if (!sheetIn(state, sheetId)) return;
    let seq = linesOf(state, sheetId)[axis], anchor: ItemId | null = after === null ? null : itemOf(after), at = -1, count = 0;
    if (after !== null && !linePlace(seq, after)) return;
    const made: ItemRange[] = [];
    for (const [by, from, size] of ranges) {
      // Lines that come back leave the gone place they had.
      const clear = seq.flatMap(part => cutGone(part, by, from, size));
      if (clear.some(part => part.by === by && part.from < from + size && part.from + part.count > from)) continue;
      // The place after a line that is gone itself with its name stays findable: it is only taken out when it is one of these.
      const placed = putAfter(clear, anchor, [by, from, size]);
      seq = placed.seq; if (at < 0) at = placed.index;
      count += size; anchor = [by, from + size - 1]; made.push([by, from, size]);
    }
    if (!count || at >= LIMIT[axis]) return;
    let patch: SheetPatch | null;
    // Data in the last rows leaves no room: nobody gets the new lines.
    try { patch = shiftCells(doc, { sheet: sheetId, axis, at, count, ...(bare ? { bare: true } : {}) }); } catch { return; }
    this.did(patch); this.setLines(sheetId, axis, seq);
    this.undo.unshift({ op: ['take', sheetId, axis, made] });
  }

  private take([, sheetId, axis, ranges]: Extract<GridOp, ['take', ...unknown[]]>) {
    const { state, own } = this, { doc } = state;
    if (!sheetIn(state, sheetId)) return;
    for (const range of ranges) {
      const old = linesOf(state, sheetId)[axis], taken = takeOut(old, range);
      if (!taken.cuts.length) continue;
      const lost = own ? this.lost(sheetId, axis, old, taken.cuts) : null;
      for (const [at, count] of taken.cuts) if (at < LIMIT[axis]) this.did(shiftCells(doc, { sheet: sheetId, axis, at, count: -count }));
      this.setLines(sheetId, axis, taken.seq);
      if (lost) this.undo.unshift(...lost());
    }
  }
  /** What goes with lines that are taken out, to put it back: the lines, what stood in them, and every formula, rule and
   * area that read them. */
  private lost(sheetId: string, axis: Axis, seq: Seq, cuts: ReadonlyArray<readonly [number, number]>): () => GridUndo[] {
    const { state } = this, { doc } = state, sheet = sheetIn(state, sheetId)!, names: SheetNames = {}, looks = new Looks();
    const cut = (from: number, to: number) => cuts.some(([at, count]) => from < at + count && to >= at), lines = linesOf(state, sheetId), across = axis === 'rows' ? 'row' : 'column';
    const cells: CellLine[] = [], others: Array<{ sheet: string; row: LineId; column: LineId; content: Content }> = [], lower = sheet.name.toLowerCase();
    for (const item of doc.sheets) for (const [address, cell] of Object.entries(item.cells)) {
      const at = parseAddress(address)!, own = linesOf(state, item.id);
      if (item === sheet && cut(at[across], at[across])) { cells.push([lineId(own.rows, at.row), lineId(own.columns, at.column), { c: contentOf(state, sheet, cell, names, true), ...(cell.s ? { s: looks.add(flat(doc.styles[cell.s])) } : {}), ...(cell.link ? { link: cell.link } : {}), ...(cell.note ? { note: cell.note } : {}) }]); continue; }
      if (cell.f === undefined || (item !== sheet && !cell.f.toLowerCase().includes(lower))) continue;
      const reads = referencePieces(cell.f)?.some(piece => { if ((piece.sheet ?? item.name).toLowerCase() !== lower) return false; const area = parseArea(piece.text.replace(/\$/g, '')); return area ? cut(area[axis === 'rows' ? 'top' : 'left'], area[axis === 'rows' ? 'bottom' : 'right']) : /^\$?\d/.test(piece.text) === (axis === 'rows'); });
      if (reads) others.push({ sheet: item.id, row: lineId(own.rows, at.row), column: lineId(own.columns, at.column), content: contentOf(state, item, cell, names, true)! });
    }
    const sizes = Object.entries(sheet[axis] ?? {}).filter(([at]) => cut(Number(at), Number(at))).map(([at, line]): [LineId, LineSet] => [lineId(seq, Number(at)), { ...(line.size !== undefined ? { size: line.size } : {}), ...(line.hidden ? { hidden: true } : {}), ...(line.filtered ? { filtered: true } : {}), ...(line.fit ? { fit: true } : {}), ...(line.style ? { style: looks.add(flat(doc.styles[line.style])) } : {}) }]);
    const before = this.settings(names);
    const back = [...cuts].reverse().map(([at, count]): GridUndo => ({ op: ['put', sheetId, axis, at ? lineId(lines[axis], at - 1) : null, rangesIn(seq, at, at + count), 1] }));
    return () => {
      const out: GridUndo[] = [...back];
      if (cells.length) out.push({ op: ['cells', sheetId, cells, looks.list, names] });
      if (sizes.length) out.push({ op: ['lines', sheetId, axis, sizes, looks.list] });
      const bySheet = new Map<string, { was: CellLine[]; mine: CellLine[] }>();
      for (const { sheet: id, row, column, content } of others) {
        const item = sheetIn(state, id)!, own = linesOf(state, id), now = item.cells[cellAddress(lineIndex(own.rows, row, 'rows'), lineIndex(own.columns, column, 'columns'))];
        let list = bySheet.get(id); if (!list) bySheet.set(id, list = { was: [], mine: [] });
        list.was.push([row, column, { c: content }]); list.mine.push([row, column, { c: contentOf(state, item, now, names, true) }]);
      }
      for (const [id, { was, mine }] of bySheet) out.push({ op: ['cells', id, was, [], names], mine: { cells: mine, looks: [] } });
      out.push(...this.settingsBack(before, names));
      return out;
    };
  }
  /** Everything beside the cells that reads or covers cells, by name. */
  private settings(names: SheetNames) {
    const { state } = this, out = new Map<string, { sheet: string | null; list?: ListKey; at: number; value: unknown }>();
    for (const item of state.doc.names) out.set(`:${nameKey(state.doc, item)}`, { sheet: null, at: 0, value: nameName(state, item, names, true) });
    for (const sheet of state.doc.sheets) {
      const add = (key: string, value: unknown) => { if (value !== undefined) out.set(`${sheet.id}:${key}`, { sheet: sheet.id, at: 0, value: nameSetting(state, sheet.id, key, value, names, true) }); };
      for (const list of LISTS) (sheet[list] ?? []).forEach((item, at) => { const value = nameItem(state, sheet, list, item, names, true); out.set(`${sheet.id}:${list}:${at}`, { sheet: sheet.id, list, at, value }); });
      add('freeze', sheet.freeze); add('filter', sheet.filter);
      for (const [column, rule] of Object.entries(sheet.filterRules ?? {})) add(`rule/${writeId(lineId(linesOf(state, sheet.id).columns, Number(column)))}`, rule);
      for (const table of sheet.tables ?? []) add(`table/${encodeURIComponent(tableId(table))}`, table);
      for (const chart of sheet.charts ?? []) add(`chart/${encodeURIComponent(chart.id)}`, chart);
    }
    return out;
  }
  private settingsBack(before: ReturnType<Work['settings']>, names: SheetNames): GridUndo[] {
    const after = this.settings(names), out: GridUndo[] = [];
    // Lists have no names, but keep their order: an item goes with its cells, or stays and reads anew.
    for (const sheet of this.state.doc.sheets) for (const list of LISTS) {
      const of = (from: typeof before) => [...from.values()].filter(item => item.sheet === sheet.id && item.list === list), now = of(after);
      const stays = (item: { value: unknown }) => { const placed = placeItem(this.state, sheet, list, item.value as NamedItem, names); return placed !== null && (list !== 'merges' || (placed as string).includes(':')); };
      let next = 0;
      for (const item of of(before)) { const made = stays(item) ? now[next++] : null; if (!made || !same(made.value, item.value)) out.push({ op: ['swap', sheet.id, list, (made?.value as NamedItem) ?? null, item.value as NamedItem, item.at, names] }); }
    }
    for (const [key, item] of before) if (!item.list && !same(after.get(key)?.value, item.value)) { const name = key.slice(key.indexOf(':') + 1); out.push({ op: ['set', item.sheet, name, item.value, names], mine: after.get(key)?.value ?? null }); }
    return out;
  }

  private unsheet(id: string) {
    const { state, own } = this, { doc } = state, sheet = sheetIn(state, id);
    if (!sheet) return;
    let back: GridUndo[] = [];
    if (own) {
      // As if it were made again: the sheet, then all it holds.
      const lines = state.lines.get(id), at = doc.sheets.indexOf(sheet);
      back = [{ op: ['sheet', id, doc.sheets[at - 1]?.id ?? null, sheet.name, lines && { rows: settled(lines.rows), columns: settled(lines.columns) }] }, ...contentOps(state, doc, sheet, null, null).map(op => ({ op }))];
      const names: SheetNames = {}, lower = sheet.name.toLowerCase();
      for (const item of doc.sheets) {
        if (item === sheet) continue;
        const was: CellLine[] = [], seqs = linesOf(state, item.id);
        for (const [address, cell] of Object.entries(item.cells)) if (cell.f !== undefined && cell.f.toLowerCase().includes(lower) && referencePieces(cell.f)?.some(piece => piece.sheet?.toLowerCase() === lower)) { const place = parseAddress(address)!; was.push([lineId(seqs.rows, place.row), lineId(seqs.columns, place.column), { c: contentOf(state, item, cell, names, true) }]); }
        if (was.length) back.push({ op: ['cells', item.id, was, [], names], mine: 'gone' });
      }
    }
    const names: SheetNames = {}, before = own ? this.settings(names) : null;
    let patch: SheetPatch;
    try { patch = removeSheet(doc, id); } catch { return; } // the last shown sheet stays
    this.did(patch); this.keepLines(id, undefined);
    if (before) {
      for (const item of back) if (item.mine === 'gone' && item.op[0] === 'cells') { const now = sheetIn(state, item.op[1])!, seqs = linesOf(state, now.id); item.mine = { cells: item.op[2].map(([row, column]): CellLine => [row, column, { c: contentOf(state, now, now.cells[cellAddress(lineIndex(seqs.rows, row, 'rows'), lineIndex(seqs.columns, column, 'columns'))], names, true) }]), looks: [] }; }
      for (const key of [...before.keys()]) if (before.get(key)!.sheet === id) before.delete(key);
      this.undo.unshift(...back, ...this.settingsBack(before, names));
    }
  }

  private set([, sheetId, key, value, names]: Extract<GridOp, ['set', ...unknown[]]>) {
    const { state, own } = this, { doc } = state, [kind, id, sub, ...rest] = key.split('/');
    const sheet = sheetId === null ? undefined : sheetIn(state, sheetId);
    if (sheetId !== null && !sheet) return;
    const wasNames: SheetNames = {}, old = settingNow(state, sheetId, key), next = placeSetting(state, sheetId, key, value, names);
    const undo = () => { if (own) this.undo.unshift({ op: ['set', sheetId, key, nameSetting(state, sheetId, key, old, wasNames), wasNames], mine: value }); };
    if (sheetId === null) {
      if (same(old, next)) return;
      if (key === 'title' || key === 'font') { undo(); if (key === 'font' || next) this.setDoc({ [key]: next }, false); return; }
      if (kind !== 'defined' || (value !== null && !next)) return;
      undo();
      const at = doc.names.indexOf(old as DefinedName), list = [...doc.names];
      if (at >= 0) list.splice(at, 1, ...(next ? [next as DefinedName] : [])); else if (next) list.push(next as DefinedName);
      this.setDoc({ names: list });
      return;
    }
    const now = sheet!;
    if (key === 'name') {
      const wanted = String(next ?? ''), name = sheetNameProblem(doc, wanted, now.id) ? (doc.sheets.some(item => item.id !== now.id && item.name.toLowerCase() === wanted.trim().toLowerCase()) ? copyName(doc, wanted) : now.name) : wanted;
      if (own) this.undo.unshift({ op: ['set', sheetId, key, now.name, EMPTY_NAMES], mine: name });
      this.did(renameSheet(doc, now.id, name));
      return;
    }
    if (same(old, next)) return;
    const field = (after: Partial<SheetData>) => this.did(setSheetFields(doc, now.id, after, 'Sheet settings'));
    if (kind === 'rule') {
      const at = lineIndex(linesOf(state, now.id).columns, readId(id), 'columns');
      if (at < 0) return;
      undo();
      const rules = { ...now.filterRules }; if (next) rules[String(at)] = next as never; else delete rules[String(at)];
      field({ filterRules: Object.keys(rules).length ? rules : undefined });
    } else if (kind === 'chart') {
      const charts = [...now.charts ?? []], at = charts.findIndex(chart => encodeURIComponent(chart.id) === id);
      if (sub === undefined) { if (at < 0 && !next) return; undo(); if (at >= 0) charts.splice(at, 1, ...(next ? [next as SheetChart] : [])); else charts.push(next as SheetChart); }
      else { if (at < 0) return; undo(); charts[at] = { ...charts[at], [sub]: next } as SheetChart; if (next === undefined) delete (charts[at] as Record<string, unknown>)[sub]; }
      field({ charts: charts.length ? charts : undefined });
    } else if (kind === 'table') {
      const tables = [...now.tables ?? []], at = tables.findIndex(table => encodeURIComponent(tableId(table)) === id);
      if (sub === undefined) {
        if (at < 0 && !next) return;
        if (next) {
          // Two tables cannot share cells or a name: the one that was there first stays as it is.
          const area = parseArea((next as SheetTable).ref)!;
          if (tables.some((table, n) => { const other = n === at ? null : parseArea(table.ref); return other && other.top <= area.bottom && other.bottom >= area.top && other.left <= area.right && other.right >= area.left; })) return;
        }
        undo();
        if (at >= 0) tables.splice(at, 1, ...(next ? [next as SheetTable] : [])); else tables.push(next as SheetTable);
      } else {
        if (at < 0) return;
        const table: SheetTable = { ...tables[at] }, area = parseArea(table.ref)!;
        if (sub === 'ref') {
          const wide = next ? parseArea(next as string) : null;
          if (!wide) return;
          undo();
          table.ref = next as string; table.columns = tableColumns(wide.left, wide.right, new Map(table.columns.map((name, n) => [area.left + n, name])));
        } else if (sub === 'column') {
          const place = lineIndex(linesOf(state, now.id).columns, readId(rest.join('/')), 'columns') - area.left;
          if (place < 0 || place >= table.columns.length || !isText(next)) return;
          undo();
          const known = new Map(table.columns.map((name, n) => [n, name])); known.set(place, next);
          // The name just given wins over the same name elsewhere.
          for (const [n, name] of known) if (n !== place && name.toLowerCase() === next.toLowerCase()) known.delete(n);
          table.columns = tableColumns(0, table.columns.length - 1, known);
        } else if (sub === 'field') {
          undo();
          const fields = { ...table.fields }, name = decodeURIComponent(rest.join('/')); if (next) fields[name] = next as never; else delete fields[name];
          if (Object.keys(fields).length) table.fields = fields; else delete table.fields;
        } else if ((TABLE_KEYS as readonly string[]).includes(sub)) { undo(); if (next === undefined) delete (table as Record<string, unknown>)[sub]; else (table as Record<string, unknown>)[sub] = next; } else return;
        tables[at] = table;
      }
      const patch = setSheetFields(doc, now.id, { tables: tables.length ? tables : undefined }, 'Table');
      if (patch && (sub === undefined || sub === 'name')) patch.reload = true;
      this.did(patch);
    } else if (key === 'filter') {
      // The rules go with the filter, and come back with it.
      if (own && !next) for (const [column, rule] of Object.entries(now.filterRules ?? {})) this.undo.unshift({ op: ['set', now.id, `rule/${writeId(lineId(linesOf(state, now.id).columns, Number(column)))}`, rule, EMPTY_NAMES], mine: null });
      undo(); field({ filter: next as string | undefined, ...(next ? {} : { filterRules: undefined }) }); }
    else if ((PLAIN as readonly string[]).includes(key)) {
      if (key === 'state' && next && !doc.sheets.some(item => !item.state && item !== now)) return; // one sheet stays shown
      undo(); field({ [key]: next });
    }
  }

  private swap([, sheetId, list, was, now, at, names]: Extract<GridOp, ['swap', ...unknown[]]>) {
    const { state, own } = this, sheet = sheetIn(state, sheetId);
    if (!sheet) return;
    const items: unknown[] = [...sheet[list] ?? []], keys = items.map(readKey), old = was === null ? null : placeItem(state, sheet, list, was, names), next = now === null ? null : placeItem(state, sheet, list, now, names);
    let from = old === null ? -1 : keys.indexOf(readKey(old));
    // The rule was changed meanwhile: the one over the same cells is taken for it.
    if (from < 0 && was !== null && list !== 'merges' && old) from = items.findIndex(item => same((item as { areas: string[] }).areas, (old as { areas: string[] }).areas) && (item as { kind: string }).kind === (old as { kind: string }).kind);
    const wasNames: SheetNames = {}, taken: Array<{ item: unknown; at: number }> = from < 0 ? [] : [{ item: items[from], at: from }];
    if (from >= 0) items.splice(from, 1);
    if (next !== null && !items.some(item => sameRead(item, next))) {
      if (list === 'merges') { const area = parseArea(next as string)!; for (let n = items.length - 1; n >= 0; n--) { const other = parseArea(items[n] as string); if (other && other.top <= area.bottom && other.bottom >= area.top && other.left <= area.right && other.right >= area.left) taken.push({ item: items.splice(n, 1)[0], at: n }); } items.push(next); }
      else items.splice(Math.min(at, items.length), 0, next);
    } else if (from < 0) return;
    if (own) {
      const named = taken.map(({ item, at: place }) => ({ value: nameItem(state, sheet, list, item, wasNames), at: place })), made = next === null ? null : nameItem(state, sheet, list, next, wasNames);
      this.undo.unshift({ op: ['swap', sheetId, list, made, named[0]?.value ?? null, named[0]?.at ?? 0, wasNames] }, ...named.slice(1).map((item): GridUndo => ({ op: ['swap', sheetId, list, null, item.value, item.at, wasNames] })));
    }
    this.did(setSheetFields(state.doc, sheetId, { [list]: items.length ? items : undefined } as Partial<SheetData>, 'Sheet rules'));
  }
}
/** A stretch of lines without the gone ones that have these names. */
function cutGone(part: Seq[number], by: string, from: number, count: number): Seq[number][] {
  if (!part.gone || part.by !== by || part.from >= from + count || part.from + part.count <= from) return [part];
  const out: Seq[number][] = [];
  if (part.from < from) out.push({ ...part, count: from - part.from });
  if (part.from + part.count > from + count) out.push({ ...part, from: from + count, count: part.from + part.count - from - count });
  return out;
}

// ---------- what changed ----------
export type Moved = { sheet: string; axis: Axis; at: number; count: number };
/** Changes written one after another, each on the state the ones before it made; taken back at the end. */
class Draft {
  readonly ops: GridOp[] = [];
  private readonly work: Work;
  private readonly asked: GridState['changes'];
  constructor(readonly state: GridState) { this.work = new Work(state, false); this.asked = state.changes; state.changes = null; }
  /** `now`: what follows builds on it. */
  add(op: GridOp, now = false) { this.ops.push(op); if (now) this.work.run(op); }
  done(): GridOp[] { for (let n = this.work.back.length - 1; n >= 0; n--) this.work.back[n](); this.state.changes = this.asked; return this.ops; }
}

/** All of one sheet that differs from `wanted`, as ops. `only`: the cells that may differ (null: every one). `from` null:
 * against an empty sheet (all it holds). */
function contentOps(state: GridState, wantedDoc: SheetDocument, wanted: SheetData, from: SheetData | null, only: Iterable<string> | null): GridOp[] {
  const { doc } = state, id = wanted.id, names: SheetNames = {}, looks = new Looks(), lineLooks = new Looks(), ops: GridOp[] = [], cells: CellLine[] = [], seqs = linesOf(state, id), own = from ?? wanted;
  const old: Partial<SheetData> & { cells: SheetData['cells'] } = from ?? { cells: {} };
  for (const address of only ?? new Set([...Object.keys(old.cells), ...Object.keys(wanted.cells)])) {
    const a = old.cells[address], b = wanted.cells[address];
    if (a === b) continue;
    const at = parseAddress(address), parts: Parts = {};
    if (!at) continue;
    if (!sameContent(a, b)) { parts.c = contentOf(state, own, b, names); if (isText(a?.v) && a.f === undefined && isText(b?.v) && b.f === undefined) parts.w = a.v; }
    if ((a?.s ?? 0) !== (b?.s ?? 0) || (wantedDoc.styles !== doc.styles && (a?.s || b?.s))) { const place = looks.between(doc.styles[a?.s ?? 0], wantedDoc.styles[b?.s ?? 0], `${a?.s ?? 0}|${b?.s ?? 0}`); if (place >= 0) parts.s = place; }
    if ((a?.link ?? '') !== (b?.link ?? '')) parts.link = b?.link ?? null;
    if (!same(a?.note, b?.note)) parts.note = b?.note ?? null;
    if (Object.keys(parts).length) cells.push([lineId(seqs.rows, at.row), lineId(seqs.columns, at.column), parts]);
  }
  if (cells.length) ops.push(['cells', id, cells, looks.list, names]);
  for (const axis of ['rows', 'columns'] as const) {
    const a = old[axis], b = wanted[axis], list: Array<[LineId, LineSet]> = [];
    if (a === b && wantedDoc.styles === doc.styles) continue;
    for (const at of new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])) {
      const x = a?.[at], y = b?.[at], set: Record<string, unknown> = {};
      if (x === y && wantedDoc.styles === doc.styles) continue;
      for (const key of LINE_KEYS) if ((x?.[key] ?? null) !== (y?.[key] ?? null)) set[key] = y?.[key] ?? null;
      const style = looksBetween(lineLooks, doc, wantedDoc, x?.style, y?.style); if (style >= 0) set.style = style;
      if (Object.keys(set).length) list.push([lineId(seqs[axis], Number(at)), set as LineSet]);
    }
    if (list.length) ops.push(['lines', id, axis, list, lineLooks.list]);
  }
  const set = (key: string, a: unknown, b: unknown) => { if (a === b || same(a, b)) return; const used: SheetNames = {}; ops.push(['set', id, key, nameSetting(state, id, key, b, used), used]); };
  for (const key of PLAIN) set(key, old[key], wanted[key]);
  set('filter', old.filter, wanted.filter);
  for (const at of new Set([...Object.keys(old.filterRules ?? {}), ...Object.keys(wanted.filterRules ?? {})])) set(`rule/${writeId(lineId(seqs.columns, Number(at)))}`, old.filterRules?.[at], wanted.filterRules?.[at]);
  if (old.tables !== wanted.tables) {
    const before = new Map((old.tables ?? []).map(table => [tableId(table), table])), after = new Map((wanted.tables ?? []).map(table => [tableId(table), table]));
    for (const table of before.keys()) if (!after.has(table)) set(`table/${encodeURIComponent(table)}`, before.get(table), undefined);
    for (const [name, table] of after) {
      const was = before.get(name), key = `table/${encodeURIComponent(name)}`;
      if (!was) { set(key, undefined, table); continue; }
      if (was === table) continue;
      const area = parseArea(table.ref), oldArea = parseArea(was.ref);
      for (const part of TABLE_KEYS) if (part !== 'id' || table.id) set(`${key}/${part}`, was[part], table[part]);
      set(`${key}/ref`, was.ref, table.ref);
      if (area) table.columns.forEach((name, at) => { const place = area.left + at; set(`${key}/column/${writeId(lineId(seqs.columns, place))}`, oldArea ? was.columns[place - oldArea.left] : undefined, name); });
      for (const field of new Set([...Object.keys(was.fields ?? {}), ...Object.keys(table.fields ?? {})])) set(`${key}/field/${encodeURIComponent(field)}`, was.fields?.[field], table.fields?.[field]);
    }
  }
  if (old.charts !== wanted.charts) {
    const before = new Map((old.charts ?? []).map(chart => [chart.id, chart])), after = new Map((wanted.charts ?? []).map(chart => [chart.id, chart]));
    for (const [chart, was] of before) if (!after.has(chart)) set(`chart/${encodeURIComponent(chart)}`, was, undefined);
    for (const [name, chart] of after) { const was = before.get(name), key = `chart/${encodeURIComponent(name)}`; if (!was) set(key, undefined, chart); else for (const part of CHART_KEYS) set(`${key}/${part}`, was[part], chart[part]); }
  }
  for (const list of LISTS) if (old[list] !== wanted[list]) for (const change of listChanges(old[list] ?? [], wanted[list] ?? [], list !== 'merges')) {
    const used: SheetNames = {};
    ops.push(['swap', id, list, change.was === null ? null : nameItem(state, own, list, change.was, used), change.now === null ? null : nameItem(state, own, list, change.now, used), change.at, used]);
  }
  return ops;
}
const looksBetween = (looks: Looks, doc: SheetDocument, wanted: SheetDocument, a: number | undefined, b: number | undefined) => ((a ?? 0) === (b ?? 0) && doc.styles === wanted.styles ? -1 : looks.between(doc.styles[a ?? 0], wanted.styles[b ?? 0], `${a ?? 0}|${b ?? 0}`));
function listChanges(before: readonly unknown[], after: readonly unknown[], ordered: boolean): Array<{ was: unknown; now: unknown; at: number }> {
  const out: Array<{ was: unknown; now: unknown; at: number }> = [], list = before.map(item => ({ item, key: stableKey(item) })), wanted = after.map(item => ({ item, key: stableKey(item) })), left = new Map<string, number>();
  for (const { key } of wanted) left.set(key, (left.get(key) ?? 0) + 1);
  const stays = list.map(({ key }) => { const count = left.get(key) ?? 0; if (count) left.set(key, count - 1); return count > 0; }), known = new Set(list.map(item => item.key));
  // An item changed in its place goes with what it was.
  list.forEach((item, at) => { if (!stays[at] && wanted[at] && !known.has(wanted[at].key) && list.length === wanted.length) { out.push({ was: item.item, now: wanted[at].item, at }); list[at] = wanted[at]; stays[at] = true; } });
  for (let at = list.length - 1; at >= 0; at--) if (!stays[at]) { out.push({ was: list[at].item, now: null, at: 0 }); list.splice(at, 1); }
  wanted.forEach((item, at) => { if (!list.some(own => own.key === item.key)) { const place = Math.min(at, list.length); out.push({ was: null, now: item.item, at: place }); list.splice(place, 0, item); } });
  if (ordered) wanted.forEach((item, at) => { if (list[at]?.key === item.key) return; const from = list.findIndex((own, n) => n > at && own.key === item.key); if (from < 0) return; out.push({ was: item.item, now: item.item, at }); list.splice(at, 0, list.splice(from, 1)[0]); });
  return out;
}

type Next = (count: number) => number;
/** The changes from the document as it is to `wanted`. `moved`: the lines put in and taken out, in order. `only`: the cells
 * that may differ, by sheet; a sheet that is not named has none. */
export function gridChanges(state: GridState, wanted: SheetDocument, options: { by: string; next: Next; moved?: readonly Moved[]; movedOf?: (now: SheetData, wanted: SheetData) => Moved[]; only?: ReadonlyMap<string, Iterable<string>> }): GridOp[] {
  const { doc } = state, draft = new Draft(state), ids = new Set(wanted.sheets.map(sheet => sheet.id));
  try {
    if (doc.sheets !== wanted.sheets) {
      for (const sheet of wanted.sheets) { const own = sheetIn(state, sheet.id); if (own && own.name !== sheet.name) draft.add(['set', sheet.id, 'name', sheet.name, EMPTY_NAMES], true); }
      wanted.sheets.forEach((sheet, at) => { if (!sheetIn(state, sheet.id)) draft.add(['sheet', sheet.id, wanted.sheets[at - 1]?.id ?? null, sheet.name], true); });
      for (const sheet of [...doc.sheets]) if (!ids.has(sheet.id)) draft.add(['unsheet', sheet.id], true);
      wanted.sheets.forEach((sheet, at) => { if (doc.sheets[at]?.id !== sheet.id) draft.add(['place', sheet.id, wanted.sheets[at - 1]?.id ?? null], true); });
    }
    const move = ({ sheet, axis, at, count }: Moved) => {
      const seq = linesOf(state, sheet)[axis];
      if (count > 0) draft.add(['put', sheet, axis, at ? lineId(seq, at - 1) : null, [[options.by, options.next(count), count]]], true); else draft.add(['take', sheet, axis, rangesIn(seq, at, at - count)], true);
    };
    for (const moved of options.moved ?? []) if (sheetIn(state, moved.sheet)) move(moved);
    if (options.movedOf) for (const sheet of wanted.sheets) { const own = sheetIn(state, sheet.id); if (own) for (const moved of options.movedOf(own, sheet)) move(moved); }
    for (const sheet of wanted.sheets) { const own = sheetIn(state, sheet.id); if (own && own !== sheet) for (const op of contentOps(state, wanted, sheet, own, options.only ? options.only.get(sheet.id) ?? [] : null)) draft.add(op); }
    for (const key of ['title', 'font'] as const) if (!same(doc[key], wanted[key])) draft.add(['set', null, key, wanted[key] ?? null, EMPTY_NAMES]);
    if (doc.names !== wanted.names) {
      const before = new Map(doc.names.map(item => [nameKey(doc, item), item])), after = new Map(wanted.names.map(item => [nameKey(wanted, item), item]));
      for (const key of before.keys()) if (!after.has(key)) draft.add(['set', null, key, null, EMPTY_NAMES]);
      for (const [key, item] of after) if (!same(before.get(key), item)) { const used: SheetNames = {}; draft.add(['set', null, key, nameName(state, item, used), used]); }
    }
  } finally { draft.done(); }
  return draft.ops;
}
/** The ops of a change just made to the document. The document is put back as it was: the ops make the change. */
export function patchChanges(state: GridState, patch: SheetPatch, options: { by: string; next: Next }): GridOp[] {
  const { doc } = state, moved = patch.moved ?? [], whole = Boolean(moved.length || patch.doc?.after.sheets), only = new Map<string, string[]>();
  if (!whole) for (const change of patch.cells) { const list = only.get(change.sheet); if (list) list.push(change.address); else only.set(change.sheet, [change.address]); }
  const touched = new Set([...only.keys(), ...(patch.sheets ?? []).map(change => change.sheet)]);
  const wanted: SheetDocument = { ...doc, sheets: doc.sheets.map(sheet => {
    if (whole) return { ...sheet, cells: { ...sheet.cells } };
    if (!touched.has(sheet.id)) return sheet;
    const cells: SheetData['cells'] = {}; for (const address of only.get(sheet.id) ?? []) if (sheet.cells[address]) cells[address] = sheet.cells[address];
    return { ...sheet, cells };
  }) };
  if (!whole) { const list = wanted.sheets; applyPatch(doc, patch, true); return gridChanges(state, { ...wanted, sheets: list.map((sheet, at) => (touched.has(sheet.id) ? sheet : doc.sheets[at])) }, { ...options, only }); }
  applyPatch(doc, patch, true);
  return gridChanges(state, wanted, { ...options, moved });
}

// ---------- undo ----------
/** Named content that only names lines that are there: written anew from how it reads now. */
function fresh(state: GridState, sheet: SheetData, content: Content | null, names: SheetNames, used: SheetNames): Content | null {
  if (!content || content.f === undefined) return content;
  const { r: _refs, ...rest } = content, named = nameText(state, placeText(state, { text: content.f, refs: content.r }, sheet, names), sheet, used);
  return { ...rest, f: named.text, ...(named.refs ? { r: named.refs } : {}) };
}
function undoOps(state: GridState, undo: readonly GridUndo[]): GridOp[] {
  const draft = new Draft(state);
  const add = (op: GridOp) => draft.add(op, undo.length > 1);
  try {
    for (const { op, mine } of undo) {
      const sheet = op[1] === null ? undefined : sheetIn(state, op[1]);
      if (op[0] === 'sheet') { if (!sheet) { const [, id, after, name, lines] = op; add(['sheet', id, after !== null && !sheetIn(state, after) ? state.doc.sheets.at(-1)!.id : after, name, lines]); } continue; }
      if (op[0] === 'set' && op[1] === null) { const [, , key, value, names] = op; if (sameRead(settingNow(state, null, key), placeSetting(state, null, key, mine, names))) { const used: SheetNames = {}; add(['set', null, key, nameSetting(state, null, key, placeSetting(state, null, key, value, names), used), used]); } continue; }
      if (!sheet) continue;
      const seqs = linesOf(state, sheet.id);
      switch (op[0]) {
        case 'cells': {
          const [, id, cells, looks, names] = op, kept = mine as { cells: CellLine[]; looks: StyleSet[] } | undefined, out: CellLine[] = [], list = new Looks(), used: SheetNames = {};
          cells.forEach(([row, column, parts], n) => {
            const at = [lineIndex(seqs.rows, row, 'rows'), lineIndex(seqs.columns, column, 'columns')], own = kept?.cells[n][2], next: Parts = {};
            if (at[0] < 0 || at[1] < 0) return;
            const now = sheet.cells[cellAddress(at[0], at[1])];
            if (parts.c !== undefined) {
              const both = parts.w !== undefined && isText(now?.v) && now.f === undefined, made = own?.c;
              if (!kept || both || sameContent(now, made ? { ...(made.v !== undefined ? { v: made.v } : {}), ...(made.f !== undefined ? { f: placeText(state, { text: made.f, refs: made.r }, sheet, names) } : {}), ...(made.legacy ? { legacy: true } : {}), ...(made.kept !== undefined ? { kept: made.kept } : {}) } : undefined)) { next.c = fresh(state, sheet, parts.c, names, used); if (parts.w !== undefined) next.w = parts.w; }
            }
            if (parts.s !== undefined) {
              const look = flat(state.doc.styles[now?.s ?? 0]), set = Object.fromEntries(Object.entries(looks[parts.s]).filter(([key]) => !kept || same(look[key] ?? null, kept.looks[own!.s!][key] ?? null)));
              if (Object.keys(set).length) next.s = list.add(set);
            }
            if (parts.link !== undefined && (!kept || (now?.link ?? null) === own!.link)) next.link = parts.link;
            if (parts.note !== undefined && (!kept || same(now?.note, own!.note))) next.note = parts.note;
            if (Object.keys(next).length) out.push([row, column, next]);
          });
          if (out.length) add(['cells', id, out, list.list, used]);
          break;
        }
        case 'lines': {
          const [, id, axis, lines, looks] = op, kept = mine as { lines: Array<[LineId, LineSet]>; looks: StyleSet[] } | undefined, out: Array<[LineId, LineSet]> = [], list = new Looks();
          lines.forEach(([line, set], n) => {
            const at = lineIndex(seqs[axis], line, axis), now = sheet[axis]?.[String(at)], own = kept?.lines[n][1], next: Record<string, unknown> = {};
            if (at < 0) return;
            for (const key of LINE_KEYS) if (set[key] !== undefined && (!own || (now?.[key] ?? null) === own[key])) next[key] = set[key];
            if (set.style !== undefined) { const look = flat(state.doc.styles[now?.style ?? 0]), part = Object.fromEntries(Object.entries(looks[set.style]).filter(([key]) => !own || same(look[key] ?? null, kept!.looks[own.style!][key] ?? null))); if (Object.keys(part).length) next.style = list.add(part); }
            if (Object.keys(next).length) out.push([line, next as LineSet]);
          });
          if (out.length) add(['lines', id, axis, out, list.list]);
          break;
        }
        case 'put': { const [, id, axis, after, ranges, bare] = op, gone = ranges.filter(range => lineIndex(seqs[axis], range[0] ? `${range[0]}#${range[1]}` : range[1], axis) < 0), anchor = liveLine(seqs[axis], after); if (gone.length) add(bare ? ['put', id, axis, anchor, gone, bare] : ['put', id, axis, anchor, gone]); break; }
        case 'take': {
          // A line somebody has written in meanwhile stays.
          const [, id, axis, ranges] = op, full = new Set<number>(), out: ItemRange[] = [];
          for (const [address, cell] of Object.entries(sheet.cells)) if (cell.v !== undefined || cell.f !== undefined || cell.note) full.add(parseAddress(address)![axis === 'rows' ? 'row' : 'column']);
          for (const [by, from, count] of ranges) for (let n = from; n < from + count; n++) {
            const at = lineIndex(seqs[axis], by ? `${by}#${n}` : n, axis), last = out[out.length - 1];
            if (at < 0 || full.has(at)) continue;
            if (last && last[0] === by && last[1] + last[2] === n) out[out.length - 1] = [by, last[1], last[2] + 1]; else out.push([by, n, 1]);
          }
          if (out.length) add(['take', id, axis, out]);
          break;
        }
        case 'unsheet': if (!Object.values(sheet.cells).some(cell => cell.v !== undefined || cell.f !== undefined)) add(op); break;
        case 'place': if (op[2] === null || sheetIn(state, op[2])) add(op); break;
        case 'set': {
          const [, id, key, value, names] = op;
          if (!sameRead(settingNow(state, id, key), key === 'name' ? mine : placeSetting(state, id, key, mine, names))) break;
          const used: SheetNames = {};
          add(['set', id, key, nameSetting(state, id, key, placeSetting(state, id, key, value, names), used), used]);
          break;
        }
        case 'swap': {
          const [, id, list, was, now, at, names] = op, items = (sheet[list] ?? []) as unknown[], used: SheetNames = {};
          const old = was === null ? null : placeItem(state, sheet, list, was, names), next = now === null ? null : placeItem(state, sheet, list, now, names);
          if (was !== null && !items.some(item => sameRead(item, old))) break;
          if (next === null ? old === null : was === null && items.some(item => sameRead(item, next))) break;
          add(['swap', id, list, old === null ? null : nameItem(state, sheet, list, old, used), next === null ? null : nameItem(state, sheet, list, next, used), at, used]);
        }
      }
    }
  } finally { draft.done(); }
  return draft.ops;
}

// ---------- the adapter ----------
type SavedGrid = { doc: SheetDocument; lines: Array<[string, Seq, Seq]> };
export const gridAdapter: SharedAdapter<GridState, GridOp, GridUndo> = {
  apply(state, ops, context: StepContext) {
    const work = new Work(state, context.own === true);
    for (const op of ops) work.run(op);
    return { revert: () => { for (let n = work.back.length - 1; n >= 0; n--) work.back[n](); }, undo: work.undo };
  },
  undo: (state, undo) => undoOps(state, undo),
  settle(state) { for (const [id, lines] of state.lines) if (sheetIn(state, id)) state.lines.set(id, { rows: settled(lines.rows), columns: settled(lines.columns) }); else state.lines.delete(id); },
  save(state): SavedGrid {
    const { source: _source, fidelity: _fidelity, active: _active, others: _others, ...shared } = state.doc;
    return { doc: structuredClone(shared) as SheetDocument, lines: [...state.lines].map(([id, lines]) => [id, lines.rows, lines.columns]) };
  },
  load: (saved: SavedGrid): GridState => ({ doc: saved.doc, lines: new Map(saved.lines.map(([id, rows, columns]) => [id, { rows, columns }])), changes: null }),
};
export { FIRST_LINES, type GridState };
