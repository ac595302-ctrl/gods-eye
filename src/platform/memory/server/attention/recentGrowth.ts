import type Database from 'better-sqlite3';
import { resolveWorldMemoryReadPolicy } from '../../../../features/unified-memory/runtime/worldMemoryReadPolicy';
import { appendWorldMemoryObjectReadPolicy, worldMemoryObjectSourceLivenessSql } from '../worldMemoryReadPolicySql';

/** What grew most in Memory (22 Dec 2026, the overview's Memory widget): the people, organizations, places and stories
 * that more reports name in the last 24 hours than on a usual day, with the newest of those reports. Only links that a
 * source's own record holds are counted, one report once; a publisher's credit is not a mention. Nothing is inferred.
 *
 * Each link is read once. `GrowthState` keeps how many reports named each record, hour by hour, and the row of the last
 * link that was read; the next answer reads only the links after it, in steps of `GROWTH_LIMITS.step`.
 * Owner of the state: canonical Unified Memory; one row of its own markers (`recent-growth`), numbers and record IDs only.
 * Bounds: 24 hours with links, none older than a week, and `GROWTH_LIMITS.kept` records. Invalidation: the row number of
 * the last link must still belong to that link (a rewrite of the store may give new numbers). Recovery: remove it, and the
 * next answer reads the last day's links again. */
export const GROWTH_LIMITS = { links: 60_000, step: 10_000, kept: 2_000, hours: 24, candidates: 80, subjects: 12, usualDays: 7, reportLinksPerType: 1000 };
export type GrowthKind = 'person' | 'organization' | 'place' | 'event';
export interface GrowthReport { id: string; title: string; publisher: string | null; publishedAt: string | null; photoRevisionId: string | null; imageUrl: string | null; excerpt: string | null }
export interface GrowthSubject {
  id: string; label: string; kind: GrowthKind;
  /** Reports that name it in the window, each counted once. */
  reports: number;
  /** Reports a day before the window; null while Memory is too young to know a usual day. */
  usual: number | null;
  /** The record itself came to Memory in the window. */
  isNew: boolean;
  /** Its identifiers name an item that may have a picture (neuralPictureRoutes.ts). */
  pictured: boolean;
  pictureIdentity: string | null;
  latest: GrowthReport | null;
}
export interface RecentGrowth {
  since: string; until: string;
  /** 24: the last day. 0: too little came in for that, so the last 24 hours that had news are counted. */
  hours: 24 | 0;
  /** The window had more links than one answer takes: `since` is then the oldest link that was read. */
  partial: boolean;
  subjects: GrowthSubject[];
}
export interface GrowthState {
  version: 2;
  /** The last link that was read: its row and its ID. */
  mark: number; anchor: string;
  /** The oldest link that was read, when there were more in the window. */
  cut?: string;
  /** Hour of the epoch → record → reports that named it in that hour, newest hour last. */
  hours: Array<[number, Record<string, number>]>;
  /** Record → [the day this was counted, its reports on a usual day]. */
  usual: Record<string, [number, number]>;
}

const LINK_TYPES = "('mentions','reports_on','located_in','located_at')";
const DAY = 86_400_000;
const kindOf = (kind: string, subtype: string): GrowthKind | null => kind === 'event' ? 'event' : kind === 'location' || kind === 'place' ? 'place'
  : kind !== 'entity' ? null : subtype === 'person' ? 'person' : subtype === 'organization' || subtype === 'company' ? 'organization' : null;

/** How far a subject stands out: its reports above a usual day, against the day-to-day scatter such a number has. */
export const growthScore = (reports: number, usual: number | null) => (reports - (usual ?? 0)) / Math.sqrt((usual ?? 0) + 1);

/** Links by row, oldest first: the table is only added to at its end, so a step never walks links that were read. */
export const RECENT_LINKS_SQL = `SELECT r.target_object_id target, r.source_object_id source, r.created_at at FROM intel_world_memory_relations r NOT INDEXED
  WHERE r.rowid>? AND r.rowid<=? AND r.relation_type IN ${LINK_TYPES} AND r.deleted_at IS NULL AND r.status<>'rejected' AND instr(r.metadata_json,'publisher_credit')=0`;
/** Earlier links of one subject, counted inside the index. */
export const USUAL_LINKS_SQL = `SELECT count(*) n FROM intel_world_memory_relations INDEXED BY idx_world_memory_relations_target
  WHERE target_object_id=? AND relation_type IN ${LINK_TYPES} AND updated_at>=? AND updated_at<?`;
/** Links that left Memory after they were counted. */
export const LEFT_LINKS_SQL = `SELECT target_object_id target, count(DISTINCT source_object_id) n FROM (SELECT target_object_id, source_object_id FROM intel_world_memory_relations INDEXED BY idx_world_memory_relations_deleted
  WHERE deleted_at>=? AND created_at>=? AND relation_type IN ${LINK_TYPES} LIMIT 20000) GROUP BY 1`;
const NEWEST_LINKS_SQL = `SELECT id, source_object_id source FROM intel_world_memory_relations INDEXED BY idx_world_memory_relations_target
  WHERE target_object_id=? AND relation_type=? AND updated_at>=? AND created_at>=? AND created_at<=? AND deleted_at IS NULL AND status<>'rejected'
    AND coalesce(quarantine_status,'clear')='clear' AND instr(metadata_json,'publisher_credit')=0 ORDER BY updated_at DESC LIMIT ?`;
const LIVE_REPORT = `o.kind='evidence' AND o.deleted_at IS NULL AND o.sensitivity IN ('public','internal') AND o.review_status IN ('unreviewed','verified')
  AND coalesce(o.quarantine_status,'clear')='clear' AND ${worldMemoryObjectSourceLivenessSql('o')}`;

const HOUR = 3_600_000, hourOf = (at: string) => Math.floor(Date.parse(at) / HOUR), dayNumber = (now: number) => Math.floor(now / DAY);
type Link = { row: number; id: string; at: string };
const linkAt = (db: Database.Database, row: number) => db.prepare('SELECT rowid row,id,created_at at FROM intel_world_memory_relations WHERE rowid>=? ORDER BY rowid LIMIT 1').get(row) as Link | undefined;
/** The first row whose link came at or after `since`: rows are in the order of their time, so this looks at about 17. */
function firstRowSince(db: Database.Database, since: string, last: number) {
  let low = 1, high = last + 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2), link = linkAt(db, middle);
    if (!link || link.at >= since) high = middle; else low = link.row + 1;
  }
  return low;
}

/** Counts the next links into the state. `more`: links are left for another step. */
export function readGrowthStep(db: Database.Database, kept: GrowthState | null, now = Date.now(), step = GROWTH_LIMITS.step): { state: GrowthState | null; more: boolean; read: number } {
  const last = db.prepare('SELECT rowid row,id,created_at at FROM intel_world_memory_relations ORDER BY rowid DESC LIMIT 1').get() as Link | undefined;
  if (!last) return { state: null, more: false, read: 0 };
  const moved = kept && (db.prepare('SELECT rowid row FROM intel_world_memory_relations WHERE id=?').get(kept.anchor) as { row: number } | undefined)?.row;
  let state = kept?.version === 2 && kept.mark <= last.row && (moved === undefined || moved === kept.mark) ? kept : null, from = state?.mark ?? 0;
  if (!state || last.row - from > step) {
    // The first answer, or a long time since the last one: never more than the last day's links.
    const end = Math.min(now, Date.parse(last.at)), start = firstRowSince(db, new Date(end - DAY).toISOString(), last.row) - 1, first = Math.max(start, last.row - GROWTH_LIMITS.links);
    if (!state || first > from) {
      from = Math.max(from, first);
      state = { version: 2, mark: from, anchor: '', hours: state?.hours || [], usual: state?.usual || {}, ...(first > start ? { cut: linkAt(db, first + 1)?.at } : {}) };
    }
  }
  const to = Math.min(last.row, from + step), links = (from < to ? db.prepare(RECENT_LINKS_SQL).all(from, to) : []) as Array<{ target: string; source: string; at: string }>;
  const sources = [...new Set(links.map(link => link.source))];
  const reports = new Set((db.prepare(`SELECT o.id FROM json_each(?) asked CROSS JOIN intel_world_memory_objects o ON o.id=asked.value WHERE ${LIVE_REPORT}`).all(JSON.stringify(sources)) as Array<{ id: string }>).map(row => row.id));
  const hours = new Map(state.hours.map(([hour, counts]) => [hour, { ...counts }])), seen = new Set<string>();
  for (const link of links) {
    const pair = link.target + ' ' + link.source;
    if (!reports.has(link.source) || seen.has(pair)) continue;
    seen.add(pair);
    const hour = hourOf(link.at), counts = hours.get(hour) || {};
    counts[link.target] = (counts[link.target] || 0) + 1;
    hours.set(hour, counts);
  }
  const end = linkAt(db, to);
  return { state: { ...state, mark: to, anchor: end?.row === to ? end.id : last.id, hours: bounded(hours, now) }, more: to < last.row, read: to - from };
}
/** The hours and the records that are kept: past the bound, the ones that fewest reports named go first. */
function bounded(hours: Map<number, Record<string, number>>, now: number): GrowthState['hours'] {
  const recent = [...hours].filter(([hour]) => hour * HOUR > now - GROWTH_LIMITS.usualDays * DAY).sort((a, b) => a[0] - b[0]).slice(-GROWTH_LIMITS.hours - 1);
  const totals = new Map<string, number>();
  for (const [, counts] of recent) for (const id in counts) totals.set(id, (totals.get(id) || 0) + counts[id]);
  if (totals.size <= GROWTH_LIMITS.kept) return recent;
  const keep = new Set([...totals].sort((a, b) => b[1] - a[1]).slice(0, GROWTH_LIMITS.kept).map(([id]) => id));
  return recent.map(([hour, counts]) => [hour, Object.fromEntries(Object.entries(counts).filter(([id]) => keep.has(id)))]);
}

/** The answer from what is counted. Marks what a usual day is for the records it looked at, once a day each. */
export function growthAnswer(db: Database.Database, state: GrowthState | null, now = Date.now()): { growth: RecentGrowth; state: GrowthState | null } {
  if (!state) return { growth: { since: new Date(now - DAY).toISOString(), until: new Date(now).toISOString(), hours: 24, partial: false, subjects: [] }, state };
  const day = state.hours.filter(([hour]) => (hour + 1) * HOUR > now - DAY), usual = { ...state.usual };
  const last = rank(db, state, day, 24, now, usual), growth = last.subjects.length || day.length === state.hours.length ? last : rank(db, state, state.hours, 0, now, usual);
  const today = dayNumber(now);
  return { growth, state: { ...state, usual: Object.fromEntries(Object.entries(usual).filter(([, [counted]]) => counted === today)) } };
}
function rank(db: Database.Database, state: GrowthState, hours: GrowthState['hours'], window: 24 | 0, now: number, known: GrowthState['usual']): RecentGrowth {
  const first = hours[0] ? new Date(Math.max(hours[0][0] * HOUR, window ? now - DAY : 0)).toISOString() : new Date(now - DAY).toISOString();
  const partial = Boolean(state.cut && state.cut > first), since = partial ? state.cut! : first, until = window || !hours.length ? new Date(now).toISOString() : new Date(Math.min(now, (hours[hours.length - 1][0] + 1) * HOUR)).toISOString();
  const totals = new Map<string, number>();
  for (const [, counts] of hours) for (const id in counts) totals.set(id, (totals.get(id) || 0) + counts[id]);
  for (const left of totals.size ? db.prepare(LEFT_LINKS_SQL).all(since, since) as Array<{ target: string; n: number }> : []) if (totals.has(left.target)) totals.set(left.target, totals.get(left.target)! - left.n);
  const busiest = [...totals].filter(([, reports]) => reports > 1).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, GROWTH_LIMITS.candidates * 4);
  const answer = (subjects: GrowthSubject[]): RecentGrowth => ({ since, until, hours: window, partial, subjects });
  if (!busiest.length) return answer([]);

  const clauses = ["o.kind IN ('entity','event','location','place')", 'o.deleted_at IS NULL', "o.sensitivity IN ('public','internal')"], params: unknown[] = [];
  appendWorldMemoryObjectReadPolicy(clauses, params, 'o', resolveWorldMemoryReadPolicy('investigative'));
  const records = new Map((db.prepare(`SELECT o.id,o.kind,ifnull(o.subtype,'') subtype,o.display_label label,o.created_at createdAt,coalesce(json_extract(o.identifiers_json,'$.wikidata'),json_extract(o.identifiers_json,'$.geonames')) pictureIdentity FROM json_each(?) asked CROSS JOIN intel_world_memory_objects o ON o.id=asked.value WHERE ${clauses.join(' AND ')}`)
    .all(JSON.stringify(busiest.map(([id]) => id)), ...params) as Array<{ id: string; kind: string; subtype: string; label: string; createdAt: string; pictureIdentity: string | null }>).map(row => [row.id, row]));
  const candidates = busiest.flatMap(([id, reports]) => { const record = records.get(id), kind = record && kindOf(record.kind, record.subtype); return record && kind ? [{ id, reports, record, kind }] : []; }).slice(0, GROWTH_LIMITS.candidates);

  // A usual day: the links of the seven days before the window. Unknown while Memory is younger than that window by a day.
  const start = Date.parse(since), oldest = linkAt(db, 0)?.at, days = Math.min(GROWTH_LIMITS.usualDays, oldest ? (start - Date.parse(oldest)) / DAY : 0), usualFrom = new Date(start - days * DAY).toISOString(), today = dayNumber(now);
  const usualLinks = db.prepare(USUAL_LINKS_SQL);
  const perDay = (id: string) => {
    if (days < 1 || !window) return null;
    if (known[id]?.[0] !== today) known[id] = [today, (usualLinks.get(id, usualFrom, since) as { n: number }).n / days];
    return known[id][1];
  };
  const subjects = candidates.map(({ id, reports, record, kind }) => { const usual = perDay(id); return { id, label: record.label, kind, reports, usual, isNew: record.createdAt >= since, pictured: Boolean(record.pictureIdentity), pictureIdentity: record.pictureIdentity, score: growthScore(reports, usual) }; })
    .filter(item => item.score > 0).sort((a, b) => b.score - a.score || b.reports - a.reports || (a.id < b.id ? -1 : 1)).slice(0, GROWTH_LIMITS.subjects);
  return answer(subjects.map(({ score: _score, ...item }) => ({ ...item, latest: newestReport(db, item.id, since, until) })));
}

const TYPES = LINK_TYPES.slice(1, -1).split(',').map(type => type.slice(1, -1));
/** Read only recent links owned by this subject's reports, and rank by actual publication time. Import or
 * extraction time is useful for the growth count, but does not tell us when the news happened. */
function newestReport(db: Database.Database, id: string, since: string, until: string): GrowthReport | null {
  const linkReader = db.prepare(NEWEST_LINKS_SQL);
  const links = TYPES.flatMap(type => linkReader.all(id, type, since, since, until, GROWTH_LIMITS.reportLinksPerType) as Array<{ id: string; source: string }>);
  const sources = [...new Set(links.map(row => row.source))];
  const row = db.prepare(`SELECT o.id, coalesce(r.title, o.display_label) title,
      coalesce(json_extract(o.metadata_json,'$.publisherDisplayName'), r.publisher, json_extract(o.metadata_json,'$.publisher')) publisher,
      coalesce(r.published_at, json_extract(o.metadata_json,'$.publishedAt')) publishedAt, r.image_url imageUrl, r.id revisionId,
      CASE WHEN r.id IS NOT NULL AND EXISTS (SELECT 1 FROM intel_news_revision_photos p WHERE p.revision_id=r.id) THEN r.id END photoRevisionId
    FROM json_each(?) asked CROSS JOIN intel_world_memory_objects o ON o.id=asked.value
    LEFT JOIN intel_news_article_revisions r ON r.id=json_extract(o.metadata_json,'$.canonicalRevisionId')
    WHERE ${LIVE_REPORT} ORDER BY julianday(publishedAt) DESC, o.id LIMIT 1`).get(JSON.stringify(sources)) as (Omit<GrowthReport, 'excerpt'> & { revisionId: string | null }) | undefined;
  if (!row) return null;
  // A Reader evidence span belongs to the linked publication, often to an exact revision. Do not reuse spans that
  // identify an older revision, and do not generate a statement about the subject from an unrelated headline.
  let excerpt: string | null = null;
  const readEvidence = db.prepare('SELECT evidence_json evidence, metadata_json metadata FROM intel_world_memory_relations WHERE id=?');
  for (const candidate of links.filter(link => link.source === row.id).slice(0, 12)) {
    const link = readEvidence.get(candidate.id) as { evidence: string; metadata: string } | undefined;
    if (!link) continue;
    try {
      const evidence = JSON.parse(link.evidence) as Array<{ text?: unknown; field?: unknown; canonicalRevisionId?: unknown }>;
      const metadata = JSON.parse(link.metadata) as { canonicalRevisionId?: unknown };
      if (!Array.isArray(evidence) || (metadata.canonicalRevisionId && metadata.canonicalRevisionId !== row.revisionId)) continue;
      const span = evidence.find(span => span && (span.field === 'body' || span.field === 'title') && typeof span.text === 'string' &&
        (!span.canonicalRevisionId || span.canonicalRevisionId === row.revisionId) && span.text.trim());
      if (span && typeof span.text === 'string') {
        const words = span.text.replace(/\s+/g, ' ').trim();
        if (words.length > 220) continue; // Use another complete source span or fall back to the linked headline.
        excerpt = words;
        break;
      }
    } catch { /* A malformed historical evidence entry does not supply an excerpt. */ }
  }
  const { revisionId: _revisionId, ...report } = row;
  return { ...report, publishedAt: Number.isFinite(Date.parse(report.publishedAt || '')) ? report.publishedAt : null, excerpt,
    imageUrl: typeof report.imageUrl === 'string' && /^https?:\/\//i.test(report.imageUrl) ? report.imageUrl.slice(0, 2000) : null };
}

/** The whole answer in one call, for a store without a background reader and for tests. */
export function readRecentGrowth(db: Database.Database, now = Date.now(), kept: GrowthState | null = null): RecentGrowth {
  let state = kept;
  for (let more = true; more;) { const part = readGrowthStep(db, state, now); state = part.state; more = part.more; }
  return growthAnswer(db, state, now).growth;
}
/** One step on the background reader: count, and answer once nothing is left to count. */
export interface GrowthStep { state: GrowthState | null; now?: number }
export function readGrowth(db: Database.Database, step: GrowthStep) {
  return db.transaction(() => {
    const part = readGrowthStep(db, step.state, step.now);
    return part.more ? { ...part, growth: null } : { ...part, ...growthAnswer(db, part.state, step.now) };
  })();
}
