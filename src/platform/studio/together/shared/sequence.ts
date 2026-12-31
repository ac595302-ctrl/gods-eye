/** Places in a text or among rows that stay true while others put in and take out (21 Dec 2026). Every letter (or line)
 * has a name: who made it, and that person's count. A sequence is a list of runs of such names, those taken out
 * included, so "after this letter" still means something when the letter is gone. Lists are never changed in place. */

/** `count` items made by `by`, numbered from `from`. */
export type Span = { by: string; from: number; count: number; gone?: true };
export type Seq = readonly Span[];
export type ItemId = readonly [by: string, n: number];
/** A run of items by name. */
export type ItemRange = readonly [by: string, from: number, count: number];

export const seqLength = (seq: Seq) => { let length = 0; for (const span of seq) if (!span.gone) length += span.count; return length; };
const joined = (spans: Span[]): Span[] => {
  const out: Span[] = [];
  for (const span of spans) {
    if (!span.count) continue;
    const last = out[out.length - 1];
    if (last && last.by === span.by && last.from + last.count === span.from && last.gone === span.gone) out[out.length - 1] = { ...last, count: last.count + span.count }; else out.push(span);
  }
  return out;
};
const part = (span: Span, from: number, count: number, gone = span.gone): Span => (gone ? { by: span.by, from: span.from + from, count, gone: true } : { by: span.by, from: span.from + from, count });

/** The name of the item shown at `index`; null for the place before the first. */
export function idAt(seq: Seq, index: number): ItemId | null {
  if (index < 0) return null;
  let at = 0;
  for (const span of seq) { if (span.gone) continue; if (index < at + span.count) return [span.by, span.from + index - at]; at += span.count; }
  return null;
}
/** Where an item is shown now: its place, or for one that is gone the place it would have. Null when it is not known. */
export function placeOf(seq: Seq, id: ItemId): { index: number; gone: boolean } | null {
  let at = 0;
  for (const span of seq) {
    if (span.by === id[0] && id[1] >= span.from && id[1] < span.from + span.count) return { index: span.gone ? at : at + id[1] - span.from, gone: Boolean(span.gone) };
    if (!span.gone) at += span.count;
  }
  return null;
}
/** Puts items in after `anchor` (null: at the start; an unknown name: at the end). */
export function putAfter(seq: Seq, anchor: ItemId | null, items: ItemRange): { seq: Seq; index: number } {
  const made: Span = { by: items[0], from: items[1], count: items[2] };
  if (!anchor) return { seq: joined([made, ...seq]), index: 0 };
  let at = 0;
  for (let n = 0; n < seq.length; n++) {
    const span = seq[n];
    if (span.by === anchor[0] && anchor[1] >= span.from && anchor[1] < span.from + span.count) {
      const before = anchor[1] - span.from + 1;
      return { seq: joined([...seq.slice(0, n), part(span, 0, before), made, part(span, before, span.count - before), ...seq.slice(n + 1)]), index: span.gone ? at : at + before };
    }
    if (!span.gone) at += span.count;
  }
  return { seq: joined([...seq, made]), index: at };
}
/** Takes items out. `cuts` are the shown places that go, from the last to the first, so they can be cut in that order. */
export function takeOut(seq: Seq, items: ItemRange): { seq: Seq; cuts: Array<[index: number, count: number]> } {
  const [by, from, count] = items, out: Span[] = [], cuts: Array<[number, number]> = [];
  let at = 0, changed = false;
  for (const span of seq) {
    const start = Math.max(from, span.from) - span.from, end = Math.min(from + count, span.from + span.count) - span.from;
    if (span.by !== by || span.gone || end <= start) out.push(span);
    else { out.push(part(span, 0, start), part(span, start, end - start, true), part(span, end, span.count - end)); cuts.push([at + start, end - start]); changed = true; }
    if (!span.gone) at += span.count;
  }
  return changed ? { seq: joined(out), cuts: cuts.reverse() } : { seq, cuts };
}
/** The names of the items shown from `start` to `end`. */
export function rangesIn(seq: Seq, start: number, end: number): ItemRange[] {
  const out: ItemRange[] = [];
  let at = 0;
  for (const span of seq) {
    if (at >= end) break;
    if (span.gone) continue;
    const a = Math.max(start, at), b = Math.min(end, at + span.count);
    if (b > a) out.push([span.by, span.from + a - at, b - a]);
    at += span.count;
  }
  return out;
}
/** The shown places of a run of items, in the sequence's order. */
export function placesOf(seq: Seq, items: ItemRange): Array<[index: number, count: number]> {
  const [by, from, count] = items, out: Array<[number, number]> = [];
  let at = 0;
  for (const span of seq) {
    if (!span.gone) {
      const start = Math.max(from, span.from), end = Math.min(from + count, span.from + span.count);
      if (span.by === by && end > start) out.push([at + start - span.from, end - start]);
      at += span.count;
    }
  }
  return out;
}
/** Without the names of what is gone: only when nobody can name them any more. */
export const settled = (seq: Seq): Seq => (seq.some(span => span.gone) ? joined(seq.filter(span => !span.gone)) : seq);

/** What letters are called after one Undo or Redo put them back: they come back under new names. The rest of that step, and
 * the person's older steps, still have the old ones and are told (`rename` in outlineShared.ts); then this is forgotten. */
export class NewNames {
  private readonly texts = new Map<string, Array<{ items: ItemRange; to: ItemId }>>();
  /** `items` of this text came back; the first one is called `to` now, the others follow it. */
  add(text: string, items: ItemRange, to: ItemId) {
    const list = this.texts.get(text) ?? [], last = list[list.length - 1];
    if (last && last.items[0] === items[0] && last.items[1] + last.items[2] === items[1] && last.to[0] === to[0] && last.to[1] + last.items[2] === to[1]) last.items = [items[0], last.items[1], last.items[2] + items[2]];
    else { list.push({ items, to }); this.texts.set(text, list); }
  }
  has(text: string) { return this.texts.has(text); }
  /** The name a letter has now, and whether it is a new one. */
  of(text: string, id: ItemId): { id: ItemId; again: boolean } {
    const found = this.texts.get(text)?.find(({ items: [by, from, count] }) => id[0] === by && id[1] >= from && id[1] < from + count);
    return found ? { id: [found.to[0], found.to[1] + id[1] - found.items[1]], again: true } : { id, again: false };
  }
  /** These letters under the names they have now, in their order. */
  all(text: string, items: ItemRange): Array<{ items: ItemRange; again: boolean }> {
    const out: Array<{ items: ItemRange; again: boolean }> = [], [by, first, count] = items, found = (this.texts.get(text) ?? []).filter(({ items: other }) => other[0] === by && other[1] < first + count && other[1] + other[2] > first).sort((a, b) => a.items[1] - b.items[1]);
    let at = first;
    for (const { items: [, from, size], to } of found) {
      const start = Math.max(from, first), end = Math.min(from + size, first + count);
      if (start > at) out.push({ items: [by, at, start - at], again: false });
      out.push({ items: [to[0], to[1] + start - from, end - start], again: true }); at = end;
    }
    if (at < first + count) out.push({ items: [by, at, first + count - at], again: false });
    return out;
  }
}
