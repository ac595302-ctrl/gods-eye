import { requireStudioDraft } from '../contracts/reportScope';
import { sentencesWithin } from '../../../shared/wordLines';
import { grokBotMessage } from '../../external-apps/runtime/grokBotLink';
import type { StudioReport } from '../contracts/report';
import { reportFormat } from './reportFormats';
import { LOCAL_PICTURE, publicReportLink, reportMessageMarkdown } from '../contracts/reportLinks';
export { reportMessageMarkdown } from '../contracts/reportLinks';

/** Publish targets for a saved report (news program pass 3, 4 Dec 2026). Every target needs the operator's press:
 * compose pages open with the text filled in and the operator posts there (external-apps/shared/posting.ts); Bluesky and the webhook post only after a
 * confirmation. Post text is whole sentences only: nothing is cut and no ellipsis is added. */

export function reportPublicSources(report: Pick<StudioReport, 'citations'>) {
  return report.citations.map(item => ({
    id: item.id, provider: item.provider, remoteId: item.remoteId, title: reportMessageMarkdown(item.title),
    ...(item.author ? { author: reportMessageMarkdown(item.author) } : {}), ...(item.date ? { date: reportMessageMarkdown(item.date) } : {}),
    ...(item.image && publicReportLink(item.image) ? { image: item.image } : {}),
    url: item.url ? publicReportLink(item.url) : undefined,
  }));
}

/** The report's prose without Markdown, code, visual blocks or tables. */
export function reportPlainText(answer: string): string {
  return reportMessageMarkdown(answer.replace(LOCAL_PICTURE, ' '))
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .split('\n').filter(line => !/^\s*\|/.test(line) && !/^\s*#{1,6}\s/.test(line)).join('\n')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s*\[(?:C|S)\d+\]/g, '')
    .replace(/[*_`>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A post: the headline, then the body's whole sentences that fit. Opinion is labelled in the post too. */
export function reportPostText(report: Pick<StudioReport, 'title' | 'answer' | 'style'>, limit: number): string {
  const label = report.style?.format === 'opinion' ? 'Opinion: ' : '';
  const headline = (label + reportMessageMarkdown(report.title)).trim();
  if (headline.length > limit) return '';
  const body = reportPlainText(report.answer).replace(/^Opinion\s+/i, '');
  const room = limit - headline.length - 2;
  const sentences = room > 20 ? sentencesWithin(body, room) : '';
  return sentences ? `${headline}\n\n${sentences}` : headline;
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));

/** A standalone web page for the owner's website: the report's text and its sources. Built only on export. The page that
 * is saved as a file holds its drawings as pictures; a mail or a webhook message says where they are. */
export async function reportHtml(report: StudioReport, options: { drawings?: boolean; signal?: AbortSignal } = {}): Promise<string> {
  requireStudioDraft(report);
  const [{ renderToStaticMarkup }, { default: Markdown }, { default: gfm }, { createElement }] = await Promise.all([
    import('react-dom/server'), import('react-markdown'), import('remark-gfm'), import('react'),
  ]);
  const { reportScenePictures, SCENE_ONLY_IN_APP } = await import('./reportScenes');
  const pictures = options.drawings ? await reportScenePictures(report, options.signal) : new Map<string, never>();
  const figures: string[] = [], prefix = 'GE-FIGURE-' + crypto.randomUUID() + '-';
  function image(picture: { bytes: Uint8Array; width: number; height: number }, alt: string) {
    let bytes = '';
    for (let at = 0; at < picture.bytes.length; at += 8192) bytes += String.fromCharCode(...picture.bytes.subarray(at, at + 8192));
    figures.push(`<img src="data:image/png;base64,${btoa(bytes)}" width="${picture.width}" height="${picture.height}" alt="${escapeHtml(reportMessageMarkdown(alt))}">`);
    return prefix + figures.length;
  }
  let markdown = report.answer.replace(/(^|\n)[ \t]*```godseye-([\w-]+)[ \t]*\n([\s\S]*?)\n[ \t]*```/g, (_all, before: string, kind: string, code: string) => {
    if (kind !== 'scene') return before;
    const drawing = pictures.get(code);
    return before + '\n' + (drawing ? image(drawing, 'Drawing ' + (figures.length + 1)) : '*' + SCENE_ONLY_IN_APP + '*') + '\n';
  });
  if (options.drawings && markdown.includes('/api/workspace/originals/')) {
    const { mapPictureExporter } = await import('./reportMapPictures');
    const mapPicture = mapPictureExporter(report, options.signal), used = new Set<string>();
    let offset = 0, prepared = '';
    for (const match of markdown.matchAll(LOCAL_PICTURE)) {
      prepared += markdown.slice(offset, match.index);
      offset = match.index! + match[0].length;
      const result = await mapPicture(match[2]);
      if ('omitted' in result) prepared += '*' + result.omitted + '*';
      else if (used.has(result.id)) prepared += '*See the earlier map picture.*';
      else {
        used.add(result.id);
        prepared += '\n\n' + image(result.picture, match[1] || 'World Map') + '\n\n';
      }
    }
    markdown = prepared + markdown.slice(offset);
  }
  options.signal?.throwIfAborted();
  const body = renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [gfm], skipHtml: true, urlTransform: publicReportLink }, reportMessageMarkdown(markdown)))
    .replace(new RegExp('<p>' + prefix + '(\\d+)</p>', 'g'), (all, number: string) => figures[Number(number) - 1] ? `<figure>${figures[Number(number) - 1]}</figure>` : all);
  const sources = reportPublicSources(report).map(citation => `<li>${citation.url ? `<a href="${escapeHtml(citation.url)}" rel="noopener">${escapeHtml(citation.title)}</a>` : escapeHtml(citation.title)}${citation.author ? ` · ${escapeHtml(reportMessageMarkdown(citation.author))}` : ''}${citation.date ? ` · ${escapeHtml(reportMessageMarkdown(citation.date))}` : ''}</li>`).join('');
  const format = reportFormat(report.style?.format);
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(reportMessageMarkdown(report.title))}</title>
<style>body{max-width:720px;margin:40px auto;padding:0 20px;font:17px/1.6 Georgia,serif;color:#1d2733}h1,h2,h3{font-family:system-ui,sans-serif;line-height:1.25}table{border-collapse:collapse}td,th{border:1px solid #ccd5dd;padding:6px 8px}figure{margin:28px 0}img{max-width:100%;height:auto}.label{font:600 12px system-ui,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#56677a}footer{margin-top:48px;border-top:1px solid #ccd5dd;font-size:14px}</style></head>
<body><article><p class="label">${escapeHtml(format.label)}</p>${body}</article><footer><h2>Sources</h2><ol>${sources}</ol><p>Updated ${escapeHtml(new Date(report.updatedAt).toISOString().slice(0, 10))}.</p></footer></body></html>`;
}

/** An agent session's message holds 16,000 characters. */
export const AGENT_BRIEF_MAX = 16_000;
/** The written brief an agent session receives with the report (the operator reads it and presses Send). The report
 * goes in whole when it fits; otherwise its whole sentences that fit, never a cut one. */
export function reportAgentBrief(report: StudioReport, instructions: string): string {
  requireStudioDraft(report);
  const ask = (reportMessageMarkdown(instructions).trim() || 'Review this report. Check each claim against its source, then tell me what to correct before it is published. Do not publish anything.').slice(0, 2000);
  const heading = `Report: ${reportMessageMarkdown(report.title)} (${reportFormat(report.style?.format).label})`;
  const sources = reportPublicSources(report).slice(0, 30).map((citation, index) => `${index + 1}. ${citation.title}${citation.url ? ` <${citation.url}>` : ''}`).join('\n');
  const fixed = [ask, heading, sources ? `Sources:\n${sources}` : ''].join('\n\n').length + 8;
  const room = Math.max(0, AGENT_BRIEF_MAX - fixed);
  const message = reportMessageMarkdown(report.answer);
  const body = message.length <= room ? message : sentencesWithin(reportPlainText(message), room);
  return [ask, heading, body, sources ? `Sources:\n${sources}` : ''].filter(Boolean).join('\n\n');
}

/** The message Grok Bot receives (14 Dec 2026): its box holds 1,000 characters, so the operator's instructions, the
 * title, up to five sources with their links, and the report's opening whole sentences that fit. */
export function reportGrokBotText(report: StudioReport, instructions: string): string {
  requireStudioDraft(report);
  return grokBotMessage({
    ask: reportMessageMarkdown(instructions).trim() || 'Read this report from God\'s Eye and wait for my instructions.',
    heading: `Report: ${reportMessageMarkdown(report.title)} (${reportFormat(report.style?.format).label})`,
    body: reportPlainText(reportMessageMarkdown(report.answer)),
    sources: reportPublicSources(report).map(citation => ({ title: citation.title, ...(citation.url ? { url: citation.url } : {}) })),
  });
}
