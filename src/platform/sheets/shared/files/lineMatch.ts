import { alignSequences } from '../../../studio/shared/sequenceAlign';

/** Which line (row or column) of a sheet each line of its changed version was (21 Dec 2026), found from their content:
 * the common start and end, then the longest run in the middle. It tells a row put in or taken out from cells typed
 * over, so what a file keeps beside its cells (charts, pictures, mixed text) stays with its own row. */
export type LineMap = {
  same: boolean;
  /** The old line of a new one; -1 for a line that was put in. */
  before(line: number): number;
  /** The new line of an old one; -1 for a line that was taken out. */
  after(line: number): number;
};
export const SAME_LINES: LineMap = { same: true, before: line => line, after: line => line };
const MAX_CELLS = 4_000_000;

export function matchLines(before: readonly string[], after: readonly string[]): LineMap {
  const n = before.length, m = after.length;
  let start = 0;
  while (start < n && start < m && before[start] === after[start]) start++;
  let end = 0;
  while (end < n - start && end < m - start && before[n - 1 - end] === after[m - 1 - end]) end++;
  const oldCount = n - start - end, newCount = m - start - end;
  // Nothing after the changed lines and nothing lost: lines were typed or added at the end.
  if (oldCount === newCount || (!end && !oldCount) || (!end && !newCount)) {
    if (oldCount !== newCount || !oldCount || similarInPlace(before, after, start, oldCount)) return SAME_LINES;
  }
  const toBefore = new Int32Array(newCount).fill(-1);
  if ((oldCount + 1) * (newCount + 1) <= MAX_CELLS) {
    const middleBefore = before.slice(start, n - end), middleAfter = after.slice(start, m - end);
    let incoming = 0;
    const seen = new Set<number>();
    const ops = alignSequences(middleBefore, middleAfter, { key: item => item, kind: () => 'line', text: item => item });
    for (const op of ops) {
      if (op.op === 'change') { toBefore[op.incoming] = op.base; seen.add(op.incoming); incoming = op.incoming + 1; }
      else if (op.op === 'add') { seen.add(op.incoming); incoming = op.incoming + 1; }
      else if (op.op === 'keep') {
        while (incoming < newCount && (seen.has(incoming) || middleAfter[incoming] !== middleBefore[op.base])) incoming++;
        if (incoming < newCount) { toBefore[incoming] = op.base; seen.add(incoming); incoming++; }
      }
    }
  } else for (let line = 0; line < Math.min(oldCount, newCount); line++) toBefore[line] = line;
  const toAfter = new Int32Array(oldCount).fill(-1);
  toBefore.forEach((old, line) => { if (old >= 0) toAfter[old] = line; });
  const shift = m - n;
  const same = !shift && toBefore.every((old, line) => old === line);
  if (same) return SAME_LINES;
  return {
    same: false,
    before: line => (line < start ? line : line >= m - end ? line - shift : toBefore[line - start] < 0 ? -1 : toBefore[line - start] + start),
    after: line => (line < start ? line : line >= n - end ? line + shift : toAfter[line - start] < 0 ? -1 : toAfter[line - start] + start),
  };
}

/** The same number of changed lines: they were typed over, or sorted, when enough stay in place or the same lines are all there. */
function similarInPlace(before: readonly string[], after: readonly string[], start: number, count: number): boolean {
  let equal = 0;
  for (let at = start; at < start + count; at++) if (before[at] === after[at]) equal++;
  if (count <= 4 || equal * 2 >= count) return true;
  const left = before.slice(start, start + count).sort(), right = after.slice(start, start + count).sort();
  return left.every((line, at) => line === right[at]);
}

/** An area moved with its lines, or null when every line of it was taken out. */
export function moveSpan(map: LineMap, first: number, last: number): [number, number] | null {
  if (map.same) return [first, last];
  let from = -1, to = -1;
  for (let line = first; line <= last && from < 0; line++) from = map.after(line);
  for (let line = last; line >= first && to < 0; line--) to = map.after(line);
  return from < 0 || to < 0 ? null : [Math.min(from, to), Math.max(from, to)];
}
