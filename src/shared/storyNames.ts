import {normalizeName} from './questionCoverage';

/** Names in a report's own words, and whether another text has them (Coverage Lens, 22 Dec 2026; also the check of a story's
 * own summary, 23 Dec 2026). */
const DATE_WORDS = new Set('monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec'.split(' '));
const LEAD_WORDS = new Set('the a an in on at for from by with and or but as if when while after before this that these those his her its their our your my he she it they we you i who what where why how mr mrs ms dr president prime minister senator governor'.split(' '));
const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’.&-]*/gu;

/** A headline In Title Case says nothing about which of its words are names. */
export function titleCased(text: string): boolean {
  const words = (text.match(WORD) || []).slice(1).filter(word => word.length > 3);
  return words.length > 2 && words.filter(word => /^\p{Lu}/u.test(word)).length / words.length > 0.6;
}

/** Names as they are written: runs of words with a capital, not the first word of a sentence unless a run follows it. */
export function namedIn(text: string): string[] {
  const found: string[] = [];
  for (const sentence of text.split(/(?<=[.!?])\s+|\n+|\s[–—|]\s|:\s/)) {
    const words = [...sentence.matchAll(WORD)].map(match => ({text: match[0].replace(/['’]s$/, '').replace(/\.$/, ''), at: match.index!, end: match.index! + match[0].length}));
    for (let index = 0; index < words.length; index++) {
      if (!/^\p{Lu}/u.test(words[index].text)) continue;
      let last = index;
      // Next capital with only a space between, or "of" between two capitals ("Bank of England").
      for (let next = index + 1; next < words.length; next++) {
        const gap = sentence.slice(words[next - 1].end, words[next].at);
        if (gap !== ' ' && gap !== '’s ' && gap !== '\'s ') break;
        if (/^\p{Lu}/u.test(words[next].text)) last = next;
        else if (!(words[next].text === 'of' && words[next + 1] && /^\p{Lu}/u.test(words[next + 1].text))) break;
      }
      let run = words.slice(index, last + 1).map(word => word.text);
      const alone = run.length;
      while (run.length && LEAD_WORDS.has(run[0].toLowerCase())) run = run.slice(1);
      while (run.length && DATE_WORDS.has(run[run.length - 1].toLowerCase())) run = run.slice(0, -1);
      while (run.length && DATE_WORDS.has(run[0].toLowerCase())) run = run.slice(1);
      // One capital word at the start of a sentence can be any word; short ones too.
      if (run.length && !(index === 0 && alone === 1) && (run.length > 1 || run[0].length > 2 || /^\p{Lu}{2,}$/u.test(run[0]))) found.push(run.slice(0, 4).join(' '));
      index = last;
    }
  }
  return [...new Set(found)];
}

/** Whether a text has the name in some form. */
export function hasName(plain: string, raw: string, name: string): boolean {
  const words = normalizeName(name).split(' '), last = words[words.length - 1];
  if (plain.includes(` ${words.join(' ')} `) || (last.length > 2 && plain.includes(` ${last} `)) || (last.length > 3 && plain.includes(` ${last}s `))) return true;
  if (words.length > 1) { const letters = words.filter(word => word !== 'of').map(word => word[0].toUpperCase()).join(''); if (letters.length > 2 && new RegExp(`\\b${letters}\\b`).test(raw.replace(/\./g, ''))) return true; }
  // "FBI" in one report and "Federal Bureau of Investigation" in another.
  if (/^\p{Lu}{3,}$/u.test(name)) return new RegExp(`\\b${[...name].map(letter => `${letter}\\p{Ll}+`).join('(?:\\s+(?:of|and|the|for))?\\s+')}`, 'u').test(raw);
  return false;
}
