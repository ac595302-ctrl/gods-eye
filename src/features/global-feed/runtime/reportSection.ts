import type {Article} from '../../../store/useNewsStore';
import {ARTICLE_TOPIC_REGISTRY, isCurrentArticleTopicResult} from './canonical-news/canonicalArticleTopics';

/**
 * Which reports and stories belong under "World", in Live Feed, Live Wire, For You and Coverage Lens. Publishers' general
 * feeds are entered there as a whole, so a match report or a games outage carried the label "World" too and stood among
 * the day's world news (22 Dec 2026). The app's own subjects of each report decide instead. A story leaves only when more
 * of its reports are about another section than about the world; a report whose subject is not known decides nothing.
 * It stays in its own section and under All.
 */
const parents = new Map(ARTICLE_TOPIC_REGISTRY.map(topic => [topic.id, topic.parentIds])), facets = new Map(ARTICLE_TOPIC_REGISTRY.map(topic => [topic.id, topic.facet]));
const OTHER_SECTIONS = new Set(['sports', 'technology', 'business', 'finance', 'clothing-care', 'pet-food']);
/** Trade between countries and a country's economy are world news although they are filed under finance. */
const WORLD_ANYWAY = new Set(['international-trade', 'economy', 'critical-infrastructure']);
function another(id: string): boolean {
  for (let at: string | undefined = id, steps = 0; at && steps < 6; at = parents.get(at)?.[0], steps++) {
    if (WORLD_ANYWAY.has(at)) return false;
    if (OTHER_SECTIONS.has(at)) return true;
  }
  return false;
}
/** The publisher's own section, from the first two parts of the address: read only when the app knows no subject. */
const FILED_ELSEWHERE = new Set(['sport', 'sports', 'football', 'soccer', 'basketball', 'nba', 'nfl', 'entertainment', 'music', 'movies', 'games', 'gaming', 'celebrity', 'celebrities', 'lifestyle', 'fashion', 'recipes']);
export function reportSection(article: Article): 'world' | 'other' | undefined {
  const topics = article.articleTopics;
  // A country alone says where, not what: a match in Spain is still a match.
  const subjects = isCurrentArticleTopicResult(topics) ? topics.assignments.filter(item => item.evidenceIds.length > 0 && !['place', 'company'].includes(facets.get(item.id) || 'place')).map(item => item.id) : [];
  if (subjects.length) return subjects.every(another) ? 'other' : 'world';
  try { return new URL(article.link || article.url || '').pathname.toLowerCase().split('/').slice(1, 3).some(part => FILED_ELSEWHERE.has(part)) ? 'other' : undefined; } catch { return undefined; }
}
export function inSection(section: string, records: Article[]): boolean {
  if (section.trim().toUpperCase() !== 'WORLD') return true;
  let world = 0, other = 0;
  for (const article of records) { const kind = reportSection(article); if (kind === 'world') world++; else if (kind === 'other') other++; }
  return other <= world;
}
