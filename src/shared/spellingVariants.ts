/**
 * Transliteration spellings of a name (23 Nov 2026, shared 7 Dec for identity review, F-259). The same name is
 * romanised differently by different sources: Zelensky, Zelenskyy, Zelenskiy, Zelenskyj; Netanyahu, Netanjahu. Two
 * words are spellings of one name when they share a skeleton: lower case, y/i/j as one letter, k/c/q as one, s/z,
 * w/v, ph/f, doubled letters once. Nothing here lists names; inflections (Putin, Putina) and different words (market,
 * marker) keep different skeletons. Search expands a query word into spellings the index holds; identity review uses
 * the same rule to queue a candidate. Neither decides identity: namesakes stay separate until a person decides.
 */
export function nameSkeleton(word: string) {
  return word.toLowerCase().replace(/ph/g, 'f').replace(/[yij]/g, 'i').replace(/[kcq]/g, 'k').replace(/z/g, 's').replace(/w/g, 'v').replace(/(.)\1+/g, '$1');
}

/** Only words of five or more letters are spellings, as in search. */
const MIN_WORD = 5;
export const MAX_SPELLING_VARIANTS = 64;
const SWAPS: Array<[RegExp, string]> = [[/ph/g, 'f'], [/f/g, 'ph'], [/^w/, 'v'], [/^v/, 'w'], [/^j/, 'y'], [/^y/, 'j'], [/^c/, 'k'], [/^k/, 'c'], [/z/g, 's'], [/s/g, 'z'], [/ck/g, 'k'], [/y/g, 'j'], [/j/g, 'y']];
const END = /(yy|iy|ii|ij|yj|yi|y|i|j)$/;
const ENDINGS = ['y', 'yy', 'iy', 'i', 'ii', 'ij', 'yj', 'j'];

/** Common written forms of one word with the same skeleton. Bounded and exact, for an indexed lookup. */
function wordSpellings(word: string): string[] {
  if (word.length < MIN_WORD || !/^[a-z]+$/.test(word)) return [];
  const out = new Set<string>();
  // A final y/i/j sound after a consonant: Zelensky / Zelenskyy / Zelenskiy / Zelenskyj.
  const end = word.match(END);
  if (end) {
    const stem = word.slice(0, -end[0].length);
    if (stem.length >= 3 && /[^aeiouyij]$/.test(stem)) for (const ending of ENDINGS) out.add(stem + ending);
  }
  // Doubled letters once (Muammar / Muamar), and a single inner consonant doubled.
  out.add(word.replace(/([a-z])\1+/g, '$1'));
  for (let index = 1; index < word.length - 1; index++) {
    const letter = word[index];
    if (/[^aeiouyij]/.test(letter) && word[index - 1] !== letter && word[index + 1] !== letter) out.add(word.slice(0, index + 1) + letter + word.slice(index + 1));
  }
  for (const [pattern, replacement] of SWAPS) out.add(word.replace(pattern, replacement));
  const skeleton = nameSkeleton(word);
  out.delete(word);
  return [...out].filter((variant) => nameSkeleton(variant) === skeleton);
}

/** Other spellings of a normalized name, one word changed at a time, longest words first, bounded. A name with two
 * changed words is not found by this lookup. */
export function nameSpellingVariants(normalized: string): string[] {
  const words = normalized.split(' ');
  if (words.length > 6) return [];
  const order = words.map((word, index) => ({ word, index })).sort((left, right) => right.word.length - left.word.length);
  const out = new Set<string>();
  for (const { index } of order) {
    for (const variant of wordSpellings(words[index])) {
      const next = [...words];
      next[index] = variant;
      out.add(next.join(' '));
      if (out.size >= MAX_SPELLING_VARIANTS) return [...out];
    }
  }
  return [...out];
}

/** Two normalized names are spellings of each other: same word count, every word equal or of the same skeleton
 * (five or more letters). */
export function sameNameSpelling(left: string, right: string) {
  const a = left.split(' '), b = right.split(' ');
  return a.length === b.length && left !== right && a.every((word, index) => word === b[index] || (word.length >= MIN_WORD && b[index].length >= MIN_WORD && nameSkeleton(word) === nameSkeleton(b[index])));
}
