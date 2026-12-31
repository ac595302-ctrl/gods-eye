/**
 * The lines of one returning change (F-407 C2/C3), before and after, put in order: a line both versions have is shown
 * once and plainly, so the person sees only what really changed. Removed lines come before the added lines that
 * replace them. Longest common subsequence over lines, bounded; past the bound the two texts are shown whole.
 */
export type ChangeLine = { kind: 'same' | 'removed' | 'added'; text: string };

const MAX_CELLS = 40_000;

export function lineChanges(before: string, after: string): ChangeLine[] {
  const a = before ? before.split('\n') : [];
  const b = after ? after.split('\n') : [];
  if ((a.length + 1) * (b.length + 1) > MAX_CELLS) {
    return [...a.map(text => ({ kind: 'removed' as const, text })), ...b.map(text => ({ kind: 'added' as const, text }))];
  }
  // lcs[i][j]: common lines of a[i..] and b[j..].
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const out: ChangeLine[] = [];
  const removed: ChangeLine[] = [];
  const added: ChangeLine[] = [];
  const flush = () => { out.push(...removed.splice(0), ...added.splice(0)); };
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { flush(); out.push({ kind: 'same', text: a[i] }); i++; j++; }
    else if (j < b.length && (i >= a.length || lcs[i][j + 1] >= lcs[i + 1][j])) { added.push({ kind: 'added', text: b[j] }); j++; }
    else { removed.push({ kind: 'removed', text: a[i] }); i++; }
  }
  flush();
  return out;
}
