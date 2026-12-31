import type Database from 'better-sqlite3';
import type { MarketIssuerLink } from './issuerRoute';
import { companyShortName } from './issuerNews';
import { decodeHtmlText } from '../../../../shared/htmlText';

/** A company's business relationships from Unified Memory (finance workflow F-331, 7 Dec 2026): who supplies it, who it
 * supplies, what it owns or depends on, its people, and other links the reporting states. Only stored relations of the
 * issuer record are read; each statement keeps the wording the extraction recorded, its review status, its quote and its
 * source article. Nothing here is inferred from a shared name.
 *
 * Reporting is often extracted onto a separate company record (for example "Northwind" from articles, beside the issuer
 * record "Northwind Corp" from the equity profile). Such records are offered as candidates only when their normalized name
 * equals the issuer's name or its short name and they carry reported business links; the operator decides with the existing reversible merge or keep-separate
 * decision. A candidate is never linked automatically. Read-only and indexed; no provider or model call. */
export type BusinessLinkGroup = 'suppliers' | 'customers' | 'competitors' | 'owns' | 'owned_by' | 'depends_on' | 'depended_on_by' | 'people' | 'other';
export type BusinessStatement = {
  relationId: string; text: string; quote?: string; reviewed: boolean;
  source?: { title: string; url: string; publisher: string; publishedAt: string };
};
export type IssuerBusinessLink = {
  group: BusinessLinkGroup;
  counterpart: { objectId: string; label: string; subtype: string };
  statements: BusinessStatement[];
};
export type IssuerRelationshipCandidate = { objectId: string; label: string; subtype: string; businessLinks: number };
export type IssuerRelationships = {
  symbol: string;
  issuer: { objectId: string; label: string } | null;
  links: IssuerBusinessLink[];
  candidates: IssuerRelationshipCandidate[];
};

const BUSINESS_TYPES = ['supplies', 'depends_on', 'owns', 'controls', 'subsidiary_of', 'operates', 'member_of', 'acts_on', 'linked_to'] as const;
const COMPANY_SUBTYPES = new Set(['organization', 'organisation', 'company', 'corporation', '']);
/** The same normalization as Memory's normalized_label column (worldMemoryEngine.normalizeWorldMemoryObjectLabel). */
const normalizedLabel = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[‘’]/g, "'")
  .replace(/[^a-z0-9@.$' -]+/g, ' ').replace(/\s+/g, ' ').trim();

/** The group a stored relation puts the counterpart in, seen from the issuer. */
export function businessLinkGroup(type: string, issuerIsSource: boolean, counterpartSubtype: string, text: string): BusinessLinkGroup {
  if (type === 'supplies') return issuerIsSource ? 'customers' : 'suppliers';
  if (type === 'depends_on') return issuerIsSource ? 'depends_on' : 'depended_on_by';
  if (type === 'owns' || type === 'controls') return issuerIsSource ? 'owns' : 'owned_by';
  if (type === 'subsidiary_of') return issuerIsSource ? 'owned_by' : 'owns';
  if (type === 'member_of' && !issuerIsSource && counterpartSubtype === 'person') return 'people';
  // The ontology has no competitor type; the extraction keeps the article's verb in the statement ("A competes with B").
  if (type === 'linked_to' && /\b(compet\w*|rivals?|rivalry)\b/i.test(text)) return 'competitors';
  return 'other';
}

type RelationRow = {
  id: string; relation_type: string; source_object_id: string; target_object_id: string; description: string; status: string;
  evidence_json: string; other_id: string; other_label: string; other_subtype: string | null; other_kind: string;
  source_title: string | null; source_meta: string | null;
};
const parse = <T,>(value: string | null, fallback: T): T => { try { return value ? JSON.parse(value) as T : fallback; } catch { return fallback; } };

export function readIssuerRelationships(db: Database.Database, link: MarketIssuerLink, limit = 120): IssuerRelationships {
  const issuer = link.issuer;
  if (!issuer) return { symbol: link.symbol, issuer: null, links: [], candidates: [] };
  // Two indexed branches (source side, target side), never an OR across the whole relation table.
  const side = (column: 'source_object_id' | 'target_object_id', index: string) => `SELECT id, relation_type, source_object_id, target_object_id,
      description, status, evidence_json, origin_source_id, updated_at FROM intel_world_memory_relations INDEXED BY ${index}
    WHERE ${column} = @issuer AND relation_type IN (SELECT value FROM json_each(@types)) AND deleted_at IS NULL AND status <> 'rejected'`;
  const rows = db.prepare(`SELECT r.id, r.relation_type, r.source_object_id, r.target_object_id, r.description, r.status, r.evidence_json,
      o.id other_id, o.display_label other_label, o.subtype other_subtype, o.kind other_kind,
      s.title source_title, s.metadata_json source_meta
    FROM (${side('source_object_id', 'idx_world_memory_relations_source')} UNION ALL ${side('target_object_id', 'idx_world_memory_relations_target')}) r
    JOIN intel_world_memory_objects o ON o.id = CASE WHEN r.source_object_id = @issuer THEN r.target_object_id ELSE r.source_object_id END
    LEFT JOIN intel_world_memory_sources s ON s.id = r.origin_source_id
    WHERE o.deleted_at IS NULL AND o.kind = 'entity' AND o.id <> @issuer AND COALESCE(o.subtype, '') NOT IN ('market_instrument', 'topic', 'hashtag')
    ORDER BY r.updated_at DESC LIMIT @limit`).all({ issuer: issuer.objectId, types: JSON.stringify(BUSINESS_TYPES), limit }) as RelationRow[];
  const grouped = new Map<string, IssuerBusinessLink>();
  for (const row of rows) {
    const subtype = String(row.other_subtype || '').toLowerCase(), text = decodeHtmlText(row.description || '').replace(/\s*\(as reported; unreviewed\)\s*$/i, '').trim();
    const group = businessLinkGroup(row.relation_type, row.source_object_id === issuer.objectId, subtype, text);
    const key = group + '\u0000' + row.other_id;
    const entry = grouped.get(key) || { group, counterpart: { objectId: row.other_id, label: decodeHtmlText(row.other_label), subtype }, statements: [] };
    const meta = parse<Record<string, unknown>>(row.source_meta, {});
    const quote = parse<Array<{ text?: unknown }>>(row.evidence_json, []).map(item => typeof item?.text === 'string' ? item.text.trim() : '').find(Boolean);
    const url = String(meta.normalizedUrl || meta.url || '');
    entry.statements.push({
      relationId: row.id,
      text: text || `${row.relation_type.replace(/_/g, ' ')} (no wording recorded)`,
      ...(quote ? { quote } : {}),
      reviewed: row.status === 'verified',
      ...(row.source_title || url ? { source: { title: decodeHtmlText(String(meta.articleTitle || row.source_title || '')), url, publisher: String(meta.publisherDisplayName || meta.publisher || ''), publishedAt: String(meta.publishedAt || '') } } : {}),
    });
    grouped.set(key, entry);
  }
  // Candidates: company records whose normalized name equals the issuer's name or short name (one indexed lookup each).
  const names = [...new Set([issuer.label, link.identifiers.registrantName, companyShortName(issuer.label), companyShortName(link.identifiers.registrantName || '')]
    .filter((name): name is string => Boolean(name)).map(normalizedLabel).filter(name => name.replace(/[^a-z0-9]/g, '').length >= 4))].slice(0, 4);
  const excluded = new Set((db.prepare(`SELECT CASE WHEN left_id = @issuer THEN right_id ELSE left_id END other FROM intel_world_memory_identity_exclusions WHERE left_id = @issuer OR right_id = @issuer`)
    .all({ issuer: issuer.objectId }) as Array<{ other: string }>).map(row => row.other));
  const candidates: IssuerRelationshipCandidate[] = [];
  const byName = db.prepare(`SELECT id, display_label label, subtype FROM intel_world_memory_objects INDEXED BY idx_world_memory_objects_label
    WHERE normalized_label = ? AND kind = 'entity' AND deleted_at IS NULL LIMIT 12`);
  const count = db.prepare(`SELECT (SELECT COUNT(*) FROM (SELECT 1 FROM intel_world_memory_relations INDEXED BY idx_world_memory_relations_source
      WHERE source_object_id = @id AND relation_type IN (SELECT value FROM json_each(@types)) AND deleted_at IS NULL AND status <> 'rejected' LIMIT 250))
    + (SELECT COUNT(*) FROM (SELECT 1 FROM intel_world_memory_relations INDEXED BY idx_world_memory_relations_target
      WHERE target_object_id = @id AND relation_type IN (SELECT value FROM json_each(@types)) AND deleted_at IS NULL AND status <> 'rejected' LIMIT 250)) n`);
  for (const name of names) for (const row of byName.all(name) as Array<{ id: string; label: string; subtype: string | null }>) {
    const subtype = String(row.subtype || '').toLowerCase();
    if (row.id === issuer.objectId || excluded.has(row.id) || !COMPANY_SUBTYPES.has(subtype) || candidates.some(item => item.objectId === row.id)) continue;
    const businessLinks = (count.get({ id: row.id, types: JSON.stringify(BUSINESS_TYPES) }) as { n: number }).n;
    // Only a record that carries reported business links is offered here; other duplicates belong to identity review.
    if (businessLinks > 0) candidates.push({ objectId: row.id, label: decodeHtmlText(row.label), subtype, businessLinks });
  }
  candidates.sort((a, b) => b.businessLinks - a.businessLinks || a.label.localeCompare(b.label));
  const order: BusinessLinkGroup[] = ['suppliers', 'customers', 'competitors', 'owns', 'owned_by', 'depends_on', 'depended_on_by', 'people', 'other'];
  const links = [...grouped.values()].sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || b.statements.length - a.statements.length || a.counterpart.label.localeCompare(b.counterpart.label));
  return { symbol: link.symbol, issuer: { objectId: issuer.objectId, label: issuer.label }, links, candidates: candidates.slice(0, 6) };
}
