import { blockPlainText, newDocBlockId, type DocBlock, type DocCitation, type TextRun } from '../docModel';

/**
 * The References list at the end of a saved document (F-407 C2). Office apps have no common citation part, so the
 * .docx and .odt writers put the citations at the end as a "References" heading and "[1] Label" lines, and the readers
 * turn that list back into citations: a round trip through an office app does not turn citations into body text.
 */

/** The runs of each "[n] ..." line, in the citations' order. */
export function referenceLines(citations: readonly DocCitation[]): TextRun[][] {
  return citations.map((cit, idx) => [
    { text: `[${idx + 1}] `, bold: true },
    cit.url ? { text: cit.label, href: cit.url } : { text: cit.label },
    ...(cit.datasetId ? [{ text: ` (Dataset rev ${cit.revision ?? 'latest'}${cit.rowKey ? `, row ${cit.rowKey}` : ''})`, italic: true }] : []),
    ...(cit.note ? [{ text: ` — ${cit.note}` }] : []),
  ]);
}

/** Removes a trailing References list from `blocks` and returns its citations (none when the end is not such a list). */
export function takeReferenceList(blocks: DocBlock[]): DocCitation[] {
  const at = blocks.map(block => block.kind === 'heading' && blockPlainText(block).trim().toLowerCase() === 'references').lastIndexOf(true);
  if (at < 0) return [];
  const rest = blocks.slice(at + 1).filter(block => !(block.kind === 'paragraph' && !blockPlainText(block).trim()));
  if (!rest.length || !rest.every(block => block.kind === 'paragraph' && /^\[\d+\]\s/.test(blockPlainText(block).trim()))) return [];
  const citations = rest.map((block): DocCitation => {
    const runs = block.kind === 'paragraph' ? block.runs : [];
    const url = runs.find(run => run.href)?.href;
    let text = blockPlainText(block).trim().replace(/^\[\d+\]\s*/, '');
    let note: string | undefined;
    const dash = text.indexOf(' — ');
    if (dash >= 0) { note = text.slice(dash + 3).trim(); text = text.slice(0, dash); }
    text = text.replace(/\s*\(Dataset rev [^)]*\)\s*$/, '').trim();
    return { id: newDocBlockId('cit'), label: text || url || 'Source', ...(url ? { url } : {}), ...(note ? { note } : {}) };
  });
  blocks.splice(at);
  while (blocks.length && blocks[blocks.length - 1].kind === 'paragraph' && !blockPlainText(blocks[blocks.length - 1]).trim()) blocks.pop();
  return citations;
}
