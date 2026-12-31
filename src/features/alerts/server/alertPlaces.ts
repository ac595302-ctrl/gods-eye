import type { ArticlePlaceService } from '../../world-map/server/articlePlaceRoutes';
import { isCurrentArticlePlace } from '../../world-map/runtime/geographic-data/articlePlace';
import { boundArticlePlaceItem } from '../../world-map/runtime/geographic-data/articlePlaceRequest';
import { canPlaceAlertArticle, type AlertArticle } from './alertRules';
import type Database from 'better-sqlite3';
import { resolveCanonicalFeedReferences } from '../../../platform/memory/server/canonicalFeedReferences';
import { coldJson } from '../../../platform/memory/server/storage/coldJson';
import { publicSituationUrl } from '../../world-map/contracts/situationFilter';
import { newsOrigin } from '../../../shared/newsOrigin';

export type AlertSourceRead = (batch: readonly AlertArticle[]) => AlertArticle[];

/** Admission signals are sent inside a transaction. Resolve by ID only after it returns.
 * Even the map's fallback input must come from the current, publicly readable edition.
 * Use the same policy query as Coverage Lens. The extra point read checks origin flags
 * that are intentionally excluded from a public Feed card. */
export function committedAlertArticles(db: Database.Database, batch: readonly AlertArticle[]): AlertArticle[] {
  // Text-only rules may still apply to a real Feed item without a public URL.
  const candidates = batch.filter(item => !item.privateSourceType && !item.modelGenerated);
  if (!candidates.length) return [];
  return db.transaction(() => {
    const references = resolveCanonicalFeedReferences(db, candidates.map(article => ({ id: article.articleId, url: '' })));
    const read = db.prepare(`SELECT r.metadata_json, r.published_at,
      (SELECT provider FROM intel_news_observations WHERE revision_id=r.id ORDER BY observed_at LIMIT 1) provider
      FROM intel_news_article_revisions r WHERE r.id=? AND r.article_id=?`);
    return candidates.flatMap((candidate, index) => {
      const current = references[index];
      if (current?.status !== 'available' || current.articleId !== candidate.articleId || current.revisionId !== candidate.revisionId
        || (current.url && !publicSituationUrl(current.url)) || !current.title.trim()) return [];
      const row = read.get(current.revisionId, current.articleId) as { metadata_json: string | Buffer; published_at: string | null; provider?: string } | undefined;
      if (!row?.provider) return [];
      const metadata = JSON.parse(coldJson(db).text(row.metadata_json) || '{}');
      const flags = newsOrigin(row, metadata, metadata?.article, current.presentation);
      if (flags.privateSourceType || flags.modelGenerated || flags.synthetic) return [];
      return [{ articleId: current.articleId, revisionId: current.revisionId, title: current.title, publisher: current.publisher,
        publishedAt: row.published_at, summary: current.topicSnippet.slice(0, 2000), url: current.url, topic: candidate.topic }];
    });
  })();
}

/** A refusal, rollback or superseded edition never goes to the resolver. Check again after
 * every wait, including the final wait before evaluation. A definite no-place needs no retry.
 * Hold failed lookups for a bounded retry while preserving text-only evaluation once per row. */
export async function checkedAlertArticles(batch: AlertArticle[], deps: {
  read: AlertSourceRead; places: ArticlePlaceService['places'];
}, signal?: AbortSignal): Promise<{ articles: AlertArticle[]; missed: number }> {
  const settled = new Map<string, AlertArticle>();
  const excluded = new Set<string>();
  const key = (item: AlertArticle) => item.articleId + '/' + item.revisionId;
  for (let attempt = 0; attempt < 3; attempt++) {
    signal?.throwIfAborted();
    const missing = batch.filter(item => !settled.has(key(item)) && !excluded.has(key(item)));
    if (!missing.length) break;
    // Isolate a failing row from its siblings on retry. Resource use stays bounded to
    // four live records or 32 for an explicit preview, with no concurrent retry fanout.
    const size = attempt === 0 ? missing.length : batch.length <= 4 ? 1 : 4;
    for (let at = 0; at < missing.length; at += size) {
      try {
        const part = missing.slice(at, at + size);
        const current = deps.read(part);
        const eligible = new Set(current.map(key));
        for (const item of part) if (!eligible.has(key(item))) excluded.add(key(item));
        const unavailable = new Set<string>();
        const answers = await placeAlertArticles(current, deps.places, signal, id => unavailable.add(id));
        for (const item of answers) if (!unavailable.has(item.revisionId)) settled.set(key(item), item);
      } catch { signal?.throwIfAborted(); }
    }
    if (attempt < 2 && settled.size + excluded.size < batch.length) await new Promise<void>(resolve => setImmediate(resolve));
  }
  signal?.throwIfAborted();
  const live = deps.read(batch.filter(item => !excluded.has(key(item))));
  let missed = 0;
  const articles = live.map(article => {
    const checked = settled.get(key(article));
    if (!checked) missed++;
    return checked?.place ? { ...article, place: checked.place } : article;
  });
  return { articles, missed };
}

/** Use World Map's retained place or its local, deterministic reading of this revision's reporting.
 * A guessed place, the publisher's address or a prior edition is never an alert trigger. */
export async function placeAlertArticles(batch: AlertArticle[], resolve: ArticlePlaceService['places'], signal?: AbortSignal, missing?: (revision: string) => void) {
  const requests = batch.filter(article => !article.place && canPlaceAlertArticle(article)).map(article =>
    boundArticlePlaceItem({ key: article.revisionId, revisionId: article.revisionId, title: article.title,
      summary: article.summary, source: article.publisher }));
  if (!requests.length) return batch;
  const answers = await resolve(requests, signal);
  signal?.throwIfAborted();
  return batch.map(article => {
    if (article.place || !canPlaceAlertArticle(article)) return article;
    const result = answers[article.revisionId];
    if (!isCurrentArticlePlace(result) || !result.inputDigest) { missing?.(article.revisionId); return article; }
    if (result.status !== 'resolved') return article;
    const place = result.place;
    if (!place || place.method !== 'deterministic' || place.label.length > 300
      || !['coordinates', 'city', 'region'].includes(place.precision)) return article;
    const { lat, lng, label, precision, placePath } = place;
    return { ...article, place: { articleId: article.articleId, revisionId: article.revisionId, lat, lng, label, precision,
      ...(placePath && { placePath: placePath.map(step => ({ ...step })) }) } };
  });
}
