import { referencePieces, sheetPrefix } from '../../../sheets/shared/formula/references';
import { columnIndex, columnName, MAX_COLUMNS, MAX_ROWS } from '../../../sheets/shared/formula/values';
import { areaText, parseArea, type SheetData, type SheetDocument, type SheetFormatRule, type SheetValidation } from '../../../sheets/shared/sheetDocument';
import type { Area } from '../../../sheets/shared/sheetGeometry';
import { mapRuleFormulas } from '../../../sheets/shared/sheetFormatRules';
import { rewriteRules } from '../../../sheets/shared/sheetValidation';
import type { SheetPatch } from '../../../sheets/shared/sheetOps';
import { idAt, placeOf, type ItemId, type Seq } from './sequence';

/** Rows and columns by name (21 Dec 2026). "B7" means another cell once somebody put a row in above it, so a shared
 * change says which row and column it means, and so does every formula and area in it. A line that was there at the
 * start is named by its number; one put in later by who made it. While nobody moved a line the two ways to say it are
 * the same, and a formula goes as it is written. */

export type Axis = 'rows' | 'columns';
export type LineId = number | string;
export type Lines = Record<Axis, Seq>;
export type GridState = {
  /** The session's own document, changed in place. */
  doc: SheetDocument;
  /** The lines of each sheet where one was put in or taken out. */
  lines: Map<string, Lines>;
  /** What was done to the document, for the engine and the screen; null when nobody asks. */
  changes: Array<{ patch: SheetPatch; back: boolean }> | null;
};
/** More lines than a sheet shows: rows taken out let others come up from below. */
export const FIRST_LINES: Seq = [{ by: '', from: 0, count: 2 ** 40 }];
const FIRST: Lines = { rows: FIRST_LINES, columns: FIRST_LINES };
export const LIMIT: Record<Axis, number> = { rows: MAX_ROWS, columns: MAX_COLUMNS };
export const linesOf = (state: GridState, sheet: string): Lines => state.lines.get(sheet) ?? FIRST;
export const sheetIn = (state: GridState, id: string): SheetData | undefined => state.doc.sheets.find(sheet => sheet.id === id);

const toId = (item: ItemId): LineId => (item[0] ? `${item[0]}#${item[1]}` : item[1]);
export const itemOf = (id: LineId): ItemId => { if (typeof id === 'number') return ['', id]; const at = id.lastIndexOf('#'); return [id.slice(0, at), Number(id.slice(at + 1))]; };
export const lineId = (seq: Seq, index: number): LineId => (seq === FIRST_LINES ? index : toId(idAt(seq, index)!));
/** Where a line is now; for one that is gone the place it would have. */
export function linePlace(seq: Seq, id: LineId): { index: number; gone: boolean } | null {
  return seq === FIRST_LINES && typeof id === 'number' ? { index: id, gone: false } : placeOf(seq, itemOf(id));
}
/** A line's place on the sheet, or -1 when it is not there. */
export function lineIndex(seq: Seq, id: LineId, axis: Axis): number { const place = linePlace(seq, id); return !place || place.gone || place.index >= LIMIT[axis] ? -1 : place.index; }
/** The nearest line at or before this one that is still there; null for the start. */
export function liveLine(seq: Seq, id: LineId | null): LineId | null {
  if (id === null) return null;
  const place = linePlace(seq, id);
  return !place ? null : !place.gone ? id : place.index ? lineId(seq, place.index - 1) : null;
}

/** The first and last line of a stretch as they are now; a line that is gone leaves it to its neighbour inside. */
function span(seq: Seq, first: LineId, last: LineId, axis: Axis): [number, number] | null {
  const a = linePlace(seq, first), b = linePlace(seq, last);
  if (!a || !b) return null;
  const from = a.index, to = Math.min(LIMIT[axis] - 1, b.gone ? b.index - 1 : b.index);
  return to < from || from >= LIMIT[axis] ? null : [from, to];
}

// ---------- areas ----------
/** As text when no line of the sheet moved, else its first row and column and its last. */
export type NamedArea = string | [top: LineId, left: LineId, bottom: LineId, right: LineId];
export function nameArea(state: GridState, sheet: string, text: string, always = false): NamedArea {
  const lines = state.lines.get(sheet), area = lines || always ? parseArea(text) : null;
  if (!area) return text;
  const { rows, columns } = lines ?? FIRST;
  return [lineId(rows, area.top), lineId(columns, area.left), lineId(rows, area.bottom), lineId(columns, area.right)];
}
export function placeArea(state: GridState, sheet: string, named: NamedArea): Area | null {
  const lines = state.lines.get(sheet) ?? FIRST;
  let ids = named;
  if (typeof ids === 'string') { const area = parseArea(ids); if (!area) return null; if (lines === FIRST) return area; ids = [area.top, area.left, area.bottom, area.right]; }
  const rows = span(lines.rows, ids[0], ids[2], 'rows'), columns = span(lines.columns, ids[1], ids[3], 'columns');
  return rows && columns ? { top: rows[0], bottom: rows[1], left: columns[0], right: columns[1] } : null;
}
export const placeAreaText = (state: GridState, sheet: string, named: NamedArea): string | null => {
  if (typeof named === 'string' && !state.lines.has(sheet)) return named;
  const area = placeArea(state, sheet, named);
  return area ? areaText(area) : null;
};

// ---------- formulas ----------
/** A reference by names: its sheet as written and by id, its first and last column and row (null: whole rows or
 * columns), which of them are absolute ($), and whether it is a spill. A formula holds "\uE000<its number>\uE001". */
export type Ref = [prefix: string, sheet: string, left: LineId | null, top: LineId | null, right: LineId | null, bottom: LineId | null, absolute: number, form: 'cell' | 'area' | 'spill'];
/** The sheets a change's formulas name, by the name their author knew. */
export type SheetNames = Record<string, string>;
export type NamedText = { text: string; refs?: Ref[] };
const sheetCalled = (doc: SheetDocument, name: string) => { const lower = name.toLowerCase(); return doc.sheets.find(sheet => sheet.name.toLowerCase() === lower); };

type Corners = { left: number | null; top: number | null; right: number | null; bottom: number | null; absolute: number; area: boolean };
/** Bits of `absolute`: left 1, top 2, right 4, bottom 8. */
function corners(text: string): Corners | null {
  const parts = text.split(':').map(part => /^(\$?)([A-Za-z]{1,3})?(\$?)(\d+)?$/.exec(part));
  if (!parts.length || parts.length > 2 || parts.some(part => !part)) return null;
  // "$5" reads as an absolute row, whichever "$" matched.
  const read = parts.map(part => ({ column: part![2] ? columnIndex(part![2]) : null, row: part![4] ? Number(part![4]) - 1 : null, columnFixed: Boolean(part![2] && part![1]), rowFixed: Boolean(part![4] && (part![3] || (!part![2] && part![1]))) }));
  const [a, b = a] = read;
  if ((a.column === null) !== (b.column === null) || (a.row === null) !== (b.row === null) || (a.column === null && a.row === null) || (read.length === 1 && (a.column === null || a.row === null))) return null;
  const [left, right] = (a.column ?? 0) <= (b.column ?? 0) ? [a, b] : [b, a], [top, bottom] = (a.row ?? 0) <= (b.row ?? 0) ? [a, b] : [b, a];
  return { left: left.column, top: top.row, right: right.column, bottom: bottom.row, absolute: (left.columnFixed ? 1 : 0) | (top.rowFixed ? 2 : 0) | (right.columnFixed ? 4 : 0) | (bottom.rowFixed ? 8 : 0), area: read.length > 1 };
}
/** A formula with the lines it reads by name. `own` is the sheet it stands on; the sheets it names go into `names`. */
export function nameText(state: GridState, text: string, own: SheetData | undefined, names: SheetNames, always = false): NamedText {
  if (!always && !state.lines.size && !text.includes('!')) return { text };
  const pieces = referencePieces(text);
  if (!pieces?.length) return { text };
  const sheets = pieces.map(piece => (piece.sheet === null ? own : sheetCalled(state.doc, piece.sheet)));
  pieces.forEach((piece, at) => { if (piece.sheet !== null && sheets[at]) names[piece.sheet.toLowerCase()] = sheets[at]!.id; });
  if (!always && !sheets.some(sheet => sheet && state.lines.has(sheet.id))) return { text };
  const refs: Ref[] = [];
  let out = '', from = 0;
  pieces.forEach((piece, at) => {
    const sheet = sheets[at], place = sheet && corners(piece.text);
    if (!sheet || !place) return;
    const { rows, columns } = linesOf(state, sheet.id), row = (index: number | null) => (index === null ? null : lineId(rows, index)), column = (index: number | null) => (index === null ? null : lineId(columns, index));
    out += `${text.slice(from, piece.start)}\uE000${refs.length}\uE001`; from = piece.end;
    refs.push([text.slice(piece.start, piece.at), sheet.id, column(place.left), row(place.top), column(place.right), row(place.bottom), place.absolute, piece.spill ? 'spill' : place.area ? 'area' : 'cell']);
  });
  return refs.length ? { text: out + text.slice(from), refs } : { text };
}
/** The first cell a rule was written for: when that line is gone, its formulas read from the first one that is left. */
export type Anchor = { row: LineId; column: LineId; top: number; left: number };
function refText(state: GridState, ref: Ref, anchor?: Anchor): string {
  const [prefix, id, left, top, right, bottom, absolute, form] = ref, sheet = sheetIn(state, id);
  if (!sheet) return '#REF!';
  const { rows, columns } = linesOf(state, id), swap = (seq: Seq, line: LineId | null, first: LineId | undefined, now: number) => (anchor && line !== null && line === first && linePlace(seq, line)?.gone !== false ? lineId(seq, now) : line);
  const l = swap(columns, left, anchor?.column, anchor?.left ?? 0), r = swap(columns, right, anchor?.column, anchor?.left ?? 0), t = swap(rows, top, anchor?.row, anchor?.top ?? 0), b = swap(rows, bottom, anchor?.row, anchor?.top ?? 0);
  const across = l === null ? null : span(columns, l, r!, 'columns'), down = t === null ? null : span(rows, t, b!, 'rows');
  if ((l !== null && !across) || (t !== null && !down)) return '#REF!';
  const cell = (at: 0 | 1) => `${across ? `${absolute & (at ? 4 : 1) ? '$' : ''}${columnName(across[at])}` : ''}${down ? `${absolute & (at ? 8 : 2) ? '$' : ''}${down[at] + 1}` : ''}`;
  const written = prefix && (/^'/.test(prefix) ? prefix.slice(1, -2).replace(/''/g, "'") : prefix.slice(0, -1)).toLowerCase() === sheet.name.toLowerCase() ? prefix : prefix ? sheetPrefix(sheet.name) : '';
  return `${written}${cell(0)}${form === 'area' ? `:${cell(1)}` : form === 'spill' ? '#' : ''}`;
}
/** The formula as it reads now: its lines at their places, its sheets by their present names. */
export function placeText(state: GridState, named: NamedText, own: SheetData | undefined, names: SheetNames, anchor?: Anchor): string {
  if (named.refs) return named.text.replace(/\uE000(\d+)\uE001/g, (_whole, at: string) => refText(state, named.refs![Number(at)], anchor));
  const { text } = named, called = Object.entries(names);
  if (!state.lines.size && called.every(([name, id]) => sheetIn(state, id)?.name.toLowerCase() === name)) return text;
  const pieces = referencePieces(text);
  let out = '', from = 0;
  for (const piece of pieces ?? []) {
    const id = piece.sheet === null ? own?.id : names[piece.sheet.toLowerCase()], place = id ? corners(piece.text) : null;
    if (!id || !place) continue;
    // Without names it was written while no line had moved: its numbers are the names.
    const next = refText(state, [text.slice(piece.start, piece.at), id, place.left, place.top, place.right, place.bottom, place.absolute, piece.spill ? 'spill' : place.area ? 'area' : 'cell'], anchor);
    out += text.slice(from, piece.start) + next; from = piece.end;
  }
  return from ? out + text.slice(from) : text;
}

// ---------- cell and format rules ----------
type Rule = SheetValidation | SheetFormatRule;
export type NamedRule = { rule: Rule; areas: NamedArea[]; refs?: Array<Ref[] | 0> };
const isValidation = (kind: string): boolean => kind === 'validations';
const mapFormulas = (kind: string, rule: Rule, rewrite: (text: string) => string): Rule => (isValidation(kind) ? rewriteRules([rule as SheetValidation], rewrite)![0] : mapRuleFormulas(rule as SheetFormatRule, rewrite));
export function nameRule(state: GridState, sheet: SheetData, kind: string, rule: Rule, names: SheetNames, always = false): NamedRule {
  const refs: Array<Ref[] | 0> = [], next = mapFormulas(kind, rule, text => { const named = nameText(state, text, sheet, names, always); refs.push(named.refs ?? 0); return named.text; });
  return { rule: { ...next, areas: [] }, areas: rule.areas.map(area => nameArea(state, sheet.id, area, always)), ...(refs.some(Boolean) ? { refs } : {}) };
}
export function placeRule(state: GridState, sheet: SheetData, kind: string, named: NamedRule, names: SheetNames): Rule | null {
  const areas = named.areas.flatMap(area => { const text = placeAreaText(state, sheet.id, area); return text ? [text] : []; });
  if (!areas.length) return null;
  const first = named.areas[0], was = typeof first === 'string' ? parseArea(first) : null, now = parseArea(areas[0])!;
  const anchor: Anchor | undefined = typeof first !== 'string' ? { row: first[0], column: first[1], top: now.top, left: now.left } : was ? { row: was.top, column: was.left, top: now.top, left: now.left } : undefined;
  let at = 0;
  const rule = mapFormulas(kind, named.rule, text => { const refs = named.refs?.[at++]; return placeText(state, refs ? { text, refs } : { text }, sheet, names, anchor); });
  return { ...rule, areas };
}
