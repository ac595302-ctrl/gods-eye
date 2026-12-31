import { applyDeckDiff, diffDeckDocuments, slideContentKey } from '../../../decks/shared/deckOps';
import { newDeckId, slidePlainText, type DeckDocument, type DeckElement, type DeckSlide } from '../../../decks/shared/deckModel';
import { applyStudioDocDiff, blockContentKey, diffStudioDocuments } from '../../../documents/shared/docOps';
import { blockPlainText, newDocBlockId, type DocBlock, type DocListItem, type StudioDocument } from '../../../documents/shared/docModel';
import { matchLines, type LineMap } from '../../../sheets/shared/files/lineMatch';
import { stableKey } from '../../../sheets/shared/files/xlsxStylePatch';
import { lineMaps } from '../../../sheets/shared/files/xlsxPatch';
import { acceptedSheets, diffSheetDocuments, type SheetCellDiff, type SheetDiffItem } from '../../../sheets/shared/sheetDiff';
import { cellAddress, type SheetData, type SheetDocument } from '../../../sheets/shared/sheetDocument';
import { alignSequences, similarity, type AlignSpec } from '../../shared/sequenceAlign';
import { gridAdapter, gridChanges, type GridOp, type Moved } from '../../together/shared/gridShared';
import { lineIndex, linePlace, linesOf, sheetIn, type Axis, type LineId } from '../../together/shared/gridNames';
import { deckOutline, documentOutline, outlineDeck, outlineDocument } from '../../together/shared/outlineDocuments';
import { outlineAdapter, outlineChanges, outlineOf, outlineState, type Outline, type OutlineState } from '../../together/shared/outlineShared';
import { SharedLog } from '../../together/shared/sharedLog';
import type { ItemRange } from '../../together/shared/sequence';
import { originalIds, type OriginalDocument, type OriginalKind } from './originalKinds';

/** Joins a document with its file that was changed elsewhere (21 Dec 2026): from the version both sides started from,
 * my changes and the file's are applied as if two people had made them together (the core of editing together). What
 * only one side changed is kept as it is; what both changed is marked for the person to decide. Nothing is lost
 * silently: a row, block or slide that one side removed and the other changed is never just gone. */
export type JoinItem = {
  id: string; label: string; before: string; after: string;
  /** Both sides changed this place. */
  both: boolean;
  /** Not chosen for the person. */
  off: boolean;
};
export type JoinedOriginal = {
  /** With every change of the file. */
  doc: OriginalDocument;
  /** My version with what needs no choice (rows put in, page setup, comments): the changes are shown against this. */
  start: OriginalDocument;
  /** The file's sheets, blocks or slides, by the names they have in `doc`. */
  ids: string[];
  /** The differences to choose from. */
  items: JoinItem[];
  /** The document with the chosen ones. */
  take(chosen: ReadonlySet<string>): OriginalDocument;
  /** Rows or columns were put in or taken out in the file. */
  moved: boolean;
  /** Rows, columns and sheets that one side took out and the other changed: they stay. */
  kept: number;
  /** The version both sides started from is no longer kept: nobody can tell whose a difference is. */
  unknown: boolean;
};

export function joinOriginal(kind: OriginalKind, base: OriginalDocument | null, mine: OriginalDocument, theirs: OriginalDocument): JoinedOriginal {
  if (kind === 'sheet') return joinSheets(base as SheetDocument | null, mine as SheetDocument, theirs as SheetDocument);
  return kind === 'document'
    ? joinParts(DOCUMENTS, base as StudioDocument | null, mine as StudioDocument, theirs as StudioDocument)
    : joinParts(DECKS, base as DeckDocument | null, mine as DeckDocument, theirs as DeckDocument);
}

// ---------- documents and decks ----------
type PartKind<D, P extends { id: string }> = {
  kind: OriginalKind;
  parts(doc: D): P[]; with(doc: D, parts: P[]): D;
  key(part: P): string;
  align: AlignSpec<P>;
  /** The part with the names of `was` (and of what is in it), or with new ones. */
  named(part: P, was: P | null): P;
  outline(doc: D, state: OutlineState | null, fresh: () => string): Outline;
  from(outline: Outline, own: D): D;
  /** `mine` with what is taken from the joined document without a choice. */
  start(mine: D, joined: D): D;
  diff(start: D, joined: D): Array<{ id: string; kind: 'added' | 'changed' | 'removed'; at: number; label: string; before: string; after: string }>;
  take(start: D, joined: D, chosen: ReadonlySet<string>): D;
};
const DOCUMENTS: PartKind<StudioDocument, DocBlock> = {
  kind: 'document', parts: doc => doc.blocks, with: (doc, blocks) => ({ ...doc, blocks }), key: blockContentKey,
  align: { key: blockContentKey, kind: block => block.kind, text: blockPlainText },
  named(block, was) {
    const id = was?.id ?? newDocBlockId();
    if (block.kind !== 'list') return { ...block, id };
    const items = was?.kind === 'list' ? was.items : [], before = pairs(items, block.items, { key: runsText, kind: () => 'point', text: runsText });
    return { ...block, id, items: block.items.map((item, at) => ({ ...item, id: before[at]?.id ?? newDocBlockId('li') })) };
  },
  outline: documentOutline, from: outlineDocument,
  start: (mine, joined) => ({ ...mine, title: joined.title, subtitle: joined.subtitle, page: joined.page, comments: joined.comments }),
  diff: (start, joined) => diffStudioDocuments(start, joined, true).items.map(item => ({ id: item.id, kind: item.kind, at: item.blockIndex, label: item.label, before: item.beforeText, after: item.afterText })),
  take(start, joined, chosen) {
    const doc = applyStudioDocDiff(start, joined, chosen, undefined, true)?.after ?? start, there = new Set(doc.blocks.map(block => block.id));
    return { ...doc, comments: doc.comments.filter(comment => there.has(comment.blockId)) };
  },
};
const runsText = (item: DocListItem) => item.runs.map(run => run.text).join('');
const elementText = (element: DeckElement) => ('text' in element ? element.text ?? '' : element.kind === 'bullets' ? element.items.join('\n') : element.kind === 'metric' ? `${element.label} ${element.value}` : element.kind === 'table' ? element.rows.flat().join(' ') : '');
const DECKS: PartKind<DeckDocument, DeckSlide> = {
  kind: 'deck', parts: deck => deck.slides, with: (deck, slides) => ({ ...deck, slides }), key: slideContentKey,
  align: { key: slideContentKey, kind: () => 'slide', text: slidePlainText },
  named(slide, was) {
    const before = pairs(was?.elements ?? [], slide.elements, { key: ({ id: _id, ...element }) => stableKey(element), kind: element => element.kind, text: elementText });
    return { ...slide, id: was?.id ?? newDeckId(), elements: slide.elements.map((element, at) => ({ ...element, id: before[at]?.id ?? newDeckId('el') })) };
  },
  outline: deckOutline, from: outlineDeck,
  start: (mine, joined) => ({ ...mine, title: joined.title, aspect: joined.aspect, theme: joined.theme }),
  diff: (start, joined) => diffDeckDocuments(start, joined, true).items.map(item => ({ id: item.id, kind: item.kind, at: item.slideIndex, label: item.label, before: item.beforeText, after: item.afterText })),
  take: (start, joined, chosen) => applyDeckDiff(start, joined, chosen, undefined, true)?.after ?? start,
};
/** For each item of `now`, the one of `was` that it is. */
function pairs<T>(was: readonly T[], now: readonly T[], spec: AlignSpec<T>): Array<T | null> {
  const out: Array<T | null> = now.map(() => null), keys = now.map(spec.key);
  let next = 0;
  for (const op of alignSequences(was, now, spec)) {
    if (op.op === 'keep') { const key = spec.key(was[op.base]); while (next < now.length && (out[next] || keys[next] !== key)) next++; if (next < now.length) out[next++] = was[op.base]; }
    else if (op.op !== 'remove') { if (op.op === 'change') out[op.incoming] = was[op.base]; next = op.incoming + 1; }
  }
  return out;
}

function joinParts<D extends OriginalDocument, P extends { id: string }>(of: PartKind<D, P>, base: D | null, mine: D, theirs: D): JoinedOriginal {
  const from = base ?? mine, was = pairs(of.parts(from), of.parts(theirs), of.align), byId = (doc: D) => new Map(of.parts(doc).map(part => [part.id, part]));
  const mineOf = byId(mine), marked = new Set<string>();
  const parts = of.parts(theirs).map((part, at) => {
    const own = was[at];
    // Removed here and changed there: it comes back as a new one, to accept or not.
    if (own && !mineOf.has(own.id) && of.key(own) !== of.key(part)) { const back = of.named(part, null); marked.add(back.id); return back; }
    return of.named(part, own);
  });
  const aligned = of.with({ ...theirs, id: mine.id }, parts), theirsOf = byId(aligned), ids = originalIds(of.kind, aligned);
  if (!base) return shown(of, mine, { ...aligned, source: mine.source, fidelity: mine.fidelity }, ids, marked, true);

  const fresh = () => newDocBlockId('ln'), start = { saved: outlineAdapter.save(outlineState(of.outline(base, null, fresh))), t: 0, have: {} };
  const log = (me: string) => new SharedLog(outlineAdapter, structuredClone(start), me), own = log('mine'), file = log('theirs');
  own.local(outlineChanges(own.state, of.outline(mine, own.state, fresh), own.next));
  const step = file.local(outlineChanges(file.state, of.outline(aligned, file.state, fresh), file.next));
  if (step) own.receive([step]);
  for (const part of of.parts(base)) {
    const here = mineOf.get(part.id), there = theirsOf.get(part.id), key = of.key(part), a = here && of.key(here), b = there && of.key(there);
    if (a !== key && b !== key && a !== b) marked.add(part.id);
  }
  return shown(of, mine, of.from(outlineOf(own.state), mine), ids, marked, false);
}
function shown<D extends OriginalDocument, P extends { id: string }>(of: PartKind<D, P>, mine: D, doc: D, ids: string[], marked: ReadonlySet<string>, unknown: boolean): JoinedOriginal {
  const joined = new Map(of.parts(doc).map(part => [part.id, part]));
  // A part that reads the same may still look different: that comes with the file.
  const start = unknown ? mine : of.with(of.start(mine, doc), of.parts(mine).map(part => { const other = joined.get(part.id); return other && of.key(other) === of.key(part) ? other : part; }));
  const items = of.diff(start, doc).map(({ id, kind, at, label, before, after }): JoinItem => {
    const both = marked.has(of.parts(kind === 'added' ? doc : start)[at]?.id);
    return { id, label, before, after, both, off: unknown || (both && kind === 'removed') };
  });
  return { doc, start, ids, items, take: chosen => of.take(start, doc, chosen), moved: false, kept: 0, unknown };
}

// ---------- sheets ----------
/** The sheets of `theirs` with the names they have in `from`: by their title, else the ones that hold nearly the same. */
function alignSheets(from: SheetDocument, theirs: SheetDocument, taken: ReadonlySet<string>): SheetDocument {
  const left = new Set(from.sheets), found = new Map<SheetData, SheetData>(), title = (sheet: SheetData) => sheet.name.toLowerCase();
  const pair = (sheet: SheetData, was: SheetData | undefined) => { if (was) { found.set(sheet, was); left.delete(was); } };
  for (const sheet of theirs.sheets) pair(sheet, [...left].find(was => title(was) === title(sheet)));
  const says = new Map<SheetData, string>(), words = (sheet: SheetData) => { let text = says.get(sheet); if (text === undefined) says.set(sheet, text = Object.values(sheet.cells).slice(0, 2_000).map(cell => cell.f ?? String(cell.v ?? '')).join(' ')); return text; };
  for (const sheet of theirs.sheets) if (!found.has(sheet)) pair(sheet, [...left].find(was => words(was).trim() && similarity(words(was), words(sheet)) >= 0.6));
  let next = 1;
  return { ...theirs, sheets: theirs.sheets.map(sheet => {
    const was = found.get(sheet);
    if (was) return { ...sheet, id: was.id };
    let id = ''; do id = `file${next++}`; while (taken.has(id));
    return { ...sheet, id };
  }) };
}
/** The lines put in and taken out, in the order they are done. */
function movedLines(map: LineMap, sheet: string, axis: Axis, before: number, after: number): Moved[] {
  if (map.same) return [];
  const out: Moved[] = [];
  for (let line = before - 1; line >= 0; line--) {
    if (map.after(line) >= 0) continue;
    let count = 1; while (line > 0 && map.after(line - 1) < 0) { line--; count++; }
    out.push({ sheet, axis, at: line, count: -count });
  }
  for (let line = 0; line < after; line++) {
    if (map.before(line) >= 0) continue;
    let count = 1; while (line + count < after && map.before(line + count) < 0) count++;
    out.push({ sheet, axis, at: line, count }); line += count - 1;
  }
  return out;
}
const extent = (sheet: SheetData) => {
  let rows = 0, columns = 0;
  for (const address of Object.keys(sheet.cells)) {
    let column = 0, at = 0;
    for (; address.charCodeAt(at) >= 65; at++) column = column * 26 + address.charCodeAt(at) - 64;
    rows = Math.max(rows, Number(address.slice(at))); columns = Math.max(columns, column);
  }
  return { rows, columns };
};
type RowFacts = { count: number; changed: boolean[]; unsure: Array<[after: number, before: number]>; put: number[] };
/** What one side did to the rows of a sheet. `unsure`: stretches where rows went and others came, so nobody can tell a
 * row that was typed over from one taken out and another put in; each lies between two rows that are surely the same.
 * `put`: before which row of the start a row was put in. */
function rowFacts(was: SheetData, now: SheetData, map: LineMap): RowFacts {
  const rowsOf = (sheet: SheetData) => { const out: Array<Map<string, string>> = []; for (const [address, cell] of Object.entries(sheet.cells)) { const [, column, row] = /^([A-Z]+)(\d+)$/.exec(address)!; (out[Number(row) - 1] ??= new Map()).set(column, cell.f !== undefined ? '=' : stableKey(cell.v ?? null)); } return out; };
  const a = rowsOf(was), b = rowsOf(now), count = a.length, changed: boolean[] = [], unsure: RowFacts['unsure'] = [], put: number[] = [];
  let lastOld = -1, lastNew = -1;
  const between = (old: number, next: number) => {
    const lost = old - lastOld - 1, fresh = next - lastNew - 1;
    if (lost > 0 && fresh > 0) unsure.push([lastOld, old]); else if (fresh > 0) put.push(old);
    lastOld = old; lastNew = next;
  };
  for (let row = 0; row < count; row++) {
    const at = map.after(row), x = a[row] ?? new Map<string, string>(), y = (at >= 0 && b[at]) || new Map<string, string>();
    let equal = 0; for (const [column, value] of x) if (y.get(column) === value) equal++;
    const most = Math.max(x.size, y.size);
    changed[row] = at < 0 || equal < most;
    // At least half of a row says the same: it is that row, with something typed over.
    if (at > lastNew && equal * 2 >= most) between(row, at);
  }
  between(count, Math.max(b.length, lastNew + 1));
  return { count, changed, unsure, put };
}
/** The stretches of rows that one side is unsure about and the other changed as well. */
const doubtful = (one: RowFacts, other: RowFacts) => one.unsure.filter(([after, before]) => other.put.some(row => row > after && row <= before) || other.unsure.some(([a, b]) => a < before && b > after) || other.changed.slice(after + 1, before).some(Boolean));

type CellsOp = Extract<GridOp, ['cells', ...unknown[]]>;
const cellsIn = (ops: readonly GridOp[]) => ops.filter((op): op is CellsOp => op[0] === 'cells');

function joinSheets(base: SheetDocument | null, mine: SheetDocument, theirs: SheetDocument): JoinedOriginal {
  const from = base ?? mine, aligned = { ...alignSheets(from, theirs, new Set([...from.sheets, ...mine.sheets].map(sheet => sheet.id))), id: mine.id }, ids = aligned.sheets.map(sheet => sheet.id);
  const own = { source: mine.source, fidelity: mine.fidelity, ...(mine.others ? { others: true as const } : {}) };
  if (!base) { const doc = { ...aligned, ...own }; return { doc, start: mine, ids, ...choices(mine, doc, () => false, true), moved: false, kept: 0, unknown: true }; }
  // Each log holds a whole copy of the sheet, so there are two: looking for changes leaves the first one as it was.
  const log = () => new SharedLog(gridAdapter, { saved: { doc: structuredClone({ ...base, id: mine.id }), lines: [] }, t: 0, have: {} }, 'mine'), first = log();
  const facts = new Map<string, RowFacts[]>();
  const opsTo = (by: string, wanted: SheetDocument) => {
    let made = 0; const next = (count: number) => { const from = made; made += count; return from; };
    const before = first.state.doc.styles.map(stableKey), keyBefore = (style: number | undefined) => before[style ?? 0], newKeys = wanted.styles.map(stableKey);
    return gridChanges(first.state, wanted, { by, next, movedOf: (now, then) => {
      const maps = lineMaps(now, then, { keyBefore, newKeys }), a = extent(now), b = extent(then);
      facts.set(now.id, [...facts.get(now.id) ?? [], rowFacts(now, then, maps.rows)]);
      return [...movedLines(maps.rows, now.id, 'rows', a.rows, b.rows), ...movedLines(maps.columns, now.id, 'columns', a.columns, b.columns)];
    } });
  };
  const mineOps = opsTo('mine', mine), fileOps = opsTo('theirs', aligned);

  // What one side changed and the other took out stays: a line, or a whole sheet.
  const marked = new Set<string>(), touched = (ops: readonly GridOp[]) => {
    const lines = new Set<string>(), sheets = new Set<string>();
    for (const [, sheet, cells] of cellsIn(ops)) { sheets.add(sheet); for (const [row, column] of cells) { lines.add(`${sheet}|rows|${row}`); lines.add(`${sheet}|columns|${column}`); } }
    return { lines, sheets };
  };
  const byMe = touched(mineOps), byFile = touched(fileOps), keptParts = new Set<string>();
  const kept = (ops: readonly GridOp[], other: ReturnType<typeof touched>): GridOp[] => ops.flatMap((op): GridOp[] => {
    if (op[0] === 'unsheet' && other.sheets.has(op[1])) { keptParts.add(op[1]); return []; }
    if (op[0] !== 'take') return [op];
    const ranges = op[3].flatMap(([by, first, count]): ItemRange[] => {
      if (by) return [[by, first, count]];
      const out: Array<[string, number, number]> = [];
      for (let n = first; n < first + count; n++) { const line = `${op[1]}|${op[2]}|${n}`; if (other.lines.has(line)) { keptParts.add(line); continue; } const last = out[out.length - 1]; if (last && last[1] + last[2] === n) last[2]++; else out.push([by, n, 1]); }
      return out;
    });
    return ranges.length ? [['take', op[1], op[2], ranges]] : [];
  });
  const mineStep = kept(mineOps, byFile), fileStep = kept(fileOps, byMe), cells = new Map<string, Set<string>>();
  for (const [, sheet, list] of cellsIn(mineStep)) { let own = cells.get(sheet); if (!own) cells.set(sheet, own = new Set()); for (const [row, column] of list) own.add(`${row}|${column}`); }
  const clashes: Array<[sheet: string, row: LineId, column: LineId]> = [];
  for (const [, sheet, list] of cellsIn(fileStep)) for (const [row, column] of list) if (cells.get(sheet)?.has(`${row}|${column}`)) clashes.push([sheet, row, column]);

  // Twice: with every change of the file, and with only those that need no choice.
  const join = (all: typeof first, ops: GridOp[]) => { all.local([...mineStep]); if (ops.length) all.receive([{ by: 'theirs', n: 1, t: 1, at: 0, ops }]); return all.state; };
  const whole = join(first, fileStep), added = new Set(fileStep.flatMap(op => (op[0] === 'sheet' ? [op[1]] : [])));
  const settled = join(log(), fileStep.filter(op => op[0] !== 'cells' && op[0] !== 'unsheet' && op[0] !== 'sheet' && !(typeof op[1] === 'string' && added.has(op[1]))));
  const doc = { ...whole.doc, ...own, active: mine.active }, before = { ...settled.doc, ...own, active: mine.active };
  for (const [sheet, row, column] of clashes) {
    const data = sheetIn(whole, sheet), lines = linesOf(whole, sheet), at = { row: lineIndex(lines.rows, row, 'rows'), column: lineIndex(lines.columns, column, 'columns') };
    if (data && at.row >= 0 && at.column >= 0) marked.add(`${sheet}!${cellAddress(at.row, at.column)}`);
  }
  // Rows that nobody can tell apart, changed on both sides: a figure could land in another row, so the person decides.
  const doubt = new Map<string, Array<[number, number]>>();
  for (const [sheet, [mineFacts, fileFacts]] of facts) {
    if (!mineFacts || !fileFacts || !sheetIn(whole, sheet)) continue;
    const { rows } = linesOf(whole, sheet), at = (row: number) => { const place = linePlace(rows, row)!; return place.gone ? place.index - 0.5 : place.index; };
    const found = [...doubtful(mineFacts, fileFacts), ...doubtful(fileFacts, mineFacts)].map(([after, next]): [number, number] => [after < 0 ? -1 : at(after), next >= mineFacts.count ? Infinity : at(next)]);
    if (found.length) doubt.set(sheet, found);
  }
  const unclear = (item: SheetCellDiff) => Boolean(doubt.get(item.baseSheetId)?.some(([after, next]) => item.row > after && item.row < next));
  return { doc, start: before, ids, ...choices(before, doc, item => item.scope === 'cell' && (marked.has(`${item.baseSheetId}!${item.address}`) || unclear(item))), moved: fileStep.some(op => op[0] === 'put' || op[0] === 'take'), kept: keptParts.size, unknown: false };
}
function choices(start: SheetDocument, doc: SheetDocument, clash: (item: SheetDiffItem) => boolean, off = false): Pick<JoinedOriginal, 'items' | 'take'> {
  const items = diffSheetDocuments(start, doc).items.map((item): JoinItem => {
    const both = clash(item);
    return item.scope === 'cell' ? { id: item.id, label: `${item.sheetName}, ${item.address}: ${item.detail}`, before: item.beforeText, after: item.afterText, both, off: off || both } : { id: item.id, label: `${item.sheetName}: ${item.detail}`, before: '', after: '', both, off: off || both };
  });
  return { items, take: chosen => acceptedSheets(start, doc, chosen) ?? start };
}
