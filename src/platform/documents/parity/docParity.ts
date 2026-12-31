/**
 * Parity checklist for Report Studio's clean-room Document editor (F-407 C2), measured against the daily features of
 * Microsoft Word and Google Docs from public documentation and ECMA-376 / OASIS ODF 1.3 standards.
 */

export type DocParityStatus = 'works' | 'partly' | 'not-yet';

export type DocParityItem = {
  area: 'Writing and blocks' | 'Formatting' | 'Structure and tables' | 'Review and citations' | 'Files and saving';
  feature: string;
  status: DocParityStatus;
  note?: string;
  tests?: string[];
};

const unit = (name: string) => `tests/${name}.test.ts`;
const browser = 'tests/e2e/document-editor.spec.ts';

export const DOC_PARITY: readonly DocParityItem[] = [
  { area: 'Writing and blocks', feature: 'Headings (H1–H4), body paragraphs, quotes, callouts and dividers', status: 'works', tests: [unit('docEditor'), browser] },
  { area: 'Writing and blocks', feature: 'Insert, delete and reorder blocks with keyboard and mouse', status: 'works', tests: [unit('docEditor'), browser] },
  { area: 'Writing and blocks', feature: 'Undo and redo for every block, table, citation and revision action', status: 'works', tests: [unit('docEditor'), browser] },
  { area: 'Writing and blocks', feature: 'Find and replace across all blocks, lists and table cells', status: 'works', tests: [unit('docEditor'), browser] },
  { area: 'Formatting', feature: 'Bold, italic, underline, strikethrough, inline code and text alignment', status: 'works', tests: [unit('docEditor'), browser] },
  { area: 'Formatting', feature: 'Hyperlinks preserved in docx and odt', status: 'works', tests: [unit('docFiles')] },
  { area: 'Structure and tables', feature: 'Bulleted and numbered lists with inline item editing', status: 'works', tests: [unit('docEditor'), unit('docFiles')] },
  { area: 'Structure and tables', feature: 'Editable tables with header row, add row and add column', status: 'works', tests: [unit('docEditor'), unit('docFiles'), browser] },
  { area: 'Structure and tables', feature: 'Live heading outline sidebar and word/character count', status: 'works', tests: [unit('docEditor'), browser] },
  { area: 'Structure and tables', feature: 'Page setup (Letter/A4, portrait/landscape, header and footer)', status: 'works', tests: [unit('docFiles')] },
  { area: 'Review and citations', feature: 'Citations and evidence references linked to blocks and live datasets', status: 'works', tests: [unit('docEditor'), unit('docFiles')] },
  { area: 'Review and citations', feature: 'Comments attached to blocks, resolved state, docx/odt round-trip', status: 'works', tests: [unit('docEditor'), unit('docFiles')] },
  { area: 'Review and citations', feature: 'Hidden text quarantine (white-on-white, vanished, <= 1pt runs isolated)', status: 'works', tests: [unit('docFiles')] },
  { area: 'Files and saving', feature: 'Open and save Word (.docx) with GodsEyeDocumentId and fidelity table', status: 'works', tests: [unit('docFiles'), browser] },
  { area: 'Files and saving', feature: 'Open and save OpenDocument Text (.odt) with GodsEyeDocumentId and fidelity table', status: 'works', tests: [unit('docFiles')] },
  { area: 'Files and saving', feature: 'Returning file diff & selective accept/reject without silent overwrite', status: 'works', tests: [unit('docEditor'), browser] },
  { area: 'Files and saving', feature: 'Save to Unified Memory, local drafts, and earlier versions restore', status: 'works', tests: [unit('docEditor'), browser] },
  { area: 'Structure and tables', feature: 'Embedded images and DrawingML shapes', status: 'not-yet', note: 'Reported honestly as lost in docx/odt fidelity tables.' },
  { area: 'Review and citations', feature: 'Live co-editing and tracked-change authoring', status: 'not-yet', note: 'Deferred to Phase D.' },
];

export function docParityScore(items: readonly DocParityItem[] = DOC_PARITY) {
  const count = (status: DocParityStatus) => items.filter(item => item.status === status).length;
  return { works: count('works'), partly: count('partly'), notYet: count('not-yet'), total: items.length };
}
