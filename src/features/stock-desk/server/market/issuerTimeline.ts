import type Database from 'better-sqlite3';
import type { MarketIssuerLink } from './issuerRoute';
import { readIssuerNews } from './issuerNews';
import type { IssuerNewsIdentity } from '../../shared/issuerNewsIdentity';

/** Dated Memory records about one instrument's issuer, for chart markers (adaptation plan §3.3, 24 Nov 2026): earnings
 * releases and other 8-K events (occurrence date), periodic reports (filing date) and Memory articles (publication
 * date). Read-only, in the Memory reader worker; no provider or model call. Insider forms stay in the filings panel:
 * one marker a day for routine Form 4s would bury the events. */
export type TimelineMarker = {
  date: string; kind: 'earnings' | 'event' | 'report' | 'news';
  label: string; detail?: string; objectId: string; url?: string; memory?: IssuerNewsIdentity;
};
export type IssuerTimelineQuery = { symbol: string; name?: string; from: string; to: string };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const parse = (value: string | null) => { try { return JSON.parse(value || '{}') as Record<string, any>; } catch { return {}; } };
const REPORT = /^(10-K|10-Q|20-F)(\/A)?$/;

export function readIssuerTimeline(db: Database.Database, link: MarketIssuerLink, query: IssuerTimelineQuery): TimelineMarker[] {
  const from = query.from.slice(0, 10), to = query.to.slice(0, 10);
  if (!DAY.test(from) || !DAY.test(to)) throw Object.assign(Error('Choose a date range.'), { statusCode: 400 });
  const inRange = (date: string) => DAY.test(date) && date >= from && date <= to;
  const markers: TimelineMarker[] = [];
  if (link.issuer) {
    const events = db.prepare(`SELECT o.id, o.display_label label, o.subtype, o.metadata_json FROM intel_world_memory_relations r JOIN intel_world_memory_objects o ON o.id = r.target_object_id
      WHERE r.source_object_id = ? AND r.relation_type = 'participates_in' AND r.deleted_at IS NULL AND o.deleted_at IS NULL AND o.kind = 'event'
        AND o.subtype IN ('earnings_release', 'corporate_event') LIMIT 400`).all(link.issuer.objectId) as Array<{ id: string; label: string; subtype: string; metadata_json: string | null }>;
    for (const row of events) {
      const meta = parse(row.metadata_json), date = String(meta.occurredAt || '').slice(0, 10);
      if (!inRange(date)) continue;
      const what = row.label.includes(': ') ? row.label.slice(row.label.indexOf(': ') + 2) : row.label;
      markers.push({ date, kind: row.subtype === 'earnings_release' ? 'earnings' : 'event', label: what, detail: `8-K item ${meta.item || '?'}`, objectId: row.id, ...(meta.url ? { url: String(meta.url) } : {}) });
    }
    const filings = db.prepare(`SELECT o.id, o.metadata_json FROM intel_world_memory_relations r JOIN intel_world_memory_objects o ON o.id = r.source_object_id
      WHERE r.target_object_id = ? AND r.relation_type = 'produced_by' AND r.deleted_at IS NULL AND o.deleted_at IS NULL AND o.subtype = 'sec_filing' LIMIT 400`).all(link.issuer.objectId) as Array<{ id: string; metadata_json: string | null }>;
    for (const row of filings) {
      const meta = parse(row.metadata_json), form = String(meta.form || ''), date = String(meta.filedDate || '').slice(0, 10);
      if (!REPORT.test(form) || !inRange(date)) continue;
      markers.push({ date, kind: 'report', label: `${meta.formLabel || form} (${form})`, detail: meta.reportDate ? `Period ending ${meta.reportDate}` : undefined, objectId: row.id, ...(meta.url ? { url: String(meta.url) } : {}) });
    }
  }
  for (const article of readIssuerNews(db, link, query.name || '', 60)) {
    const date = article.publishedAt.slice(0, 10);
    if (inRange(date)) markers.push({
      date, kind: 'news', label: article.title, detail: [article.publisher, article.match === 'recorded' ? 'linked in Memory' : 'named in text'].filter(Boolean).join(' · '),
      objectId: article.objectId, ...(article.url ? { url: article.url } : {}),
      memory: { objectId: article.objectId, canonicalArticleId: article.canonicalArticleId, canonicalRevisionId: article.canonicalRevisionId,
        sourceId: article.sourceId, sourceHash: article.sourceHash, recordRevision: article.recordRevision },
    });
  }
  return markers.sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
}
