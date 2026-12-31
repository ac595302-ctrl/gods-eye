/** Hide publisher label/placeholder fragments without inventing attribution. */
export function normalizeReaderByline(value: unknown): string {
  if (typeof value !== 'string') return '';
  // Readability sometimes joins adjacent date and byline nodes without spaces.
  // The Reader already displays the publication date as separate metadata.
  const text = value.replace(/\s+/g, ' ').trim()
    .replace(/(?:Published|Updated)(?: on)?\s*(?:[A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|\d{4}-\d{2}-\d{2}).*$/i, '').trim();
  const attribution = text.replace(/^by\b\s*[:\-–—]?\s*/i, '').trim();
  if (!attribution || /^[-–—_:|\s]+$/.test(attribution)
    || /^(?:latest news|unknown(?: author)?|n\/?a|null|undefined)$/i.test(attribution)) return '';
  return text;
}

/** A headline without the site's own name at its end ("Story – Site"). Only an exact name after a spaced dash or bar. */
export function withoutSiteName(title: string, ...names: unknown[]): string {
  const text = title.trimEnd();
  for (const name of names) {
    const want = typeof name === 'string' ? name.trim().toLowerCase() : '';
    if (!want || !text.toLowerCase().endsWith(want)) continue;
    const head = text.slice(0, -want.length), cut = /\s+[-–—|]\s+$/.exec(head);
    if (cut && cut.index > 0) return head.slice(0, cut.index);
  }
  return title;
}
