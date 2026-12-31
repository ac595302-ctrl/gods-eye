import type { Article } from '../../../store/useNewsStore';
import { newsOrigin, type NewsOrigin } from '../../../shared/newsOrigin';

type MapArticle = Article & NewsOrigin;
type ArticleEnvelope = Partial<MapArticle> & {
  metadata?: unknown; sourceType?: string; generatedBy?: string; epistemicStatus?: string; fixture?: boolean;
};

/** Preserve the news identity/topic envelope without copying unused embeddings into the map. */
export function normalizeMapArticle(article: ArticleEnvelope, fallbackIndex: number): MapArticle {
  const title = typeof article.title === 'string' && article.title.trim() ? article.title.trim() : 'Untitled News Item';
  const metadata = article.metadata;
  const nested = metadata && typeof metadata === 'object' && 'article' in metadata ? metadata.article : undefined;
  return {
    // Regional, kept and search responses may carry restrictions in their envelope.
    // Keep only the minimal disposition, never the private transport metadata.
    ...newsOrigin(article, metadata, nested),
    id: article.id || `map-news-${fallbackIndex}-${title.slice(0, 28).replace(/\W+/g, '-').toLowerCase()}`,
    title, link: article.link || article.url || '', url: article.url, sourceUrl: article.sourceUrl,
    pubDate: article.pubDate || '',
    source: article.source || article.provider || 'Unified News', sourceId: article.sourceId,
    contentSnippet: article.contentSnippet || '', image: article.image || '',
    category: article.category, tags: article.tags, provider: article.provider,
    articleTopics: article.articleTopics, articleTopicCandidates: article.articleTopicCandidates, articlePlace: article.articlePlace,
    feedScopeTags: article.feedScopeTags, publisherDisplayName: article.publisherDisplayName,
    publisherResolution: article.publisherResolution, rawSourceLabel: article.rawSourceLabel,
    language: article.language, languageConfidence: article.languageConfidence,
    originalTitle: article.originalTitle, originalContentSnippet: article.originalContentSnippet,
    translatedFrom: article.translatedFrom, translationProvider: article.translationProvider, translation: article.translation,
    biasRating: article.biasRating, factualityRating: article.factualityRating,
    sourceRatingBasis: article.sourceRatingBasis, sourceRatingStatus: article.sourceRatingStatus,
    sourceRatingScope: article.sourceRatingScope, sourceRatingConfidence: article.sourceRatingConfidence,
    ownership: article.ownership, owner: article.owner, sourceProfile: article.sourceProfile,
    coverageClusterId: article.coverageClusterId,
    canonicalObservationId: article.canonicalObservationId, canonicalArticleId: article.canonicalArticleId,
    canonicalRevisionId: article.canonicalRevisionId, canonicalStoryId: article.canonicalStoryId,
    canonicalProjectionId: article.canonicalProjectionId, canonicalProjectionStatus: article.canonicalProjectionStatus,
  };
}

/** A saved news search or regional receipt has no private-source grant. */
export function publicMapArticle(article: unknown): boolean {
  const { privateSourceType, synthetic, modelGenerated } = newsOrigin(article);
  return !(privateSourceType || synthetic || modelGenerated);
}
