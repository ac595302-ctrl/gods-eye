import { z } from 'zod';

// One snapshot holds at most 24 operator marks and 12 additional headlines.
// Look up the article and edition together. Neither a URL nor a newer edition
// is a substitute for the edition the person checked.
const identity = z.string().min(1).max(256).refine(value => value === value.trim());
const reference = z.object({ articleId: identity, revisionId: identity }).strict();
export const mapArticleRecords = z.array(reference).max(36);
export type MapArticleRecord = z.infer<typeof reference>;
export const mapArticleResult = z.object({ items: z.array(reference.extend({
  title: z.string().trim().min(1).max(1000), url: z.string().max(4000),
  publisher: z.string().max(500), publishedAt: z.string().max(100).nullable(),
}).strict()).max(36) }).strict();
export type MapArticle = z.infer<typeof mapArticleResult>['items'][number];
export const MAP_ARTICLE_CHANGED = 'An article changed or is no longer available. Make a new report in World Map to keep the earlier check without quoting that article.';
export const MAP_ARTICLE_ROUTE = '/api/report-studio/map-articles';
export const articleKey = ({ articleId, revisionId }: MapArticleRecord) => JSON.stringify([articleId, revisionId]);
