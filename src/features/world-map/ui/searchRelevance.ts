import type { AppSearchResult } from '../../../application/adapters/search/appWideSearch';

const words = (value: string): string[] => value.toLowerCase().normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '').match(/[\p{L}\p{N}]+/gu) || [];
const unspacedScript = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+$/u;

/** Autocomplete a visible word, not a substring inside a different name.
 * This local gate is deliberately separate from canonical/semantic retrieval.
 * It does not infer identity, coordinates or relationships from a text match.
 */
export function mapLocalSearchMatches(result: Pick<AppSearchResult, 'title' | 'summary' | 'source' | 'type'>, query: string) {
  const terms = words(query);
  if (!terms.length) return false;
  const candidates = words([result.title, result.summary, result.source, result.type].join(' '));
  return terms.every(term => candidates.some(candidate => candidate.startsWith(term)
    // These scripts commonly omit spaces between words. Keep in-text recall
    // there without reinstating embedded Latin lookalikes such as Faustin.
    || (unspacedScript.test(term) && candidate.includes(term))));
}
