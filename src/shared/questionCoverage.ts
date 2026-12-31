/** Whether a text is about a question that says it in other words. One rule for saved and for new reports. */
export const normalizeName = (value: string) => value.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export const QUESTION_STOP_WORDS = new Set(['the', 'a', 'an', 'of', 'and', 'or', 'in', 'on', 'for', 'to', 'at', 'by', 'with']);
const STOP = QUESTION_STOP_WORDS;
const commonStart = (a: string, b: string) => { let at = 0; while (at < a.length && a[at] === b[at]) at++; return at; };
/** Two words that say the same thing in another form: Canada and Canadian, attack and cyberattack, election and elections. */
function kindred(a: string, b: string) {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length >= 4 && long.startsWith(short)) return true;
  if (short.length >= 5 && long.endsWith(short)) return true;
  return short.length >= 5 && commonStart(short, long) >= Math.ceil(short.length * 0.8);
}
/** The part of a question's words that a text carries in some form (0 to 1), and how many. */
export function coverageOf(text: string, query: string) {
  const words = [...new Set(normalizeName(query).split(' ').filter((word) => word.length > 1 && !STOP.has(word)))], tokens = [...new Set(normalizeName(text).split(' '))];
  const matched = words.filter((word) => tokens.some((token) => kindred(word, token))).length;
  return { matched, words: words.length, share: words.length ? matched / words.length : 0 };
}
/** Enough of a question to be about it: every word of two, two of three, three of four or five. */
export const coversQuestion = (text: string, query: string) => { const { matched, words } = coverageOf(text, query); return words > 0 && matched >= Math.ceil(words * 0.6); };
/** Names in a text: words with a capital that do not start a sentence, and abbreviations. */
export function namesIn(text: string): string[] {
  const names = new Set<string>();
  for (const sentence of text.split(/[.!?\n]+\s*/)) for (const [index, word] of sentence.split(/[^\p{L}\p{N}'’-]+/u).filter(Boolean).entries())
    if (/^\p{Lu}{2,}$/u.test(word) || (index > 0 && /^\p{Lu}\p{L}{2,}/u.test(word))) names.add(normalizeName(word.replace(/['’]s$/, '')));
  return [...names].filter(Boolean);
}
const DATE_WORDS = new Set('monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december'.split(' '));
/** Whether a record that shares words with a text is worth showing beside it: the text names it (Nvidia, for NVIDIA
 * Corporation), it names one of the text's names and has another of its words, or it has a good part of all its words. Two
 * long texts always share a few common words. */
export function relatedByWords(text: string, label: string, description = ''): boolean {
  const record = `${label} ${description}`, { matched, words, share } = coverageOf(record, text);
  if (!words) return false;
  if (share >= 0.4 && matched >= Math.min(2, words)) return true;
  const names = namesIn(text).filter((name) => !DATE_WORDS.has(name)), own = coverageOf(text, label);
  const named = (of: string) => { const tokens = new Set(normalizeName(of).split(' ')); return names.some((name) => tokens.has(name)); };
  return (own.share >= 0.5 && named(label)) || (matched >= 2 && named(record));
}
