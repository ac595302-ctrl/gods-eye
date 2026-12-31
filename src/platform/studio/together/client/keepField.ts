import type { OutlineState } from '../shared/outlineShared';
import { listOf, shownIn } from '../shared/outlineShared';
import { diffText } from '../../shared/textDiff';

/** Keeps the caret where the person types while others change the same document (22 Dec 2026). Every text field of the
 * editors says what it shows in `data-shared`: "words|<part>|<text>", "points|<shape>|<line>" for a point of a slide's
 * list, or "cell|<table>|<row>|<column>" (row -1: the headings). A table's row and column have names of their own, so the
 * caret stays in its own row when somebody puts one in above it. */
type Field = HTMLInputElement | HTMLTextAreaElement;
type Spot = { part: string; text: string };

const textOf = (state: OutlineState, { part, text }: Spot) => { const own = state.parts.get(part); return own && !own.gone ? own.texts[text]?.runs.map(run => run.text).join('') ?? '' : null; };
function spotOf(state: OutlineState, shared: string): Spot | null {
  const [kind, part, a, b] = shared.split('|');
  if (kind === 'words') return { part, text: a };
  if (kind === 'points') return { part, text: 'points' };
  const column = shownIn(state, listOf('columns', part))[Number(b)], row = shownIn(state, listOf('rows', part))[Number(a)];
  return !column ? null : a === '-1' ? { part, text: `h:${column}` } : row ? { part: row, text: column } : null;
}
/** Where a place in a text is after the text changed. */
export function movedPlace(was: string, now: string, at: number): number {
  let place = at;
  for (const { start, end, text } of diffText(was, now)) { if (start >= at && !(start === at && end > at)) break; place += end <= at ? text.length - (end - start) : start + text.length - at; }
  return Math.max(0, Math.min(now.length, place));
}

/** Call before the change; what it gives, after the screen shows it. */
export function keepField(state: OutlineState, root: HTMLElement | null): (now: OutlineState) => void {
  const field = root?.ownerDocument.activeElement as Field | null;
  if (!root || !field || !root.contains(field) || !('selectionStart' in field)) return () => undefined;
  const shared = field.dataset.shared ?? '', spot = shared ? spotOf(state, shared) : null, value = field.value;
  let from = field.selectionStart ?? 0, to = field.selectionEnd ?? from;
  if (!spot) return () => { if (field.value !== value && root.ownerDocument.activeElement === field) field.setSelectionRange(movedPlace(value, field.value, from), movedPlace(value, field.value, to)); };
  const was = textOf(state, spot) ?? '', [kind, part, line] = shared.split('|');
  // A point is a line of one text.
  if (kind === 'points') { const before = was.split('\n').slice(0, Number(line)).reduce((sum, item) => sum + item.length + 1, 0); from += before; to += before; }
  return now => {
    const text = textOf(now, spot);
    if (text === null) return; // somebody took it out: the field is gone too
    let a = movedPlace(was, text, from), b = movedPlace(was, text, to), name = shared;
    if (kind === 'points') { const lines = text.slice(0, a).split('\n'), before = a - lines[lines.length - 1].length; name = `points|${part}|${lines.length - 1}`; a -= before; b = Math.max(a, b - before); }
    if (kind === 'cell') {
      const row = shared.split('|')[2] === '-1' ? -1 : shownIn(now, listOf('rows', part)).indexOf(spot.part), column = shownIn(now, listOf('columns', part)).indexOf(row < 0 ? spot.text.slice(2) : spot.text);
      if (column < 0 || (row < 0 && shared.split('|')[2] !== '-1')) return;
      name = `cell|${part}|${row}|${column}`;
    }
    const next = field.dataset.shared === name && field.isConnected ? field : [...root.querySelectorAll<Field>('[data-shared]')].find(item => item.dataset.shared === name);
    if (!next) return;
    if (root.ownerDocument.activeElement !== next) next.focus({ preventScroll: true });
    if (next.selectionStart !== a || next.selectionEnd !== b) next.setSelectionRange(a, b);
  };
}
