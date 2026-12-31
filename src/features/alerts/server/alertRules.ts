import { z } from 'zod';
import { normalizeCanonicalNewsPublisher } from '../../global-feed/runtime/canonical-news/canonicalNewsIdentity';
import { ALERT_AGENTS, ALERT_SOURCE_SCOPES, WEBHOOK_FORMATS, type AlertPlace, type AlertRuleInput, type AlertSocialPost, type AlertSourceScope } from '../shared/alertTypes';
import { inWatchArea, validWatchPlaces, watchPlaceFields } from '../../world-map/contracts/situationPlace';
import { matchesSituationWords, publicSituationUrl, situationAreaSchema } from '../../world-map/contracts/situationFilter';
import { canonicalParentPinSchema } from '../../../shared/canonicalParentPins';

/** Alert rules and delivery settings, validated (7 Dec 2026; rules began as the Feed's keyword alerts, 4 Dec). A rule
 * matches by plain text: whole words in a new article's title or summary, case and accents ignored; topics and
 * publishers narrow it. Matching decides only whether an article is a candidate; alertRanking.ts decides how important. */

const term = (max: number) => z.string().trim().min(2).max(max);
const channelRef = z.object({ channelId: z.string().trim().min(1).max(60), minTier: z.enum(['interrupt', 'digest']) }).strict();
export const alertSituationSchema = z.object({
  viewId: z.string().uuid(), revision: z.number().int().nonnegative().max(8_640_000_000_000_000),
  area: situationAreaSchema,
  ...watchPlaceFields,
  words: z.array(z.string().trim().min(1).max(40).regex(/[\p{L}\p{N}]/u)).max(12),
  parent: canonicalParentPinSchema.optional(),
}).strict().refine(validWatchPlaces).refine(scope => !scope.parent || (/^wmobj_[a-f0-9]{24}$/.test(scope.parent.objectId)
  && scope.parent.sources.length === 1 && scope.parent.sources[0].sourceId === 'wm_app_data_world-map-views_' + scope.viewId),
  'The situation parent must name this exact saved view.');
export const alertRuleInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  keywords: z.array(term(80)).max(12),
  topics: z.array(term(40)).max(12),
  publishers: z.array(term(120)).max(20),
  sourceScope: z.enum(ALERT_SOURCE_SCOPES).optional(),
  match: z.enum(['any', 'all']),
  agent: z.enum(ALERT_AGENTS),
  instructions: z.string().trim().max(2000),
  enabled: z.boolean(),
  notifyAt: z.enum(['interrupt', 'digest', 'off']).default('interrupt'),
  sendTo: z.array(channelRef).max(8).default([]),
  situation: alertSituationSchema.optional(),
  expectedUpdatedAt: z.string().datetime().optional(),
}).strict().refine(rule => !!rule.situation || rule.keywords.length > 0 || rule.topics.length > 0, { message: 'An alert needs at least one keyword or topic.' })
  .refine(rule => !rule.situation || (!rule.keywords.length && !rule.topics.length && !rule.publishers.length
    && !rule.sendTo.length && !rule.instructions && rule.match === 'any' && (!rule.sourceScope || rule.sourceScope === 'news')), { message: 'A situation rule uses only its saved words and area. It cannot send to channels.' });

export const developingSettingsSchema = z.object({
  enabled: z.boolean(),
  topics: z.array(term(40)).max(12),
  publishers: z.array(term(120)).max(20).optional(),
  minPublishers: z.number().int().min(3).max(12),
  windowMinutes: z.number().int().min(30).max(360),
  /** Also open an alert when only one side has carried a story (off unless the operator turns it on). */
  oneSided: z.boolean().default(false),
  notifyAt: z.enum(['interrupt', 'digest', 'off']),
  sendTo: z.array(channelRef).max(8),
}).strict();
export const storyRuleSchema = developingSettingsSchema.extend({ id: z.string().trim().min(1).max(60) });
export const judgeSettingsSchema = z.object({
  enabled: z.boolean(), engine: z.enum(['codex', 'opencode']), model: z.string().trim().max(200), effort: z.string().trim().max(40),
  callsPerDay: z.number().int().min(1).max(40),
}).strict().refine(value => !value.enabled || value.model.length > 0, { message: 'Choose a model first.' });
export const firstReportSettingsSchema = z.object({ enabled: z.boolean(), minVoices: z.number().int().min(2).max(6), notifyAt: z.enum(['interrupt', 'digest', 'off']) }).strict();
export const breakingReportsSchema = z.object({ enabled: z.boolean(), sourceScope: z.enum(ALERT_SOURCE_SCOPES), publishers: z.array(term(120)).max(20), notifyAt: z.enum(['interrupt', 'digest', 'off']) }).strict();
export const settingsInputSchema = z.object({ systemNotifications: z.boolean(), judge: judgeSettingsSchema.optional(), firstReports: firstReportSettingsSchema.optional(), breakingReports: breakingReportsSchema.optional() }).strict();

const label = z.string().trim().min(1).max(60);
const email = z.string().trim().max(200).regex(/^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/, 'Write a whole email address.');
export const channelInputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('webhook'), label, format: z.enum(WEBHOOK_FORMATS), url: z.string().trim().url().max(2000), chatId: z.string().trim().max(64).optional() }).strict(),
  z.object({ kind: z.literal('email'), label, to: z.array(email).min(1).max(5) }).strict(),
  z.object({ kind: z.literal('agent'), label, engine: z.enum(ALERT_AGENTS) }).strict(),
]);
export type ChannelInput = z.infer<typeof channelInputSchema>;

/** One newly retained News revision, as admission knows it. */
export type AlertArticle = {
  articleId: string; revisionId: string; title: string; summary: string; publisher: string; publishedAt: string | null; url: string; topic: string | null;
  /** Set only by the local article-place service on the exact canonical News revision. */
  place?: AlertPlace;
  privateSourceType?: string; modelGenerated?: boolean;
  socialPost?: AlertSocialPost;
};

type Candidate = Pick<AlertArticle, 'title' | 'summary' | 'publisher' | 'topic'> & Partial<AlertArticle>;
export function canPlaceAlertArticle(article: Candidate): article is AlertArticle {
  return !article.socialPost && !article.privateSourceType && !article.modelGenerated && !!article.title.trim()
    && typeof article.articleId === 'string' && /^news_article_[\w.-]{1,100}$/.test(article.articleId)
    && typeof article.revisionId === 'string' && /^news_revision_[\w.-]{1,100}$/.test(article.revisionId)
    && !!publicSituationUrl(article.url);
}

const fold = (value: string) => value.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const termPattern = (value: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(fold(value)).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'u');

export function matchesAlertSource(scope: AlertSourceScope | undefined, publishers: readonly string[], article: Candidate): boolean {
  const post = article.socialPost;
  if (scope === 'news' && post || scope === 'social' && !post) return false;
  if (!publishers.length) return true;
  if (!post) {
    const publisher = normalizeCanonicalNewsPublisher(fold(article.publisher));
    return publishers.some(item => !/^@|^(?:x|bluesky):/i.test(item) && normalizeCanonicalNewsPublisher(fold(item)) === publisher);
  }
  return publishers.some(item => {
    const match = /^(x|bluesky):\s*(.+)$/i.exec(item);
    if (match && match[1].toLowerCase() !== post.platform) return false;
    const wanted = fold(match?.[2] || item).trim();
    const handle = fold(post.handle);
    if (wanted.startsWith('@')) return wanted.slice(1) === handle;
    return wanted === handle || normalizeCanonicalNewsPublisher(wanted) === normalizeCanonicalNewsPublisher(fold(post.name));
  });
}

/** Which of the rule's terms an article satisfies, or null when the rule does not match. Keywords use whole words in the
 * title or summary (case and accents ignored); "all" needs every keyword. Topics and publishers, when given, must also
 * hold. Publishers compare by the canonical publisher key, so "BBC News", "bbc" and "BBC" are one publisher. */
export function matchAlertRule(rule: Pick<AlertRuleInput, 'keywords' | 'topics' | 'publishers' | 'match' | 'situation' | 'sourceScope'>, article: Candidate): string[] | null {
  if (rule.situation) {
    const { place } = article, { words } = rule.situation;
    if (!place || !canPlaceAlertArticle(article) || place.articleId !== article.articleId || place.revisionId !== article.revisionId
      || !place.label?.trim() || place.label.length > 300 || !['coordinates', 'city', 'region'].includes(place.precision)
      || !inWatchArea(place, rule.situation)) return null;
    const matched = words.filter(word => [article.title, article.summary, place.label].some(field => matchesSituationWords(field, [word])));
    return !words.length || matched.length ? matched : null;
  }
  if (!matchesAlertSource(rule.sourceScope, rule.publishers, article)) return null;
  const text = fold(`${article.title}\n${article.summary}`);
  const found = rule.keywords.filter(keyword => termPattern(keyword).test(text));
  if (rule.keywords.length && (rule.match === 'all' ? found.length !== rule.keywords.length : found.length === 0)) return null;
  const topic = String(article.topic || '').toUpperCase();
  const topicHit = rule.topics.find(item => item.toUpperCase() === topic);
  if (rule.topics.length && !topicHit) return null;
  return [...found, ...(topicHit ? [topicHit] : [])];
}
