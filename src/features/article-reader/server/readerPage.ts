/** The page as the reader's own window shows it (desktop/publisherPage.cjs), when the publisher answers only a browser.
 * It takes the place of the server's own copy and goes through the same reading and cleaning. Only a page of the
 * article's own site is taken, so an address elsewhere can never stand for this article. */
export const MAX_READER_PAGE_CHARS = 3_000_000;
const site = (value: string) => {
  const parts = new URL(value).hostname.toLowerCase().split('.');
  return parts.slice(parts.length > 2 && parts.at(-1)!.length === 2 && /^(co|com|org|net|gov|gob|ac|edu|go|or|ne|nom)$/.test(parts.at(-2)!) ? -3 : -2).join('.');
};
export function readerPage(value: unknown, articleUrl: string): { html: string; url: string } | null {
  const page = value as { html?: unknown; url?: unknown } | null | undefined;
  if (!page || typeof page.html !== 'string' || typeof page.url !== 'string' || page.html.length < 200 || page.html.length > MAX_READER_PAGE_CHARS) return null;
  try { return /^https?:$/.test(new URL(page.url).protocol) && site(page.url) === site(articleUrl) ? { html: page.html, url: page.url } : null; } catch { return null; }
}
