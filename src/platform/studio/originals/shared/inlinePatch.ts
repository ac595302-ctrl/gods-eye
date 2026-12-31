import { applyXmlEdits, type XmlEdit, type XmlSourceElement } from '../../../sheets/shared/xml';
import { characterMap } from '../../shared/textDiff';

/** One paragraph of a file written anew with only its changes (21 Dec 2026). The letters that stayed keep the run they
 * stand in, with everything the file says about it (font, size, language); new letters take the look of the letter
 * before them; and what is not text (a picture, a field, a footnote mark, a bookmark) stays between the same letters. */

/** A piece of the paragraph as the file wrote it. `text` is what our editor shows of it; '' is something it does not show. */
export type InlinePiece<S, E = XmlSourceElement> = {
  /** The elements around the piece inside the paragraph (a link, a tracked insertion, a content control). */
  path: readonly E[];
  text: string;
  style: S;
  /** The piece on its own, as XML. */
  xml: string;
  /** Pieces that one element of the file holds together: written as that element while all of them stay. */
  group?: { xml: string; count: number };
};
export type InlineRun<S> = { text: string; style: S };
export type InlineWriter<S, E = XmlSourceElement> = {
  same(a: S, b: S): boolean;
  /** Text in the look of `style`; `base` is the piece whose own properties it goes on from. */
  text(text: string, style: S, base: InlinePiece<S, E> | undefined, path: readonly E[]): string;
  /** The elements a run with this style may stay inside (a link to another place is left). */
  within(path: readonly E[], style: S): readonly E[];
  /** Around text that is in no element for its style yet (a new link). */
  wrap(xml: string, style: S, path: readonly E[]): string;
  open(element: E): string;
  close(element: E): string;
};

/** The paragraph's inner XML, or null when neither its text nor its looks changed. */
export function patchInline<S, E = XmlSourceElement>(pieces: readonly InlinePiece<S, E>[], runs: readonly InlineRun<S>[], writer: InlineWriter<S, E>): string | null {
  const before = pieces.map(piece => piece.text).join(''), after = runs.map(run => run.text).join('');
  const map = characterMap(before, after);
  const startOf: number[] = [];
  { let at = 0; for (const piece of pieces) { startOf.push(at); at += piece.text.length; } }

  // Every new character with the piece it goes on from: its own, or for a new letter that of the letter before it.
  // `plain`: it looks as that piece does. `kept`: how many of its letters the file has already.
  type Segment = { piece: number; text: string; style: S; plain: boolean; kept: number };
  const segments: Segment[] = [];
  let piece = pieces.findIndex(item => item.text), at = 0, changed = before !== after;
  const pieceAt = (place: number) => { while (piece < pieces.length - 1 && place >= startOf[piece] + pieces[piece].text.length) piece++; return piece; };
  for (const run of runs) for (let n = 0; n < run.text.length; n++, at++) {
    const kept = map[at] >= 0, base = kept ? pieceAt(map[at]) : piece, plain = base >= 0 && writer.same(pieces[base].style, run.style);
    if (kept && !plain) changed = true;
    const last = segments[segments.length - 1];
    if (last && last.piece === base && last.plain === plain && (plain || last.style === run.style)) { last.text += run.text[n]; if (kept) last.kept++; }
    else segments.push({ piece: base, text: run.text[n], style: run.style, plain, kept: kept ? 1 : 0 });
  }
  if (!changed) return null;

  // Written in order, with what is not text between the letters it stood between.
  type Out = { path: readonly E[]; xml: string; piece?: number };
  const out: Out[] = [];
  let next = 0;
  const others = (until: number) => { for (; next < until; next++) if (!pieces[next].text) out.push({ path: pieces[next].path, xml: pieces[next].xml, piece: next }); };
  for (const segment of segments) {
    const base = segment.piece >= 0 ? pieces[segment.piece] : undefined;
    if (segment.kept) others(segment.piece);
    if (segment.plain) {
      const whole = segment.kept === segment.text.length && segment.text === base!.text;
      out.push({ path: base!.path, xml: whole ? base!.xml : writer.text(segment.text, base!.style, base, base!.path), ...(whole ? { piece: segment.piece } : {}) });
    } else {
      const path = writer.within(base?.path ?? [], segment.style);
      out.push({ path, xml: writer.wrap(writer.text(segment.text, segment.style, base, path), segment.style, path) });
    }
  }
  others(pieces.length);

  let xml = '', open: readonly E[] = [];
  const move = (path: readonly E[]) => {
    let shared = 0;
    while (shared < open.length && shared < path.length && open[shared] === path[shared]) shared++;
    for (let depth = open.length - 1; depth >= shared; depth--) xml += writer.close(open[depth]);
    for (let depth = shared; depth < path.length; depth++) xml += writer.open(path[depth]);
    open = path;
  };
  for (let index = 0; index < out.length; index++) {
    const item = out[index];
    move(item.path);
    const group = item.piece !== undefined ? pieces[item.piece].group : undefined;
    if (group && (!item.piece || pieces[item.piece - 1].group !== group) && Array.from({ length: group.count }, (_, n) => out[index + n]?.piece === item.piece! + n).every(Boolean)) { xml += group.xml; index += group.count - 1; }
    else xml += item.xml;
  }
  move([]);
  return xml;
}

/** An element with some of its children set (their XML) or taken out (''), each in the order the format asks for;
 * `tag` is the element's start tag when it is not there yet. The other children stay as written. */
export function elementWith(source: string, element: XmlSourceElement | undefined, tag: string, changes: Readonly<Record<string, string>>, order: readonly string[]): string {
  const wanted = Object.entries(changes).sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  const start = element ? source.slice(element.start, element.openEnd).replace(/\s*\/?>$/, '') : tag;
  const edits: XmlEdit[] = [];
  for (const [local, xml] of wanted) {
    const own = element?.children.filter(item => item.local === local) ?? [];
    if (own.length) { own.forEach((item, index) => edits.push({ start: item.start, end: item.end, text: index ? '' : xml })); continue; }
    if (!xml) continue;
    const rank = order.indexOf(local), next = element?.children.find(item => order.indexOf(item.local) > rank);
    const at = next ? next.start : element?.closeStart ?? 0;
    edits.push({ start: at, end: at, text: xml });
  }
  const base = element?.openEnd ?? 0;
  const inner = applyXmlEdits(element ? source.slice(element.openEnd, element.closeStart) : '', edits.map(edit => ({ ...edit, start: edit.start - base, end: edit.end - base })));
  return inner ? `${start}>${inner}</${/^<([^\s/>]+)/.exec(start)![1]}>` : `${start}/>`;
}

/** One paragraph, list item or table in its new order: as the file has it (`element`), or written anew (`xml`). */
type Placed = { start: number; end: number };
export type FlowLine<E extends Placed = XmlSourceElement> = { element?: E; xml?: string };
/** The changes that put a text's paragraphs in their new order. Most stay where they are, so what the file has between
 * them (a section's end, a bookmark) stays too; `holder` gives the outermost element a paragraph stands in. */
export function flowEdits<E extends Placed = XmlSourceElement>(source: string, old: readonly E[], next: readonly FlowLine<E>[], holder: (element: E) => E, first: number): XmlEdit[] {
  const place = new Map(old.map((element, index) => [element, index]));
  const staying = longestRising(next.map(line => (line.element ? place.get(line.element)! : -1)));
  const edits: XmlEdit[] = [], stays = new Set<E>();
  next.forEach((line, index) => { if (staying.has(index)) stays.add(line.element!); });
  let last: E | undefined;
  next.forEach((line, index) => {
    if (staying.has(index)) {
      if (line.xml !== undefined) edits.push({ start: line.element!.start, end: line.element!.end, text: line.xml });
      last = line.element;
      return;
    }
    const text = line.xml ?? source.slice(line.element!.start, line.element!.end);
    let following: E | undefined;
    for (let at = index + 1; at < next.length && !following; at++) if (staying.has(at)) following = next[at].element;
    // Beside the one before it; inside its holder only when the one after it is in there too.
    const at = last ? (following && holder(following) === holder(last) ? last.end : holder(last).end) : following ? holder(following).start : first;
    edits.push({ start: at, end: at, text });
  });
  // A holder whose paragraphs all go, goes with them.
  const left = new Map<E, number>();
  for (const element of old) left.set(holder(element), (left.get(holder(element)) ?? 0) + (stays.has(element) ? 1 : 0));
  const gone = new Set<E>();
  for (const element of old) {
    if (stays.has(element)) continue;
    const top = holder(element), whole = left.get(top) ? element : top;
    if (!gone.has(whole)) { gone.add(whole); edits.push({ start: whole.start, end: whole.end, text: '' }); }
  }
  return edits;
}
/** The places of the longest run of values that rise (-1 never counts). */
export function longestRising(values: readonly number[]): Set<number> {
  const tails: number[] = [], back = new Int32Array(values.length).fill(-1);
  values.forEach((value, index) => {
    if (value < 0) return;
    let low = 0, high = tails.length;
    while (low < high) { const middle = (low + high) >> 1; if (values[tails[middle]] < value) low = middle + 1; else high = middle; }
    if (low) back[index] = tails[low - 1];
    tails[low] = index;
  });
  const out = new Set<number>();
  for (let at = tails.length ? tails[tails.length - 1] : -1; at >= 0; at = back[at]) out.add(at);
  return out;
}
