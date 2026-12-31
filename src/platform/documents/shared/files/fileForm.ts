import { runsPlainText, type DocBlock, type StudioDocument, type TextAlign, type TextRun } from '../docModel';
import { referenceLines } from './referenceList';

/** A document's blocks as an office file holds them (21 Dec 2026): one line for each paragraph, list item or table.
 * A note box is a shaded paragraph there, and live data is its name. Files are compared with a document in this form. */
export type FileRole = 'heading1' | 'heading2' | 'heading3' | 'heading4' | 'paragraph' | 'quote' | 'callout' | 'divider' | 'item' | 'table';
export type FileLine = { id: string; role: FileRole; runs: TextRun[]; text: string; align?: TextAlign; tone?: 'info' | 'warning' | 'evidence' };

export function fileLines(block: DocBlock): FileLine[] {
  const line = (role: FileRole, runs: TextRun[], more: Partial<FileLine> = {}): FileLine => ({ id: block.id, role, runs, text: runsPlainText(runs), ...more });
  switch (block.kind) {
    case 'heading': return [line(`heading${block.level}`, block.runs, { align: block.align })];
    case 'paragraph': return [line('paragraph', block.runs, { align: block.align })];
    case 'quote': return [line('quote', block.runs, { align: block.align })];
    case 'callout': return [line('callout', block.title ? [{ text: `${block.title}: `, bold: true }, ...block.runs] : block.runs, { tone: block.tone })];
    case 'divider': return [line('divider', [])];
    case 'list': return block.items.map(item => ({ id: item.id, role: 'item', runs: item.runs, text: runsPlainText(item.runs) }));
    case 'table': return [{ id: block.id, role: 'table', runs: [], text: [block.headers, ...block.rows].map(row => row.map(runsPlainText).join('\t')).join('\n') }];
    case 'live-dataset': return [line('quote', [{ text: `[Live Dataset: ${block.title}]`, bold: true }, { text: ` (${typeof block.mode === 'object' ? `pinned rev ${block.mode.pinned}` : 'live latest'})`, italic: true }])];
  }
}
/** The list of sources that ends the file. */
fileLines.sources = (doc: StudioDocument): FileLine[] => [
  { id: 'sources', role: 'heading2', runs: [{ text: 'References' }], text: 'References' },
  ...referenceLines(doc.citations).map((runs, index) => ({ id: `source-${index}`, role: 'paragraph' as const, runs, text: runsPlainText(runs) })),
];

/** Every block's and list item's id in the file's order: what a link to a file keeps, so a later save knows them again. */
export const documentIds = (doc: StudioDocument): string[] => doc.blocks.flatMap(block => (block.kind === 'list' ? [block.id, ...block.items.map(item => item.id)] : [block.id]));
/** Gives a document that was read again the ids it had, when it has the same parts. */
export function withDocumentIds(doc: StudioDocument, ids: readonly string[] | undefined) {
  if (!ids || documentIds(doc).length !== ids.length || new Set(ids).size !== ids.length) return;
  let at = 0;
  const was = new Map<string, string>();
  for (const block of doc.blocks) { was.set(block.id, ids[at]); block.id = ids[at++]; if (block.kind === 'list') for (const item of block.items) item.id = ids[at++]; }
  for (const comment of doc.comments) comment.blockId = was.get(comment.blockId) ?? comment.blockId;
}

/** What a saved file reads back as, compared with the document. `serious` differences are words: such a file is not kept. */
export function documentDifferences(saved: StudioDocument, doc: StudioDocument): { serious: string[]; minor: string[] } {
  const serious: string[] = [], minor = new Set<string>();
  const a = saved.blocks.flatMap(fileLines), b = doc.blocks.flatMap(fileLines);
  // A document without a line reads back as one empty paragraph.
  if (a.length !== b.length && !(b.length === 0 && a.length === 1 && !a[0].text)) serious.push('the number of paragraphs');
  else b.forEach((line, index) => {
    const own = a[index];
    if ((own.role === 'table') !== (line.role === 'table') || own.text.replace(/[\t ]+$/gm, '') !== line.text.replace(/[\t ]+$/gm, '')) { if (serious.length < 5) serious.push(`“${(line.text || own.text).slice(0, 60)}”`); return; }
    const role = line.role === 'callout' ? 'paragraph' : line.role;
    if (own.role !== role) minor.add('the kind of a paragraph');
    if ((own.align ?? 'left') !== (line.align ?? 'left')) minor.add('the alignment of a paragraph');
    if (JSON.stringify(looks(own.runs)) !== JSON.stringify(looks(line.runs))) minor.add('the look of some words');
  });
  if (saved.citations.length !== doc.citations.length) minor.add('the list of sources');
  const standing = (item: StudioDocument) => item.comments.filter(comment => item.blocks.some(block => block.id === comment.blockId)).length;
  if (standing(saved) !== standing(doc)) minor.add('comments');
  return { serious, minor: [...minor] };
}
const looks = (runs: readonly TextRun[]) => {
  const out: Array<[string, string]> = [];
  for (const run of runs) {
    if (!run.text) continue;
    const look = JSON.stringify([Boolean(run.bold), Boolean(run.italic), Boolean(run.underline), Boolean(run.strike), Boolean(run.code), (run.color ?? '').toLowerCase(), run.highlight ?? '', run.href ?? '']);
    if (out.length && out[out.length - 1][1] === look) out[out.length - 1][0] += run.text; else out.push([run.text, look]);
  }
  return out;
};
