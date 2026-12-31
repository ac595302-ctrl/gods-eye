/** What changed between two texts, as pieces of the first one that are replaced (21 Dec 2026). Words are compared, then
 * each changed piece is made as small as it can be, so a file keeps the look of every letter that stayed and two
 * people's changes in one paragraph can be joined. Runs the same in the server, a window and a worker. */

/** `text` stands in place of the first text's characters from `start` to `end`. */
export type TextHunk = { start: number; end: number; text: string };
const MAX_CELLS = 250_000;
const isLow = (text: string, at: number) => { const code = text.charCodeAt(at); return code >= 0xdc00 && code <= 0xdfff; };

/** The common start and end of two texts; never in the middle of a character pair. */
function trimmed(a: string, b: string): [number, number] {
  const most = Math.min(a.length, b.length);
  let start = 0;
  while (start < most && a[start] === b[start]) start++;
  if (start && isLow(a, start) !== isLow(b, start)) start--;
  else if (start && isLow(a, start) && isLow(b, start)) start--;
  let end = 0;
  while (end < most - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  if (end && isLow(a, a.length - end)) end--;
  return [start, end];
}

export function diffText(a: string, b: string): TextHunk[] {
  if (a === b) return [];
  const [start, end] = trimmed(a, b);
  const middleA = a.slice(start, a.length - end), middleB = b.slice(start, b.length - end);
  if (!middleA || !middleB) return [wholeWords(a, { start, end: a.length - end, text: middleB })];
  const wordsA = words(middleA), wordsB = words(middleB), n = wordsA.length, m = wordsB.length;
  if ((n + 1) * (m + 1) > MAX_CELLS) return [{ start, end: a.length - end, text: middleB }];
  // The longest run of words that stay, from the end so that the walk goes forward.
  const width = m + 1, best = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) best[i * width + j] = wordsA[i] === wordsB[j] ? best[(i + 1) * width + j + 1] + 1 : Math.max(best[(i + 1) * width + j], best[i * width + j + 1]);
  const hunks: TextHunk[] = [];
  let i = 0, j = 0, at = start, open: TextHunk | null = null;
  const change = () => { open ??= { start: at, end: at, text: '' }; return open; };
  const close = () => {
    if (!open) return;
    const own = a.slice(open.start, open.end), [head, tail] = trimmed(own, open.text);
    hunks.push(wholeWords(a, { start: open.start + head, end: open.end - tail, text: open.text.slice(head, open.text.length - tail) }, hunks[hunks.length - 1]?.end));
    open = null;
  };
  while (i < n || j < m) {
    if (i < n && j < m && wordsA[i] === wordsB[j]) { close(); at += wordsA[i].length; i++; j++; }
    else if (j >= m || (i < n && best[(i + 1) * width + j] >= best[i * width + j + 1])) { const hunk = change(); at += wordsA[i].length; hunk.end = at; i++; }
    else { change().text += wordsB[j]; j++; }
  }
  close();
  return hunks;
}
/** Text only put in or only taken out can often be placed one letter to the left with the same result ("two " instead of
 * "wo t"): it is placed where a word begins. */
function wholeWords(a: string, hunk: TextHunk, least = 0): TextHunk {
  if (hunk.text && hunk.end > hunk.start) return hunk;
  let { start, end, text } = hunk;
  const begins = (at: number) => at === 0 || /\s/.test(a[at - 1]);
  while (start > least && !begins(start)) {
    const moved = a[start - 1];
    if (/[\ud800-\udfff]/.test(moved) || moved !== (text ? text[text.length - 1] : a[end - 1])) return hunk;
    if (text) text = moved + text.slice(0, -1);
    start--; end--;
  }
  return begins(start) ? { start, end, text } : hunk;
}
const words = (text: string) => text.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];

export function applyHunks(text: string, hunks: readonly TextHunk[]): string {
  let out = '', at = 0;
  for (const hunk of hunks) { out += text.slice(at, hunk.start) + hunk.text; at = hunk.end; }
  return out + text.slice(at);
}

/** For each character of the second text, its place in the first; -1 for a character that was put in. */
export function characterMap(a: string, b: string): Int32Array {
  const out = new Int32Array(b.length).fill(-1);
  let from = 0, to = 0;
  for (const hunk of [...diffText(a, b), { start: a.length, end: a.length, text: '' }]) {
    while (from < hunk.start) out[to++] = from++;
    from = hunk.end; to += hunk.text.length;
  }
  return out;
}
