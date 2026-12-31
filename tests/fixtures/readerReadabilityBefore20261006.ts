import { JSDOM } from 'jsdom';
import { Readability } from '@mozilla/readability';
import { publisherImageUrl, publisherSrcset } from '../../src/features/article-reader/server/publisherImages';

/** Promote publisher lazy media before Readability discards loader attributes.
 * No scripts or resources run. Only images within the extracted article survive.
 */
function normalizePublisherImages(document: Document, url: string) {
  const resolve = (raw: string | null) => publisherImageUrl(raw, document.baseURI || url);
  // Match descriptors, not commas inside CDN transformation URLs. If a set
  // cannot be parsed confidently, retain the existing src rather than invent it.
  const fromSet = (raw: string | null) => publisherSrcset(raw, document.baseURI || url);
  document.querySelectorAll('img').forEach(img => {
    const keys = ['data-src', 'data-original', 'data-lazy-src', 'data-url', 'data-default-src', 'data-image-src'];
    const container = img.closest('figure, picture, .inline-photo');
    const lazy = keys.map(key => resolve(img.getAttribute(key))).find(Boolean)
      || (container && keys.map(key => resolve(container.getAttribute(key))).find(Boolean));
    const set = fromSet(img.getAttribute('data-srcset') || img.getAttribute('srcset'))
      || fromSet(img.closest('picture')?.querySelector('source')?.getAttribute('srcset') || null);
    const src = lazy || set || resolve(img.getAttribute('src'));
    if (src) img.setAttribute('src', src);
    else img.removeAttribute('src');
    // Readability otherwise treats some valid lazy images as 1px placeholders.
    if (lazy || set) { img.removeAttribute('width'); img.removeAttribute('height'); }
  });
  document.querySelectorAll('noscript').forEach(node => {
    const template = document.createElement('template');
    template.innerHTML = node.textContent || '';
    const image = template.content.querySelector('img');
    const previous = node.previousElementSibling;
    if (!image || previous?.tagName !== 'IMG') return;
    const src = resolve(image.getAttribute('src')) || fromSet(image.getAttribute('srcset'));
    if (!src) return;
    // A noscript fallback next to a placeholder belongs to that same image.
    if (!previous.getAttribute('src') || /(?:blank|spacer|placeholder|transparent)\.(?:gif|png|svg)(?:\?|$)/i.test(previous.getAttribute('src') || '')) {
      previous.setAttribute('src', src);
      if (image.getAttribute('alt')) previous.setAttribute('alt', image.getAttribute('alt')!);
    }
  });
}

/** Pure extraction boundary: scripts/resources never execute, and DOM ownership always ends. */
export function extractReadableArticleBefore(html: string, url: string) {
  const dom = new JSDOM(html, { url });
  try {
    const document = dom.window.document;
    // Capture publisher-supplied article bodies before Readability consumes the
    // DOM. Only exact prefix completion is allowed: no generic main-page text,
    // unrelated story selection, invented paragraphs, or paywall bypass.
    const bodies: string[] = [];
    const scan = (value: unknown, depth = 0) => {
      if (depth > 8 || !value || typeof value !== 'object') return;
      if (Array.isArray(value)) { value.slice(0, 100).forEach(node => scan(node, depth + 1)); return; }
      const node = value as Record<string, unknown>;
      const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
      if (types.some(type => /^(NewsArticle|Article|ReportageNewsArticle|AnalysisNewsArticle|BlogPosting)$/.test(String(type)))
        && typeof node.articleBody === 'string' && node.articleBody.length <= 500000) bodies.push(node.articleBody);
      if (node['@graph']) scan(node['@graph'], depth + 1);
    };
    document.querySelectorAll('script[type="application/ld+json"]').forEach(script => { try { scan(JSON.parse(script.textContent || '')); } catch { /* Malformed source metadata is not fatal. */ } });
    normalizePublisherImages(document, url);
    const primaryImage = publisherImageUrl(document.querySelector('meta[property="og:image"]')?.getAttribute('content'), url);
    // Recover only a publisher-declared hero that actually appears in this DOM.
    // Never substitute a generic feed thumbnail, logo or an unrelated page image.
    const primaryNode = primaryImage ? Array.from(document.querySelectorAll('img[src]')).find(image => {
      try { return new URL(image.getAttribute('src')!, url).pathname === new URL(primaryImage).pathname; } catch { return false; }
    }) : undefined;
    const hero = primaryNode && primaryImage && !/(?:^|\/)(?:logo|favicon|sprite)(?:[._/-]|$)/i.test(new URL(primaryImage).pathname)
      ? { src: primaryImage, alt: primaryNode.getAttribute('alt') || '', caption: primaryNode.closest('figure')?.querySelector('figcaption')?.textContent || '' } : null;
    const result = new Readability(document).parse();
    if (!result) return null;
    const template = document.createElement('template'); template.innerHTML = result.content || '';
    if (hero && (result.textContent || '').trim().length >= 320 && !template.content.querySelector('img[src]')) {
      const figure = document.createElement('figure'), image = document.createElement('img');
      image.setAttribute('src', hero.src); image.setAttribute('alt', hero.alt); figure.append(image);
      if (hero.caption.trim()) { const caption = document.createElement('figcaption'); caption.textContent = hero.caption; figure.append(caption); }
      template.content.prepend(figure);
      result.content = template.innerHTML;
    }
    const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();
    const paragraphs = Array.from(template.content.querySelectorAll('p')).map(node => node.textContent || '').filter(text => text.trim().length > 35);
    const observed = normalize(paragraphs.join(' '));
    const complete = observed.length >= 320 ? bodies.filter(body => {
      const normalized = normalize(body);
      return normalized.startsWith(observed) && /\s/.test(normalized[observed.length] || '') && normalized.length > observed.length * 1.25;
    }).sort((a, b) => b.length - a.length)[0] : undefined;
    if (complete) {
      const wordCount = observed.match(/\S+/g)?.length || 0;
      const words = Array.from(complete.matchAll(/\S+/g));
      const last = words[wordCount - 1];
      const offset = last ? last.index! + last[0].length : complete.length;
      for (const paragraph of complete.slice(offset).trim().split(/\n\s*\n/).filter(Boolean)) {
        const tail = document.createElement('p'); tail.textContent = paragraph; template.content.append(tail);
      }
      result.content = template.innerHTML;
      result.textContent = template.content.textContent || complete;
      result.length = result.textContent.length;
    }
    return result;
  }
  finally { dom.window.close(); }
}
