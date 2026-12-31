/** A report written "as of" a date (a thesis view opened as a decision memo; research benchmark gap 9, 7 Dec 2026).
 * Research can reach sources the server cannot date-filter (the model's own public search), so the guarantee is made on
 * the output: every citation dated after the cutoff, and every citation with no usable date, is named on the report.
 * Nothing is removed or rewritten; the operator sees which sources must not support the memo. Deterministic; no model. */
import { asOfBounds, knownBy } from '../../../shared/researchAsOf';

type Dated = { title: string; date?: string };
const ISO = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;

/** The cutoff a launch asked for, if it is a real date; anything else is ignored. */
export function validAsOf(value: unknown): string | undefined {
  return typeof value === 'string' && ISO.test(value.trim()) && Number.isFinite(Date.parse(value.trim())) ? value.trim() : undefined;
}

/** A citation date as a calendar day (YYYY-MM-DD, UTC), or undefined when it cannot be read. */
function day(value?: string): string | undefined {
  if (!value?.trim()) return undefined;
  const text = value.trim(), plain = /^(\d{4}-\d{2}-\d{2})$/.exec(text);
  if (plain) return plain[1];
  const at = Date.parse(text);
  return Number.isFinite(at) ? new Date(at).toISOString().slice(0, 10) : undefined;
}

/** Splits citations by the cutoff day. A source dated on the cutoff day counts as known by it (dates are often days).
 * With the viewer's time zone the day ends at their midnight (the rule the research tools use); without it, in UTC. */
export function citationsAfter<T extends Dated>(citations: readonly T[], asOf: string, timeZone?: string): { after: T[]; undated: T[]; within: T[] } {
  const cutoff = day(asOf), after: T[] = [], undated: T[] = [], within: T[] = [];
  const bounds = cutoff && timeZone ? asOfBounds(cutoff, timeZone) : undefined;
  for (const citation of citations) {
    if (bounds) { const known = knownBy(citation.date, bounds); (known === 'within' ? within : known === 'after' ? after : undated).push(citation); continue; }
    const when = day(citation.date);
    if (!cutoff || !when) undated.push(citation); else if (when > cutoff) after.push(citation); else within.push(citation);
  }
  return { after, undated, within };
}

/** The same check in words, for an exported report (Markdown). Empty when every source is dated by the cutoff. */
export function asOfNoteLines(citations: readonly Dated[], asOf: string, dateWords: (iso: string) => string, timeZone?: string): string[] {
  const { after, undated } = citationsAfter(citations, asOf, timeZone);
  const lines = [`As of ${dateWords(asOf)}.`];
  if (after.length) lines.push(`Published after that date, so they must not support this report: ${after.map(item => item.title).join('; ')}.`);
  if (undated.length) lines.push(`No publication date, so check them before relying on them: ${undated.map(item => item.title).join('; ')}.`);
  return lines;
}
