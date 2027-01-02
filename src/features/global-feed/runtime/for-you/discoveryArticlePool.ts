import type {Article} from '../../../../store/useNewsStore';
import { publicationTime } from '../../shared/publicationFreshness';
import { globalFeedWireArticleKey } from './globalFeedWire';

/** Prefer the latest dated report for a publisher URL. The active page goes
 * first so it wins ties. A cache may lend a photo only to that same edition. */
export function mergeDiscoveryArticlePool(articles: Article[]) {
  const records = new Map<string, Article>();
  const now = Date.now();
  for (const article of articles) {
    const key = globalFeedWireArticleKey(article);
    const current = records.get(key);
    if (!current || publicationTime(article, now) > publicationTime(current, now)) {
      records.set(key, article);
      continue;
    }
    if (!current.image && article.image && current.title === article.title
      && (current.sourceId || current.source) === (article.sourceId || article.source)
      && current.contentSnippet === article.contentSnippet && current.pubDate === article.pubDate
      && (!current.canonicalRevisionId || !article.canonicalRevisionId || current.canonicalRevisionId === article.canonicalRevisionId)) {
      records.set(key, {...current, image: article.image});
    }
  }
  return [...records.values()];
}

// Public feeds supply no images; article endpoints rejected preview extraction
// (401/403, Oct 19 audit). Omit photo-less subscription previews from discovery.
// Saved evidence and ordinary feed access retain the original source IDs.
const previewOnlyPublishers = new Set(['wsj-markets', 'economist-finance']);
export const hasDiscoveryMediaAccess = (article: Article) => Boolean(article.image)
  || !previewOnlyPublishers.has(article.sourceId || '');
