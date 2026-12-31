import type { SheetDocument } from '../../sheets/shared/sheetDocument';
import { blockPlainText, type StudioDocument } from '../../documents/shared/docModel';
import type { DeckDocument } from '../../decks/shared/deckModel';

/**
 * What AI Assist sees of an open item it does not read: a short outline (at most 40 lines). Titles only, no values, so
 * the model can say which item to open when a request needs it.
 */

const LIMIT = 40;

export function sheetOutline(doc: SheetDocument): string[] {
  const lines: string[] = [];
  for (const sheet of doc.sheets) {
    if (sheet.state) continue;
    lines.push(`Sheet “${sheet.name}”`);
    for (const table of sheet.tables ?? []) lines.push(`Table “${table.name}” on ${sheet.name}`);
    for (const chart of sheet.charts ?? []) lines.push(`Chart “${chart.title}” on ${sheet.name}`);
  }
  return lines.slice(0, LIMIT);
}

export function documentOutlineLines(doc: StudioDocument): string[] {
  return doc.blocks.filter(block => block.kind === 'heading').map(block => blockPlainText(block).trim()).filter(Boolean).slice(0, LIMIT);
}

export function deckOutline(deck: DeckDocument): string[] {
  return deck.slides.map((slide, index) => `Slide ${index + 1}: ${slide.title?.trim() || 'Untitled'}`).slice(0, LIMIT);
}
