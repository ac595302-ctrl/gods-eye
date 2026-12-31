import type {Article} from '../../../../store/useNewsStore';

/** Keep the active page's revision. Another category cache can supply a missing
 * photo only for the exact same publisher, text and publication. */
export function mergeDiscoveryArticlePool(articles: Article[]) {
  const records = new Map<string, Article>();
  for (const article of articles) {
    const key = `${article.title.toLowerCase()}|${article.link}`;
    const current = records.get(key);
    if (!current) {records.set(key, article); continue;}
    if (!current.image && article.image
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
