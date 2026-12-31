import { requireReportAction } from './reportActions';
import type { StudioReport } from '../contracts/report';
import { publicationReportSections } from '../contracts/report';
import { orderedResearchVisualItems, parseResearchVisual, researchVisualDateLabel, researchVisualSources } from '../../../shared/researchVisual';
import { parseResearchMarketChart } from '../../../shared/researchMarketChart';
import { datasetBlockMarkdown } from '../../../platform/datasets/shared/datasetBlock';
import { readDatasetBlocks } from '../../../platform/datasets/client/datasetBlockClient';
import { citationCheckText } from '../../../shared/citationIntegrity';
import { settledCitationChecks } from '../../../platform/citations/client/citationClient';
import type { DocReference } from '../../../platform/export/ooxml/docx';
import { reportPdfReferences } from './reportPdfReferences';
import { reportScenePictures, SCENE_ONLY_IN_APP } from './reportScenes';
import { mapPictureExporter } from './reportMapPictures';
import type { FilePicture } from '../../../platform/export/ooxml/markdownBlocks';

/** A report as Word or PowerPoint (7 Dec 2026), from the same sections and numbered references as the PDF. Visuals become
 * what they show in text: a comparison or a chart becomes a table, a chronology a dated list, a graph its items and links.
 * A market chart holds no prices in the file, so it is named, not drawn. The sources list carries each citation check
 * that has already run in this window; the export itself sends nothing. */
const historicalReceiptId = (turnId: string, citationId: string) => 'historical:' + turnId + ':' + citationId;
const cell = (value: string) => value.replace(/\|/g, '/').replace(/\s*\n\s*/g, ' ').trim();

export async function reportOfficeContent(report: StudioReport, signal?: AbortSignal): Promise<{ markdown: string; subtitle: string; references: DocReference[]; pictures: ReadonlyMap<string, FilePicture> }> {
  const receipts = (report.investigationSnapshot?.receipts || []).map(receipt => ({ id: historicalReceiptId(receipt.turnId, receipt.citationId), provider: receipt.provider, remoteId: receipt.remoteId, title: receipt.title, ...(receipt.url ? { url: receipt.url } : {}), ...(receipt.date ? { date: receipt.date } : {}) }));
  const references = reportPdfReferences([...report.citations, ...receipts]);
  const sourcesOf = (item: Parameters<typeof researchVisualSources>[0]) => {
    const found = researchVisualSources(item, report.citations);
    return [...found.found.map(source => { const entry = references.byId.get(source.id); return entry ? `[${entry.number}]` : source.title; }), ...found.missing.map(ref => `${ref} (source not in this report)`)].join(', ');
  };
  const visual = (code: string): string => {
    const view = parseResearchVisual(code);
    const lines = [`### ${view.title}`, ...(view.note ? [view.note] : [])];
    if (view.kind === 'graph') {
      lines.push(...view.items.map((item, index) => `${index + 1}. **${item.label}**${item.detail ? `: ${item.detail}` : ''}${sourcesOf(item) ? ` Sources: ${sourcesOf(item)}` : ''}`));
      const label = (id: string) => view.items.find(item => item.id === id)?.label || id;
      if (view.edges?.length) lines.push('', ...view.edges.map(edge => `- ${label(edge.source)} → ${label(edge.target)}${edge.label ? `: ${edge.label}` : ''}`));
    } else if (view.kind === 'timeline') {
      lines.push(...orderedResearchVisualItems(view).map(item => `- **${researchVisualDateLabel(item.date)}**: ${item.label}${item.detail ? `. ${item.detail}` : ''}${sourcesOf(item) ? ` Sources: ${sourcesOf(item)}` : ''}`));
    } else {
      if (view.kind === 'scenario') lines.push('Illustrative linear baseline, not a forecast. Interactive scaling stays in the app.');
      const unit = view.unit ? ` (${view.unit})` : '';
      lines.push('', `| Item | Value${unit} | Context and sources |`, '|---|---|---|', ...view.items.map(item => `| ${cell(item.label)} | ${cell(String(item.value ?? ''))} | ${cell([item.detail, sourcesOf(item)].filter(Boolean).join(' '))} |`));
    }
    return lines.join('\n');
  };
  const prose = (text: string) => references.text(text);
  // The drawings of the chapters stand in the file as pictures.
  const scenes = await reportScenePictures(report, signal), pictures = new Map<string, FilePicture>();
  const scene = (code: string) => {
    const picture = scenes.get(code); if (!picture) return `*${SCENE_ONLY_IN_APP}*`;
    const id = `drawing-${pictures.size + 1}`; pictures.set(id, picture);
    return `![Drawing ${pictures.size}](picture:${id})`;
  };
  // Live dataset blocks are read now and written as the table they show (or the values a chart plots), with the dataset,
  // version and coverage in the caption. The file is a snapshot; the app keeps the block live.
  const datasets = await readDatasetBlocks(report.answer, report.citations);
  const asOf = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const sections: string[] = [];
  const mapPicture = mapPictureExporter(report, signal);
  for (const section of publicationReportSections(report.answer, report.title)) {
    const parts: string[] = [`## ${section.title}`];
    let offset = 0;
    for (const match of section.text.matchAll(/(^|\n)\s*```([\w+-]*)\s*\n([\s\S]*?)\n\s*```|!\[([^\]\n]{1,300})\]\(([^\s<>]{1,4000})\)/g)) {
      parts.push(prose(section.text.slice(offset, match.index)));
      offset = match.index! + match[0].length;
      if (match[5]?.startsWith('/api/workspace/originals/')) {
        const result = await mapPicture(match[5]);
        if ('omitted' in result) parts.push('*' + result.omitted + '*');
        else {
          pictures.set(result.id, result.picture);
          parts.push('![' + match[4] + '](picture:' + result.id + ')');
        }
      } else if (match[5]) {
        const entry = references.reference(match[5]);
        parts.push(`*Picture: ${match[4] || 'untitled'}${entry ? ` [${entry.number}]` : ''}. Pictures are in the PDF and the app.*`);
      } else if (match[2] === 'godseye-ui') {
        try { parts.push(visual(match[3])); } catch { parts.push('*An invalid visual is kept in Source data; it was not turned into a chart.*'); }
      } else if (match[2] === 'godseye-market') {
        try { const chart = parseResearchMarketChart(match[3]); parts.push(`*Market chart: ${chart.symbol}, ${chart.range}. God's Eye draws it from its market data when the report is opened there; this file holds no prices for it.${chart.note ? ` ${chart.note}` : ''}*`); }
        catch { parts.push('*An invalid market chart is kept in Source data.*'); }
      } else if (match[2] === 'godseye-scene') parts.push(scene(match[3]));
      else if (match[2] === 'godseye-dataset') {
        const found = datasets.get(match[3].trim());
        parts.push(found && 'view' in found ? datasetBlockMarkdown(found.block, found.view, asOf) : `*A live dataset table was left out: ${found && 'error' in found ? found.error : 'it could not be read'}.*`);
      } else parts.push(`*A ${match[2] || 'code'} block is kept in Source data.*`);
    }
    parts.push(prose(section.text.slice(offset)));
    sections.push(parts.filter(part => part.trim()).join('\n\n'));
  }
  const annotations = report.investigationSnapshot?.investigation.annotations || [];
  if (annotations.length) sections.push(['## Investigation notes', 'Operator assessments are judgments, not independent verification. The full investigation record is in the PDF and Source data.', ...annotations.map(note => `- **${note.kind.replace(/^\w/, letter => letter.toUpperCase())}**: ${note.text}${note.questionState ? ` (${note.questionState})` : ''}`)].join('\n\n'));
  // Check results that already ran in this window (Check citations); the export waits a moment for one in progress.
  const checks = await Promise.race([settledCitationChecks(report.answer, report.citations) || Promise.resolve(null), new Promise<null>(resolve => setTimeout(() => resolve(null), 2500))]).catch(() => null);
  const noteByEntry = new Map<number, string>();
  for (const check of checks?.checks || []) { const entry = references.byId.get(check.key); if (entry && !noteByEntry.has(entry.number)) noteByEntry.set(entry.number, citationCheckText(check)); }
  const list: DocReference[] = references.entries.map(entry => ({
    label: entry.titles.join(' / ') || 'Untitled source',
    ...(entry.url && /^https?:\/\//i.test(entry.url) ? { url: entry.url } : entry.originalUrl && /^https?:\/\//i.test(entry.originalUrl) ? { url: entry.originalUrl } : {}),
    note: [entry.metadata.join(' · '), entry.observed ? '' : 'linked in the text', noteByEntry.get(entry.number) || ''].filter(Boolean).join(' · ') || undefined,
  }));
  const updated = new Date(report.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  return { markdown: sections.join('\n\n'), subtitle: `${updated} · ${references.entries.length} source${references.entries.length === 1 ? '' : 's'}${checks ? ` · citations checked ${new Date(checks.checkedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}`, references: list, pictures };
}

const fileName = (title: string, extension: string) => `${title.replace(/[^\p{L}\p{N}\s._-]/gu, '').trim().slice(0, 100) || 'report'}.${extension}`;
function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a'); link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Word: the writers load only when asked. */
export async function exportReportDocx(report: StudioReport, signal?: AbortSignal) {
  await requireReportAction(report, 'local', signal);
  const [{ markdownDocx }, content] = await Promise.all([import('../../../platform/export/ooxml/docx'), reportOfficeContent(report, signal)]);
  signal?.throwIfAborted();
  const made = await markdownDocx(report.title, content.markdown, { subtitle: content.subtitle, references: content.references, pictures: content.pictures });
  signal?.throwIfAborted();
  await requireReportAction(report, 'local', signal);
  download(made, fileName(report.title, 'docx'));
}
export async function exportReportPptx(report: StudioReport, signal?: AbortSignal) {
  await requireReportAction(report, 'local', signal);
  const [{ markdownPptx }, content] = await Promise.all([import('../../../platform/export/ooxml/pptx'), reportOfficeContent(report, signal)]);
  signal?.throwIfAborted();
  const made = await markdownPptx(report.title, content.markdown, { subtitle: content.subtitle, references: content.references, pictures: content.pictures });
  signal?.throwIfAborted();
  await requireReportAction(report, 'local', signal);
  download(made, fileName(report.title, 'pptx'));
}
