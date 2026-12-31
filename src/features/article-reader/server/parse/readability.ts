import { isPublisherChromeText } from '../../contracts/readerTextQuality';
import { JSDOM } from 'jsdom';
import { Readability } from '@mozilla/readability';
import { publisherImageUrl, publisherSrcset } from '../publisherImages';
import { researchOutputUrl } from '../../../../shared/researchOutputUrl';
import { observedPublisherCanonicalUrl, primaryPublicArticleMetadata } from '../publisherIdentity';
import { normalizeReaderByline, withoutSiteName } from '../../contracts/readerByline';
import { prunePublisherDocument } from '../publisherVisibility';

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
/** One picture under its size variants: an image service that resizes keeps the original in a url= parameter, and
 * others change only the query. 18 Dec 2026: an NPR lead photo showed twice in the Reader, once from the page's
 * metadata (resize/7020x4044!) and once from the article body (resize/1800), both of the same original. */
export function samePictureKey(value: string | null | undefined, base: string) {
  const href = publisherImageUrl(value ?? null, base);
  if (!href) return '';
  try {
    const parsed = new URL(href), inner = parsed.searchParams.get('url');
    const picture = inner && /^https?:\/\//i.test(inner) ? new URL(inner) : parsed;
    // BBC serves one photo under branded (watermarked) and plain paths; the part after the store name is the photo.
    const bbc = picture.hostname === 'ichef.bbci.co.uk' && /.*\/(?:cpsprodpb|branded_news)\/(.+?)(?:\.webp)?$/.exec(picture.pathname);
    if (bbc) return (picture.hostname + '/' + bbc[1]).toLowerCase();
    return (picture.hostname + picture.pathname).toLowerCase();
  } catch { return href; }
}

/** The picture's own file name, without its size and file type; '' for a name that says nothing (image.jpg, 1.jpg). */
function pictureName(value: string | null | undefined, base: string) {
  const href = publisherImageUrl(value ?? null, base);
  if (!href) return '';
  try {
    const { hostname, pathname } = new URL(href);
    const name = decodeURIComponent(pathname.split('/').pop() || '').toLowerCase().replace(/\.(?:jpe?g|png|webp|avif|gif)$/g, '').replace(/[-_@](?:\d{2,4}x\d{2,4}|\d{3,4}w?|\dx|scaled)$/, '');
    return name.length < 4 || /^\d{1,5}$/.test(name) || /^(?:image|photo|picture|main|header|hero|default|original|large|medium|small|thumb(?:nail)?|cover|lead|banner|social|share|og-?image)[-_]?\d*$/.test(name) ? '' : hostname.split('.').slice(-2).join('.') + '/' + name;
  } catch { return ''; }
}
/** The same photo: one address under its size variants, or one file name that the same service keeps in folders for sizes
 * (26 Dec 2026: news/hires/2026/congo.jpg above news/800a/2026/congo.jpg, the photo stood twice on the page). */
export function samePicture(a: string | null | undefined, b: string | null | undefined, base: string) {
  const first = pictureName(a, base);
  return samePictureKey(a, base) === samePictureKey(b, base) || Boolean(first && first === pictureName(b, base));
}

const JOB_TITLE = /^(?=[^.!?"“]{2,70}$)(?:.*\b(?:correspondent|editor|reporter|producer|presenter|analyst|writer|journalist)\b.*|BBC (?:News|Sport)\b.*)$/i;
const PERSON_NAME = /^(?:\p{Lu}[\p{L}'’.-]+ ){1,3}\p{Lu}[\p{L}'’.-]+$/u;

/** A byline block that no selector caught leaves a lone "By", the name and a job title as the first lines of the story.
 * Only that opening pattern is removed: a line that merely starts with "By", or a later one, stays. */
function removeLeadingByline(content: DocumentFragment, headline: string, result: { byline?: string | null; excerpt?: string | null; content?: string | null; textContent?: string | null; length?: number | null }) {
  const clean = (node: Node) => (node.textContent || '').replace(/\s+/g, ' ').trim();
  const walker = content.ownerDocument.createTreeWalker(content, 4 /* text */), lines: Node[] = [];
  for (let node = walker.nextNode(); node && lines.length < 12; node = walker.nextNode()) {
    if (clean(node) && !node.parentElement?.closest('figure,figcaption')) lines.push(node);
  }
  const at = lines.findIndex(node => clean(node) !== headline && !/^image (?:source|caption)\b/i.test(clean(node)));
  if (at < 0 || !/^by\s*[:—–-]?$/i.test(clean(lines[at]))) return;
  const known = (result.byline || '').replace(/^by\s+/i, '').split(/\s*(?:[;,]| and )\s*/i).map(name => name.toLowerCase()).filter(Boolean);
  const drop = [lines[at]];
  for (let index = at + 1; index < lines.length && drop.length < 4; index++) {
    const text = clean(lines[index]), next = lines[index + 1] ? clean(lines[index + 1]) : '';
    const name = known.includes(text.toLowerCase()) || PERSON_NAME.test(text) && JOB_TITLE.test(next);
    if (!name && !JOB_TITLE.test(text)) break;
    if (name && !result.byline) result.byline = text;
    drop.push(lines[index]);
  }
  for (const node of drop) {
    const text = clean(node);
    let target: ChildNode = node as ChildNode;
    // Take the emptied wrappers too, but never one that also holds a picture or a player.
    while (target.parentElement && clean(target.parentElement) === text && !target.parentElement.querySelector('img,video,iframe')) target = target.parentElement;
    target.remove();
    if (result.excerpt?.trim() === text) result.excerpt = '';
  }
  const holder = content.ownerDocument.createElement('div');
  holder.append(content.cloneNode(true));
  result.content = holder.innerHTML;
  result.textContent = content.textContent || '';
  result.length = result.textContent.length;
}

export function extractReadableArticle(html: string, url: string) {
  const dom = new JSDOM(html, { url });
  try {
    const document = dom.window.document;
    prunePublisherDocument(document, url);
    // Capture publisher-supplied article bodies before Readability consumes the
    // DOM. Only exact prefix completion is allowed: no generic main-page text,
    // unrelated story selection, invented paragraphs, or paywall bypass.
    const bodies: string[] = [];
    const articleMetadata: Record<string, unknown>[] = [];
    const imageMetadata = new Map<string, Record<string, unknown>>();
    const scan = (value: unknown, depth = 0) => {
      if (depth > 8 || !value || typeof value !== 'object') return;
      if (Array.isArray(value)) { value.slice(0, 100).forEach(node => scan(node, depth + 1)); return; }
      const node = value as Record<string, unknown>;
      const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
      if (types.some(type => /^(NewsArticle|Article|ReportageNewsArticle|AnalysisNewsArticle|BlogPosting)$/.test(String(type).replace(/^https?:\/\/(?:www\.)?schema\.org\//, '')))) {
        articleMetadata.push(node);
      }
      if (types.some(type => String(type).replace(/^https?:\/\/(?:www\.)?schema\.org\//, '') === 'ImageObject')
        && typeof node['@id'] === 'string' && imageMetadata.size < 100 && !imageMetadata.has(node['@id'])) {
        imageMetadata.set(node['@id'], node);
      }
      if (node['@graph']) scan(node['@graph'], depth + 1);
    };
    document.querySelectorAll('script[type="application/ld+json"]').forEach(script => { try { scan(JSON.parse(script.textContent || '')); } catch { /* Malformed source metadata is not fatal. */ } });
    const primaryImage = publisherImageUrl(document.querySelector('meta[property="og:image"]')?.getAttribute('content'), url);
    // Preserve the observed hero association BEFORE srcset normalization changes
    // /photo-1024.jpg into /photo-1200.jpg. Do not guess CDN variant equivalence.
    const primaryNode = primaryImage ? Array.from(document.querySelectorAll('img')).find(image =>
      ['src', 'data-src', 'data-original', 'data-lazy-src'].some(key => publisherImageUrl(image.getAttribute(key), document.baseURI || url) === primaryImage)) : undefined;
    normalizePublisherImages(document, url);
    const publisherCanonicalUrl = observedPublisherCanonicalUrl(
      Array.from(document.head.querySelectorAll('link[rel~="canonical" i]'), node => node.getAttribute('href') ?? ''),
      url,
    );
    const identity = { url, canonicalUrl: publisherCanonicalUrl, headline: document.querySelector('h1')?.textContent };
    const primaryNodes = articleMetadata.filter(node => primaryPublicArticleMetadata(node, identity));
    for (const node of primaryNodes) if (typeof node.articleBody === 'string' && node.articleBody.length <= 500000) bodies.push(node.articleBody);
    const primaryMetadata = primaryNodes[0];
    // Readability may select only a publisher's "By —" label. Capture explicit
    // author names before it consumes the DOM; never use related-story authors,
    // author profile URLs/@ids, or the publisher name as a guessed reporter.
    const names = (value: unknown, depth = 0): string[] => {
      if (depth > 2) return [];
      if (Array.isArray(value)) return value.slice(0, 20).flatMap(item => names(item, depth + 1));
      const name = typeof value === 'string' ? value : value && typeof value === 'object' ? (value as Record<string, unknown>).name : '';
      const text = normalizeReaderByline(name);
      return text && text.length <= 300 && !/^https?:\/\//i.test(text) ? [text] : [];
    };
    let declaredAuthors = names(primaryMetadata?.author);
    if (!declaredAuthors.length && new URL(url).hostname.replace(/^www\./, '') === 'pbs.org'
      && new URL(url).pathname.startsWith('/newshour/')) {
      // PBS repeats side/bottom bylines and responsive name links. Its explicit
      // post byline microdata excludes navigation and related-story card bylines.
      declaredAuthors = Array.from(document.querySelectorAll('.post__byline [itemprop="author"] [itemprop="name"]'))
        .slice(0, 40).flatMap(node => names(node.textContent));
    }
    const recoveredByline = [...new Set(declaredAuthors)].join('; ');
    const declaredImage = primaryMetadata?.image;
    const imageValue = Array.isArray(declaredImage) ? declaredImage[0] : declaredImage;
    const inlineImageObject = imageValue && typeof imageValue === 'object' ? imageValue as Record<string, unknown> : undefined;
    // Yoast-style graphs reference the primary ImageObject by exact @id. Resolve
    // only the identity-matched article's explicit pointer, never the first image.
    const referencedImage = typeof inlineImageObject?.['@id'] === 'string' ? imageMetadata.get(inlineImageObject['@id']) : undefined;
    const imageObject = referencedImage || inlineImageObject;
    const declaredUrl = publisherImageUrl(typeof imageValue === 'string' ? imageValue : typeof imageObject?.url === 'string' ? imageObject.url : typeof imageObject?.contentUrl === 'string' ? imageObject.contentUrl : undefined, url);
    const metadataImage = declaredUrl ? researchOutputUrl(declaredUrl) : null;
    // Recover an observed DOM hero or the identity-matched primary article's
    // publisher-declared metadata hero.
    // Never substitute a generic feed thumbnail, logo or an unrelated page image.
    const heroUrl = primaryNode ? publisherImageUrl(primaryNode.getAttribute('src'), document.baseURI || url) : metadataImage;
    const hero = heroUrl && !/(?:^|\/)(?:logo|favicon|sprite)(?:[._/-]|$)/i.test(new URL(heroUrl).pathname)
      ? { src: heroUrl, alt: primaryNode?.getAttribute('alt') || '', caption: primaryNode?.closest('figure')?.querySelector('figcaption')?.textContent || (typeof imageObject?.caption === 'string' ? imageObject.caption.slice(0,1000) : '') } : null;
    // BBC's byline block leaves a lone "By" and job title in the story once the name is taken. Keep the name, drop the block.
    const host = new URL(url).hostname;
    let blockByline = '';
    if (/(?:^|\.)bbc\.(?:com|co\.uk)$/i.test(host)) document.querySelectorAll('[data-component="byline-block"],[data-testid="byline-new"]').forEach(block => {
      blockByline ||= Array.from(block.querySelectorAll('*')).filter(node => !node.children.length)
        .map(node => normalizeReaderByline(node.textContent)).find(text => text && !/^by$/i.test(text)) || '';
      block.remove();
    });
    // Publisher footer/navigation can outweigh a thin or registration-gated story.
    // Never label site chrome as article text or feed_read evidence.
    document.querySelectorAll('footer,nav,[role="contentinfo"],[role="navigation"],.Footer-container').forEach(node=>node.remove());
    const result = new Readability(document).parse();
    if (!result || isPublisherChromeText(result.textContent)) return null;
    result.byline = blockByline || normalizeReaderByline(result.byline) || recoveredByline || null;
    const template = document.createElement('template'); template.innerHTML = result.content || '';
    // A first line that only repeats the headline (or Al Jazeera's section link) is not the story.
    const line = (text: string | null | undefined) => (text || '').replace(/\s+/g, ' ').trim();
    const headline = line(identity.headline) || line(result.title);
    for (let first = template.content.querySelector('p'); first; first = template.content.querySelector('p')) {
      const text = line(first.textContent);
      if (!text || !line(template.content.textContent).startsWith(text)
        || !(text === headline || (text === 'NewsFeed' && /(?:^|\.)aljazeera\.com$/i.test(host)))) break;
      first.remove();
      result.content = template.innerHTML;
      result.textContent = template.content.textContent || '';
      result.length = result.textContent.length;
    }
    removeLeadingByline(template.content, headline, result);
    if (result.title) result.title = withoutSiteName(result.title, result.siteName);
    if (hero && (result.textContent || '').trim().length >= 320 && !Array.from(template.content.querySelectorAll('img[src]')).some(image => samePicture(image.getAttribute('src'),hero.src,url))) {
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
    return { ...result, ...(publisherCanonicalUrl ? { publisherCanonicalUrl } : {}) };
  }
  finally { dom.window.close(); }
}
