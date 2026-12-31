import { sourcePolicyExpiry, type SourcePolicy } from '../../../platform/memory/adapter/sourcePolicy';
import type Database from 'better-sqlite3';
import { INVESTIGATION_CONTRACT, INVESTIGATION_SUBTYPE, investigationItemObject, investigationItemSchema } from '../../../shared/investigationRecord';
import { librarySubtypeSql } from '../../../platform/memory/server/catalog/librarySubtypeSql';
import { currentRecordId, ensureFollows } from '../../../platform/memory/server/attention/follows';
import { identityNameKey } from '../../../platform/memory/server/identity/objectIdentityCandidates';

/** What this person follows, holds, watches and investigates (F-401 C, 21 Dec 2026): the records that alerts are compared
 * with. Read from Unified Memory, where each of them already lives; nothing is stored here. Bounds: 200 follows, 100
 * symbols per list, the 30 newest open investigations with their 20 newest records each. The answer is kept for two minutes, so a
 * burst of reports reads it once; it is read only when a report has already opened or joined an alert. */
export type AlertInterest = {
  kind: 'follow' | 'holding' | 'watch' | 'investigation';
  /** The name as the person sees it, and the forms a headline can carry. */
  name: string; words: string[];
  /** A subject ("inflation"): its name counts in small letters too. */
  subject?: boolean;
  objectId?: string;
  /** The investigation that holds the record. */
  within?: string;
};
export type AlertInterests = { items: AlertInterest[]; follows: number; holdings: number; watched: number; investigations: number };
export const NO_INTERESTS: AlertInterests = { items: [], follows: 0, holdings: 0, watched: 0, investigations: 0 };
const FOLLOWS = 200, SYMBOLS = 100, INVESTIGATIONS = 30, ITEMS = 20, KEEP_MS = 120_000;

export type InterestStore = { getWorldMemorySourceById(id: string): { id: string; contentHash?: string } | null | undefined; readStructuredMemoryPayload(sourceId: string, namespace: string): unknown };
/** A name a headline can carry: people, organizations, places, events, topics. A report or a note is compared by meaning. */
const NAMED = new Set(['entity', 'event', 'location', 'place', 'person', 'organization', 'topic']);
const record = (value: unknown): Record<string, any> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};

/** A name as written, and without its legal ending ("NVIDIA Corporation" also stands as "NVIDIA"). */
function nameForms(name: string, subtype: string): string[] {
  const words = name.trim().split(/\s+/), count = identityNameKey(name, subtype).split(' ').length, from = /^the$/i.test(words[0]) && words.length > 1 ? 1 : 0;
  return [...new Set([name.trim(), words.slice(from, from + count).join(' ').replace(/[,.]+$/, '')])].filter(form => form.length > 1);
}
const listKinds = ['holdings', 'watchlist', 'watchlist-groups'] as const;
type ListKind = typeof listKinds[number];
type Header = { id:string; hash:string; policy:string; revision:string; generation:number; sensitivity:string };
/** Index probes only. Policy / expiry is checked even on a hot interests cache.
 * Never let a stale result or a failed read bring a withdrawn position back. */
function accessibleLists(db:Database.Database, now:number) {
  const rows = db.prepare(`SELECT s.id,s.content_hash AS hash,s.sensitivity,
    json_extract(s.metadata_json,'$.policyEnvelope') AS policy,
    l.policy_revision AS revision,l.generation
    FROM intel_world_memory_sources s JOIN intel_world_memory_source_lifecycle l ON l.source_id=s.id
    WHERE s.id IN (?,?,?) AND s.source_app='stock-desk-lists' AND l.state='live'
      AND s.deleted_at IS NULL AND s.quarantine_status='clear'
      AND l.policy_revision=json_extract(s.metadata_json,'$.worldMemoryDelivery.policyRevision')
      AND l.content_revision=json_extract(s.metadata_json,'$.worldMemoryDelivery.contentRevision')
      AND l.generation=json_extract(s.metadata_json,'$.worldMemoryDelivery.generation')
    ORDER BY s.id`).all(...listKinds.map(kind=>'wm_app_data_stock-desk-lists_'+kind)) as Header[];
  return rows.filter(row=>{
    if (!row.policy || !row.hash) return false;
    const policy = JSON.parse(row.policy) as SourcePolicy;
    if (!policy || !Array.isArray(policy.allowedApplications) || !policy.approvedAt ||
        !Number.isFinite(Date.parse(policy.approvedAt)) || policy.sensitivity!==row.sensitivity ||
        (policy.expiresAt!=null && !Number.isFinite(Date.parse(policy.expiresAt))) ||
        !['indefinite','1_year','30_days'].includes(String(policy.retention))) return false;
    const expires = sourcePolicyExpiry(policy);
    if (expires && Date.parse(expires)<=now) return false;
    // Local, non-sensitive watchlists also support the operator's own name matching.
    // Holdings and protected lists require a specific grant to Alerts.
    return policy.allowedApplications.includes('alerts') ||
      (row.id!=='wm_app_data_stock-desk-lists_holdings' && ['public','internal'].includes(row.sensitivity) &&
       policy.allowedApplications.includes('stock-desk-lists'));
  });
}
function listSymbols(store:InterestStore, lists:Header[], kind:ListKind):string[] {
  const source=lists.find(row=>row.id==='wm_app_data_stock-desk-lists_'+kind);
  if (!source) return [];
  const data = record(record(record(store.readStructuredMemoryPayload(source.id,'saved-file-'+source.hash)).content).data);
  if (data.schema!=='gods-eye.stock-desk-list.v1' || data.kind!==kind || !Array.isArray(data.instruments)) return [];
  const symbols=new Set<string>();
  for (const entry of data.instruments) {
    const symbol=String(record(entry).symbol || '');
    if (/^[A-Z0-9.\-^=]{1,24}$/.test(symbol)) symbols.add(symbol);
    if (symbols.size===SYMBOLS) break;
  }
  return [...symbols];
}

export function createInterestReader(deps: { db: () => Database.Database; store: () => InterestStore; companyName?: (symbol: string) => string | null; now?: () => number }) {
  const now = deps.now || Date.now;
  let kept: { at: number; key:string; value: AlertInterests } | null = null;
  const read = (lists:Header[]): AlertInterests => {
    const db = deps.db(), items: AlertInterest[] = [];
    const object = db.prepare('SELECT id,kind,subtype,display_label name FROM intel_world_memory_objects WHERE id=? AND deleted_at IS NULL');
    const add = (row: { id: string; kind: string; subtype: string | null; name: string } | undefined, kind: AlertInterest['kind'], within?: string) => {
      if (!row?.name) return false;
      const named = NAMED.has(row.kind) || NAMED.has(row.subtype || ''), subject = /^(topic|hashtag)$/.test(row.subtype || '') || row.kind === 'topic';
      items.push({ kind, name: row.name, words: named ? nameForms(row.name.replace(/^#/, ''), row.subtype || '') : [], ...(subject ? { subject } : {}), objectId: row.id, ...(within ? { within } : {}) });
      return true;
    };
    ensureFollows(db);
    let follows = 0;
    for (const row of db.prepare(`SELECT object_id id FROM intel_world_memory_follows ORDER BY followed_at DESC LIMIT ${FOLLOWS}`).all() as Array<{ id: string }>)
      if (add(object.get(currentRecordId(db, row.id)) as any, 'follow')) follows += 1;
    const held = [...new Set(listSymbols(deps.store(), lists, 'holdings'))].slice(0, SYMBOLS), holding = new Set(held);
    const watched = [...new Set([...listSymbols(deps.store(), lists, 'watchlist'), ...listSymbols(deps.store(), lists, 'watchlist-groups')])].filter(symbol => !holding.has(symbol)).slice(0, SYMBOLS);
    for (const [kind, symbols] of [['holding', held], ['watch', watched]] as const) for (const symbol of symbols) {
      const company = deps.companyName?.(symbol) || '';
      items.push({ kind, name: company ? `${company} (${symbol})` : symbol, words: [`$${symbol}`, `(${symbol})`, `: ${symbol})`, ...(/^[A-Z]{4,}$/.test(symbol) ? [symbol] : []), ...(company ? nameForms(company, 'company') : [])] });
    }
    let investigations = 0;
    const seen = new Set(items.map(item => item.objectId).filter(Boolean));
    for (const row of db.prepare(`SELECT display_label name,metadata_json metadata FROM intel_world_memory_objects INDEXED BY idx_memory_library_subtype
      WHERE ${librarySubtypeSql()}=? AND kind='task' AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT ${INVESTIGATIONS}`).all(INVESTIGATION_SUBTYPE) as Array<{ name: string; metadata: string }>) {
      const metadata = record(JSON.parse(row.metadata || '{}'));
      if (metadata.contract !== INVESTIGATION_CONTRACT || (metadata.status || 'open') !== 'open') continue;
      investigations += 1;
      for (const value of (Array.isArray(metadata.items) ? metadata.items : []).slice(-ITEMS)) {
        const item = investigationItemSchema.safeParse(record(value).item), id = item.success ? investigationItemObject(item.data) : undefined;
        if (!id || seen.has(id)) continue;
        if (add(object.get(currentRecordId(db, id)) as any, 'investigation', row.name)) seen.add(id);
      }
    }
    return { items, follows, holdings: held.length, watched: watched.length, investigations };
  };
  return {
    read(fresh = false): AlertInterests {
      try {
        const at=now(), lists=accessibleLists(deps.db(),at), key=JSON.stringify(lists);
        if (kept && !fresh && key===kept.key && at>=kept.at && at-kept.at<KEEP_MS) return kept.value;
        const value=read(lists);
        kept={at,key,value};
        return value;
      } catch {
        kept=null;
        return NO_INTERESTS;
      }
    },
  };
}
