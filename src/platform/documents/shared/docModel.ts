import type { LiveDisplay } from '../../datasets/shared/liveBlock';
/**
 * Clean-room Document model for Report Studio (F-407 C2, plan section 13).
 * Our own block + inline-run model is the source of truth: headings, paragraphs, lists, quotes, callouts, tables,
 * live dataset embeds, citations, comments, page setup, and quarantined hidden content.
 * Plain JSON, deterministic, runs identically in browser, server, and tests with zero external packages.
 */

export const DOC_SCHEMA = 'gods-eye.document.v1' as const;

export type TextAlign = 'left' | 'center' | 'right' | 'justify';

export type TextRun = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  color?: string;
  highlight?: string;
  href?: string;
  citationId?: string;
};

export type DocListItem = {
  id: string;
  runs: TextRun[];
};

export type DocBlock =
  | { id: string; kind: 'heading'; level: 1 | 2 | 3 | 4; align?: TextAlign; runs: TextRun[] }
  | { id: string; kind: 'paragraph'; align?: TextAlign; runs: TextRun[] }
  | { id: string; kind: 'list'; ordered: boolean; start?: number; items: DocListItem[] }
  | { id: string; kind: 'quote'; align?: TextAlign; runs: TextRun[] }
  | { id: string; kind: 'callout'; tone: 'info' | 'warning' | 'evidence'; title?: string; runs: TextRun[] }
  | { id: string; kind: 'table'; headers: TextRun[][]; rows: TextRun[][][] }
  | { id: string; kind: 'live-dataset'; datasetId: string; title: string; mode: 'latest' | { pinned: number }; columns?: string[]; rows?: number; display?: LiveDisplay }
  | { id: string; kind: 'divider' };

export type DocCitation = {
  id: string;
  label: string;
  url?: string;
  datasetId?: string;
  revision?: number;
  rowKey?: string;
  verified?: boolean;
  note?: string;
};

export type DocComment = {
  id: string;
  blockId: string;
  author?: string;
  text: string;
  createdAt: number;
  resolved?: boolean;
};

export type HiddenContentItem = {
  source: 'white-text' | 'zero-size' | 'hidden-run' | 'comment';
  blockIndex?: number;
  text: string;
};

export type DocFidelityNote = {
  what: string;
  status: 'kept' | 'read-only' | 'lost';
  detail: string;
};

export type DocSource = {
  format: 'docx' | 'odt' | 'md';
  name?: string;
  sha256?: string;
  originalId?: string;
  /** Document ID found in the file's custom properties (for returning-file diff matching). */
  documentId?: string;
};

export type DocPageSetup = {
  size: 'letter' | 'a4';
  orientation: 'portrait' | 'landscape';
  header?: string;
  footer?: string;
};

export type StudioDocument = {
  schema: typeof DOC_SCHEMA;
  id: string;
  title: string;
  subtitle?: string;
  blocks: DocBlock[];
  citations: DocCitation[];
  comments: DocComment[];
  hiddenContent?: HiddenContentItem[];
  page?: DocPageSetup;
  source?: DocSource;
  fidelity?: DocFidelityNote[];
  updatedAt: number;
};

let seq = 0;
export function newDocBlockId(prefix = 'blk'): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}`;
}

export function emptyStudioDocument(id: string, title = 'Untitled document'): StudioDocument {
  return {
    schema: DOC_SCHEMA,
    id,
    title,
    blocks: [
      { id: newDocBlockId('h'), kind: 'heading', level: 1, runs: [{ text: title === 'Untitled document' ? '' : title }] }, // the placeholder name is not content
      { id: newDocBlockId('p'), kind: 'paragraph', runs: [{ text: '' }] },
    ],
    citations: [],
    comments: [],
    page: { size: 'letter', orientation: 'portrait' },
    updatedAt: Date.now(),
  };
}

export function runsPlainText(runs: readonly TextRun[]): string {
  return runs.map(run => run.text).join('');
}

export function normalizeRuns(runs: readonly TextRun[]): TextRun[] {
  const out: TextRun[] = [];
  for (const run of runs) {
    if (!run || typeof run.text !== 'string') continue;
    const prev = out[out.length - 1];
    if (
      prev
      && Boolean(prev.bold) === Boolean(run.bold)
      && Boolean(prev.italic) === Boolean(run.italic)
      && Boolean(prev.underline) === Boolean(run.underline)
      && Boolean(prev.strike) === Boolean(run.strike)
      && Boolean(prev.code) === Boolean(run.code)
      && (prev.color ?? '') === (run.color ?? '')
      && (prev.highlight ?? '') === (run.highlight ?? '')
      && (prev.href ?? '') === (run.href ?? '')
      && (prev.citationId ?? '') === (run.citationId ?? '')
    ) {
      prev.text += run.text;
    } else {
      out.push({ ...run });
    }
  }
  return out.length ? out : [{ text: '' }];
}

export function blockPlainText(block: DocBlock): string {
  switch (block.kind) {
    case 'heading':
    case 'paragraph':
    case 'quote':
      return runsPlainText(block.runs);
    case 'callout':
      return [block.title ?? '', runsPlainText(block.runs)].filter(Boolean).join(': ');
    case 'list':
      return block.items.map(item => runsPlainText(item.runs)).join('\n');
    case 'table':
      return [
        block.headers.map(runsPlainText).join('\t'),
        ...block.rows.map(row => row.map(runsPlainText).join('\t')),
      ].join('\n');
    case 'live-dataset':
      return block.title;
    case 'divider':
      return '';
  }
}

export function documentStats(doc: StudioDocument): { words: number; characters: number; blocks: number; headings: number; tables: number } {
  let words = 0;
  let characters = 0;
  let headings = 0;
  let tables = 0;
  for (const block of doc.blocks) {
    if (block.kind === 'heading') headings += 1;
    if (block.kind === 'table') tables += 1;
    const text = blockPlainText(block);
    characters += text.length;
    const matched = text.trim().match(/\S+/g);
    if (matched) words += matched.length;
  }
  return { words, characters, blocks: doc.blocks.length, headings, tables };
}

export function documentOutline(doc: StudioDocument): Array<{ id: string; level: 1 | 2 | 3 | 4; text: string }> {
  const out: Array<{ id: string; level: 1 | 2 | 3 | 4; text: string }> = [];
  for (const block of doc.blocks) {
    if (block.kind !== 'heading') continue;
    const text = runsPlainText(block.runs).trim();
    out.push({ id: block.id, level: block.level, text: text || `Heading ${block.level}` });
  }
  return out;
}

type Loose = Record<string, unknown>;
const isRuns = (value: unknown): boolean =>
  Array.isArray(value) && value.every(run => !!run && typeof run === 'object' && typeof (run as Loose).text === 'string');
/** True when a stored block has the shape its kind needs, so the editor and the file writers can rely on it. */
function isDocBlock(value: unknown): value is DocBlock {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const block = value as Loose;
  if (typeof block.id !== 'string') return false;
  switch (block.kind) {
    case 'heading': return [1, 2, 3, 4].includes(block.level as number) && isRuns(block.runs);
    case 'paragraph': case 'quote': return isRuns(block.runs);
    case 'callout': return ['info', 'warning', 'evidence'].includes(block.tone as string) && isRuns(block.runs);
    case 'list': return Array.isArray(block.items) && block.items.every(item => !!item && typeof (item as Loose).id === 'string' && isRuns((item as Loose).runs));
    case 'table': return Array.isArray(block.headers) && block.headers.every(isRuns) && Array.isArray(block.rows) && block.rows.every(row => Array.isArray(row) && row.every(isRuns));
    case 'live-dataset': return typeof block.datasetId === 'string' && typeof block.title === 'string';
    case 'divider': return true;
    default: return false;
  }
}

export function checkStudioDocument(value: unknown): StudioDocument {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('The document could not be read: expected an object.');
  }
  const raw = value as Partial<StudioDocument>;
  if (typeof raw.id !== 'string' || !raw.id.trim()) throw new Error('The document is missing its ID.');
  if (typeof raw.title !== 'string') throw new Error('The document is missing its title.');
  if (!Array.isArray(raw.blocks)) throw new Error('The document blocks are missing.');
  const unreadable = raw.blocks.findIndex(block => !isDocBlock(block));
  if (unreadable >= 0) throw new Error(`The document could not be read: part ${unreadable + 1} is not in a form this app knows.`);
  return {
    schema: DOC_SCHEMA,
    id: raw.id,
    title: raw.title || 'Untitled document',
    ...(raw.subtitle ? { subtitle: String(raw.subtitle) } : {}),
    blocks: raw.blocks,
    citations: Array.isArray(raw.citations) ? raw.citations : [],
    comments: Array.isArray(raw.comments) ? raw.comments : [],
    ...(Array.isArray(raw.hiddenContent) && raw.hiddenContent.length ? { hiddenContent: raw.hiddenContent } : {}),
    ...(raw.page ? { page: raw.page } : {}),
    ...(raw.source ? { source: raw.source } : {}),
    ...(Array.isArray(raw.fidelity) ? { fidelity: raw.fidelity } : {}),
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
  };
}
