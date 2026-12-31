import type {Article,ArticleCanonicalUpdate} from '../../../../store/useNewsStore';

/** Admission returns the retained revision's image, which may predate an
 * in-flight feed-photo upgrade. Projection receipts update durable IDs; they
 * must not roll the live card's image back and trigger another projection. */
export function canonicalNewsCacheUpdate(article:Article):ArticleCanonicalUpdate {
  return {
    id:article.id,title:article.title,link:article.link,url:article.url,
    source:article.source,sourceId:article.sourceId,
    canonicalObservationId:article.canonicalObservationId,
    canonicalArticleId:article.canonicalArticleId,
    canonicalRevisionId:article.canonicalRevisionId,
    canonicalStoryId:article.canonicalStoryId,
    canonicalProjectionId:article.canonicalProjectionId,
    canonicalProjectionStatus:article.canonicalProjectionStatus,
  };
}
