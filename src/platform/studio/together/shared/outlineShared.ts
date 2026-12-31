import type { TextRun } from '../../../documents/shared/docModel';
import { diffText } from '../../shared/textDiff';
import { stableKey } from '../../../sheets/shared/files/xlsxStylePatch';
import { idAt, placeOf, placesOf, putAfter, rangesIn, seqLength, settled, takeOut, type ItemId, type ItemRange, type Seq } from './sequence';
import type { SharedAdapter } from './sharedLog';

/** Documents and decks, edited together (21 Dec 2026). Both are the same thing here: lists of parts (paragraphs, list
 * points, table rows, slides, shapes) that have a name, settings and texts. Two people's changes meet like this: the
 * later change of one setting stays, letters typed in one text both stay where they were typed, a part that was taken
 * out stays out, and a change to it goes nowhere. */

export type Fields = Record<string, unknown>;
/** A document as plain parts: what the editor's document is turned into, and made from. */
export type Outline = { lists: Map<string, string[]>; parts: Map<string, { list: string; fields: Fields; texts: Record<string, TextRun[]> }> };
type Text = { runs: TextRun[]; seq: Seq };
type Part = { list: string; fields: Fields; texts: Record<string, Text>; gone?: true };
export type OutlineState = { parts: Map<string, Part>; lists: Map<string, readonly string[]> };

type Put = [after: ItemId | null, runs: TextRun[], from: number];
type Look = [items: ItemRange, set: Record<string, unknown>];
export type OutlineOp =
  | ['add', id: string, list: string, after: string | null, fields: Fields, texts: Record<string, [runs: TextRun[], from: number]>]
  | ['drop', id: string]
  | ['move', id: string, after: string | null]
  | ['set', id: string, key: string, value: unknown]
  | ['text', id: string, key: string, out: ItemRange[], put: Put[], looks: Look[]];
/** A change of one's own to take back: a setting only when it still is what I made it. */
export type OutlineUndo =
  | { op: 'drop' | 'move'; id: string; after?: string | null }
  | { op: 'add'; id: string; list: string; after: string | null; fields: Fields; texts: Record<string, TextRun[]>; items: Record<string, ItemRange[]> }
  | { op: 'set'; id: string; key: string; value: unknown; was: unknown }
  | { op: 'text'; id: string; key: string; mine: ItemRange[]; cut: Array<{ after: ItemId | null; before: ItemId | null; runs: TextRun[]; items: ItemRange }>; looks: Array<{ items: ItemRange; set: Record<string, unknown>; was: Record<string, unknown> }> };

export const ROOT = '';
/** The list of points, rows or shapes that a part holds: its name says whose it is. */
export const listOf = (name: string, owner: string) => `${name}|${owner}`;
const ownerOf = (list: string) => { const at = list.indexOf('|'); return at < 0 ? ROOT : list.slice(at + 1); };
const heldBy = (state: OutlineState, id: string) => [...state.lists.keys()].filter(list => list.includes('|') && ownerOf(list) === id);
/** A part that a person sees: it stands in its list, and what holds the list is seen too. */
function isShown(state: OutlineState, id: string): boolean {
  const part = state.parts.get(id);
  if (!part || part.gone || (id !== ROOT && !state.lists.get(part.list)?.includes(id))) return false;
  const owner = ownerOf(part.list);
  return owner === ROOT || isShown(state, owner);
}
/** Everything that is seen, from the outside in. */
function shownParts(state: OutlineState): Array<[string, Part]> {
  const out: Array<[string, Part]> = [], add = (id: string) => { const part = state.parts.get(id)!; out.push([id, part]); for (const list of held.get(id) ?? []) for (const item of shownIn(state, list)) add(item); };
  const held = new Map<string, string[]>();
  for (const list of state.lists.keys()) if (list.includes('|')) { const owner = ownerOf(list); held.set(owner, [...held.get(owner) ?? [], list]); }
  if (state.parts.has(ROOT)) out.push([ROOT, state.parts.get(ROOT)!]);
  for (const list of state.lists.keys()) if (!list.includes('|')) for (const id of shownIn(state, list)) add(id);
  return out;
}
const same = (a: unknown, b: unknown) => a === b || stableKey(a ?? null) === stableKey(b ?? null);
const lookOf = ({ text: _text, ...look }: TextRun): Record<string, unknown> => look;
const sameLook = (a: TextRun, b: TextRun) => { const x = lookOf(a), y = lookOf(b); for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) if ((x[key] || undefined) !== (y[key] || undefined)) return false; return true; };
const plain = (runs: readonly TextRun[]) => { let text = ''; for (const run of runs) text += run.text; return text; };
const tidy = (runs: readonly TextRun[]): TextRun[] => {
  const out: TextRun[] = [];
  for (const run of runs) { if (!run.text) continue; const last = out[out.length - 1]; if (last && sameLook(last, run)) out[out.length - 1] = { ...last, text: last.text + run.text }; else out.push(run); }
  return out;
};
export const sliceRuns = (runs: readonly TextRun[], start: number, end: number): TextRun[] => {
  const out: TextRun[] = [];
  let at = 0;
  for (const run of runs) { const a = Math.max(start, at), b = Math.min(end, at + run.text.length); if (b > a) out.push({ ...run, text: run.text.slice(a - at, b - at) }); at += run.text.length; if (at >= end) break; }
  return out;
};
const replaceRuns = (runs: readonly TextRun[], start: number, end: number, put: readonly TextRun[]) => tidy([...sliceRuns(runs, 0, start), ...put, ...sliceRuns(runs, end, Infinity)]);
const newText = (runs: TextRun[], by = '', from = 0): Text => { const own = tidy(runs), count = plain(own).length; return { runs: own, seq: count ? [{ by, from, count }] : [] }; };

export function outlineState(outline: Outline): OutlineState {
  const state: OutlineState = { parts: new Map(), lists: new Map(outline.lists) };
  for (const [id, part] of outline.parts) state.parts.set(id, { list: part.list, fields: part.fields, texts: Object.fromEntries(Object.entries(part.texts).map(([key, runs]) => [key, newText(runs)])) });
  return state;
}
/** The parts that are there, in order. */
export const shownIn = (state: OutlineState, list: string): string[] => (state.lists.get(list) ?? []).filter(id => { const part = state.parts.get(id); return part && !part.gone && part.list === list; });
export function outlineOf(state: OutlineState): Outline {
  const out: Outline = { lists: new Map(), parts: new Map() };
  const shown = shownParts(state), ids = new Set(shown.map(([id]) => id));
  for (const list of state.lists.keys()) if (ids.has(ownerOf(list)) || !list.includes('|')) out.lists.set(list, shownIn(state, list));
  for (const [id, part] of shown) out.parts.set(id, { list: part.list, fields: part.fields, texts: Object.fromEntries(Object.entries(part.texts).map(([key, text]) => [key, text.runs])) });
  return out;
}

// ---------- what changed ----------
/** The changes from what is shown to `next`, as ops. `next(count)` names new letters. */
export function outlineChanges(state: OutlineState, now: Outline, next: (count: number) => number): OutlineOp[] {
  const ops: OutlineOp[] = [], added = new Set<string>();
  const texts = (part: { texts: Record<string, TextRun[]> }) => Object.fromEntries(Object.entries(part.texts).map(([key, runs]) => { const own = tidy(runs); return [key, [own, next(plain(own).length)] as [TextRun[], number]]; }));
  // Lists that hold other lists come first in the outline, so a part is there before what is in it.
  for (const [list, ids] of now.lists) {
    const shown = added.has(ownerOf(list)) ? [] : shownIn(state, list), wanted = new Set(ids);
    const order = new Map(shown.filter(id => wanted.has(id) || void ops.push(['drop', id])).map((id, at) => [id, at])), byPlace = [...order.keys()];
    const stay = new Set(longestRun(ids.filter(id => order.has(id)).map(id => order.get(id)!)).map(at => byPlace[at]));
    ids.forEach((id, at) => {
      const before = at ? ids[at - 1] : null, part = now.parts.get(id)!;
      if (!order.has(id)) { ops.push(['add', id, list, before, part.fields, texts(part)]); added.add(id); }
      else if (!stay.has(id)) ops.push(['move', id, before]);
    });
  }
  for (const [id, part] of now.parts) {
    const own = state.parts.get(id);
    if (!own || own.gone || added.has(id)) continue;
    for (const key of new Set([...Object.keys(own.fields), ...Object.keys(part.fields)])) if (!same(own.fields[key], part.fields[key])) ops.push(['set', id, key, part.fields[key] ?? null]);
    for (const [key, runs] of Object.entries(part.texts)) { const op = textChange(id, key, own.texts[key] ?? { runs: [], seq: [] }, runs, next); if (op) ops.push(op); }
  }
  return ops;
}
/** The places of the longest rising run. */
function longestRun(list: number[]): number[] {
  const ends: number[] = [], before = new Int32Array(list.length), at: number[] = [];
  list.forEach((value, index) => {
    let low = 0, high = ends.length;
    while (low < high) { const middle = (low + high) >> 1; if (ends[middle] < value) low = middle + 1; else high = middle; }
    ends[low] = value; at[low] = index; before[index] = low ? at[low - 1] : -1;
  });
  const out: number[] = [];
  for (let index = ends.length ? at[ends.length - 1] : -1; index >= 0; index = before[index]) out.push(list[index]);
  return out;
}
function textChange(id: string, key: string, old: Text, next: readonly TextRun[], name: (count: number) => number): OutlineOp | null {
  const runs = tidy(next);
  if (runs.length === old.runs.length && runs.every((run, at) => run.text === old.runs[at].text && sameLook(run, old.runs[at]))) return null;
  const a = plain(old.runs), b = plain(runs), out: ItemRange[] = [], put: Put[] = [], looks: Look[] = [];
  let from = 0, to = 0;
  /** Letters that stay, from `from` in the old text and `to` in the new one: only their look may differ. */
  const stay = (count: number) => {
    const oldRuns = sliceRuns(old.runs, from, from + count), newRuns = sliceRuns(runs, to, to + count);
    let i = 0, j = 0, atI = 0, atJ = 0, at = 0;
    while (at < count) {
      const x = oldRuns[i], y = newRuns[j], end = Math.min(atI + x.text.length, atJ + y.text.length);
      if (!sameLook(x, y)) {
        const was = lookOf(x), is = lookOf(y), set: Record<string, unknown> = {};
        for (const name of new Set([...Object.keys(was), ...Object.keys(is)])) if ((was[name] || null) !== (is[name] || null)) set[name] = is[name] || null;
        for (const items of rangesIn(old.seq, from + at, from + end)) looks.push([items, set]);
      }
      at = end;
      if (at === atI + x.text.length) { atI = at; i++; }
      if (at === atJ + y.text.length) { atJ = at; j++; }
    }
  };
  for (const hunk of [...diffText(a, b), { start: a.length, end: a.length, text: '' }]) {
    stay(hunk.start - from); to += hunk.start - from;
    out.push(...rangesIn(old.seq, hunk.start, hunk.end));
    if (hunk.text) put.push([idAt(old.seq, hunk.start - 1), sliceRuns(runs, to, to + hunk.text.length), name(hunk.text.length)]);
    from = hunk.end; to += hunk.text.length;
  }
  return ['text', id, key, out, put, looks];
}

// ---------- applying ----------
/** A part with everything it holds, as undo puts it back. */
function putBack(state: OutlineState, id: string, after: string | null): OutlineUndo[] {
  const part = state.parts.get(id)!, texts = Object.entries(part.texts);
  return [{ op: 'add', id, list: part.list, after, fields: part.fields, texts: Object.fromEntries(texts.map(([key, text]) => [key, text.runs])), items: Object.fromEntries(texts.map(([key, text]) => [key, rangesIn(text.seq, 0, seqLength(text.seq))])) }, ...heldBy(state, id).flatMap(list => shownIn(state, list).flatMap((item, at, all) => putBack(state, item, at ? all[at - 1] : null)))];
}
export const outlineAdapter: SharedAdapter<OutlineState, OutlineOp, OutlineUndo> = {
  apply(state, ops, context) {
    const back: Array<() => void> = [], undo: OutlineUndo[] = [];
    const setPart = (id: string, part: Part) => { const was = state.parts.get(id); back.push(() => { if (was) state.parts.set(id, was); else state.parts.delete(id); }); state.parts.set(id, part); };
    const setList = (list: string, ids: readonly string[]) => { const was = state.lists.get(list); back.push(() => { if (was) state.lists.set(list, was); else state.lists.delete(list); }); state.lists.set(list, ids); };
    const place = (list: string, id: string, after: string | null) => {
      const ids = (state.lists.get(list) ?? []).filter(item => item !== id), at = after === null ? 0 : ids.indexOf(after);
      setList(list, after !== null && at < 0 ? [...ids, id] : [...ids.slice(0, after === null ? 0 : at + 1), id, ...ids.slice(after === null ? 0 : at + 1)]);
    };
    const shownBefore = (list: string, id: string) => { const ids = shownIn(state, list), at = ids.indexOf(id); return at > 0 ? ids[at - 1] : null; };
    for (const op of ops) {
      const id = op[1], part = state.parts.get(id);
      if (op[0] === 'add') {
        const [, , list, after, fields, texts] = op;
        // What an earlier part of this name held goes with it: its points or rows come as ops of their own.
        for (const held of heldBy(state, id)) setList(held, []);
        setPart(id, { list, fields, texts: Object.fromEntries(Object.entries(texts).map(([key, [runs, from]]) => [key, newText(runs, context.by, from)])) });
        place(list, id, after);
        undo.unshift({ op: 'drop', id });
      } else if (!part || part.gone) continue; // the part was taken out: a change to it goes nowhere
      else if (op[0] === 'drop') {
        undo.unshift(...putBack(state, id, shownBefore(part.list, id)));
        setPart(id, { ...part, gone: true });
      } else if (op[0] === 'move') { undo.unshift({ op: 'move', id, after: shownBefore(part.list, id) }); if (op[2] !== id) place(part.list, id, op[2]); }
      else if (op[0] === 'set') {
        const [, , key, value] = op, fields = { ...part.fields };
        undo.unshift({ op: 'set', id, key, value: part.fields[key] ?? null, was: value });
        if (value === null || value === undefined) delete fields[key]; else fields[key] = value;
        setPart(id, { ...part, fields });
      } else {
        const [, , key, out, put, looks] = op, mine: ItemRange[] = [], cut: Extract<OutlineUndo, { op: 'text' }>['cut'] = [], looked: Extract<OutlineUndo, { op: 'text' }>['looks'] = [];
        let { runs, seq } = part.texts[key] ?? { runs: [], seq: [] };
        for (const [items, set] of looks) for (const [index, count] of placesOf(seq, items)) {
          let at = index;
          for (const run of sliceRuns(runs, index, index + count)) {
            const was = Object.fromEntries(Object.keys(set).map(name => [name, (run as Record<string, unknown>)[name] ?? null]));
            for (const piece of rangesIn(seq, at, at + run.text.length)) looked.push({ items: piece, set: was, was: set });
            at += run.text.length;
          }
          const next = sliceRuns(runs, index, index + count).map(run => { const made: Record<string, unknown> = { ...run }; for (const [name, value] of Object.entries(set)) if (value === null) delete made[name]; else made[name] = value; return made as TextRun; });
          runs = replaceRuns(runs, index, index + count, next);
        }
        for (const [after, added, from] of put) {
          const count = plain(added).length, placed = putAfter(seq, after, [context.by, from, count]);
          seq = placed.seq; runs = replaceRuns(runs, placed.index, placed.index, added); mine.push([context.by, from, count]);
        }
        for (const items of out) {
          const taken = takeOut(seq, items);
          for (const [index, count] of taken.cuts) { cut.push({ after: idAt(seq, index - 1), before: idAt(seq, index + count), runs: sliceRuns(runs, index, index + count), items: rangesIn(seq, index, index + count)[0] }); runs = replaceRuns(runs, index, index + count, []); }
          seq = taken.seq;
        }
        undo.unshift({ op: 'text', id, key, mine, cut, looks: looked });
        setPart(id, { ...part, texts: { ...part.texts, [key]: { runs, seq } } });
      }
    }
    return { revert: () => { for (let n = back.length - 1; n >= 0; n--) back[n](); }, undo };
  },
  undo(state, undo, { by: me, next: name, names }) {
    const ops: OutlineOp[] = [], back = new Set<string>();
    /** The part it stood after, or the nearest one before it that is still there. */
    const nearest = (list: string, after: string | null): string | null => {
      if (after === null || back.has(after)) return after;
      const ids = state.lists.get(list) ?? [], at = ids.indexOf(after);
      for (let n = at < 0 ? ids.length - 1 : at; n >= 0; n--) { const part = state.parts.get(ids[n]); if (part && !part.gone && part.list === list) return ids[n]; }
      return null;
    };
    for (const item of undo) {
      const part = state.parts.get(item.id), here = part && isShown(state, item.id);
      if (item.op === 'add') { if (!here || back.has(ownerOf(item.list))) back.add(item.id); else continue;
        ops.push(['add', item.id, item.list, nearest(item.list, item.after), item.fields, Object.fromEntries(Object.entries(item.texts).map(([key, runs]) => {
          const from = name(plain(runs).length); let at = from;
          for (const items of item.items[key]) { names.add(`${item.id}|${key}`, items, [me, at]); at += items[2]; }
          return [key, [runs, from]];
        }))]);
        continue;
      }
      if (!here || back.has(item.id)) continue;
      if (item.op === 'drop') ops.push(['drop', item.id]);
      else if (item.op === 'move') ops.push(['move', item.id, nearest(part.list, item.after ?? null)]);
      else if (item.op === 'set') { if (same(part.fields[item.key], item.was)) ops.push(['set', item.id, item.key, item.value]); }
      else if (item.op === 'text') {
        const text = part.texts[item.key], called = `${item.id}|${item.key}`, out: ItemRange[] = [], put: Put[] = [], looks: Look[] = [];
        if (!text) continue;
        // A letter that this step itself put back (typed and taken away in one go) is not in the text yet, and goes too.
        for (const { items, again } of item.mine.flatMap(one => names.all(called, one))) if (again) out.push(items); else for (const [index, count] of placesOf(text.seq, items)) out.push(...rangesIn(text.seq, index, index + count));
        // From the last piece taken to the first, so each finds the place it had.
        for (const cut of [...item.cut].reverse()) {
          const { runs, items } = cut, { id: after, again } = cut.after ? names.of(called, cut.after) : { id: null, again: false }, before = cut.before, from = name(plain(runs).length);
          // Beside the letter it stood after; when that one is no longer known, before the next one.
          // Only a letter that is there may be named: someone new does not know the ones that are gone.
          const near = after && placeOf(text.seq, after), next = before && !near ? placeOf(text.seq, before) : null;
          const there = !after || again || (near && !near.gone);
          put.push([there ? after : idAt(text.seq, (near ?? next)?.index !== undefined ? (near ?? next)!.index - 1 : seqLength(text.seq) - 1), runs, from]);
          names.add(called, items, [me, from]);
        }
        for (const { items, set, was } of item.looks) for (const [index, count] of placesOf(text.seq, items)) {
          let at = index;
          for (const run of sliceRuns(text.runs, index, index + count)) {
            const mine = Object.entries(was).filter(([name, value]) => ((run as Record<string, unknown>)[name] || null) === (value || null)).map(([name]) => name);
            if (mine.length) for (const piece of rangesIn(text.seq, at, at + run.text.length)) looks.push([piece, Object.fromEntries(mine.map(name => [name, set[name] ?? null]))]);
            at += run.text.length;
          }
        }
        if (out.length || put.length || looks.length) ops.push(['text', item.id, item.key, out, put, looks]);
      }
    }
    return ops;
  },
  rename(undo, names) {
    if (undo.op === 'add') return { ...undo, items: Object.fromEntries(Object.entries(undo.items).map(([key, list]) => [key, list.flatMap(items => names.all(`${undo.id}|${key}`, items).map(one => one.items))])) };
    const text = undo.op === 'text' ? `${undo.id}|${undo.key}` : '';
    if (undo.op !== 'text' || !names.has(text)) return undo;
    const one = (id: ItemId | null) => id && names.of(text, id).id, all = (items: ItemRange) => names.all(text, items).map(now => now.items);
    return { ...undo, mine: undo.mine.flatMap(all), cut: undo.cut.map(cut => ({ ...cut, after: one(cut.after), before: one(cut.before) })), looks: undo.looks.flatMap(look => all(look.items).map(items => ({ ...look, items }))) };
  },
  settle(state) {
    const shown = shownParts(state), ids = new Set(shown.map(([id]) => id));
    for (const list of [...state.lists.keys()]) if (!list.includes('|') || ids.has(ownerOf(list))) state.lists.set(list, shownIn(state, list)); else state.lists.delete(list);
    for (const id of [...state.parts.keys()]) if (!ids.has(id)) state.parts.delete(id);
    for (const [id, part] of shown) if (Object.values(part.texts).some(text => settled(text.seq) !== text.seq)) state.parts.set(id, { ...part, texts: Object.fromEntries(Object.entries(part.texts).map(([key, text]) => [key, { runs: text.runs, seq: settled(text.seq) }])) });
  },
  save(state) {
    return { lists: [...state.lists], parts: [...state.parts].map(([id, part]) => [id, part.list, part.fields, Object.entries(part.texts).map(([key, text]) => [key, text.runs, text.seq]), ...(part.gone ? [1] : [])]) };
  },
  load(saved: { lists: Array<[string, string[]]>; parts: Array<[string, string, Fields, Array<[string, TextRun[], Seq]>, 1?]> }) {
    return { lists: new Map(saved.lists), parts: new Map(saved.parts.map(([id, list, fields, texts, gone]) => [id, { list, fields, texts: Object.fromEntries(texts.map(([key, runs, seq]) => [key, { runs, seq }])), ...(gone ? { gone: true as const } : {}) }])) };
  },
};
