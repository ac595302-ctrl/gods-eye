import type Database from 'better-sqlite3';
import { librarySubtypeSql } from '../catalog/librarySubtypeSql';
import { worldMemoryObjectSourceLivenessSql } from '../worldMemoryReadPolicySql';
import { linkedSituationAlertCurrentSql } from '../linkedSituationAlertPolicy';
import type {WorldMemoryIdentityCandidate} from '../../../../types/worldMemory';

/** Review-only identity candidates over existing canonical entity records (B4, 21 Nov 2026).
 * A read-time projection, not a store: nothing is written and nothing merges without the operator.
 * Pairs come from deterministic rules only: a shared strong identifier, the same name after removing case,
 * accents, punctuation and legal suffixes, or a recorded alias. Pairs with a Keep separate decision and
 * pairs across projects are skipped. */

export interface ObjectIdentityRow {
  id: string; subtype: string; display_label: string; aliases_json: string; identifiers_json: string;
  project_id: string | null; created_at: string; description?: string; proposed?: Set<string>;
}

const summary = (text?: string) => {
  const lead = text?.trim().match(/^.{1,240}?(?:[.!?](?:\s|$)|$)/u)?.[0]?.trim();
  return lead && !/^(?:Person|Organization) mentioned in retained reporting\.$/.test(lead) ? lead : '';
};
const LEGAL_SUFFIXES = new Set(['inc', 'incorporated', 'ltd', 'limited', 'llc', 'plc', 'corp', 'corporation', 'co', 'company', 'sa', 'ag', 'gmbh', 'nv', 'bv', 'spa', 'srl', 'pty', 'lp', 'llp']);
const HONORIFICS = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'prof', 'sir', 'dame']);
const STRONG_SCHEMES = new Set(['wikidata', 'lei', 'registrationnumber', 'registration_number', 'domain', 'cik', 'isin', 'figi', 'opencorporates']);
const PEOPLE = new Set(['person']);
const ORGANIZATIONS = new Set(['organization', 'organisation', 'company']);

const parse = <T>(value: string, fallback: T): T => { try { const parsed = JSON.parse(value); return parsed ?? fallback; } catch { return fallback; } };

/** The comparable form of a name. Kept conservative: it never drops words other than legal suffixes,
 * honorifics and a leading "the", so different people and companies keep different keys. */
export function identityNameKey(label: string, subtype: string): string {
  const words = label.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
  if (words[0] === 'the' && words.length > 1) words.shift();
  if (PEOPLE.has(subtype)) while (words.length > 1 && HONORIFICS.has(words[0])) words.shift();
  if (ORGANIZATIONS.has(subtype)) while (words.length > 1 && LEGAL_SUFFIXES.has(words[words.length - 1])) words.pop();
  return words.join(' ');
}

const strongIdentifiers = (row: ObjectIdentityRow) => {
  const value = parse<Record<string, unknown> | Array<{ scheme?: string; value?: string }>>(row.identifiers_json, {});
  const pairs = Array.isArray(value) ? value.map((item) => [String(item.scheme || ''), String(item.value || '')]) : Object.entries(value).map(([key, item]) => [key, String(item ?? '')]);
  return pairs.map(([scheme, item]) => [scheme.toLowerCase().trim(), item.toLowerCase().trim()]).filter(([scheme, item]) => STRONG_SCHEMES.has(scheme) && item).map(([scheme, item]) => `${scheme}:${item}`);
};

export function objectIdentityCandidates(rows: ObjectIdentityRow[], excluded: (left: string, right: string) => boolean, limit = 100): WorldMemoryIdentityCandidate[] {
  const eligible = rows.filter((row) => PEOPLE.has(row.subtype) || ORGANIZATIONS.has(row.subtype));
  const family = (row: ObjectIdentityRow) => (PEOPLE.has(row.subtype) ? 'person' : 'organization');
  const scope = (row: ObjectIdentityRow) => `${family(row)}|${row.project_id || ''}`;
  const pairs = new Map<string, { left: ObjectIdentityRow; right: ObjectIdentityRow; method: string; features: Record<string, unknown>; score: number }>();
  const offer = (a: ObjectIdentityRow, b: ObjectIdentityRow, method: string, features: Record<string, unknown>, score: number) => {
    if (a.id === b.id || scope(a) !== scope(b)) return;
    // The older record is the anchor the newer one would merge into.
    const [left, right] = [a, b].sort((x, y) => x.created_at.localeCompare(y.created_at) || x.id.localeCompare(y.id));
    if (excluded(left.id, right.id)) return;
    const key = `${left.id}|${right.id}`;
    const existing = pairs.get(key);
    if (!existing || existing.score < score) pairs.set(key, { left, right, method, features: { ...(existing?.features || {}), ...features }, score });
  };
  const group = (keyOf: (row: ObjectIdentityRow) => string[]) => {
    const index = new Map<string, ObjectIdentityRow[]>();
    for (const row of eligible) for (const key of new Set(keyOf(row).filter(Boolean))) { const list = index.get(`${scope(row)}|${key}`) || []; list.push(row); index.set(`${scope(row)}|${key}`, list); }
    return index;
  };
  // 1. Shared strong identifier (any names).
  for (const [key, members] of group(row=>[...strongIdentifiers(row),...row.proposed || []])) {
    const shared = key.split('|').slice(2).join('|');
    members.slice(1, 40).forEach((member) => offer(members[0], member, 'object_strong_identifier', { sharedIdentifiers: [shared], compatibleType: true,
      ...(members[0].proposed?.has(shared)||member.proposed?.has(shared)?{requiresIdentifierReview:true}:{}) }, 0.95));
  }
  // 2. Same comparable name. Large groups are common names: pair each with the oldest record only.
  const byName = group((row) => [identityNameKey(row.display_label, row.subtype)]);
  for (const members of byName.values()) {
    if (members.length < 2) continue;
    const sorted = [...members].sort((x, y) => x.created_at.localeCompare(y.created_at));
    for (const member of sorted.slice(1, 40)) {
      const identical = member.display_label.trim() === sorted[0].display_label.trim();
      // People often share names (weak); two organization records with one name usually are one (moderate).
      const person = family(member) === 'person';
      offer(sorted[0], member, identical ? 'object_same_name' : 'object_name_variant', identical ? { exactNormalizedName: true, compatibleType: true } : { normalizedVariant: true, compatibleType: true }, person ? (identical ? 0.6 : 0.62) : (identical ? 0.75 : 0.7));
    }
  }
  // 3. A recorded alias of one record is the other's name.
  for (const row of eligible) {
    if (!row.aliases_json || row.aliases_json === '[]') continue;
    const own = identityNameKey(row.display_label, row.subtype);
    for (const alias of parse<string[]>(row.aliases_json, []).map((value) => identityNameKey(String(value), row.subtype)).filter((value) => value && value !== own)) {
      for (const other of (byName.get(`${scope(row)}|${alias}`) || []).slice(0, 40)) offer(row, other, 'object_alias', { aliasMatch: true, compatibleType: true }, 0.72);
    }
  }
  const now = new Date().toISOString();
  return [...pairs.values()].sort((a, b) => b.score - a.score || a.left.display_label.localeCompare(b.left.display_label)).slice(0, Math.max(1, Math.min(250, limit))).map(({ left, right, method, features, score }) => ({
    id: `obj:${left.id}|${right.id}`, leftObjectId: left.id, rightObjectId: right.id, leftLabel: left.display_label, rightLabel: right.display_label,
    leftType: left.subtype, rightType: right.subtype, leftSummary: summary(left.description), rightSummary: summary(right.description), blockingMethod: method, features: { ...features, scoreMeaning: 'candidate-ranking-score-not-calibrated-probability' },
    candidateScore: score, scoreModelVersion: 'object-blocking-v1', status: 'review', calibratedProbability: false, createdAt: now, updatedAt: now,
  }));
}

export interface ArticleIdentityRow { id: string; display_label: string; description: string; created_at: string; publisher: string; normalized_url: string | null }
const GOOGLE_NEWS = /^https:\/\/news\.google\.com\//;
const specific = (title: string) => title.trim().split(/\s+/).length >= 6 || title.trim().length >= 40;
/** The same article received twice (before 21 Nov 2026 a Google News copy and the publisher's own link were
 * stored separately): same publisher, same specific headline, within three days, at least one Google News copy. */
export function articleDuplicateCandidates(rows: ArticleIdentityRow[], excluded: (left: string, right: string) => boolean, limit = 100): WorldMemoryIdentityCandidate[] {
  const groups = new Map<string, ArticleIdentityRow[]>();
  for (const row of rows) {
    if (!specific(row.display_label || '')) continue;
    const key = `${row.publisher}|${row.display_label.trim().toLowerCase()}`;
    const list = groups.get(key) || []; list.push(row); groups.set(key, list);
  }
  const now = new Date().toISOString(), out: WorldMemoryIdentityCandidate[] = [];
  for (const members of groups.values()) {
    if (members.length < 2 || !members.some((row) => GOOGLE_NEWS.test(row.normalized_url || ''))) continue;
    const sorted = [...members].sort((a, b) => a.created_at.localeCompare(b.created_at));
    for (const member of sorted.slice(1, 10)) {
      const anchor = sorted[0];
      if (Math.abs(Date.parse(member.created_at) - Date.parse(anchor.created_at)) > 3 * 86_400_000 || excluded(anchor.id, member.id)) continue;
      out.push({ id: `obj:${anchor.id}|${member.id}`, leftObjectId: anchor.id, rightObjectId: member.id, leftLabel: anchor.display_label, rightLabel: member.display_label, leftType: 'article', rightType: 'article',
        leftSummary: summary(anchor.description), rightSummary: summary(member.description), blockingMethod: 'object_same_article',
        features: { sameArticle: true, publisher: anchor.publisher, scoreMeaning: 'candidate-ranking-score-not-calibrated-probability' }, candidateScore: 0.93, scoreModelVersion: 'object-blocking-v1', status: 'review', calibratedProbability: false, createdAt: now, updatedAt: now });
    }
  }
  return out.slice(0, limit);
}

/** Read the eligible live entity records (bounded) and the Keep separate decisions, then build candidates. */
export function readObjectIdentityCandidates(db: Database.Database, limit = 100): WorldMemoryIdentityCandidate[] {
  const types = "('person','organization','organisation','company')";
  const rows = db.prepare(`SELECT id, subtype, display_label, aliases_json, identifiers_json, project_id, created_at
    FROM intel_world_memory_objects INDEXED BY idx_memory_library_subtype
    WHERE deleted_at IS NULL AND kind='entity' AND ${librarySubtypeSql()} IN ${types} AND subtype IN ${types}
    AND review_status NOT IN ('merged','rejected') AND quarantine_status='clear'
    ORDER BY created_at,id LIMIT 50000`).all() as ObjectIdentityRow[];
  // A proposal may connect two records for human review only. Do not read an
  // identifier from a withdrawn, replaced, detached or newly restricted source.
  const proposals = db.prepare(`SELECT a.object_id,a.identifiers_json
    FROM intel_world_memory_identifier_receipts r INDEXED BY idx_wm_identifier_proposals
    CROSS JOIN intel_world_memory_identity_admissions a ON a.admission_key=r.admission_key
    LEFT JOIN intel_world_memory_sources s ON s.id=a.source_id
    WHERE r.proposed=1 AND (a.source_id IS NULL OR (
      s.content_hash=r.source_version AND s.deleted_at IS NULL AND s.quarantine_status='clear'
      AND json_extract(s.metadata_json,'$.worldMemoryDelivery.generation') IS r.generation
      AND json_extract(s.metadata_json,'$.worldMemoryDelivery.policyRevision') IS r.policy_revision
      AND EXISTS(SELECT 1 FROM intel_world_memory_object_sources os WHERE os.object_id=a.object_id AND os.source_id=s.id)))
    LIMIT 50000`).iterate() as IterableIterator<{object_id:string;identifiers_json:string}>;
  let byId:Map<string,ObjectIdentityRow>|undefined;
  for(const proposal of proposals){
    byId ??= new Map(rows.map(row=>[row.id,row]));
    const row=byId.get(proposal.object_id);
    if(!row)continue;
    for(const key of strongIdentifiers({...row,identifiers_json:proposal.identifiers_json})) (row.proposed??=new Set()).add(key);
  }
  const exclusions = new Set((db.prepare('SELECT left_id, right_id FROM intel_world_memory_identity_exclusions').all() as Array<{ left_id: string; right_id: string }>).map((row) => `${row.left_id}|${row.right_id}`));
  const excluded = (left: string, right: string) => exclusions.has([left, right].sort().join('|'));
  const articles: ArticleIdentityRow[] = [];
  // Stream the two covering indexes in publisher order. Retain one publisher's
  // title groups at a time, then fetch at most 2,000 exact canonical article IDs.
  type News = {id:string;publisher:string;normalized_url:string|null;title:string};
  const news = db.prepare(`SELECT a.id, a.publisher, a.normalized_url, r.title
    FROM intel_news_articles a INDEXED BY idx_news_articles_publisher_identity
    CROSS JOIN intel_news_article_revisions r INDEXED BY idx_news_revisions_id_title ON r.id = a.current_revision_id
    ORDER BY a.publisher`).iterate() as IterableIterator<News>;
  const groups = new Map<string, News[]>(), wanted = new Map<string, News>();
  const collect = () => {
    for (const list of groups.values()) {
      if (list.length < 2 || !list.some(row => GOOGLE_NEWS.test(row.normalized_url || ''))) continue;
      for (const row of list) {
        if (wanted.size >= 2000) return;
        wanted.set(`upstream:evidence:canonical-news-article:${row.id.trim().toLowerCase()}`, row);
      }
    }
    groups.clear();
  };
  let publisher: string | undefined;
  for (const row of news) {
    if (publisher !== row.publisher) { collect(); publisher = row.publisher; if (wanted.size >= 2000) break; }
    if (!specific(row.title || '')) continue;
    const key = row.title.trim().toLowerCase(), list = groups.get(key) || [];
    list.push(row); groups.set(key, list);
  }
  collect();
  const keys = [...wanted.keys()];
  for (let i = 0; i < keys.length; i += 400) {
    const slice = keys.slice(i, i + 400);
    for (const object of db.prepare(`SELECT id, canonical_key, display_label, description, created_at FROM intel_world_memory_objects WHERE +deleted_at IS NULL AND canonical_key IN (${slice.map(() => '?').join(',')})`).all(...slice) as Array<{ id: string; canonical_key: string; display_label: string; description: string; created_at: string }>) {
      const article = wanted.get(object.canonical_key)!;
      articles.push({ id: object.id, display_label: object.display_label, description: object.description, created_at: object.created_at, publisher: article.publisher, normalized_url: article.normalized_url });
    }
  }
  const offers = [...articleDuplicateCandidates(articles, excluded, limit), ...objectIdentityCandidates(rows, excluded, limit)].slice(0, Math.max(1, Math.min(250, limit)));
  return currentObjectComparisons(db,offers);
}

export function currentObjectComparisons(db:Database.Database,offers:WorldMemoryIdentityCandidate[]){
  if (!offers.length) return [];
  // Check the proposed records in this snapshot, before sending even a name.
  // Reading the descriptions for the entire inventory displaced useful pages.
  const ids = [...new Set(offers.flatMap(pair => [pair.leftObjectId, pair.rightObjectId]))];
  const details = db.prepare(`SELECT o.id,o.description FROM intel_world_memory_objects o INDEXED BY sqlite_autoindex_intel_world_memory_objects_1
    WHERE o.id IN (SELECT value FROM json_each(?)) AND o.deleted_at IS NULL
      AND ${worldMemoryObjectSourceLivenessSql('o')} AND ${linkedSituationAlertCurrentSql('o','object')}`).all(JSON.stringify(ids)) as Array<{id:string;description:string}>;
  const summaries = new Map(details.map(row => [row.id, row.description || '']));
  return offers.filter(pair => summaries.has(pair.leftObjectId) && summaries.has(pair.rightObjectId)).map(pair => ({
    ...pair, leftSummary: summary(summaries.get(pair.leftObjectId)), rightSummary: summary(summaries.get(pair.rightObjectId)),
  }));
}
