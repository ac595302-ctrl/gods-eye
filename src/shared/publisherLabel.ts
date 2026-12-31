/** A publisher's readable name. Memory keys a publisher by a slug (miami-herald); a reader sees a name. A name stays as it is. */
const ACRONYMS = new Set('abc nbc cbs bbc cnn npr pbs ap afp upi msnbc cnbc usa uk us nyt wsj ft rt dw tv eu un nhk itv cbc ctv sky espn ign ars'.split(' ').filter((word) => !['sky', 'ars'].includes(word)));
const SMALL = new Set(['of', 'the', 'and', 'for', 'in', 'on', 'de', 'la', 'el']);
export function publisherLabel(value: string | undefined): string | undefined {
  const name = value?.trim();
  if (!name) return undefined;
  // An address reads as its site.
  if (/^(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#:]\S*)?$/i.test(name) && /^https?:|^www\.|\//i.test(name)) return name.replace(/^https?:\/\//i, '').split(/[/?#:]/)[0].replace(/^www\./, '');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) return name;
  const words = name.split('-');
  return words.map((word, index) => ACRONYMS.has(word) || (words.length === 1 && word.length <= 3) ? word.toUpperCase()
    : index > 0 && SMALL.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}
/** The line under a source: its publisher. The read revision stays in the source's receipt. */
export const citationAuthor = (author: string | undefined) => author?.replace(/ · revision \d+$/, '') || '';
/** Who published a cited source. A page that the engine's own web search found has no publisher name: its site is named. */
export const citationPublisher = ({ author, url }: { author?: string; url?: string }) => {
  if (url && /^Public web\b/.test(author || '')) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { /* the stored name stands */ } }
  return citationAuthor(author);
};
