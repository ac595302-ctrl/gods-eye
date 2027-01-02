import type {
  CanonicalNewsAdmissionResult,
  CanonicalNewsAutomaticProjectionDiagnostics,
  CanonicalNewsAutomaticProjectionOutcome,
  CanonicalNewsFanInDiagnostics,
  CanonicalNewsIngestResult,
  CanonicalNewsObservationInput,
  CanonicalNewsProjectionDetail,
  CanonicalNewsProjectionReviewInput,
  CanonicalNewsProjectionReviewResult,
  CanonicalNewsPromotionResult,
} from '../../../../types/canonicalNews';
import { getIntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import { isRegisteredUnifiedNewsSourceId, type UnifiedNewsArticle } from '../ingestion/unifiedNewsService';
import { classifyArticleTopics, normalizeArticleTopicCandidates } from '../../runtime/canonical-news/canonicalArticleTopics';
import { normalizeCanonicalNewsFeedTopic } from '../../runtime/canonical-news/canonicalNewsFeedTopic';
import { normalizeCanonicalNewsStoryKey } from '../../runtime/canonical-news/canonicalNewsIdentity';
import { isAppStockNewsImageUrl } from '../../../../utils/newsImageProvenance';

type CanonicalNewsWriter = {
  feedRetention?: Pick<import('../../../../platform/memory/server/storage/feedRetention').FeedRetention,'track'|'pressure'|'protect'>;
  ingestCanonicalNewsObservation(input: CanonicalNewsObservationInput): CanonicalNewsIngestResult;
};

type CanonicalNewsAutomaticProjectionWriter = CanonicalNewsWriter & {
  getCanonicalNewsProjectionDetail(projectionId: string): CanonicalNewsProjectionDetail | null;
  reviewCanonicalNewsProjection(
    projectionId: string,
    input: CanonicalNewsProjectionReviewInput,
  ): CanonicalNewsProjectionReviewResult;
  promoteCanonicalNewsProjection(
    projectionId: string,
    input?: { actor?: string; operatorLabel?: string; reason?: string },
  ): CanonicalNewsPromotionResult;
  /** The store's own: nothing is left to do for an article that is already in Memory. */
  replayCanonicalNewsDelivery?(receipt: CanonicalNewsAdmissionResult['projection']): boolean;
  /** The store's own: one article's writes as one commit. */
  inOneCommit?<T>(work: () => T): T;
};

const cleanText = (value: unknown, limit: number) => String(value ?? '')
  .replace(/[\u0000-\u001f\u007f]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, limit);

const boundedStringList = (value: unknown, limit = 24) => (
  Array.isArray(value)
    ? value.map((item) => cleanText(item, 120)).filter(Boolean).slice(0, limit)
    : []
);

export function unifiedArticleToCanonicalObservation(
  article: UnifiedNewsArticle,
  topic: string,
): CanonicalNewsObservationInput {
  const provider = cleanText(article.provider || 'unified-news', 80) || 'unified-news';
  const sourceId = cleanText(article.sourceId || article.source || provider, 120) || provider;
  const url = cleanText(article.link || article.url, 2_048) || null;
  const coverageClusterId = cleanText(article.coverageClusterId, 240) || null;
  const articleTopicCandidates = isRegisteredUnifiedNewsSourceId(sourceId)
    ? normalizeArticleTopicCandidates(article.articleTopicCandidates)
      .filter((candidate) => cleanText(candidate.provider, 120).toLocaleLowerCase('en-US') === sourceId.toLocaleLowerCase('en-US'))
    : [];
  const articleTopics = classifyArticleTopics({
    title: article.title,
    snippet: article.contentSnippet,
    candidates: articleTopicCandidates,
    language: article.language || 'und',
    provider: sourceId,
  });

  return {
    provider,
    producerId: `unified-news:${sourceId}`.slice(0, 180),
    sourceRevisionKey: articleTopics.inputRevisionDigest,
    externalId: cleanText(article.id, 240) || null,
    url,
    title: cleanText(article.title, 600),
    summary: cleanText(article.contentSnippet, 4_000),
    publisher: cleanText(article.source || sourceId, 240),
    publishedAt: cleanText(article.pubDate, 80) || null,
    imageUrl: isAppStockNewsImageUrl(article.image) ? null : cleanText(article.image, 2_048) || null,
    language: cleanText(article.language || 'und', 32) || 'und',
    topic: normalizeCanonicalNewsFeedTopic(topic || article.category),
    storyKey: normalizeCanonicalNewsStoryKey(coverageClusterId),
    metadata: {
      sourceId,
      sourceUrl: cleanText(article.sourceUrl, 2_048) || null,
      category: cleanText(article.category, 120) || null,
      tags: boundedStringList(article.tags),
      articleTopics,
      articleTopicCandidates,
      feedScopeTags: boundedStringList(article.feedScopeTags),
      publisherDisplayName: cleanText(article.publisherDisplayName, 240) || null,
      publisherResolution: article.publisherResolution || null,
      // The item's own source name is its raw label; without it display falls back to the normalized key.
      rawSourceLabel: cleanText(article.rawSourceLabel || article.source, 240) || null,
      biasRating: cleanText(article.biasRating, 80) || null,
      factualityRating: cleanText(article.factualityRating, 80) || null,
      sourceRatingBasis: cleanText(article.sourceRatingBasis, 80) || null,
      sourceRatingStatus: article.sourceRatingStatus || null,
      sourceRatingScope: 'source',
      sourceRatingConfidence: Number.isFinite(article.sourceRatingConfidence) ? article.sourceRatingConfidence : null,
      owner: cleanText(article.owner, 240) || null,
      ownership: cleanText(article.ownership, 500) || null,
      coverageClusterId,
      origin: 'unified-news-service',
    },
  };
}

class AutomaticNewsSavingPaused extends Error {
  constructor() { super('Automatic saving paused. Check Settings → Memory.'); }
}

export function admitUnifiedNewsArticle(
  article: UnifiedNewsArticle,
  options: {
    topic: string;
    automatic?: boolean;
    writer?: CanonicalNewsWriter;
  },
): CanonicalNewsAdmissionResult {
  const writer = options.writer || getIntelRuntimeStore();
  if (options.automatic && writer.feedRetention?.pressure().paused) throw new AutomaticNewsSavingPaused();
  const result = writer.ingestCanonicalNewsObservation(
    unifiedArticleToCanonicalObservation(article, options.topic),
  );
  if (options.automatic) {
    if (result.created.article) writer.feedRetention?.track(result.article.id,result.projection.id);
  } else writer.feedRetention?.protect(result.article.id,article.link || '');
  return {
    ...result,
    status: 'durable',
    reused: !Object.values(result.created).some(Boolean),
  };
}

/**
 * Explicit admission fan-in for user actions such as Save/Review. Read-model
 * construction must not call this function; it is the durable write boundary.
 */
export function admitUnifiedNewsArticles(
  articles: UnifiedNewsArticle[],
  options: {
    topic: string;
    limit?: number;
    automatic?: boolean;
    writer?: CanonicalNewsWriter;
  },
): { articles: UnifiedNewsArticle[]; diagnostics: CanonicalNewsFanInDiagnostics } {
  const boundedLimit = Math.max(0, Math.min(Math.floor(options.limit ?? 60), 120));
  const diagnostics: CanonicalNewsFanInDiagnostics = {
    attempted: Math.min(articles.length, boundedLimit),
    created: 0,
    reused: 0,
    projectionPending: 0,
    failed: 0,
    skipped: Math.max(0, articles.length - boundedLimit),
    errors: [],
  };

  const next = articles.map((article, index) => {
    if (index >= boundedLimit) return article;
    try {
      const result = admitUnifiedNewsArticle(article, options);
      if (result.reused) diagnostics.reused += 1;
      else diagnostics.created += 1;
      if (result.projection.status === 'pending') diagnostics.projectionPending += 1;
      return {
        ...article,
        image: result.revision.imageUrl || article.image,
        canonicalObservationId: result.observation.id,
        canonicalArticleId: result.article.id,
        canonicalRevisionId: result.revision.id,
        canonicalStoryId: result.story.id,
        canonicalProjectionId: result.projection.id,
        canonicalProjectionStatus: result.projection.status,
      };
    } catch (error) {
      if (error instanceof AutomaticNewsSavingPaused) {
        diagnostics.skipped += 1;
        return article;
      }
      diagnostics.failed += 1;
      diagnostics.errors.push({
        articleId: cleanText(article.id || article.link || article.title, 240) || `article-${index + 1}`,
        message: cleanText(error instanceof Error ? error.message : error, 500) || 'Canonical news persistence failed.',
      });
      return article;
    }
  });

  return { articles: next, diagnostics };
}

const withCanonicalAdmission = (
  article: UnifiedNewsArticle,
  result: CanonicalNewsAdmissionResult,
  status = result.projection.status,
): UnifiedNewsArticle => ({
  ...article,
  image: result.revision.imageUrl || article.image,
  canonicalObservationId: result.observation.id,
  canonicalArticleId: result.article.id,
  canonicalRevisionId: result.revision.id,
  canonicalStoryId: result.story.id,
  canonicalProjectionId: result.projection.id,
  canonicalProjectionStatus: status,
});

/**
 * Default-on Global Feed delivery command. Correctness is owned by the
 * existing server-side admission, review, World Memory ingress and promotion
 * transactions; the browser scheduler is only an efficiency mechanism.
 */
export function automaticallyProjectUnifiedNewsArticles(
  articles: UnifiedNewsArticle[],
  options: {
    topic: string;
    limit?: number;
    protect?: boolean;
    writer?: CanonicalNewsAutomaticProjectionWriter;
  },
): {
  articles: UnifiedNewsArticle[];
  outcomes: CanonicalNewsAutomaticProjectionOutcome[];
  diagnostics: CanonicalNewsAutomaticProjectionDiagnostics;
} {
  const writer = options.writer || getIntelRuntimeStore();
  const boundedLimit = Math.max(0, Math.min(Math.floor(options.limit ?? 60), 60));
  const diagnostics: CanonicalNewsAutomaticProjectionDiagnostics = {
    attempted: Math.min(articles.length, boundedLimit),
    admissionCreated: 0,
    admissionReused: 0,
    approved: 0,
    reviewReused: 0,
    promoted: 0,
    promotionReused: 0,
    excluded: 0,
    failed: 0,
    skipped: Math.max(0, articles.length - boundedLimit),
    errors: [],
  };
  const outcomes: CanonicalNewsAutomaticProjectionOutcome[] = [];
  const projectedArticles: UnifiedNewsArticle[] = [];

  articles.forEach((article, index) => {
    const articleId = cleanText(article.id || article.link || article.title, 240) || `article-${index + 1}`;
    if (index >= boundedLimit) {
      projectedArticles.push(article);
      outcomes.push({ articleId, status: 'failed', message: 'Automatic projection batch limit exceeded.' });
      return;
    }

    let admission: CanonicalNewsAdmissionResult;
    try {
      admission = admitUnifiedNewsArticle(article, {
        automatic: !options.protect,
        topic: cleanText(article.category, 120) || options.topic,
        writer,
      });
      if (admission.reused) diagnostics.admissionReused += 1;
      else diagnostics.admissionCreated += 1;
    } catch (error) {
      if (error instanceof AutomaticNewsSavingPaused) {
        diagnostics.excluded++;
        projectedArticles.push(article);
        outcomes.push({ articleId, status: 'excluded', message: error.message });
        return;
      }
      const message = cleanText(error instanceof Error ? error.message : error, 500) || 'Canonical news admission failed.';
      diagnostics.failed += 1;
      diagnostics.errors.push({ articleId, stage: 'admission', message });
      projectedArticles.push(article);
      outcomes.push({ articleId, status: 'failed', message });
      return;
    }

    const projectionId = admission.projection.id;
    const admittedArticle = withCanonicalAdmission(article, admission);
    let kept = false;
    try { kept = admission.reused && Boolean(writer.replayCanonicalNewsDelivery?.(admission.projection)); } catch { /* the full delivery below says what failed */ }
    if (kept) {
      diagnostics.reviewReused += 1;
      diagnostics.promotionReused += 1;
      projectedArticles.push(admittedArticle);
      outcomes.push({ articleId, projectionId, status: 'reused' });
      return;
    }
    let detail = writer.getCanonicalNewsProjectionDetail(projectionId);
    if (!detail) {
      const message = 'Canonical News projection disappeared after admission.';
      diagnostics.failed += 1;
      diagnostics.errors.push({ articleId, stage: 'review', message });
      projectedArticles.push(admittedArticle);
      outcomes.push({ articleId, projectionId, status: 'failed', message });
      return;
    }

    if (detail.item.projection.status === 'skipped' || detail.item.projection.reviewStatus === 'rejected') {
      diagnostics.excluded += 1;
      projectedArticles.push(withCanonicalAdmission(article, admission, 'skipped'));
      outcomes.push({
        articleId,
        projectionId,
        status: 'excluded',
        message: 'A manual rejection or revocation remains authoritative.',
      });
      return;
    }

    try {
      const receipt = detail.item.projection;
      const decision = receipt.status === 'failed' ? 'retry' : 'approve';
      const review = writer.reviewCanonicalNewsProjection(projectionId, {
        decision,
        operatorLabel: 'Automatic Global Feed delivery',
        reason: 'Automatic Memory Review bypass is enabled.',
        deliveryMode: 'automatic_policy',
      });
      if (review.replayed) diagnostics.reviewReused += 1;
      else diagnostics.approved += 1;
      detail = review;
    } catch (error) {
      const message = cleanText(error instanceof Error ? error.message : error, 500) || 'Canonical News review failed.';
      diagnostics.failed += 1;
      diagnostics.errors.push({ articleId, stage: 'review', message });
      const latest = writer.getCanonicalNewsProjectionDetail(projectionId);
      projectedArticles.push(withCanonicalAdmission(article, admission, latest?.item.projection.status || admission.projection.status));
      outcomes.push({ articleId, projectionId, status: 'failed', message });
      return;
    }

    try {
      const promotion = writer.promoteCanonicalNewsProjection(projectionId, {
        operatorLabel: 'Automatic Global Feed delivery',
        reason: 'Promote automatically admitted news evidence into Unified Memory and Entity Catalog.',
      });
      if (promotion.replayed) diagnostics.promotionReused += 1;
      else diagnostics.promoted += 1;
      projectedArticles.push(withCanonicalAdmission(article, admission, promotion.item.projection.status));
      outcomes.push({
        articleId,
        projectionId,
        status: promotion.replayed ? 'reused' : 'promoted',
      });
    } catch (error) {
      const message = cleanText(error instanceof Error ? error.message : error, 500) || 'Canonical News promotion failed.';
      diagnostics.failed += 1;
      diagnostics.errors.push({ articleId, stage: 'promotion', message });
      const latest = writer.getCanonicalNewsProjectionDetail(projectionId);
      projectedArticles.push(withCanonicalAdmission(article, admission, latest?.item.projection.status || detail.item.projection.status));
      outcomes.push({ articleId, projectionId, status: 'failed', message });
    }
  });

  return { articles: projectedArticles, outcomes, diagnostics };
}

import { lastForegroundActivityAt, yieldToForeground } from '../../../../server/foregroundPriority';
/** Articles per commit. Each article touches about eighty database pages, some of them the same ones, and each commit writes
 * its pages to the log again: 206 log pages per article one at a time, 131 by fours, 91 by twenties (a 9 GB store, 1 Dec
 * 2026). One at a time while the app is used, a few when no view has asked for anything, more when nobody is there. */
const GROUPS = [{ afterMs: 10 * 60_000, articles: 12 }, { afterMs: 20_000, articles: 4 }];
const groupSize = (quietMs: number) => GROUPS.find(group => quietMs >= group.afterMs)?.articles ?? 1;
const ASKED_WAIT_MS = 2_000, SLICE_MS = 40;
const COUNTED_PROJECTION_FIELDS = ['admissionCreated', 'admissionReused', 'approved', 'reviewReused', 'promoted', 'promotionReused', 'excluded', 'failed'] as const;

/** The same automatic projection, one article per turn of the server's event loop. A batch of up to 60 articles
 * ran as one synchronous block (found natively on 23 Nov: 39.6 s, while news, Memory and quote reads waited behind
 * it and a feature failed to load). Results, order and limits are those of `automaticallyProjectUnifiedNewsArticles`;
 * other requests are served between articles. */
export async function automaticallyProjectUnifiedNewsArticlesInSlices(
  articles: UnifiedNewsArticle[],
  options: { topic: string; limit?: number; protect?: boolean; writer?: CanonicalNewsAutomaticProjectionWriter; /** The background collector: several articles per commit while nobody uses the app. */ together?: boolean;
    /** A page asked for this save and shows it: views still go first, for at most `ASKED_WAIT_MS` in all. */ asked?: boolean;
    /** How long this thread worked on the articles, without the waiting between them. */ onWorked?: (ms: number) => void },
): Promise<ReturnType<typeof automaticallyProjectUnifiedNewsArticles>> {
  const boundedLimit = Math.max(0, Math.min(Math.floor(options.limit ?? 60), 60));
  const merged: ReturnType<typeof automaticallyProjectUnifiedNewsArticles> = {
    articles: [],
    outcomes: [],
    diagnostics: {
      attempted: Math.min(articles.length, boundedLimit), admissionCreated: 0, admissionReused: 0, approved: 0, reviewReused: 0,
      promoted: 0, promotionReused: 0, excluded: 0, failed: 0, skipped: Math.max(0, articles.length - boundedLimit), errors: [],
    },
  };
  let waited = 0, workedMs = 0, sliceMs = 0;
  for (let index = 0, size = 1; index < articles.length; index += size) {
    // Between articles, views are answered first (24 Nov 2026: one article's projection can take most of a second). A save
    // that a page shows waited for a quiet moment before every article, and each picture that arrived began that wait
    // again: 40 small articles took 6 s with almost no work (23 Dec 2026). It goes on after a short slice of work.
    if (index > 0 && (!options.asked || sliceMs >= SLICE_MS)) {
      const from = performance.now();
      if (options.asked && waited >= ASKED_WAIT_MS) await new Promise<void>((resolve) => setImmediate(resolve));
      else await yieldToForeground(options.asked ? { maxWaitMs: 400 } : {});
      waited += performance.now() - from; sliceMs = 0;
    }
    const began = performance.now();
    size = options.together ? groupSize(Date.now() - lastForegroundActivityAt()) : 1;
    const from = index, group = articles.slice(from, from + size);
    const one = () => automaticallyProjectUnifiedNewsArticles(group, { ...options, limit: Math.max(0, Math.min(group.length, boundedLimit - from)) });
    const part = (options.writer || getIntelRuntimeStore()).inOneCommit?.(one) ?? one();
    merged.articles.push(...part.articles);
    merged.outcomes.push(...part.outcomes);
    for (const field of COUNTED_PROJECTION_FIELDS) merged.diagnostics[field] += part.diagnostics[field];
    merged.diagnostics.errors.push(...part.diagnostics.errors);
    sliceMs += performance.now() - began; workedMs += performance.now() - began;
  }
  options.onWorked?.(Math.round(workedMs));
  return merged;
}
