import type Database from 'better-sqlite3';
import { normalizeCanonicalNewsUrl } from '../../../features/global-feed/runtime/canonical-news/canonicalNewsIdentity';
import { resolveWorldMemoryReadPolicy } from '../../../features/unified-memory/runtime/worldMemoryReadPolicy';
import { appendWorldMemoryObjectReadPolicy, appendWorldMemoryRelationReadPolicy } from './worldMemoryReadPolicySql';

/** What several stories are all linked to in Unified Memory: the topics, places, people, organisations and events
 * their article records name. A story names its retained article by ID or by its own web address (the map often shows a
 * story before its admission answers with an ID). Read-only over the canonical records (story → article → its one
 * article record → that record's relations). Nothing is inferred: a link is one a source's record holds, with its
 * review state, and a thing is returned only when at least two of the given stories link to it. Publishers are left out
 * (two stories from one outlet are not related by that). */

export const ARTICLE_LINK_LIMITS = { stories: 600, idsPerStory: 6, shared: 80, storiesPerLink: 40 };
export type StoryRef = { key: string; articleIds?: readonly string[]; url?: string };
export type ArticleLinkKind = 'topic' | 'place' | 'person' | 'organization' | 'event' | 'other';
export type SharedArticleLink = { id: string; label: string; kind: ArticleLinkKind; reviewStatus: string; relations: string[]; stories: string[]; total: number };
/** `retained`: the stories whose article is in Unified Memory at all, with or without a shared link. */
export type SharedArticleLinks = { shared: SharedArticleLink[]; asked: number; retained: number; truncated: boolean };

export const ARTICLE_LINK_TYPES = ['tagged_with', 'mentions', 'reports_on', 'located_in', 'involves'];
export const articleLinkKind = (kind: string, subtype: string): ArticleLinkKind => kind === 'event' ? 'event' : kind === 'location' || kind === 'place' ? 'place'
  : subtype === 'topic' || subtype === 'hashtag' ? 'topic' : subtype === 'person' ? 'person' : subtype === 'organization' || subtype === 'company' ? 'organization' : 'other';

export function readSharedArticleLinks(db: Database.Database, stories: readonly StoryRef[]): SharedArticleLinks {
  const unique = [...new Map(stories.map(story => [story.key, story])).values()], asked = unique.slice(0, ARTICLE_LINK_LIMITS.stories), cut = unique.length > asked.length;
  if (asked.length < 2) return { shared: [], asked: asked.length, retained: 0, truncated: cut };
  const refs = asked.flatMap(story => [...(story.articleIds || []).slice(0, ARTICLE_LINK_LIMITS.idsPerStory).map(id => ({ key: story.key, id, url: null as string | null })), ...(normalizeCanonicalNewsUrl(story.url) ? [{ key: story.key, id: null as string | null, url: normalizeCanonicalNewsUrl(story.url) }] : [])]);
  const policy = resolveWorldMemoryReadPolicy('investigative');
  const clauses = ['target.deleted_at IS NULL', "target.sensitivity IN ('public','internal')", "target.kind IN ('entity','event','location','place')", 'link.deleted_at IS NULL', `link.relation_type IN (${ARTICLE_LINK_TYPES.map(() => '?').join(',')})`];
  const params: unknown[] = [...ARTICLE_LINK_TYPES];
  appendWorldMemoryObjectReadPolicy(clauses, params, 'target', policy);
  appendWorldMemoryRelationReadPolicy(clauses, params, 'link', policy);
  // A story's article is found by its ID or its web address, its one record by its canonical key (unique indexes), then
  // the record's own relations are read: the join stays rooted in the asked stories (CROSS JOIN keeps that order), so a
  // cold planner never starts from live relations.
  const article = `WITH asked AS MATERIALIZED (SELECT json_extract(value,'$.key') AS story, json_extract(value,'$.id') AS id, json_extract(value,'$.url') AS url FROM json_each(?)),
    found AS MATERIALIZED (SELECT story, article.id AS article_id FROM asked CROSS JOIN intel_news_articles article ON article.id = asked.id WHERE asked.id IS NOT NULL
      UNION SELECT story, article.id FROM asked CROSS JOIN intel_news_articles article ON article.normalized_url = asked.url WHERE asked.url IS NOT NULL),
    record AS MATERIALIZED (SELECT DISTINCT found.story, object.id AS object_id FROM found
      CROSS JOIN intel_world_memory_objects object ON object.canonical_key = 'upstream:evidence:canonical-news-article:' || lower(found.article_id)
        AND object.kind = 'evidence' AND object.deleted_at IS NULL AND object.sensitivity IN ('public','internal'))`;
  const rows = db.prepare(`${article}
    SELECT DISTINCT record.story, target.id, target.display_label AS label, target.kind, COALESCE(target.subtype,'') AS subtype, target.review_status AS reviewStatus, link.relation_type AS relation
    FROM record CROSS JOIN intel_world_memory_relations link ON link.source_object_id = record.object_id
    CROSS JOIN intel_world_memory_objects target ON target.id = link.target_object_id
    WHERE ${clauses.join(' AND ')}`).all(JSON.stringify(refs), ...params) as Array<{ story: string; id: string; label: string; kind: string; subtype: string; reviewStatus: string; relation: string }>;
  const retained = (db.prepare(`${article} SELECT COUNT(DISTINCT story) AS n FROM record`).get(JSON.stringify(refs)) as { n: number }).n;
  const byTarget = new Map<string, SharedArticleLink & { seen: Set<string>; via: Set<string> }>();
  for (const row of rows) {
    let entry = byTarget.get(row.id);
    if (!entry) byTarget.set(row.id, entry = { id: row.id, label: row.label, kind: articleLinkKind(row.kind, row.subtype), reviewStatus: row.reviewStatus, relations: [], stories: [], total: 0, seen: new Set(), via: new Set() });
    entry.seen.add(row.story); entry.via.add(row.relation);
  }
  // People, organisations and events say more about how stories connect than a broad topic, so they come first.
  const order: Record<ArticleLinkKind, number> = { event: 0, person: 1, organization: 2, place: 3, topic: 4, other: 5 };
  const all = [...byTarget.values()].filter(entry => entry.seen.size > 1)
    .sort((a, b) => Math.min(2, order[a.kind]) - Math.min(2, order[b.kind]) || b.seen.size - a.seen.size || a.label.localeCompare(b.label));
  const shared = all.slice(0, ARTICLE_LINK_LIMITS.shared).map(({ seen, via, ...entry }) => ({ ...entry, relations: [...via].sort(), total: seen.size, stories: [...seen].slice(0, ARTICLE_LINK_LIMITS.storiesPerLink) }));
  return { shared, asked: asked.length, retained, truncated: all.length > shared.length || cut };
}

/** The Unified Memory record of each story kept by its web address, when Memory holds that article (one indexed lookup per
 * address, at most 500): an investigation's stories open as records on the map and in Send records, and the investigation
 * links to them (tester run, 7 Dec 2026: three collected stories gave an empty map). Addresses Memory does not hold are
 * left out. */
export function readStoryRecords(db: Database.Database, urls: readonly string[]): Map<string, string> {
  const byAddress = new Map<string, string[]>();
  for (const url of urls.slice(0, 500)) { const address = normalizeCanonicalNewsUrl(url); if (address) byAddress.set(address, [...(byAddress.get(address) || []), url]); }
  const found = new Map<string, string>();
  if (!byAddress.size) return found;
  const rows = db.prepare(`WITH asked AS MATERIALIZED (SELECT value AS url FROM json_each(?))
    SELECT asked.url AS url, object.id AS id FROM asked CROSS JOIN intel_news_articles article ON article.normalized_url = asked.url
    CROSS JOIN intel_world_memory_objects object ON object.canonical_key = 'upstream:evidence:canonical-news-article:' || lower(article.id)
      AND object.kind = 'evidence' AND object.deleted_at IS NULL`).all(JSON.stringify([...byAddress.keys()])) as Array<{ url: string; id: string }>;
  for (const row of rows) for (const url of byAddress.get(row.url) || []) if (!found.has(url)) found.set(url, row.id);
  return found;
}
