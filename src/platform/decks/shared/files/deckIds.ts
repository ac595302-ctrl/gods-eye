import type { DeckDocument } from '../deckModel';

/** Every slide's and shape's id in the file's order: what a link to a file keeps, so a later save knows them again. */
export const deckIds = (deck: DeckDocument): string[] => deck.slides.flatMap(slide => [slide.id, ...slide.elements.map(element => element.id)]);
export function withDeckIds(deck: DeckDocument, ids: readonly string[] | undefined) {
  if (!ids || deckIds(deck).length !== ids.length || new Set(ids).size !== ids.length) return;
  let at = 0;
  for (const slide of deck.slides) { slide.id = ids[at++]; for (const element of slide.elements) element.id = ids[at++]; }
}
