import { formatArticleTopicTag } from '../../global-feed/runtime/canonical-news/canonicalArticleTopics';
import { isAppStockNewsImageUrl } from '../../../utils/newsImageProvenance';
import type { NewsGeoPoint } from '../runtime/geographic-data/newsGeoExtraction';

export function newsMapDate(timestamp: number): Date | null {
  const date = new Date(timestamp);
  return Number.isFinite(date.getTime()) ? date : null;
}
export function newsMapIsApproximate(point: Pick<NewsGeoPoint, 'needsAIReview' | 'geoMethod' | 'geoConfidence'>): boolean {
  return Boolean(point.needsAIReview || point.geoMethod === 'ai-ready' || (point.geoConfidence ?? 0) < .65);
}

export function geoFeedImage(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim() || isAppStockNewsImageUrl(value)) return null;
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null; } catch { return null; }
}
/** Display metadata, not an inferred graph edge or automatic memory admission. */
export function newsMapHashtags(tags: readonly string[] | undefined) {
  return [...new Map((tags || []).filter(tag => typeof tag === 'string' && tag.trim() && !/https?:|[\u0000-\u001f]/i.test(tag)).map(tag => {
    const display = formatArticleTopicTag(tag);
    return [display.toLocaleLowerCase('en-US'), display] as const;
  })).values()];
}
