import type Database from 'better-sqlite3';
import { normalizeCanonicalNewsUrl } from '../../../features/global-feed/runtime/canonical-news/canonicalNewsIdentity';
import { resolveWorldMemoryReadPolicy } from '../../../features/unified-memory/runtime/worldMemoryReadPolicy';
import { normalizeName } from '../../../shared/questionCoverage';
import type { RelatedSubjectKind, SharedSubject } from '../../../shared/sharedSubjects';
import type { WorldMemoryObject } from '../../../types/worldMemory';
import { ARTICLE_LINK_TYPES, articleLinkKind } from './articleLinks';
import { appendWorldMemoryObjectReadPolicy, appendWorldMemoryRelationReadPolicy } from './worldMemoryReadPolicySql';

/** Which other records are about the same thing as an article: they are linked to the same event, person, organization,
 * place or topic (22 Dec 2026: a search by the title's words put the article itself first, and a software release under a
 * story it had nothing to do with). Only stored links count, with the read policy of the other article links; nothing is
 * inferred from a name. Every step is one seek of a kept index, with a limit. */
export interface RelatedRecordsQuery { articleId?: string; url?: string; recordId?: string; /** Titles of the article on screen. */ titles?: string[]; limit: number }
export interface RelatedRecordHit { id: string; score: number; shared: SharedSubject[] }

const LIMITS = { subjects: 14, perLink: 30, common: 500, candidates: 60 };
/** The links of the later subjects are read only while there is time. A read that finds its pages in memory takes a few
 * milliseconds; after the computer rested, each page comes from the disk, and one answer took 27 s beside a reader that had
 * just opened (24 Dec 2026). The subjects that say the most come first, so a short answer is still the best part of it. */
const READ_MS = 1_200;
/** An event or a person says more about what a report is about than a country or a broad topic. */
const WEIGHT: Record<RelatedSubjectKind, number> = { event: 4, person: 3, organization: 2.5, place: 1.5, topic: 1 };
const KINDS = Object.keys(WEIGHT) as RelatedSubjectKind[];
/** One report under two headlines: equal words, or one is the other with the publisher's name after it. */
export function sameTitle(left: string, right: string) {
  const [short, long] = [normalizeName(left), normalizeName(right)].sort((a, b) => a.length - b.length);
  return Boolean(short) && (short === long || (short.split(' ').length >= 5 && long.startsWith(short + ' ')));
}

export function readRelatedRecords(db: Database.Database, query: RelatedRecordsQuery, clock: () => number = () => performance.now()): RelatedRecordHit[] {
  const until = clock() + READ_MS;
  const base = baseRecord(db, query);
  if (!base) return [];
  const policy = resolveWorldMemoryReadPolicy('investigative');
  const clauses = ['link.source_object_id = ?', `link.relation_type IN (${ARTICLE_LINK_TYPES.map(() => '?').join(',')})`, '+link.deleted_at IS NULL', 'target.deleted_at IS NULL', "target.kind IN ('entity','event','location','place')"];
  const params: unknown[] = [base.id, ...ARTICLE_LINK_TYPES];
  appendWorldMemoryObjectReadPolicy(clauses, params, 'target', policy);
  appendWorldMemoryRelationReadPolicy(clauses, params, 'link', policy);
  const linked = db.prepare(`SELECT DISTINCT target.id, target.display_label AS label, target.kind, COALESCE(target.subtype,'') AS subtype
    FROM intel_world_memory_relations link INDEXED BY idx_world_memory_relations_source CROSS JOIN intel_world_memory_objects target ON target.id = link.target_object_id
    WHERE ${clauses.join(' AND ')} LIMIT 80`).all(...params) as Array<{ id: string; label: string; kind: string; subtype: string }>;
  const subjects = linked.map(row => ({ id: row.id, label: row.label.trim(), kind: articleLinkKind(row.kind, row.subtype) as RelatedSubjectKind }))
    .filter(subject => subject.label && KINDS.includes(subject.kind)).sort((a, b) => WEIGHT[b.kind] - WEIGHT[a.kind]).slice(0, LIMITS.subjects);

  const relation: string[] = ['link.target_object_id = ?', 'link.relation_type = ?', '+link.deleted_at IS NULL'], relationParams: unknown[] = [];
  appendWorldMemoryRelationReadPolicy(relation, relationParams, 'link', policy);
  const others = db.prepare(`SELECT link.source_object_id AS id FROM intel_world_memory_relations link INDEXED BY idx_world_memory_relations_target
    WHERE ${relation.join(' AND ')} ORDER BY link.updated_at DESC LIMIT ${LIMITS.perLink}`);
  const uses = db.prepare(`SELECT COUNT(*) AS n FROM (SELECT 1 FROM intel_world_memory_relations INDEXED BY idx_world_memory_relations_target WHERE target_object_id = ? LIMIT ${LIMITS.common})`);
  const own = new Set([base.id, ...linked.map(row => row.id)]), found = new Map<string, { score: number; strong: boolean; shared: Array<(typeof subjects)[number] & { count: number }> }>();
  // Half of all reports are linked to a large country or a broad topic: that alone relates nothing. Those come last, and
  // are read only when the others gave too little: each is up to 150 links from places all over the file (24 Dec 2026).
  const counted = subjects.map(subject => { const count = (uses.get(subject.id) as { n: number }).n; return { subject, count, strong: count < LIMITS.common || !['place', 'topic'].includes(subject.kind) }; }).sort((a, b) => Number(b.strong) - Number(a.strong));
  for (const { subject, count, strong } of counted) {
    if (!strong && found.size >= LIMITS.candidates) break;
    if (found.size && clock() > until) break;
    const ids = new Set<string>();
    for (const type of ARTICLE_LINK_TYPES) for (const row of others.all(subject.id, type, ...relationParams) as Array<{ id: string }>) if (!own.has(row.id)) ids.add(row.id);
    const weight = WEIGHT[subject.kind] / Math.log10(10 + count);
    for (const id of ids) {
      const entry = found.get(id) || { score: 0, strong: false, shared: [] };
      entry.score += weight; entry.strong ||= strong || entry.shared.length > 0; entry.shared.push({ ...subject, count }); found.set(id, entry);
    }
  }
  const ranked = [...found].filter(([, entry]) => entry.strong).sort((a, b) => b[1].score - a[1].score).slice(0, LIMITS.candidates);
  if (!ranked.length) return [];
  const readable: string[] = ['object.id IN (SELECT value FROM json_each(?))', 'object.deleted_at IS NULL', "object.kind IN ('evidence','source','event','task')"], readParams: unknown[] = [JSON.stringify(ranked.map(([id]) => id))];
  appendWorldMemoryObjectReadPolicy(readable, readParams, 'object', policy);
  const labels = new Map((db.prepare(`SELECT object.id, object.display_label AS label FROM intel_world_memory_objects object WHERE ${readable.join(' AND ')}`).all(...readParams) as Array<{ id: string; label: string }>).map(row => [row.id, row.label]));
  // The reason names the rarest shared subject first: it says the most.
  const seen = [base.label, ...(query.titles || [])], hits: RelatedRecordHit[] = [];
  for (const [id, entry] of ranked) {
    const label = labels.get(id);
    if (!label?.trim() || seen.some(title => sameTitle(title, label))) continue;
    seen.push(label);
    hits.push({ id, score: entry.score, shared: KINDS.flatMap(kind => { const names = [...new Set(entry.shared.filter(subject => subject.kind === kind).sort((a, b) => a.count - b.count).map(subject => subject.label))]; return names.length ? [{ kind, names }] : []; }) });
    if (hits.length >= query.limit) break;
  }
  return hits;
}

function baseRecord(db: Database.Database, query: RelatedRecordsQuery) {
  const live = `kind = 'evidence' AND deleted_at IS NULL`, byKey = db.prepare(`SELECT id, display_label AS label FROM intel_world_memory_objects WHERE canonical_key = 'upstream:evidence:canonical-news-article:' || lower(?) AND ${live}`);
  const read = (articleId?: string) => articleId ? byKey.get(articleId) as { id: string; label: string } | undefined : undefined;
  const url = normalizeCanonicalNewsUrl(query.url);
  return read(query.articleId)
    || (query.recordId ? db.prepare('SELECT id, display_label AS label FROM intel_world_memory_objects WHERE id = ? AND deleted_at IS NULL').get(query.recordId) as { id: string; label: string } | undefined : undefined)
    || (url ? read((db.prepare('SELECT id FROM intel_news_articles WHERE normalized_url = ?').get(url) as { id: string } | undefined)?.id) : undefined);
}

/** The hits with their records, in order. */
export const relatedRecordObjects = (hits: RelatedRecordHit[], objects: WorldMemoryObject[]) => {
  const byId = new Map(objects.map(object => [object.id, object]));
  return hits.flatMap(({ id, ...hit }) => byId.has(id) ? [{ ...hit, lanes: [] as never[], object: byId.get(id)! }] : []);
};
