import type {Article} from '../store/useNewsStore';

/** An article's pictures, offered to Lens as one set (owner, 3 Dec 2026: send "all the images that it extracts", then
 * choose). Only public http(s) addresses travel: the receiving feature opens each one itself, and nothing is fetched,
 * searched or saved by collecting them. */
export interface PictureOffer { imageUrl: string; title?: string }
export const PICTURE_OFFER_LIMIT = 24;

/** The publisher's address behind a picture: the Reader's own proxy carries it in `url`; app-local pictures have none. */
export function originalPictureAddress(src: string, appOrigin: string): string | null {
  try {
    const url = new URL(src, appOrigin);
    if (url.origin === new URL(appOrigin).origin) {
      if (url.pathname !== '/api/news/reader-media') return null;
      const original = url.searchParams.get('url') || '';
      return /^https?:\/\//i.test(original) ? new URL(original).href : null;
    }
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch { return null; }
}

/** Pictures in a rendered article, in reading order. Loaded pictures smaller than an icon (logos, trackers) are left out. */
export function renderedArticlePictures(root: ParentNode | null | undefined, appOrigin: string): string[] {
  if (!root) return [];
  return [...root.querySelectorAll('img')]
    .filter((image) => !(image.complete && image.naturalWidth > 0 && (image.naturalWidth < 120 || image.naturalHeight < 80)))
    .flatMap((image) => { const address = originalPictureAddress(image.currentSrc || image.getAttribute('src') || '', appOrigin); return address ? [address] : []; });
}

/** One set from the pictures a reader saw (first) and each article's own picture, without repeats, at most 24. */
export function articlePictureOffers(articles: readonly Pick<Article, 'title' | 'image'>[], shown: readonly string[] = [], appOrigin = 'http://app.invalid'): PictureOffer[] {
  const seen = new Set<string>(), offers: PictureOffer[] = [];
  const add = (src: string | undefined, title?: string) => {
    const address = src ? originalPictureAddress(src, appOrigin) : null;
    if (!address || seen.has(address) || offers.length >= PICTURE_OFFER_LIMIT) return;
    seen.add(address); offers.push({ imageUrl: address, ...(title ? { title: title.slice(0, 200) } : {}) });
  };
  const single = articles.length === 1 ? articles[0].title : undefined;
  for (const src of shown) add(src, single);
  for (const article of articles) add(article.image, article.title);
  return offers;
}
