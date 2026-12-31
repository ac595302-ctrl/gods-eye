import type { MemoryRecordType } from '../../../shared/memoryRecordPresentation';

/** A record's name inside its own node (owner, 12 Dec 2026: "have the name of entity in the node itself if there is no
 * image to add"). Only a named thing (a person, organization, place, topic, event or market instrument) with no picture
 * of its own gets one; a source keeps its sign, with its headline under it. The name is whole: it breaks only between
 * words, into at most three lines, under its type's sign. The disc is as large as the name needs, and never smaller than
 * the node's own token (NeuralFocusLabels.tsx), so the token never shows around it. A name that needs a disc larger than
 * `largest` is not put inside: it stays under its node. */
export const NAME_DISC = { font: 11.5, weight: 600, line: 14, sign: 11, gap: 2, pad: 5, smallest: 46, largest: 116, lines: 3, words: 12 } as const;
const NAMED = new Set<MemoryRecordType>(['person', 'organization', 'place', 'topic', 'event', 'instrument']);
export const nameDiscType = (type: MemoryRecordType) => NAMED.has(type);
/** `shift`: how far the sign and lines sit below the disc's middle (above it when negative), in CSS pixels. */
export type NameDisc = { diameter: number; shift: number; lines: string[] };

/** The smallest circle around the sign and the lines: for each row, its farthest corner from the centre. The block may
 * sit a little above or below the middle where that makes the circle smaller (a wide line under the narrow sign). */
export function discFit(widths: readonly number[]) {
  const { sign, gap, line, pad } = NAME_DISC;
  const rows = [{ width: sign, height: sign + gap }, ...widths.map(width => ({ width, height: line }))];
  const height = rows.reduce((sum, row) => sum + row.height, 0);
  let best = { radius: Infinity, shift: 0 };
  for (let shift = -height / 2; shift <= height / 2; shift += .5) {
    let top = -height / 2 + shift, radius = 0;
    for (const row of rows) { radius = Math.max(radius, Math.hypot(row.width / 2, Math.max(Math.abs(top), Math.abs(top + row.height)))); top += row.height; }
    if (radius < best.radius - 1e-9) best = { radius, shift };
  }
  return { diameter: 2 * (best.radius + pad), shift: best.shift };
}

function* splits(words: readonly string[], count: number): Generator<string[]> {
  if (count === 1) { yield [words.join(' ')]; return; }
  for (let first = 1; first <= words.length - count + 1; first++)
    for (const rest of splits(words.slice(first), count - 1)) yield [words.slice(0, first).join(' '), ...rest];
}

/** The disc for a name, or null when the name does not fit in the largest disc. `measure` gives a line's width in CSS
 * pixels in the disc's own type (NAME_DISC.font, NAME_DISC.weight). Fewer lines win a tie. */
export function nameDisc(name: string, measure: (text: string) => number): NameDisc | null {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length || words.length > NAME_DISC.words) return null;
  const widths = new Map<string, number>(), width = (text: string) => {
    let known = widths.get(text);
    if (known === undefined) widths.set(text, known = Math.ceil(measure(text)) + 1);
    return known;
  };
  let best: NameDisc | null = null;
  for (let count = 1; count <= Math.min(NAME_DISC.lines, words.length); count++)
    for (const lines of splits(words, count)) {
      const fit = discFit(lines.map(width));
      if (!best || fit.diameter < best.diameter - .5) best = { ...fit, lines };
    }
  if (!best || best.diameter > NAME_DISC.largest) return null;
  return { ...best, diameter: Math.max(NAME_DISC.smallest, Math.ceil(best.diameter)) };
}
