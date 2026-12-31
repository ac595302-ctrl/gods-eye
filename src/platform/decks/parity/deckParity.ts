/**
 * Parity checklist for Report Studio's clean-room Deck editor (F-407 C3), measured against daily features of
 * PowerPoint and Google Slides from public documentation and ECMA-376 / OASIS ODF 1.3 standards.
 */

export type DeckParityStatus = 'works' | 'partly' | 'not-yet';

export type DeckParityItem = {
  area: 'Slides and layouts' | 'Elements and data' | 'Presenting and notes' | 'Files and saving';
  feature: string;
  status: DeckParityStatus;
  note?: string;
  tests?: string[];
};

const unit = (name: string) => `tests/${name}.test.ts`;
const browser = 'tests/e2e/deck-editor.spec.ts';

export const DECK_PARITY: readonly DeckParityItem[] = [
  { area: 'Slides and layouts', feature: 'Slide filmstrip with add, duplicate, reorder and delete slide', status: 'works', tests: [unit('deckEditor'), browser] },
  { area: 'Slides and layouts', feature: 'Built-in layouts: Title, Title + Body, Two Column, KPI Metrics, Table and Blank', status: 'works', tests: [unit('deckEditor'), browser] },
  { area: 'Slides and layouts', feature: 'Theme switcher (God’s Eye Navy, Midnight Slate, Executive Light)', status: 'works', tests: [unit('deckEditor'), browser] },
  { area: 'Slides and layouts', feature: 'Undo and redo for every slide, element, note and revision action', status: 'works', tests: [unit('deckEditor'), browser] },
  { area: 'Elements and data', feature: 'Editable text boxes, bulleted/numbered lists, KPI metric tiles and callout shapes', status: 'works', tests: [unit('deckEditor'), browser] },
  { area: 'Elements and data', feature: 'Editable slide tables exported as native DrawingML (<a:tbl>) and ODF tables', status: 'works', tests: [unit('deckFiles'), browser] },
  { area: 'Elements and data', feature: 'Hidden slide text quarantine (tiny <= 1.5pt, hidden shapes, off-slide text)', status: 'works', tests: [unit('deckFiles')] },
  { area: 'Presenting and notes', feature: 'Speaker notes per slide preserved in .pptx notesSlides and .odp presentation:notes', status: 'works', tests: [unit('deckFiles'), browser] },
  { area: 'Presenting and notes', feature: 'Full-canvas Present mode with Arrow/Escape keyboard navigation', status: 'works', tests: [browser] },
  { area: 'Files and saving', feature: 'Open and save PowerPoint (.pptx) with GodsEyeDocumentId and fidelity table', status: 'works', tests: [unit('deckFiles'), browser] },
  { area: 'Files and saving', feature: 'Open and save OpenDocument Presentation (.odp) with GodsEyeDocumentId and fidelity table', status: 'works', tests: [unit('deckFiles')] },
  { area: 'Files and saving', feature: 'Returning file diff & selective per-slide accept/reject without silent overwrite', status: 'works', tests: [unit('deckEditor'), browser] },
  { area: 'Files and saving', feature: 'Save to Unified Memory, local drafts and earlier versions restore', status: 'works', tests: [unit('deckEditor'), browser] },
  { area: 'Elements and data', feature: 'Slide animations, transitions, audio/video and SmartArt', status: 'not-yet', note: 'Disclosed honestly as lost in fidelity tables; deferred past Phase C.' },
];

export function deckParityScore(items: readonly DeckParityItem[] = DECK_PARITY) {
  const count = (status: DeckParityStatus) => items.filter(item => item.status === status).length;
  return { works: count('works'), partly: count('partly'), notYet: count('not-yet'), total: items.length };
}
