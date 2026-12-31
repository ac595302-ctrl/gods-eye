import type { StudioReport } from '../contracts/report';
import { REPORT_ANSWER_CHARS } from './reportBlockInsert';

/**
 * A ready report made from an Intel Search analysis kept in Unified Memory, as it was answered (owner, 17 Dec 2026: "in
 * the report stuff, if it's from unified memory, it doesn't get any of the visuals from Intel Search"). The answer keeps
 * its views, charts and pictures as written; each citation points at the retained record it stood for, and one more
 * cites the analysis itself. Pictures stay at their Memory addresses, so a withdrawn analysis shows no picture. No model
 * runs; Report Studio saves the result like any other report. Pure: the record view and the tests share it.
 */
export type RetainedAnswerForReport = {
  answer: string; pictures: string[]; capturedAt: string; engine: string; model: string;
  citations: Array<{ citation: string; id: string }>; viewOmitted?: string; imagesOmitted?: string;
};

export const RETAINED_SOURCE_GONE = 'A retained source (removed or not readable now)';

export function retainedAnswerReport(input: { objectId: string; title: string; body: RetainedAnswerForReport; titles: ReadonlyMap<string, string>; today: string }) {
  const { body } = input;
  const title = input.title.trim().slice(0, 200) || 'Intel Search analysis';
  const seen = new Set<string>(), citations: StudioReport['citations'] = [];
  for (const item of body.citations) {
    if (!/^C\d+$/.test(item.citation) || seen.has(item.citation)) continue;
    seen.add(item.citation);
    citations.push({ id: item.citation, provider: 'memory', remoteId: item.id.slice(0, 256), title: (input.titles.get(item.id) || RETAINED_SOURCE_GONE).slice(0, 1000) });
  }
  // The analysis itself gets the next free citation number, after every one its answer uses.
  const used = [...body.citations.map(item => item.citation), ...(body.answer.match(/\[C\d+\]/g) || []).map(token => token.slice(1, -1))]
    .map(id => Number(id.slice(1))).filter(Number.isFinite);
  const own = 'C' + (Math.max(0, ...used) + 1);
  citations.push({ id: own, provider: 'memory', remoteId: input.objectId.slice(0, 256), title: title.slice(0, 1000) });
  const answered = new Date(body.capturedAt);
  const when = Number.isNaN(answered.getTime()) ? 'an earlier date' : answered.toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' });
  const left = [body.viewOmitted, body.imagesOmitted].filter(Boolean).join(' ');
  const intro = `*Made on ${input.today} from the Intel Search analysis kept in Unified Memory [${own}], as it was answered on ${when} (${body.engine} · ${body.model}).${left ? ' ' + left : ''}*`;
  const markdown = [intro, body.answer.trim(), ...body.pictures].filter(Boolean).join('\n\n');
  if (markdown.length > REPORT_ANSWER_CHARS) throw Error('This answer is longer than a report can hold. Open it in Intel Search instead.');
  return { title, question: `Made from the Intel Search analysis “${title}” kept in Unified Memory.`, markdown, citations };
}
