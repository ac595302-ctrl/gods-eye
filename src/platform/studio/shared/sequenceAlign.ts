/**
 * Lines up two versions of an ordered list (document blocks, slides) for a returning-file review (F-407 C2/C3).
 *
 * Items with equal keys are unchanged; the longest run of them in order anchors the two versions. Between two anchors,
 * items of the same kind pair up as changes (the most similar pairs first, order kept); the rest are removals or
 * additions at the place where they occur. Applying any subset of the result never moves or drops an item the person
 * did not accept: every base item appears exactly once in the operations, in its own order.
 */

export type AlignOp =
  | { op: 'keep'; base: number }
  | { op: 'change'; base: number; incoming: number }
  | { op: 'remove'; base: number }
  | { op: 'add'; incoming: number };

export type AlignSpec<T> = {
  /** Equal keys: the item is unchanged. */
  key(item: T): string;
  /** Only items of one kind can be a change of each other. */
  kind(item: T): string;
  /** The words compared to choose the most similar pairs. */
  text(item: T): string;
  /** Items that do not count (an empty paragraph): base ones stay where they are, incoming ones are not added. */
  significant?(item: T): boolean;
};

/** Above this many cells the anchors come from the common start and end only (a whole rewrite of a very long file). */
const MAX_LCS_CELLS = 4_000_000;
const MAX_GAP_CELLS = 250_000;

export function alignSequences<T>(base: readonly T[], incoming: readonly T[], spec: AlignSpec<T>): AlignOp[] {
  const counts = (item: T) => (spec.significant ? spec.significant(item) : true);
  const baseIdx = base.map((_, i) => i).filter(i => counts(base[i]));
  const incIdx = incoming.map((_, i) => i).filter(i => counts(incoming[i]));
  const baseKeys = baseIdx.map(i => spec.key(base[i]));
  const incKeys = incIdx.map(i => spec.key(incoming[i]));

  // Anchors: pairs (position in baseIdx, position in incIdx) with equal keys, in order.
  const anchors: Array<[number, number]> = [];
  let start = 0;
  while (start < baseKeys.length && start < incKeys.length && baseKeys[start] === incKeys[start]) {
    anchors.push([start, start]);
    start += 1;
  }
  let endB = baseKeys.length;
  let endI = incKeys.length;
  const tail: Array<[number, number]> = [];
  while (endB > start && endI > start && baseKeys[endB - 1] === incKeys[endI - 1]) {
    endB -= 1;
    endI -= 1;
    tail.unshift([endB, endI]);
  }
  const n = endB - start;
  const m = endI - start;
  if (n > 0 && m > 0 && (n + 1) * (m + 1) <= MAX_LCS_CELLS) {
    // Longest common subsequence of the middle, from the end so it can be read forwards.
    const width = m + 1;
    const table = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        table[i * width + j] = baseKeys[start + i] === incKeys[start + j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (baseKeys[start + i] === incKeys[start + j] && table[i * width + j] === table[(i + 1) * width + j + 1] + 1) {
        anchors.push([start + i, start + j]);
        i += 1;
        j += 1;
      } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) i += 1;
      else j += 1;
    }
  }
  anchors.push(...tail);

  // Operations over significant items, in order.
  const ops: AlignOp[] = [];
  let b = 0;
  let c = 0;
  for (const [ab, ai] of [...anchors, [baseIdx.length, incIdx.length] as [number, number]]) {
    ops.push(...alignGap(baseIdx.slice(b, ab), incIdx.slice(c, ai), base, incoming, spec));
    if (ab < baseIdx.length) ops.push({ op: 'keep', base: baseIdx[ab] });
    b = ab + 1;
    c = ai + 1;
  }

  // Items that do not count stay at their own place among the base items.
  const out: AlignOp[] = [];
  let next = 0;
  const flushTo = (limit: number) => {
    for (; next < limit; next++) if (!counts(base[next])) out.push({ op: 'keep', base: next });
  };
  for (const op of ops) {
    if (op.op !== 'add') {
      flushTo(op.base);
      next = Math.max(next, op.base + 1);
    }
    out.push(op);
  }
  flushTo(base.length);
  return out;
}

/** Pairs the items between two anchors: same kind only, the most similar pairs, order kept. */
function alignGap<T>(baseGap: number[], incGap: number[], base: readonly T[], incoming: readonly T[], spec: AlignSpec<T>): AlignOp[] {
  const n = baseGap.length;
  const m = incGap.length;
  if (n === 0) return incGap.map(incoming => ({ op: 'add' as const, incoming }));
  if (m === 0) return baseGap.map(index => ({ op: 'remove' as const, base: index }));
  const pairScore = (i: number, j: number) => {
    const a = base[baseGap[i]];
    const z = incoming[incGap[j]];
    if (spec.kind(a) !== spec.kind(z)) return -1;
    return 0.5 + similarity(spec.text(a), spec.text(z));
  };
  if ((n + 1) * (m + 1) > MAX_GAP_CELLS) {
    // Too large to weigh every pairing: pair in order where the kinds agree.
    const ops: AlignOp[] = [];
    for (let k = 0; k < Math.max(n, m); k++) {
      if (k < n && k < m && pairScore(k, k) >= 0) ops.push({ op: 'change', base: baseGap[k], incoming: incGap[k] });
      else {
        if (k < n) ops.push({ op: 'remove', base: baseGap[k] });
        if (k < m) ops.push({ op: 'add', incoming: incGap[k] });
      }
    }
    return ops;
  }
  const width = m + 1;
  const best = new Float64Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const pair = pairScore(i, j);
      best[i * width + j] = Math.max(
        pair >= 0 ? pair + best[(i + 1) * width + j + 1] : -Infinity,
        best[(i + 1) * width + j],
        best[i * width + j + 1],
      );
    }
  }
  const ops: AlignOp[] = [];
  let i = 0;
  let j = 0;
  const same = (x: number, y: number) => Math.abs(x - y) < 1e-9;
  while (i < n || j < m) {
    if (i < n && j < m) {
      const pair = pairScore(i, j);
      if (pair >= 0 && same(best[i * width + j], pair + best[(i + 1) * width + j + 1])) {
        const keyed = spec.key(base[baseGap[i]]) === spec.key(incoming[incGap[j]]);
        ops.push(keyed ? { op: 'keep', base: baseGap[i] } : { op: 'change', base: baseGap[i], incoming: incGap[j] });
        i += 1;
        j += 1;
        continue;
      }
      if (same(best[i * width + j], best[(i + 1) * width + j])) {
        ops.push({ op: 'remove', base: baseGap[i] });
        i += 1;
        continue;
      }
      ops.push({ op: 'add', incoming: incGap[j] });
      j += 1;
      continue;
    }
    if (i < n) ops.push({ op: 'remove', base: baseGap[i++] });
    else ops.push({ op: 'add', incoming: incGap[j++] });
  }
  return ops;
}

/** The share of words two texts have in common (0 to 1). */
export function similarity(a: string, b: string): number {
  const words = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const x = words(a);
  const y = words(b);
  if (x.size === 0 && y.size === 0) return 1;
  let shared = 0;
  for (const word of x) if (y.has(word)) shared += 1;
  return shared / (x.size + y.size - shared);
}
