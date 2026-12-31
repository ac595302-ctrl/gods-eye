import { COMMON, LOADED, wordKey } from './loadedWords';

/** The report whose words stand for a story: the first one in English, the app's language, when there is one. Reports come
 * newest first, and one in Hungarian gave a story of 25 publishers its headline (22 Dec 2026). */
export const storyLead = <T extends { language?: string }>(articles: readonly T[]): T =>
  articles.find((article) => /^en(?:[-_]|$)/i.test(article.language || '')) || articles[0];

const english = (article: { language?: string }) => /^en(?:[-_]|$)/i.test(article.language || '');
/** A question, an exclamation, an opinion or a live page is a way to tell a story, not the plain report of it. */
const TOLD = /[?!]|^(?:opinion|analysis|editorial|watch|live|explainer|review|exclusive|breaking)\b/i;

/** The report whose own headline and summary stand for a story of several publishers (owner, 23 Dec 2026: "how do we determine
 * this story headline and description are impartial"). No model: of the headlines in one language, the one whose words most of
 * the others use too, and that holds no judging word most of the others leave out. One agency headline counts once. With
 * fewer than three wordings nothing can be compared, and the first report stays. */
export function plainestReport<T extends { title: string; language?: string }>(articles: readonly T[]): T {
  const lead = storyLead(articles), same = lead && articles.filter((article) => english(lead) ? english(article) : article.language === lead.language);
  if (!same || same.length < 3) return lead;
  const texts = new Map<string, { article: T; words: Set<string> }>();
  for (const article of same) {
    const words = article.title.split(/[\s–—|/]+/).map(wordKey).filter((word) => word.length > 1 && !COMMON.has(word)), key = words.join(' ');
    if (words.length && !texts.has(key)) texts.set(key, { article, words: new Set(words) });
  }
  if (texts.size < 3) return lead;
  const uses = new Map<string, number>();
  for (const { words } of texts.values()) for (const word of words) uses.set(word, (uses.get(word) || 0) + 1);
  let best = lead, most = -Infinity;
  for (const { article, words } of texts.values()) {
    let shared = 0, judging = 0;
    for (const word of words) {
      shared += (uses.get(word)! - 1) / (texts.size - 1);
      if (LOADED.has(word) && uses.get(word)! * 2 < texts.size) judging++;
    }
    const score = shared / Math.sqrt(words.size) - judging * 0.6 - (TOLD.test(article.title) ? 0.6 : 0);
    if (score > most + 1e-9) { best = article; most = score; }
  }
  return best;
}
