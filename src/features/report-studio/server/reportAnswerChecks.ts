import type { ResearchCitation } from '../../../shared/externalResearch';
import { hasInvalidSourceCitationGroup } from '../../ask-ai/runtime/citationLinks';

const list = (ids: string[]) => ids.length < 2 ? ids[0] : `${ids.slice(0, -1).join(', ')} and ${ids.at(-1)}`;
const marks = (ids: string[]) => ids.length > 8 ? `${ids.length} source marks` : list(ids.map(id => `[${id}]`));

/**
 * F-464 (15 Dec 2026): a follow-up in a report's chat wrote a complete, cited text and was thrown away as "Failed". The
 * model still knows the sources of its earlier answers, and it cited a Memory record that it had read one turn before;
 * the check knew only public sources of earlier turns. A report with text is now complete, and each check that it did not
 * pass is named. An earlier Memory source counts again only when `readable` says that it may be read now.
 */
export function checkReportAnswer(input: {
  answer: string; known: ReadonlySet<string>; earlier: readonly ResearchCitation[]; readable(recordId: string): boolean;
  followUp: boolean; uncited: boolean; pinned: ReadonlySet<string>; pinnedRead: boolean;
}): { warnings: string[]; again: ResearchCitation[] } {
  const warnings: string[] = [], again: ResearchCitation[] = [];
  if (input.pinned.size && !input.pinnedRead && input.followUp && !input.earlier.some(citation => citation.provider === 'memory' && input.pinned.has(citation.remoteId)))
    warnings.push('The report did not read the selected Memory evidence. Check its statements against that evidence.');
  if (hasInvalidSourceCitationGroup(input.answer)) warnings.push('One group of source marks could not be read, so it does not link to its sources.');
  const missing = [...new Set([...input.answer.matchAll(/\[(C\d+)\]/g)].map(match => match[1]))].filter(id => !input.known.has(id));
  const closed: string[] = [], unknown: string[] = [];
  for (const id of missing) {
    const receipts = input.earlier.filter(citation => citation.id === id);
    const source = receipts.at(-1);
    if (!source) unknown.push(id);
    else if (source.provider === 'memory' && receipts.every(item => item.remoteId === source.remoteId) && input.readable(source.remoteId)) again.push(source);
    else closed.push(id);
  }
  if (closed.length) warnings.push(`${marks(closed)} ${closed.length === 1 ? 'belongs' : 'belong'} to an earlier answer in this chat and could not be opened again. Look in that answer for the source.`);
  if (unknown.length) warnings.push(`${marks(unknown)} ${unknown.length === 1 ? 'does' : 'do'} not match a source that was read. Check what the text says there before you use it.`);
  if (input.uncited) warnings.push('The answer names none of the sources that were read for it.');
  return { warnings, again };
}
