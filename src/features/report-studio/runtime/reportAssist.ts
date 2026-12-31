import { requireIndependentContext, hasGraphReport, GRAPH_DISPLAY_LIMIT, requireStudioDraft } from '../contracts/reportScope';
import { mapArticleReferences } from './reportArticles';
import type { StudioReport } from '../contracts/report';
import { requireReportAction } from './reportActions';
import { reportMessageMarkdown, reportPublicSources } from './reportPublish';
import { reportTextHash, splitReport } from '../../../platform/studio-ai/shared/reportText';

// Keep the local picture in an approved edit without sending a workspace path
// to the model. Changing the original also changes the report preview hash.
export function reportAssistText(answer: string) {
  const pictures = new Map<string, string>();
  const hash = reportTextHash(answer);
  const text = reportMessageMarkdown(answer.replace(/!\[[^\]\n]{0,300}\]\(\/api\/workspace\/originals\/[^\s()<>]{1,4000}\)/gi, picture => {
    const marker = `[Saved map picture ${hash}-${pictures.size + 1}]`;
    pictures.set(marker, picture);
    return marker;
  }));
  return {
    text,
    restore: (next: string) => reportMessageMarkdown(next).replace(/\[Saved map picture [a-z0-9-]+\]/g, marker => pictures.get(marker) ?? marker),
  };
}

/** What AI Assist reads of a report: its text and its sources (bounded as the route accepts them). */
export function reportForAssist(report: StudioReport) {
  requireStudioDraft(report);
  if (hasGraphReport(report)) throw Error(GRAPH_DISPLAY_LIMIT);
  return {
    id: report.id,
    title: reportMessageMarkdown(report.title),
    ...(report.question ? { question: reportMessageMarkdown(report.question).slice(0, 4000) } : {}),
    answer: reportAssistText(report.answer).text,
    citations: reportPublicSources(report).slice(0, 2000).map(citation => ({
      id: citation.id, title: citation.title, provider: citation.provider, remoteId: citation.remoteId,
      ...(citation.url ? { url: citation.url } : {}),
    })),
  };
}

// The synchronous serializer above is also used for local edit previews.
// Only the verified document may enter the active or additional model input.
export async function reportForModel(report: StudioReport, destination: 'edit' | 'other' = 'edit') {
  if (destination === 'other') requireIndependentContext(report, 'other');
  await requireReportAction(report, 'model');
  return { ...reportForAssist(report), ...(report.mapEvidence ? { mapPins: report.mapEvidence.parents, mapArticles: mapArticleReferences(report) } : {}) };
}

/** What this report itself could use, read from its text without a model. Each one fills the request field; none runs. */
export function reportAssistIdeas(answer: string): Array<{ text: string; why?: string }> {
  const { lines, parts, fences } = splitReport(answer);
  const ideas: Array<{ text: string; why?: string }> = [];
  const own = parts.map(part => {
    const inside = fences.filter(fence => fence.part === part.n);
    const text = lines.slice(part.bodyStart, part.end).filter((_, index) => !inside.some(fence => part.bodyStart + index >= fence.start && part.bodyStart + index <= fence.end)).join(' ');
    return { part, visuals: inside.filter(fence => fence.lang.startsWith('godseye-')).length, words: text.split(/\s+/).filter(Boolean).length, numbers: (text.replace(/\[[^\]]*\]/g, ' ').match(/\b\d[\d.,]*%?/g) ?? []).filter(value => !/^(?:19|20)\d\d$/.test(value)).length };
  }).filter(entry => entry.part.n > 0);
  const older = fences.filter(fence => fence.lang === 'godseye-ui').length;
  if (older) ideas.push({ text: older === 1 ? 'Redraw the older visual in this report' : `Redraw the ${older} older visuals in this report` });
  const bare = own.filter(entry => !entry.visuals && entry.numbers >= 6).sort((a, b) => b.numbers - a.numbers)[0];
  if (bare) ideas.push({ text: `Draw the figures in “${bare.part.heading}”`, why: `${bare.numbers} figures, no drawing` });
  const long = own.filter(entry => entry.words > 320).sort((a, b) => b.words - a.words)[0];
  if (long) ideas.push({ text: `Make “${long.part.heading}” shorter`, why: `${long.words} words` });
  if (!own.some(entry => /\b(?:summary|overview|key points|in short)\b/i.test(entry.part.heading))) ideas.push({ text: 'Write a short summary at the start' });
  if (ideas.length < 2) ideas.push({ text: 'Say what is not known yet, in one section' });
  return ideas.slice(0, 4);
}
