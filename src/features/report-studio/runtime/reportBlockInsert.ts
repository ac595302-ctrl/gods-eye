import { datasetBlocksIn, type DatasetBlock } from '../../../platform/datasets/shared/datasetBlock';

/**
 * Where a live dataset block goes in a report's text (F-407 C1d-2d): at the end, or at the end of a chosen section. A
 * section is a heading outside code fences and everything up to the next heading of its level or higher. A research run
 * that rewrites the report keeps the blocks the person added (they are in no chat answer); they go at its end. Pure: the
 * host, the Sheet's Add to report and the tests share it.
 */

export const REPORT_ANSWER_CHARS = 256_000;
const HEADING = /^(#{1,3})[ \t]+(.+?)[ \t]*#*[ \t]*$/;
const FENCE = /^[ \t]*(```|~~~)/;

export type ReportSection = { index: number; level: number; title: string };

/** Each heading line, with its line number, outside code fences. */
function headings(lines: readonly string[]): Array<ReportSection & { line: number }> {
  const found: Array<ReportSection & { line: number }> = [];
  let fence: string | null = null;
  lines.forEach((text, line) => {
    const mark = FENCE.exec(text)?.[1];
    if (mark) { fence = fence === null ? mark : fence === mark ? null : fence; return; }
    if (fence !== null) return;
    const match = HEADING.exec(text);
    if (match) found.push({ index: found.length, level: match[1].length, title: match[2].replace(/[*_`]/g, '').trim(), line });
  });
  return found;
}

/** A report's sections, in order, for "Where": "At the end of “What changed”". */
export function reportSections(markdown: string): ReportSection[] {
  return headings(markdown.split('\n')).map(({ index, level, title }) => ({ index, level, title }));
}

export function datasetBlockFence(block: DatasetBlock): string {
  return ['```godseye-dataset', JSON.stringify(block), '```'].join('\n');
}

/** The report text with the block at the end of section `after` (its index), or at the end. Throws when the report would
 * become longer than a report may be. */
export function insertDatasetBlock(markdown: string, block: DatasetBlock, after?: number): string {
  return insertReportFence(markdown, datasetBlockFence(block), after);
}

export function insertReportFence(markdown: string, fence: string, after?: number): string {
  const lines = markdown.replace(/\s+$/, '').split('\n');
  const all = headings(lines);
  const section = after === undefined ? undefined : all.find(item => item.index === after);
  if (after !== undefined && !section) throw Error('That section is not in the report any more. Choose where again.');
  const next = section ? all.find(item => item.line > section.line && item.level <= section.level) : undefined;
  let text: string;
  if (!next) text = `${lines.join('\n')}${lines.join('').trim() ? '\n\n' : ''}${fence}\n`;
  else {
    const before = lines.slice(0, next.line).join('\n').replace(/\s+$/, '');
    text = `${before}\n\n${fence}\n\n${lines.slice(next.line).join('\n')}\n`;
  }
  if (text.length > REPORT_ANSWER_CHARS) throw Error('The report is too long to add more to it. Choose another report, or a new one.');
  return text;
}

/** A research run's new report text, with the live data the person added to the earlier text kept at its end. A block
 * the person added is one in the earlier text that no answer of the chat wrote; one the new text has already stays put. */
export function carryAddedBlocks(prior: string, next: string, chatAnswers: readonly string[]): string {
  const codes = (text: string) => datasetBlocksIn(text).map(entry => entry.code.trim());
  const present = new Set(codes(next));
  const written = new Set(chatAnswers.flatMap(codes));
  const added = [...new Set(codes(prior))].filter(code => !present.has(code) && !written.has(code));
  let text = next;
  for (const code of added) {
    const more = `${text.replace(/\s+$/, '')}\n\n${['```godseye-dataset', code, '```'].join('\n')}\n`;
    if (more.length > REPORT_ANSWER_CHARS) break;
    text = more;
  }
  return text;
}
