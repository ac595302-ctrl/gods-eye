import type { StudioReport } from '../contracts/report';
import { REPORT_ANSWER_CHARS, carryAddedBlocks, reportSections } from './reportBlockInsert';

/**
 * What a follow-up answer does to the report it belongs to (F-464, 21 Dec 2026). "Add the news about X to the report"
 * often returns only the new section; the saved report was then replaced by it. An answer that keeps none of the report's
 * chapters and was asked to add something is joined at the end; every other answer is the changed report. The person can
 * undo either one. Pure: the session and its tests share it.
 */
const ASKS_TO_ADD = /\b(?:add|append|include|insert|update|breaking|new section|also (?:cover|mention))\b/i;
const ASKS_TO_REWRITE = /\b(?:rewrite|shorten|shorter|summar\w+|condense|translate|restructure|replace|start over|from scratch|new report)\b/i;
const ADDITION_TITLE = /^(?:report )?(?:update|addendum|addition|supplement)\b/i;
const key = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function isAddition(prior: string, next: string, question: string): boolean {
  const chapters = reportSections(prior).map(section => key(section.title)), titles = reportSections(next);
  if (chapters.length < 2 || next.length >= prior.length) return false;
  const present = new Set(titles.map(section => key(section.title)));
  if (chapters.filter(title => present.has(title)).length * 3 >= chapters.length) return false;
  return ADDITION_TITLE.test(titles[0]?.title ?? '') || ASKS_TO_ADD.test(question) && !ASKS_TO_REWRITE.test(question);
}

/** The new section one level below the report's title, with its own headings below it. */
function asSection(text: string): string {
  const all = reportSections(text), top = Math.min(...all.map(section => section.level));
  if (!all.length) return `## Update\n\n${text.trim()}`;
  let fence: string | null = null;
  const body = text.trim().split('\n').map(line => {
    const mark = /^[ \t]*(```|~~~)/.exec(line)?.[1];
    if (mark) { fence = fence === null ? mark : fence === mark ? null : fence; return line; }
    const heading = fence === null && /^(#{1,3})([ \t]+.+)$/.exec(line);
    return heading ? '#'.repeat(Math.min(3, heading[1].length - top + 2)) + heading[2] : line;
  }).join('\n');
  return /^#/.test(body) ? body : `## Update\n\n${body}`;
}

export type FollowUpResult = { kind: 'added' | 'changed'; answer: string; citations: StudioReport['citations'] };

export function joinFollowUp(prior: Pick<StudioReport, 'answer' | 'citations'>, next: Pick<StudioReport, 'answer' | 'citations'>, question: string, chatAnswers: readonly string[]): FollowUpResult {
  if (isAddition(prior.answer, next.answer, question)) {
    const answer = `${prior.answer.trimEnd()}\n\n${asSection(next.answer)}\n`;
    // Source marks count on through one chat, so the same mark is the same source; the newer receipt is kept.
    const fresh = new Set(next.citations.map(citation => citation.id));
    if (answer.length <= REPORT_ANSWER_CHARS) return { kind: 'added', answer, citations: [...prior.citations.filter(citation => !fresh.has(citation.id)), ...next.citations] };
  }
  return { kind: 'changed', answer: carryAddedBlocks(prior.answer, next.answer, chatAnswers), citations: next.citations };
}
