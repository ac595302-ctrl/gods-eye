import type Database from 'better-sqlite3';
import type { WorldMemorySource } from '../../../../types/worldMemory';
import { sourcePolicyExpiry, type SourcePolicy } from '../../adapter/sourcePolicy';

type DB = Database.Database;
type Metadata = Record<string, unknown>;
const unavailable = () => Object.assign(Error('This Stock Desk observation was withdrawn or its access changed.'), { statusCode: 410 });

/** A missing source and a removed one are different. Only the former is a candidate for legacy import. */
export function checkMarketSource(db: DB, id: string, source: WorldMemorySource | null | undefined) {
  const life = db.prepare('SELECT state,generation,content_revision,policy_revision FROM intel_world_memory_source_lifecycle WHERE source_id=?')
    .get(id) as {state:string;generation:number;content_revision:string;policy_revision:string}|undefined;
  if (!source && !life) return null;
  const policy = source?.metadata.policyEnvelope as SourcePolicy|undefined;
  const delivery = source?.metadata.worldMemoryDelivery as {generation?:number;contentRevision?:string;policyRevision?:string}|undefined;
  const expiry = sourcePolicyExpiry(policy);
  if (!source || source.sourceApp !== 'stock-desk' || source.sourceKind !== 'market_context'
    || source.deletedAt || source.quarantineStatus !== 'clear' || source.sensitivity !== 'internal'
    || !policy || policy.sensitivity!==source.sensitivity || !Array.isArray(policy.allowedApplications) || !policy.allowedApplications.includes('stock-desk')
    || !policy.approvedAt || !Number.isFinite(Date.parse(policy.approvedAt))
    || !['indefinite','30_days','1_year'].includes(String(policy.retention))
    || (policy.expiresAt != null && !Number.isFinite(Date.parse(policy.expiresAt)))
    || (expiry && Date.parse(expiry) <= Date.now())
    || (life && (life.state !== 'live' || source.contentHash!==life.content_revision || delivery?.generation !== life.generation || delivery?.contentRevision !== life.content_revision || delivery?.policyRevision!==life.policy_revision))) throw unavailable();
  return source;
}

export function marketHead(db: DB, canonicalKey: string) {
  const row = db.prepare(`SELECT id, revision, metadata_json, identifiers_json, deleted_at, review_status, quarantine_status
    FROM intel_world_memory_objects WHERE canonical_key=? AND subtype='market_workspace_snapshot'`)
    .get(canonicalKey) as {id:string;revision:number;metadata_json:string;identifiers_json:string;deleted_at?:string;review_status:string;quarantine_status:string}|undefined;
  if (!row) return null;
  if (row.deleted_at || row.review_status==='rejected' || row.quarantine_status!=='clear') throw unavailable();
  const m = JSON.parse(row.metadata_json) as Metadata;
  return { id:row.id, revision:row.revision, hash:JSON.parse(row.identifiers_json).marketSnapshotHash as string|undefined,
    sourceId:typeof m.marketHeadSourceId==='string'?m.marketHeadSourceId:undefined, order: Number(m.marketOrder)||0, visitAt:Number(m.marketVisitAt)||0 };
}

const owned = ['marketVisitAt','marketHeadSourceId','marketOrder','marketSnapshot','marketView','payloadNamespace','symbols','view','marketHeadRevision'];
export function clearMarketPresentation(metadata:Metadata) {
  for (const field of owned) delete metadata[field];
}

/** The normal write path touches one known head. On withdrawal / restore only, resolve the newest still-admitted
 * version from this record's own promotion receipts. Never rank a late observation by its download time. */
export function repairMarketHeads(db: DB, objectIds:string[], read:(id:string)=>WorldMemorySource|null|undefined) {
  const objects = db.prepare(`SELECT id,display_label,metadata_json,identifiers_json,description
    FROM intel_world_memory_objects WHERE id=? AND subtype='market_workspace_snapshot' AND deleted_at IS NULL`);
  const bound = db.prepare(`SELECT s.id, s.created_at FROM intel_world_memory_object_sources os
    CROSS JOIN intel_world_memory_sources s ON s.id=os.source_id
    WHERE os.object_id=? AND os.extraction_method='stock-workspace-project' AND os.role='promoted_from'
      AND s.source_app='stock-desk' AND s.source_kind='market_context' AND s.deleted_at IS NULL AND s.quarantine_status='clear'
    ORDER BY COALESCE(json_extract(s.metadata_json,'$.marketOrder'),0) DESC, s.created_at DESC, s.rowid DESC`);
  for (const id of new Set(objectIds)) {
    const row=objects.get(id) as {display_label:string;metadata_json:string;identifiers_json:string;description:string}|undefined;
    if (!row) continue;
    let head:WorldMemorySource|null=null;
    for (const version of bound.iterate(id) as Iterable<{id:string}>) {
      try { head=checkMarketSource(db,version.id,read(version.id)); }
      catch (e) { if ((e as {statusCode?:number}).statusCode!==410) throw e; }
      if (head?.metadata.snapshotHash && head.metadata.payload) break;
      head=null;
    }
    const metadata=JSON.parse(row.metadata_json) as Metadata, identifiers=JSON.parse(row.identifiers_json) as Metadata;
    const operator=metadata.descriptionBasis==='operator';
    clearMarketPresentation(metadata);
    delete identifiers.marketSnapshotHash;
    if (!operator) delete metadata.descriptionSourceId;
    let title='Stock Desk · Source unavailable', description='No active market observation is available.';
    if (head) {
      const m=head.metadata, payload=m.payload as Metadata;
      Object.assign(metadata,{marketHeadSourceId:head.id,marketHeadRevision:head.contentHash,marketOrder:m.marketOrder,marketVisitAt:m.marketVisitAt,
        view:m.view,symbols:m.symbols,marketSnapshot:payload,marketView:payload.marketView,payloadNamespace:m.payloadNamespace});
      identifiers.marketSnapshotHash=m.snapshotHash;
      if (!operator) metadata.descriptionSourceId=head.id;
      title=String(m.marketTitle || head.title.replace(/^Stock Desk · /,''));
      description=String(m.marketSummary || title+' · Open the retained source for the original observation.');
    }
    db.prepare(`UPDATE intel_world_memory_objects SET display_label=?, normalized_label=lower(?), description=?,
      metadata_json=?,identifiers_json=?, revision=revision+1,updated_at=? WHERE id=?`)
      .run(title,title,operator?row.description:description,JSON.stringify(metadata),JSON.stringify(identifiers),new Date().toISOString(),id);
  }
}
