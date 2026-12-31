import { flowBlanks, stepKind, stepsWithoutInput, whenProblem, type Flow, type FlowDraft } from '../runtime/flowClient';

/**
 * What the sentence field says back (22 Dec 2026): the one thing that is still missing before the words can become a
 * workflow, and for a word that no rule knows the nearest things that a workflow can do. Local, no model, no request.
 */
const NOTHING = 'Say what to find and what to make of it.', ABOUT = 'What should it be about?';
/** Null when "Make it" can go on. A workflow without a subject is never made: it would be an empty one. */
export function stillMissing(flow: Pick<Flow, 'steps' | 'when'>): string | null {
  if (!flow.steps.length) return NOTHING;
  if (whenProblem(flow.when)) return flow.when.kind === 'story' ? ABOUT : whenProblem(flow.when);
  const [blank] = flowBlanks(flow);
  if (blank) return blank.control === 'words' ? ABOUT : blank.ask;
  const starts = flow.when.kind === 'story' || flow.when.kind === 'alert', finds = flow.steps.some(step => stepKind(step.kind).group === 'get' || step.kind === 'research');
  return stepsWithoutInput(flow).length || !starts && !finds ? ABOUT : null;
}
export const asksSubject = (missing: string | null) => missing === ABOUT;

/** The words for what a workflow can do, as a person writes them. */
const SAYS = ['news', 'stories', 'stocks', 'report', 'summary', 'timeline', 'map', 'alert', 'Memory', 'watchlist', 'spreadsheet', 'table', 'file', 'emails', 'messages', 'people', 'places', 'trading',
  'every morning', 'every evening', 'every day', 'every week', 'every hour', 'every weekday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'today', 'yesterday'];
function apart(a: string, b: string): number {
  let before: number[] = [], row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1], swapped = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1];
      next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (same ? 0 : 1), swapped ? before[j - 2] + 1 : Infinity));
    }
    before = row; row = next;
  }
  return row[b.length];
}
/** The two nearest words, or none when the word is not like any of them. */
export function nearestWords(word: string): string[] {
  const own = word.toLowerCase();
  if (own.length < 3) return [];
  const most = own.length < 5 ? 1 : own.length < 8 ? 2 : 3;
  return SAYS.map(say => ({ say, off: Math.min(...say.toLowerCase().split(' ').filter(part => part !== 'every').map(part => apart(own, part))) })).filter(item => item.off > 0 && item.off <= most).sort((a, b) => a.off - b.off).slice(0, 2).map(item => item.say);
}
/** The words that nothing used, one by one, as the person wrote them. */
export const unusedWords = (draft: Pick<FlowDraft, 'unused'> | null) => [...new Set((draft?.unused || '').split(/\s+/).map(word => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter(word => word.length > 1))].slice(0, 6);
const spot = (word: string) => new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu');
/** The sentence with this word written in another way, or without it. */
export const reword = (sentence: string, word: string, next: string) => sentence.replace(spot(word), () => next).replace(/\s{2,}/g, ' ').replace(/\s+([,.;])/g, '$1').trim();
/** A subject at the end of the sentence: "every morning a report" and "Panama ports". */
export const withSubject = (sentence: string, subject: string) => `${sentence.trim().replace(/(?:\s+(?:about|on|of))?[\s.,;:!?]*$/i, '')} about ${subject}`;
