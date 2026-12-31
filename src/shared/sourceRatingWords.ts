/** A publisher's rating in words, for every place that shows one: cards, Live Wire, Timeline, the Reader, Coverage Lens,
 * Social, Review and exports (22 Dec 2026: the wire said "Right" for a publisher that the cards call "Lean right").
 * A value that is not a rating gives an empty text, never a guess; the caller says "Unrated" where a word is needed. */
const BIAS: Record<string, string> = { 'far-left': 'Far left', left: 'Left', 'lean-left': 'Lean left', center: 'Center', 'lean-right': 'Lean right', right: 'Right', 'far-right': 'Far right' };
const FACTUALITY: Record<string, string> = { 'very-high': 'Very high', high: 'High', 'mostly-factual': 'Mostly factual', mixed: 'Mixed', low: 'Low' };
const known = (words: Record<string, string>, value: unknown) => typeof value === 'string' && Object.hasOwn(words, value) ? words[value] : '';

/** "Lean right". */
export const biasWords = (value: unknown): string => known(BIAS, value);
/** The level alone, beside a label that says what it measures: "High". */
export const factualityLevel = (value: unknown): string => known(FACTUALITY, value);
/** The level with what it measures, where it stands alone: "High factuality", "Mostly factual". */
export const factualityWords = (value: unknown): string => { const level = factualityLevel(value); return !level || level === 'Mostly factual' ? level : `${level} factuality`; };
/** Both, for one line: "Lean right · Mostly factual"; one of them when the other has no rating. */
export const sourceRatingWords = (rating: { biasRating?: unknown; factualityRating?: unknown }): string => [biasWords(rating.biasRating), factualityWords(rating.factualityRating)].filter(Boolean).join(' · ');
