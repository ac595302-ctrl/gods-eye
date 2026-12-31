import type {Article} from '../../../store/useNewsStore';

/** Each opened story's found reports in this window, so its card in the list counts them too. Owner: useMoreCoverage.
 * At most 1 MB of text in all: the story opened longest ago goes first. Empty again when Global Feed closes
 * (useCoveragePool); the reports themselves are kept in Memory by their own delivery. */
export const foundForStory = new Map<string, Article[]>();
const ROOM = 1_000_000;
/** About two bytes a letter, and the small fields. */
const weight = (list: Article[]) => list.reduce((sum, article) => sum + 400 + 2 * (article.title.length + (article.contentSnippet || '').length + (article.link || '').length + (article.image || '').length), 0);
export function keepFoundFor(id: string, articles: Article[], room = ROOM): void {
  foundForStory.delete(id); foundForStory.set(id, articles);
  let held = [...foundForStory.values()].reduce((sum, list) => sum + weight(list), 0);
  for (const [oldest, list] of foundForStory) { if (held <= room || oldest === id) break; foundForStory.delete(oldest); held -= weight(list); }
}
