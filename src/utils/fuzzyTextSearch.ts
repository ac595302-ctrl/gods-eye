import { similarityScore } from './stringUtils';

export const normalizeFuzzyText = (value: unknown) => String(value || '')
  .toLowerCase()
  .normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[^\p{L}\p{N}$@._-]+/gu, ' ')
  .replace(/\s+/g, ' ')
  .trim();

function searchableText(value: unknown, depth = 0): string {
  if (value == null || depth > 4) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => searchableText(item, depth + 1)).join(' ');
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .slice(0, 100)
      .map(([key, item]) => `${key} ${searchableText(item, depth + 1)}`)
      .join(' ');
  }
  return '';
}

export function prepareFuzzyText(values: unknown[]) {
  const text = normalizeFuzzyText(values.map((value) => searchableText(value)).join(' '));
  // Matching takes a per-query-token maximum, so repeated value tokens cannot
  // change either recall or score. Retain their first order, not hundreds of
  // duplicate token strings for long/repetitive article descriptions.
  return { text, tokens: [...new Set(text.split(' ').filter(Boolean))] };
}

export function prepareFuzzyQuery(query: string) {
  const text = normalizeFuzzyText(query);
  return { text, tokens: text.split(' ').filter(Boolean) };
}

export function preparedFuzzyTextScore(query: string, value: ReturnType<typeof prepareFuzzyText>, similarities?: Map<string, number>, preparedQuery = prepareFuzzyQuery(query)) {
  const cleanQuery = preparedQuery.text;
  if (!cleanQuery) return 1;
  const haystack = value.text;
  if (!haystack) return 0;
  if (haystack.includes(cleanQuery)) return 100 + cleanQuery.length;

  const queryTokens = preparedQuery.tokens;
  const valueTokens = value.tokens;
  let score = 0;
  for (const queryToken of queryTokens) {
    let best = 0;
    for (const valueToken of valueTokens) {
      if (valueToken.startsWith(queryToken)) best = Math.max(best, 0.94);
      else if (
        queryToken.length >= 3
        && valueToken.length >= 3
        && (valueToken.includes(queryToken) || queryToken.includes(valueToken))
      ) best = Math.max(best, 0.84);
      else if (queryToken.length >= 3 && valueToken.length >= 3) {
        const key = `${queryToken}\u0000${valueToken}`;
        let similarity = similarities?.get(key);
        if (similarity === undefined) {
          similarity = similarityScore(queryToken, valueToken);
          // Bounded acceleration only; eviction never changes scoring/recall.
          if (similarities && similarities.size < 50_000) similarities.set(key, similarity);
        }
        best = Math.max(best, similarity);
      }
      if (best >= 0.94) break;
    }
    if (best < (queryToken.length <= 3 ? 0.82 : 0.68)) return 0;
    score += best * 20;
  }
  return score;
}

export function fuzzyTextScore(query: string, values: unknown[]) {
  return preparedFuzzyTextScore(query, prepareFuzzyText(values));
}

export function fuzzyTextMatches(query: string, values: unknown[]) {
  return fuzzyTextScore(query, values) > 0;
}
