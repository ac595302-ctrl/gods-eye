import { isPictureCredit } from './answerPictures';
import { numberOfId, sourceOfLink, type SourceNumbers } from './sourceNumbers';

/** Marks a source number that stands at the end of a line. A private character, so an answer cannot write one itself. */
const MARK = '\uE000';
export const SOURCE_MARK = /^\uE000(\d+)\uE000$/;

const LINK = /\[[^\]\n]{1,300}\]\(([^\s<>]{1,4000})\)|\[(C\d+)\]/g;
const isProse = (line: string) => Boolean(line.trim()) && !line.includes('|') && !/^\s*```|^#{1,6}\s|^!\[/.test(line);

/** The sources that a line names, when it has nothing else: "[AP](…) · [C1]" or "Sources: [AP](…)". */
function onlySources(line: string, numbers: SourceNumbers): number[] | null {
  if (!/\]\(|\[C\d+\]/.test(line) || line.includes('![') || line.includes('|')) return null;
  const found: number[] = [];
  let known = true;
  const rest = line.replace(LINK, (_whole, url: string | undefined, id: string | undefined) => {
    const number = url ? sourceOfLink(numbers, url)?.number : numberOfId(numbers, id!);
    if (number) found.push(number); else known = false;
    return '';
  }).replace(/\b(?:Sources?|Via|Quellen?)\b:?/i, '').replace(/\band\b/g, '').replace(/[\s*_()·•|,;:.–—-]/g, '');
  return known && found.length && !rest ? inOrder(found) : null;
}

const inOrder = (found: number[]) => [...new Set(found)].sort((a, b) => a - b);
const marks = (found: number[]) => found.map(number => `${MARK}${number}${MARK}`).join('');
/** "… remains with the council. [C1] [The Guardian](…)": names of sources after a full stop say nothing that the number
 * does not. They become numbers, each once; a link inside a sentence keeps its words. */
const TRAILING = /([.!?…:)"”’*])((?:\s*(?:[·•|,;]\s*)?(?:\[[^\]\n]{1,80}\]\([^\s<>]{1,4000}\)|\[C\d+\]))+)(?=\s*$|\s+[A-Z“"])/g;
function foldTrailing(line: string, numbers: SourceNumbers) {
  if (!/\]\(|\[C\d+\]/.test(line)) return line;
  return line.replace(TRAILING, (whole, before: string, run: string) => { const found = onlySources(run, numbers); return found ? before + marks(found) : whole; });
}

/** A finished answer names its sources once, in the row under it. So a line that only lists links becomes numbers at the end
 * of the text before it, and a list of links under its own "Sources" heading goes. */
export function foldSourceLines(lines: string[], numbers: SourceNumbers | null): string[] {
  if (!numbers) return lines;
  const out: string[] = [];
  let fenced = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    const found = fenced ? null : onlySources(line.replace(/^\s*(?:[-*]|\d+[.)])\s+/, ''), numbers);
    if (!found) { out.push(fenced || line.includes('|') || line.includes('![') ? line : foldTrailing(line, numbers)); continue; }
    let at = out.length - 1;
    while (at >= 0 && !out[at].trim()) at--;
    if (at < 0 || isPictureCredit(line, out[at])) { out.push(line); continue; }
    if (/^#{1,6}\s+(?:sources?|references|links)\s*:?\s*$/i.test(out[at]) || /^\*\*(?:sources?|references)\s*:?\*\*:?$/i.test(out[at].trim())) continue;
    if (!isProse(out[at])) { out.push(marks(found)); continue; }
    const missing = found.filter(number => !out[at].includes(`${MARK}${number}${MARK}`));
    out[at] = out[at].trimEnd() + marks(missing);
  }
  // A "Sources" heading that lost its list has nothing to head.
  return out.filter((line, index) => !(/^#{1,6}\s+(?:sources?|references|links)\s*:?\s*$/i.test(line) && !out.slice(index + 1).find(next => next.trim() && !/^#/.test(next))));
}
