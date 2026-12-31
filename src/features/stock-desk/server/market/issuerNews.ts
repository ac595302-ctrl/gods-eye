import type Database from 'better-sqlite3';
import type { MarketIssuerLink } from './issuerRoute';
import { decodeHtmlText } from '../../../../shared/htmlText';
import { readHierarchyDescendants, readIssuerFamily } from '../../../../platform/memory/server/hierarchy/hierarchyRead';
import type { IssuerNewsIdentity } from '../../shared/issuerNewsIdentity';

/** Reporting about one instrument's issuer, from the canonical articles Global Feed already admitted to Memory
 * (adaptation plan §3.4, 24 Nov 2026). Two kinds of match, always labelled:
 * - recorded: an article linked in Memory to the issuer or instrument record (a stored relation, with its type);
 * - named: the article's title or summary names the company or its ticker in an unambiguous form. A text match is read,
 *   never written as a link, because a name alone can belong to someone else.
 * Read-only and indexed (the objects' full-text index), run in the Memory reader worker. No provider or model call.
 * Publisher, date, URL, image and ratings come from each article's source record, as Global Feed retained them. */
export type IssuerNewsItem = IssuerNewsIdentity & {
  title: string; summary: string; url: string; image: string; publisher: string; publishedAt: string;
  bias?: string; factuality?: string; match: 'recorded' | 'named'; basis: string;
  /** Set when the article is linked to a subsidiary or division rather than the issuer itself. */
  viaObjectId?: string;
};

const LEGAL = /\b(incorporated|inc|corporation|corp|company|co|ltd|limited|plc|holdings?|group|sa|ag|nv|se|lp|llc|common stock|class [a-c]( common stock)?|ordinary shares?|american depositary shares?|ads|etf|trust|series \d+)\b\.?/gi;
/** "NVIDIA Corporation Common Stock" → "NVIDIA"; names shorter than four letters are too ambiguous to match. */
export function companyShortName(name: string) {
  const short = name.replace(/[,.]/g, ' ').replace(LEGAL, ' ').replace(/\s+/g, ' ').trim();
  return short.replace(/[^A-Za-z0-9]/g, '').length >= 4 ? short : '';
}

/** Ticker forms that name the instrument without matching ordinary words: "$NVDA", "(NVDA)", "NASDAQ: NVDA", "NYSE:IBM". */
export function tickerPattern(symbol: string) {
  const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(\\$${escaped}\\b|\\(${escaped}\\)|\\b(?:NASDAQ|NYSE|NYSEARCA|AMEX|CBOE)\\s*:\\s*${escaped}\\b)`, 'i');
}

const ARTICLE = `o.kind='evidence' AND COALESCE(o.subtype,'') IN ('news_article','article') AND o.deleted_at IS NULL`;
const COLUMNS = `o.id, o.revision recordRevision, o.display_label label, o.description, s.id sourceId, s.content_hash sourceHash,
  json_extract(o.metadata_json,'$.canonicalArticleId') canonicalArticleId,
  json_extract(o.metadata_json,'$.canonicalRevisionId') canonicalRevisionId, json_extract(s.metadata_json,'$.publishedAt') publishedAt,
  COALESCE(json_extract(s.metadata_json,'$.publisherDisplayName'),json_extract(s.metadata_json,'$.publisher')) publisher,
  COALESCE(json_extract(s.metadata_json,'$.normalizedUrl'),json_extract(s.metadata_json,'$.url')) url, json_extract(s.metadata_json,'$.imageUrl') image,
  json_extract(s.metadata_json,'$.sourceBiasRating') bias, json_extract(s.metadata_json,'$.sourceFactualityRating') factuality`;
const SOURCE = `LEFT JOIN intel_world_memory_sources s ON s.id = json_extract(o.metadata_json,'$.originSourceId')`;
type Row = { id: string; recordRevision: number; canonicalArticleId: string | null; canonicalRevisionId: string | null; sourceId: string | null; sourceHash: string | null; label: string; description: string | null; publishedAt: string | null; publisher: string | null; url: string | null; image: string | null; bias: string | null; factuality: string | null };
const item = (row: Row, match: IssuerNewsItem['match'], basis: string): IssuerNewsItem => ({
  objectId: row.id, recordRevision: row.recordRevision,
  ...(row.canonicalArticleId !== null ? { canonicalArticleId: row.canonicalArticleId } : {}),
  ...(row.canonicalRevisionId !== null ? { canonicalRevisionId: row.canonicalRevisionId } : {}),
  ...(row.sourceId ? { sourceId: row.sourceId } : {}), ...(row.sourceHash ? { sourceHash: row.sourceHash } : {}),
  title: decodeHtmlText(row.label), summary: decodeHtmlText(String(row.description || '')).slice(0, 400), url: row.url || '', image: row.image || '', publisher: row.publisher || '',
  publishedAt: row.publishedAt || '', ...(row.bias ? { bias: row.bias } : {}), ...(row.factuality ? { factuality: row.factuality } : {}), match, basis });
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A phrase for the full-text index: letters and digits only, quoted. */
const phrase = (value: string) => '"' + value.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim() + '"';

export function readIssuerNews(db: Database.Database, link: MarketIssuerLink, providedName = '', limit = 30, options: { includeSubsidiaries?: boolean } = {}): IssuerNewsItem[] {
  const anchors = [link.issuer?.objectId, link.instrument?.objectId].filter((id): id is string => Boolean(id));
  const out = new Map<string, IssuerNewsItem>();
  if (anchors.length) {
    const rows = db.prepare(`SELECT ${COLUMNS}, r.relation_type type FROM intel_world_memory_relations r
      JOIN intel_world_memory_objects o ON o.id = CASE WHEN r.source_object_id IN (SELECT value FROM json_each(@anchors)) THEN r.target_object_id ELSE r.source_object_id END
      ${SOURCE}
      WHERE (r.source_object_id IN (SELECT value FROM json_each(@anchors)) OR r.target_object_id IN (SELECT value FROM json_each(@anchors)))
        AND +r.deleted_at IS NULL AND r.status <> 'rejected' AND ${ARTICLE}
      LIMIT 200`).all({ anchors: JSON.stringify(anchors) }) as Array<Row & { type: string }>;
    for (const row of rows) if (!out.has(row.id)) out.set(row.id, item(row, 'recorded', `Linked in Memory (${row.type.replace(/_/g, ' ')})`));
  }
  // Opt-in: reporting linked to the issuer's subsidiaries and divisions (Memory hierarchy, organisation family). Each item
  // names the organisation it is linked to; a subsidiary's reporting is never presented as the issuer's own.
  if (options.includeSubsidiaries && link.issuer?.objectId) {
    const family = readIssuerFamily({ db, writable: false, graphRevision: () => 0 }, link.issuer.objectId, { includeSubsidiaries: true });
    const labels = new Map(readHierarchyDescendants({ db, writable: false, graphRevision: () => 0 }, link.issuer.objectId, { families: ['organization'] }).nodes.map(node => [node.objectId, node.label]));
    const below = family.organizations.filter(org => org.depth > 0).map(org => org.objectId);
    if (below.length) {
      const rows = db.prepare(`SELECT ${COLUMNS}, r.relation_type type, CASE WHEN r.source_object_id IN (SELECT value FROM json_each(@orgs)) THEN r.source_object_id ELSE r.target_object_id END org
        FROM intel_world_memory_relations r
        JOIN intel_world_memory_objects o ON o.id = CASE WHEN r.source_object_id IN (SELECT value FROM json_each(@orgs)) THEN r.target_object_id ELSE r.source_object_id END
        ${SOURCE}
        WHERE (r.source_object_id IN (SELECT value FROM json_each(@orgs)) OR r.target_object_id IN (SELECT value FROM json_each(@orgs)))
          AND +r.deleted_at IS NULL AND r.status <> 'rejected' AND r.hierarchy_scheme IS NULL AND ${ARTICLE}
        LIMIT 200`).all({ orgs: JSON.stringify(below.slice(0, 500)) }) as Array<Row & { type: string; org: string }>;
      for (const row of rows) if (!out.has(row.id)) out.set(row.id, { ...item(row, 'recorded', `Linked in Memory to ${labels.get(row.org) || 'a subsidiary'} (${row.type.replace(/_/g, ' ')}), part of this issuer's group`), viaObjectId: row.org });
    }
  }
  // Names: the SEC registrant name, the issuer record and the provider's name for the symbol, without legal suffixes.
  const names = [...new Set([link.identifiers.registrantName, link.issuer?.label, providedName].filter((name): name is string => Boolean(name)).map(companyShortName).filter(Boolean))].slice(0, 3);
  const ticker = tickerPattern(link.symbol);
  // The newest index hits are chosen from the index alone (rowid order); only those rows are then read and joined, so a
  // common name costs at most 200 row reads instead of every match (28 s cold for 658 "nvidia" rows, measured 24 Nov).
  // CROSS JOIN holds that order: the planner otherwise walked every evidence record to find the hits (21 Dec 2026).
  const search = db.prepare(`WITH hits AS (SELECT rowid FROM intel_world_memory_objects_fts WHERE intel_world_memory_objects_fts MATCH @query ORDER BY rowid DESC LIMIT 200)
    SELECT ${COLUMNS} FROM hits CROSS JOIN intel_world_memory_objects o ON o.rowid = hits.rowid ${SOURCE} WHERE ${ARTICLE}`);
  for (const query of [...names.map(phrase), phrase(link.symbol)]) {
    let rows: Row[] = [];
    try { rows = search.all({ query }) as Row[]; } catch { rows = []; }
    for (const row of rows) {
      if (out.has(row.id)) continue;
      // The index stems words, so every hit is checked against the exact name or ticker form before it is shown.
      const haystack = `${row.label} ${row.description || ''}`;
      const name = names.find((candidate) => new RegExp(`\\b${escapeRegex(candidate)}\\b`, 'i').test(haystack));
      if (!name && !ticker.test(haystack)) continue;
      out.set(row.id, item(row, 'named', name ? `Names “${name}” in the title or summary · a text match, not a reviewed link` : `Names the ticker ${link.symbol} · a text match, not a reviewed link`));
    }
  }
  return [...out.values()].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || (a.match === b.match ? 0 : a.match === 'recorded' ? -1 : 1)).slice(0, limit);
}
