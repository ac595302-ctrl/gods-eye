import type { ReaderBundlePayload } from './readerPrefetch';

export type ReaderText = { state: 'read'; text: string } | { state: 'unreadable' };

/** The publisher's text from a Reader bundle, with its paragraph breaks, or "unreadable" when the Reader got only a
 * preview, a blocked page or no text. The paragraphs come from the Reader's cleaned HTML in an inert document (nothing
 * runs or loads); the Reader's plain text joins paragraphs without a break. The title comes last, so a sentence from the
 * body is found before the headline. */
export function readerBundleText(bundle: ReaderBundlePayload | null | undefined): ReaderText {
  const parsed = (bundle?.parsed || {}) as Record<string, unknown>, method = String(parsed.extractionMethod || '');
  if (!bundle || bundle.blocked || /fallback|feed-snippet|unresolved|blocked|app-shell/i.test(method)) return { state: 'unreadable' };
  const title = typeof parsed.title === 'string' ? parsed.title : '', html = typeof parsed.htmlContent === 'string' ? parsed.htmlContent : '';
  let body = '';
  if (html && typeof DOMParser === 'function') {
    const page = new DOMParser().parseFromString(html, 'text/html');
    page.querySelectorAll('script,style,noscript,template').forEach(node => node.remove());
    page.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li,blockquote,figcaption,pre,tr,dt,dd,div,section,article,header,br').forEach(node => node.after(''));
    body = (page.body.textContent || '').replace(/\s+/g, ' ').replace(/ ?[ ]*/g, '\n').trim();
  }
  if (body.length <= 200) body = typeof parsed.content === 'string' ? parsed.content : '';
  return body.trim().length > 200 ? { state: 'read', text: body + '\n' + title } : { state: 'unreadable' };
}
