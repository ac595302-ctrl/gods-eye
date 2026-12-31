import type { CheerioAPI } from 'cheerio';
import { primaryPublicArticleMetadata, type PublisherArticleIdentity } from './publisherIdentity';

const hiddenSelector = '[hidden],[aria-hidden="true"],[inert]';
const hiddenStyle = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))\s*(?:!important)?\s*(?:;|$)/i;

/** Where readers comment, and the rules for it: never the story. */
const commentSelector = '#comments,#disqus_thread,[class*="comment-section" i],[class*="comments-section" i],[class*="comment-policy" i],[class*="commenting-guidelines" i],[class~="comments-area"],[class~="comments"]';
/** A line that a publisher sets between two paragraphs around its advertising. */
const adLine = /^(?:(?:article|story) continues (?:below|after)(?: (?:this|the))?(?: ad(?:vertisement)?)?|advertisement(?: \d+)?|advertising|this advertisement has not loaded yet, but your article continues below\.?|ad feedback)$/i;

/** Observed publisher article containers, not a generic whole-page text scope. */
export function publisherArticleBodySelector(url: string) {
  try {
    const page = new URL(url);
    return /^(?:www\.)?aljazeera\.com$/i.test(page.hostname)
      && /^\/(?:news|economy|features|opinions|sports)\/\d{4}\/\d{1,2}\/\d{1,2}\//.test(page.pathname)
      ? '.wysiwyg' : '';
  } catch { return ''; }
}

function publisherChromeSelector(url: string) {
  return publisherArticleBodySelector(url) ? '.wysiwyg .more-on,.wysiwyg .container--ads' : '';
}

/** Honor the publisher's visibility and primary-article access markers before
 * stripping presentation attributes. Never expose hidden source text as a story. */
function restrictedSelectors(values: unknown[], identity: PublisherArticleIdentity) {
  const selectors = new Set<string>(); let closed = false;
  const scan = (value: unknown, depth = 0) => {
    if (depth > 8 || !value || typeof value !== 'object' || selectors.size >= 32) return;
    if (Array.isArray(value)) { value.slice(0, 100).forEach(node => scan(node, depth + 1)); return; }
    const node = value as Record<string, unknown>;
    const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
    if (types.some(type => /^(?:NewsArticle|Article|ReportageNewsArticle|AnalysisNewsArticle|BlogPosting)$/.test(String(type).replace(/^https?:\/\/(?:www\.)?schema\.org\//, '')))
      && primaryPublicArticleMetadata({ ...node, isAccessibleForFree: true }, identity)) {
      if (String(node.isAccessibleForFree).toLowerCase() === 'false') closed = true;
      const parts = Array.isArray(node.hasPart) ? node.hasPart : [node.hasPart];
      for (const part of parts.slice(0, 32)) {
        if (!part || typeof part !== 'object') continue;
        const item = part as Record<string, unknown>;
        if (String(item.isAccessibleForFree).toLowerCase() !== 'false') continue;
        // A page can declare its preview free while identifying a restricted
        // section separately. Its alternate versions are still off limits.
        closed = true;
        const selector = String(item.cssSelector || '');
        // Only simple publisher-declared class/id/tag selectors; no arbitrary
        // selector programs, cross-page discovery, or computed-style execution.
        if (selector.length <= 160 && /^(?:[.#]?[a-z][\w-]*)(?:[.#][\w-]+)*$/i.test(selector)) selectors.add(selector);
      }
    }
    if (node['@graph']) scan(node['@graph'], depth + 1);
  };
  values.slice(0, 100).forEach(value => scan(value));
  return { selectors: [...selectors], closed };
}

const pageMetadata = ($: CheerioAPI) => { const metadata: unknown[] = []; $('script[type="application/ld+json"]').each((_, node) => { try { metadata.push(JSON.parse($(node).text())); } catch { /* Ignore malformed metadata. */ } }); return metadata; };
const pageIdentity = ($: CheerioAPI, url: string) => ({ url, canonicalUrl: $('link[rel="canonical"]').attr('href'), headline: $('h1').first().text() });

/** Why only a preview can be read. The subscriber reason is used only when the article's own page data says that its
 * text is not free; a short or unreadable page alone never proves a paywall. */
export const PREVIEW_ONLY = "Only the publisher's feed preview is available here. Open Source to read the article on the publisher's site.";
export function previewReason(html: string, url: string, load: (html: string) => CheerioAPI) {
  return forSubscribers(html, url, load) ? 'The publisher keeps the full text of this article for its subscribers. Open Source to read it on the publisher’s site.' : PREVIEW_ONLY;
}

export function prunePublisherDocument(document: Document, url: string) {
  const metadata: unknown[] = [];
  document.querySelectorAll('script[type="application/ld+json"]').forEach(node => { try { metadata.push(JSON.parse(node.textContent || '')); } catch { /* Ignore malformed metadata. */ } });
  const { selectors } = restrictedSelectors(metadata, { url, canonicalUrl: document.querySelector('link[rel="canonical"]')?.getAttribute('href'), headline: document.querySelector('h1')?.textContent });
  for (const selector of [hiddenSelector, ...selectors, publisherChromeSelector(url)].filter(Boolean)) document.querySelectorAll(selector).forEach(node => node.remove());
  document.querySelectorAll('[style]').forEach(node => { if (hiddenStyle.test(node.getAttribute('style') || '')) node.remove(); });
  document.querySelectorAll(commentSelector).forEach(node => { if (!node.querySelector('h1') && !/^(?:html|body|main|article)$/i.test(node.tagName)) node.remove(); });
  document.querySelectorAll('p,div,span,small,strong,em,li').forEach(node => { if (node.childElementCount < 3 && (node.textContent || '').length < 90 && adLine.test((node.textContent || '').replace(/\s+/g, ' ').trim())) node.remove(); });
}

export function prunePublisherHtml($: CheerioAPI, url: string) {
  const { selectors } = restrictedSelectors(pageMetadata($), pageIdentity($, url));
  for (const selector of [hiddenSelector, ...selectors, publisherChromeSelector(url)].filter(Boolean)) $(selector).remove();
  $('[style]').each((_, node) => { if (hiddenStyle.test($(node).attr('style') || '')) $(node).remove(); });
  $(commentSelector).each((_, node) => { if (!$(node).find('h1').length && !/^(?:html|body|main|article)$/i.test(node.tagName)) $(node).remove(); });
  $('p').each((_, node) => { if (adLine.test($(node).text().replace(/\s+/g, ' ').trim())) $(node).remove(); });
}
/** The article's own page data says that its text is for subscribers. */
export function forSubscribers(html: string, url: string, load: (html: string) => CheerioAPI) {
  if (!/"isAccessibleForFree"/i.test(html)) return false;
  const $ = load(html);
  return restrictedSelectors(pageMetadata($), pageIdentity($, url)).closed;
}

/** A stated access requirement is not an invitation to ask another reader for the same text. */
export function publisherAccessBarrier(html: string, url: string, load: (html: string) => CheerioAPI): 'subscribers' | 'account' | 'restricted' | null {
  if (forSubscribers(html, url, load)) return 'subscribers';
  if (!/subscri|sign|log|register|account|paywall/i.test(html)) return null;
  const $ = load(html);
  $('script,style,noscript,nav,footer').remove();
  if ($('[data-paywall="true"],[data-paywall="locked"],[data-subscriber-only="true"],[class~="paywall"],[class~="subscriber-only"],[data-testid="paywall"]').length) return 'restricted';
  const text = ($('article,main').first().text() || $('body').text()).replace(/\s+/g, ' ');
  if (/\b(?:subscribe to (?:continue|read (?:this|the) article)|this article is (?:for|available to) subscribers|subscriber.only content)\b/i.test(text)) return 'subscribers';
  if (/\b(?:sign in|log in|register|create an account) to (?:continue reading|read (?:this|the) article)\b/i.test(text)) return 'account';
  return null;
}

/** Absence of a gate does not establish that a third-party/alternate copy is public. */
export function publisherExplicitlyPublic(html: string, url: string, load: (html: string) => CheerioAPI) {
  if (!/"isAccessibleForFree"/i.test(html) || publisherAccessBarrier(html, url, load)) return false;
  const $ = load(html), identity = pageIdentity($, url);
  let found = false;
  const scan = (value: unknown, depth = 0) => {
    if (found || depth > 8 || !value || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.slice(0, 100).forEach(node => scan(node, depth + 1)); return; }
    const node = value as Record<string, unknown>;
    const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
    if (types.some(type => /^(?:NewsArticle|Article|ReportageNewsArticle|AnalysisNewsArticle|BlogPosting)$/.test(String(type).replace(/^https?:\/\/(?:www\.)?schema\.org\//, '')))
      && String(node.isAccessibleForFree).toLowerCase() === 'true' && primaryPublicArticleMetadata(node, identity)) found = true;
    if (node['@graph']) scan(node['@graph'], depth + 1);
  };
  pageMetadata($).slice(0, 100).forEach(value => scan(value));
  return found;
}

/** A page's public description is a preview, never its articleBody or a recovered full article. */
export function publisherDescription(html: string, url: string, expectedTitle: unknown, load: (html: string) => CheerioAPI) {
  if (typeof expectedTitle !== 'string') return '';
  const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const expected = normalize(expectedTitle), $ = load(html), headline = normalize($('h1').first().text());
  if (expected.length < 12 || headline !== expected) return '';
  const canonical = $('link[rel~="canonical" i]').first().attr('href');
  if (canonical) {
    try {
      const actual = new URL(url), declared = new URL(canonical, url);
      if (actual.origin !== declared.origin || actual.pathname.replace(/\/$/, '') !== declared.pathname.replace(/\/$/, '')) return '';
    } catch { return ''; }
  }
  const description = ($('meta[property="og:description"]').first().attr('content') || $('meta[name="description"]').first().attr('content') || '').replace(/\s+/g, ' ').trim();
  return description.length <= 2000 ? description : '';
}
