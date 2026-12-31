import {
  blockPlainText,
  newDocBlockId,
  normalizeRuns,
  runsPlainText,
  type DocBlock,
  type DocCitation,
  type DocComment,
  type StudioDocument,
  type TextAlign,
  type TextRun,
} from './docModel';
import { keepAlike } from '../../studio/shared/keepAlike';
import { alignSequences, type AlignOp } from '../../studio/shared/sequenceAlign';

/**
 * Pure, reversible operations and diff/selective-merge engine for StudioDocument (F-407 C2).
 * Every edit produces a DocPatch with exact before/after snapshots for reliable 1-step Undo and Redo. The two share every
 * part that did not change, and a document is never changed in place.
 */

export type DocPatch = {
  label: string;
  before: StudioDocument;
  after: StudioDocument;
};

export function makeDocPatch(current: StudioDocument, label: string, mutate: (draft: StudioDocument) => void): DocPatch | null {
  const draft = structuredClone(current);
  mutate(draft);
  draft.updatedAt = Date.now();
  const after = keepAlike(current, draft);
  if ((['title', 'subtitle', 'blocks', 'citations', 'comments', 'page'] as const).every(part => (after[part] ?? null) === (current[part] ?? null))) return null;
  return { label, before: current, after };
}

export function replaceStudioDocument(current: StudioDocument, next: StudioDocument, label: string): DocPatch {
  return { label, before: current, after: keepAlike(current, { ...structuredClone(next), id: current.id, updatedAt: Date.now() }) };
}

export function setDocTitle(doc: StudioDocument, title: string): DocPatch | null {
  // Kept as typed: trimming on each keystroke ate the space before the next word. The field tidies it on leaving.
  return makeDocPatch(doc, 'Rename document', draft => {
    draft.title = title.slice(0, 200);
  });
}

export function insertDocBlock(doc: StudioDocument, index: number, block: DocBlock, label = 'Insert block'): DocPatch | null {
  return makeDocPatch(doc, label, draft => {
    const at = Math.max(0, Math.min(draft.blocks.length, index));
    draft.blocks.splice(at, 0, structuredClone(block));
  });
}

export function deleteDocBlock(doc: StudioDocument, blockId: string): DocPatch | null {
  return makeDocPatch(doc, 'Delete block', draft => {
    const idx = draft.blocks.findIndex(b => b.id === blockId);
    if (idx < 0) return;
    draft.blocks.splice(idx, 1);
    if (!draft.blocks.length) {
      draft.blocks.push({ id: newDocBlockId('p'), kind: 'paragraph', runs: [{ text: '' }] });
    }
  });
}

export function moveDocBlock(doc: StudioDocument, blockId: string, direction: -1 | 1): DocPatch | null {
  return makeDocPatch(doc, direction < 0 ? 'Move block up' : 'Move block down', draft => {
    const idx = draft.blocks.findIndex(b => b.id === blockId);
    const target = idx + direction;
    if (idx < 0 || target < 0 || target >= draft.blocks.length) return;
    const [moved] = draft.blocks.splice(idx, 1);
    draft.blocks.splice(target, 0, moved);
  });
}

/**
 * Plain text from an input laid back over styled runs. Only the changed span is rewritten, so bold, links and citations
 * elsewhere survive; unchanged text returns the same runs.
 */
export function spliceRuns(runs: TextRun[], text: string): TextRun[] {
  const old = runsPlainText(runs);
  if (old === text) return runs;
  const shorter = Math.min(old.length, text.length);
  let head = 0;
  while (head < shorter && old[head] === text[head]) head += 1;
  let tail = 0;
  while (tail < shorter && old[old.length - 1 - tail] === text[text.length - 1 - tail]) tail += 1;
  let from = head;
  let to = old.length - Math.min(tail, shorter - head);
  let ends = 0;
  const spans = runs.map(run => ({ run, start: ends, end: (ends += run.text.length) }));
  // An insertion among repeated characters could sit in several places: take the one between two runs.
  if (text.length > old.length && head + tail >= old.length) {
    const edge = spans.find(span => span.end >= old.length - tail && span.end <= head);
    if (edge) from = to = edge.end;
  }
  const added = text.slice(from, text.length - (old.length - to));
  // Replaced text keeps the first replaced run's look; typed text takes the run before the cursor.
  const at = spans.find(span => (to > from ? span.end > from : span.end >= from && span.end > span.start)) ?? spans[0];
  const look: TextRun = { ...at?.run, text: added };
  // Typing at the edge of a link or citation does not extend it.
  if (at && to === from && (from === at.start || from === at.end)) { delete look.href; delete look.citationId; }
  const next = [
    ...spans.map(span => ({ ...span.run, text: span.run.text.slice(0, Math.max(0, from - span.start)) })),
    look,
    ...spans.map(span => ({ ...span.run, text: span.run.text.slice(Math.max(0, to - span.start)) })),
  ].filter(run => run.text);
  // An emptied line keeps its look for what is typed next.
  return next.length ? normalizeRuns(next) : [look];
}

export function updateBlockRuns(doc: StudioDocument, blockId: string, runs: TextRun[], label = 'Edit text'): DocPatch | null {
  return makeDocPatch(doc, label, draft => {
    const block = draft.blocks.find(b => b.id === blockId);
    if (!block) return;
    if (block.kind === 'heading' || block.kind === 'paragraph' || block.kind === 'quote' || block.kind === 'callout') {
      block.runs = normalizeRuns(runs);
    }
  });
}

export type InlineMark = 'bold' | 'italic' | 'underline' | 'strike' | 'code';

export function toggleBlockMark(doc: StudioDocument, blockId: string, mark: InlineMark): DocPatch | null {
  return makeDocPatch(doc, `Toggle ${mark}`, draft => {
    const block = draft.blocks.find(b => b.id === blockId);
    if (!block) return;
    if (block.kind === 'heading' || block.kind === 'paragraph' || block.kind === 'quote' || block.kind === 'callout') {
      const allOn = block.runs.every(run => !run.text || Boolean(run[mark]));
      block.runs = normalizeRuns(block.runs.map(run => ({ ...run, [mark]: !allOn ? true : undefined })));
    }
  });
}

export function setBlockKind(
  doc: StudioDocument,
  blockId: string,
  target: { kind: 'paragraph' } | { kind: 'heading'; level: 1 | 2 | 3 | 4 } | { kind: 'quote' } | { kind: 'callout'; tone: 'info' | 'warning' | 'evidence' } | { kind: 'list'; ordered: boolean },
): DocPatch | null {
  return makeDocPatch(doc, 'Change block style', draft => {
    const idx = draft.blocks.findIndex(b => b.id === blockId);
    if (idx < 0) return;
    const current = draft.blocks[idx];
    const runs: TextRun[] =
      current.kind === 'heading' || current.kind === 'paragraph' || current.kind === 'quote' || current.kind === 'callout'
        ? current.runs
        : current.kind === 'list'
          ? [{ text: current.items.map(item => runsPlainText(item.runs)).join(' ') }]
          : [{ text: blockPlainText(current) }];
    if (target.kind === 'paragraph') {
      draft.blocks[idx] = { id: current.id, kind: 'paragraph', runs: normalizeRuns(runs) };
    } else if (target.kind === 'heading') {
      draft.blocks[idx] = { id: current.id, kind: 'heading', level: target.level, runs: normalizeRuns(runs) };
    } else if (target.kind === 'quote') {
      draft.blocks[idx] = { id: current.id, kind: 'quote', runs: normalizeRuns(runs) };
    } else if (target.kind === 'callout') {
      draft.blocks[idx] = { id: current.id, kind: 'callout', tone: target.tone, runs: normalizeRuns(runs) };
    } else if (target.kind === 'list') {
      const lines = runsPlainText(runs).split('\n').filter((line, i, arr) => line.length > 0 || arr.length === 1);
      draft.blocks[idx] = {
        id: current.id,
        kind: 'list',
        ordered: target.ordered,
        items: lines.map(line => ({ id: newDocBlockId('li'), runs: [{ text: line }] })),
      };
    }
  });
}

export function setBlockAlign(doc: StudioDocument, blockId: string, align: TextAlign): DocPatch | null {
  return makeDocPatch(doc, `Align ${align}`, draft => {
    const block = draft.blocks.find(b => b.id === blockId);
    if (!block) return;
    if (block.kind === 'heading' || block.kind === 'paragraph' || block.kind === 'quote') {
      block.align = align;
    }
  });
}

export function updateListItemText(doc: StudioDocument, blockId: string, itemId: string, text: string): DocPatch | null {
  return makeDocPatch(doc, 'Edit list item', draft => {
    const block = draft.blocks.find(b => b.id === blockId);
    if (!block || block.kind !== 'list') return;
    const item = block.items.find(i => i.id === itemId);
    if (!item) return;
    item.runs = spliceRuns(item.runs, text);
  });
}

export function addListItem(doc: StudioDocument, blockId: string, afterItemId?: string): DocPatch | null {
  return makeDocPatch(doc, 'Add list item', draft => {
    const block = draft.blocks.find(b => b.id === blockId);
    if (!block || block.kind !== 'list') return;
    const idx = afterItemId ? block.items.findIndex(i => i.id === afterItemId) : block.items.length - 1;
    block.items.splice(idx + 1, 0, { id: newDocBlockId('li'), runs: [{ text: '' }] });
  });
}

export function removeListItem(doc: StudioDocument, blockId: string, itemId: string): DocPatch | null {
  return makeDocPatch(doc, 'Remove list item', draft => {
    const block = draft.blocks.find(b => b.id === blockId);
    if (!block || block.kind !== 'list' || block.items.length <= 1) return;
    block.items = block.items.filter(i => i.id !== itemId);
  });
}

export function updateTableCell(
  doc: StudioDocument,
  blockId: string,
  rowIndex: number,
  colIndex: number,
  text: string,
  isHeader: boolean,
): DocPatch | null {
  return makeDocPatch(doc, 'Edit table cell', draft => {
    const block = draft.blocks.find(b => b.id === blockId);
    if (!block || block.kind !== 'table') return;
    if (isHeader) {
      if (colIndex >= 0 && colIndex < block.headers.length) block.headers[colIndex] = spliceRuns(block.headers[colIndex], text);
    } else if (rowIndex >= 0 && rowIndex < block.rows.length && colIndex >= 0 && colIndex < block.headers.length) {
      block.rows[rowIndex][colIndex] = spliceRuns(block.rows[rowIndex][colIndex] ?? [], text);
    }
  });
}

export function addTableRow(doc: StudioDocument, blockId: string): DocPatch | null {
  return makeDocPatch(doc, 'Add table row', draft => {
    const block = draft.blocks.find(b => b.id === blockId);
    if (!block || block.kind !== 'table') return;
    block.rows.push(block.headers.map(() => [{ text: '' }]));
  });
}

export function addTableColumn(doc: StudioDocument, blockId: string): DocPatch | null {
  return makeDocPatch(doc, 'Add table column', draft => {
    const block = draft.blocks.find(b => b.id === blockId);
    if (!block || block.kind !== 'table') return;
    block.headers.push([{ text: `Column ${block.headers.length + 1}` }]);
    for (const row of block.rows) row.push([{ text: '' }]);
  });
}

export function addDocCitation(doc: StudioDocument, citation: Omit<DocCitation, 'id'>, blockId?: string): DocPatch | null {
  return makeDocPatch(doc, 'Add citation', draft => {
    const id = `cit-${draft.citations.length + 1}-${Date.now().toString(36)}`;
    draft.citations.push({ ...citation, id });
    if (blockId) {
      const block = draft.blocks.find(b => b.id === blockId);
      if (block && (block.kind === 'heading' || block.kind === 'paragraph' || block.kind === 'quote' || block.kind === 'callout')) {
        const index = draft.citations.length;
        block.runs = normalizeRuns([...block.runs, { text: ` [${index}]`, citationId: id }]);
      }
    }
  });
}

export function removeDocCitation(doc: StudioDocument, citationId: string): DocPatch | null {
  return makeDocPatch(doc, 'Remove citation', draft => {
    draft.citations = draft.citations.filter(c => c.id !== citationId);
  });
}

export function addDocComment(doc: StudioDocument, blockId: string, text: string, author = 'Operator'): DocPatch | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  return makeDocPatch(doc, 'Add comment', draft => {
    draft.comments.push({
      id: `cmt-${Date.now().toString(36)}-${draft.comments.length + 1}`,
      blockId,
      author,
      text: trimmed,
      createdAt: Date.now(),
    });
  });
}

export function toggleCommentResolved(doc: StudioDocument, commentId: string): DocPatch | null {
  return makeDocPatch(doc, 'Update comment', draft => {
    const found = draft.comments.find(c => c.id === commentId);
    if (found) found.resolved = !found.resolved;
  });
}

export function removeDocComment(doc: StudioDocument, commentId: string): DocPatch | null {
  return makeDocPatch(doc, 'Remove comment', draft => {
    draft.comments = draft.comments.filter(c => c.id !== commentId);
  });
}

export function findAndReplaceInDoc(
  doc: StudioDocument,
  query: string,
  replacement: string,
  options: { caseSensitive?: boolean } = {},
): { patch: DocPatch | null; replaced: number } {
  if (!query) return { patch: null, replaced: 0 };
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(escaped, options.caseSensitive ? 'g' : 'gi');
  let replaced = 0;
  const replaceRuns = (runs: TextRun[]): TextRun[] =>
    normalizeRuns(
      runs.map(run => {
        const next = run.text.replace(re, () => {
          replaced += 1;
          return replacement;
        });
        return { ...run, text: next };
      }),
    );
  const patch = makeDocPatch(doc, `Replace "${query}"`, draft => {
    for (const block of draft.blocks) {
      if (block.kind === 'heading' || block.kind === 'paragraph' || block.kind === 'quote' || block.kind === 'callout') {
        block.runs = replaceRuns(block.runs);
      } else if (block.kind === 'list') {
        for (const item of block.items) item.runs = replaceRuns(item.runs);
      } else if (block.kind === 'table') {
        block.headers = block.headers.map(replaceRuns);
        block.rows = block.rows.map(row => row.map(replaceRuns));
      }
    }
  });
  return { patch, replaced };
}

// ---------- Returning-file & version diffing (selective accept/reject) ----------

export type DocDiffKind = 'added' | 'changed' | 'removed';

export type DocDiffItem = {
  id: string;
  kind: DocDiffKind;
  /** The block's place: in this document for a change or removal, in the returning file for an addition. */
  blockIndex: number;
  label: string;
  beforeText: string;
  afterText: string;
  incomingBlock?: DocBlock;
};

export type StudioDocDiff = {
  items: DocDiffItem[];
  summary: { added: number; changed: number; removed: number; total: number };
};

const BLOCK_NAMES: Record<DocBlock['kind'], string> = {
  heading: 'Heading', paragraph: 'Paragraph', list: 'List', quote: 'Quote', callout: 'Callout', table: 'Table', 'live-dataset': 'Live table', divider: 'Divider',
};

/** What a block says and how it is marked, without what a file round trip cannot keep (IDs, a header row's bold). */
/** Blocks with the same key say the same. */
export function blockContentKey(block: DocBlock): string {
  const runs = (list: TextRun[], marks = true) => {
    const out: Array<[string, string]> = [];
    for (const run of list) {
      if (!run.text) continue;
      const look = marks ? [run.bold ? 'b' : '', run.italic ? 'i' : '', run.underline ? 'u' : '', run.strike ? 's' : '', run.code ? 'c' : '', run.href ?? ''].join('|') : '';
      const last = out[out.length - 1];
      if (last && last[1] === look) last[0] += run.text;
      else out.push([run.text, look]);
    }
    return out;
  };
  switch (block.kind) {
    case 'heading': return JSON.stringify([block.kind, block.level, block.align ?? 'left', runs(block.runs)]);
    case 'paragraph':
    case 'quote': return JSON.stringify([block.kind, block.align ?? 'left', runs(block.runs)]);
    case 'callout': return JSON.stringify([block.kind, block.tone, block.title ?? '', runs(block.runs)]);
    case 'list': return JSON.stringify([block.kind, block.ordered, block.items.map(item => runs(item.runs))]);
    case 'table': return JSON.stringify([block.kind, block.headers.map(cell => runs(cell, false)), block.rows.map(row => row.map(cell => runs(cell)))]);
    case 'live-dataset': return JSON.stringify([block.kind, block.datasetId, block.mode, block.display ?? null]);
    case 'divider': return 'divider';
  }
}

/** `named`: a block has the same id in both, so only a block of the same id can be the changed one. */
function alignDocBlocks(base: StudioDocument, incoming: StudioDocument, named: boolean): AlignOp[] {
  return alignSequences(base.blocks, incoming.blocks, {
    key: named ? block => `${block.id} ${blockContentKey(block)}` : blockContentKey,
    kind: named ? block => block.id : block => block.kind,
    text: blockPlainText,
    significant: block => !(block.kind === 'paragraph' && !blockPlainText(block).trim()),
  });
}

function citationKey(citation: DocCitation): string {
  // Label and address only: a file keeps these, not the dataset link behind a citation.
  return JSON.stringify([citation.label.trim(), citation.url ?? '']);
}

function citationText(citation: DocCitation): string {
  return [citation.label, citation.url].filter(Boolean).join(' · ');
}

export function diffStudioDocuments(base: StudioDocument, incoming: StudioDocument, named = false): StudioDocDiff {
  const items: DocDiffItem[] = [];
  const ordinal = new Map<number, string>();
  const seen = new Map<string, number>();
  base.blocks.forEach((block, index) => {
    const name = BLOCK_NAMES[block.kind];
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    ordinal.set(index, `${name} ${count}`);
  });
  alignDocBlocks(base, incoming, named).forEach((op, n) => {
    if (op.op === 'add') {
      const block = incoming.blocks[op.incoming];
      items.push({ id: `blk-add-${n}`, kind: 'added', blockIndex: op.incoming, label: `New ${BLOCK_NAMES[block.kind].toLowerCase()}`, beforeText: '', afterText: blockPlainText(block), incomingBlock: block });
    } else if (op.op === 'remove') {
      const block = base.blocks[op.base];
      items.push({ id: `blk-rem-${n}`, kind: 'removed', blockIndex: op.base, label: `${ordinal.get(op.base)} removed`, beforeText: blockPlainText(block), afterText: '' });
    } else if (op.op === 'change') {
      const block = incoming.blocks[op.incoming];
      items.push({ id: `blk-chg-${n}`, kind: 'changed', blockIndex: op.base, label: ordinal.get(op.base) ?? 'Block', beforeText: blockPlainText(base.blocks[op.base]), afterText: blockPlainText(block), incomingBlock: block });
    }
  });

  // Citations: the file keeps them as its References list; one that differs is an addition and a removal.
  const baseCitations = new Set(base.citations.map(citationKey));
  const incomingCitations = new Set(incoming.citations.map(citationKey));
  incoming.citations.forEach((citation, n) => {
    if (!baseCitations.has(citationKey(citation))) items.push({ id: `cit-add-${n}`, kind: 'added', blockIndex: -1, label: 'New citation', beforeText: '', afterText: citationText(citation) });
  });
  base.citations.forEach((citation, n) => {
    if (!incomingCitations.has(citationKey(citation))) items.push({ id: `cit-rem-${n}`, kind: 'removed', blockIndex: -1, label: 'Citation removed', beforeText: citationText(citation), afterText: '' });
  });

  const count = (kind: DocDiffKind) => items.filter(item => item.kind === kind).length;
  return { items, summary: { added: count('added'), changed: count('changed'), removed: count('removed'), total: items.length } };
}

export function applyStudioDocDiff(
  base: StudioDocument,
  incoming: StudioDocument,
  acceptedIds: ReadonlySet<string>,
  label = 'Accept document revisions',
  named = false,
): DocPatch | null {
  const diff = diffStudioDocuments(base, incoming, named);
  if (!diff.items.some(item => acceptedIds.has(item.id))) return null;
  const ops = alignDocBlocks(base, incoming, named), taken = new Set(base.blocks.map(block => block.id));

  return makeDocPatch(base, label, draft => {
    const nextBlocks: DocBlock[] = [];
    ops.forEach((op, n) => {
      if (op.op === 'keep') nextBlocks.push(draft.blocks[op.base]);
      else if (op.op === 'add') {
        if (acceptedIds.has(`blk-add-${n}`)) { const block = incoming.blocks[op.incoming]; nextBlocks.push({ ...structuredClone(block), id: named && !taken.has(block.id) ? block.id : newDocBlockId('blk') }); }
      } else if (op.op === 'remove') {
        if (!acceptedIds.has(`blk-rem-${n}`)) nextBlocks.push(draft.blocks[op.base]);
      } else if (acceptedIds.has(`blk-chg-${n}`)) {
        nextBlocks.push({ ...structuredClone(incoming.blocks[op.incoming]), id: draft.blocks[op.base].id });
      } else nextBlocks.push(draft.blocks[op.base]);
    });
    draft.blocks = nextBlocks.length ? nextBlocks : [{ id: newDocBlockId('p'), kind: 'paragraph', runs: [{ text: '' }] }];

    const removed = new Set(base.citations.filter((citation, n) => acceptedIds.has(`cit-rem-${n}`)).map(citation => citation.id));
    draft.citations = draft.citations.filter(citation => !removed.has(citation.id));
    incoming.citations.forEach((citation, n) => {
      if (acceptedIds.has(`cit-add-${n}`)) draft.citations.push({ ...structuredClone(citation), id: newDocBlockId('cit') });
    });
  });
}
