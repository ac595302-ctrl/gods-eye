import type Database from 'better-sqlite3';
import {z} from 'zod';
import {buildingName, buildingLimits} from '../../../shared/buildingView';
import {serverReceiveRefusal} from '../../memory/server/adapter/memoryAdapterRoutes';
import {approvedPolicyRevision} from '../../../features/unified-memory/runtime/worldMemoryEngine';
import {sourcePolicyExpiry} from '../../memory/adapter/sourcePolicy';
import type {WorldMemoryPolicyEnvelope} from '../../../types/worldMemory';
import type {IntelRuntimeStore} from '../../memory/server/intelRuntimeStore';

const id=z.string().min(1).max(180);
const revision=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const buildingRequest=z.object({
  host:z.enum(['files','world-map']), action:z.enum(['check','content']), confirmed:z.literal(true),
  pin:z.object({objectId:id, revision, sourceId:id, version:z.string().regex(/^(?:[a-f0-9]{16}|[a-f0-9]{64})$/),
    generation:revision, policyRevision:id, originalId:z.string().uuid(), sha256:z.string().regex(/^[a-f0-9]{64}$/),
    bytes:z.number().int().positive().max(buildingLimits.bytes), name:z.string().refine(buildingName),
    createdAt:id}).strict(),
}).strict();
type Request=z.infer<typeof buildingRequest>;
type Meta=Record<string,unknown>;
function direct(m:Meta){
  return m && !m.parentRecords && !m.parentRecordPins && !m.parentSourceIds && !m.mapParent &&
    !m.privateTurn && !m.originalIds && !m.retainedPayloadOriginalId && !m.linkedSituationAlert;
}

/** One read snapshot per check. Only the direct original from Files can
 * qualify. A derived record containing a reference to the same bytes cannot. */
export function buildingAccess(db:Database.Database, store:Pick<IntelRuntimeStore,'parentRecordPolicies'>,
  {pin,host}:Request, now=Date.now()):number|null {
  if(serverReceiveRefusal('files') || (host!=='files' && serverReceiveRefusal(host)))return null;
  return db.transaction(()=>{
    if (pin.sourceId!=='wm_original:'+pin.originalId) return null;
    const row=db.prepare(`SELECT o.metadata_json AS object,s.metadata_json AS source,s.scope_key AS scope,
      f.metadata AS file,s.sensitivity AS sensitivity
      FROM intel_world_memory_objects o
      JOIN intel_world_memory_sources s ON s.id=? AND s.source_app='files' AND s.source_kind='app_data'
      JOIN intel_world_memory_source_lifecycle l ON l.source_id=s.id AND l.state='live'
      JOIN workspace_originals f ON f.id=? AND f.sha256=? AND f.bytes=? AND f.sealed='binary/v1'
      WHERE o.id=? AND o.revision=? AND o.canonical_key=? AND o.subtype='saved_file'
        AND o.review_status IN ('verified','unreviewed') AND o.deleted_at IS NULL AND o.quarantine_status='clear'
        AND o.project_id IS NULL AND o.dataset_id IS NULL AND s.project_id IS NULL AND s.dataset_id IS NULL
        AND o.sensitivity IN ('public','internal') AND s.sensitivity IN ('public','internal')
        AND s.quarantine_status='clear' AND s.deleted_at IS NULL AND s.content_hash=?
        AND l.generation=? AND l.content_revision=s.content_hash AND l.policy_revision=?
        AND length(CAST(o.metadata_json AS BLOB))<=131072 AND length(CAST(s.metadata_json AS BLOB))<=131072
        AND length(CAST(f.metadata AS BLOB))<=8192`).get(pin.sourceId,pin.originalId,pin.sha256,pin.bytes,pin.objectId,
          pin.revision,'source-record:'+pin.sourceId,pin.version,pin.generation,pin.policyRevision) as
            {object:string; source:string; file:string; scope:string; sensitivity:string}|undefined;
    if (!row || row.scope!=='retained-original:'+pin.originalId) return null;
    const [parent]=store.parentRecordPolicies([pin.objectId],{completeSourceBudget:1});
    if (!parent?.live || parent.revision!==pin.revision || parent.sources?.length!==1 ||
        parent.sources[0].sourceId!==pin.sourceId || parent.sources[0].version!==pin.version) return null;
    const object=JSON.parse(row.object), source=JSON.parse(row.source), file=JSON.parse(row.file);
    if (!direct(object) || !direct(source) || object.originSourceId!==pin.sourceId ||
        object.librarySourceRevision!==pin.version || object.originalId!==pin.originalId ||
        source.originalId!==pin.originalId || source.sha256!==pin.sha256 || source.bytes!==pin.bytes ||
        (file.buildingView!=null && file.buildingView!=='world-map' && (file.buildingView!=='files'||host!=='files')) ||
        file.trashedAt!=null || file.role!=null || file.mapParent!=null || file.id!==pin.originalId ||
        file.sha256!==pin.sha256 || file.bytes!==pin.bytes || file.name!==pin.name || file.createdAt!==pin.createdAt) return null;
    const delivery=source.worldMemoryDelivery, p=source.policyEnvelope as WorldMemoryPolicyEnvelope;
    if (delivery?.producerId!=='research-source-retain' || delivery.contentRevision!==pin.version || delivery.generation!==pin.generation ||
        delivery.policyRevision!==pin.policyRevision || p?.version!==1 || p.approvedBy!=='server_policy_v1' ||
        (file.buildingView!=null && (p.exportPolicy!=='prohibited' || p.modelProcessing!=='prohibited')) ||
        p.sensitivity!==row.sensitivity || !Number.isFinite(Date.parse(p.approvedAt)) ||
        !Array.isArray(p.allowedApplications) || !p.allowedApplications.every(a=>typeof a==='string' && a.trim()) ||
        !p.allowedApplications.includes('files') || !p.allowedApplications.includes(host) ||
        !['indefinite','1_year','30_days'].includes(p.retention) ||
        (p.expiresAt!=null && !Number.isFinite(Date.parse(p.expiresAt)))) return null;
    if(Date.parse(p.approvedAt)>now || approvedPolicyRevision(
      {sourceApp:'files',scopeKey:row.scope,sensitivity:p.sensitivity},p,pin.policyRevision)!==pin.policyRevision)return null;
    const end=sourcePolicyExpiry(p), available=end ? Date.parse(end)-now : Infinity;
    return available>0 ? Math.min(available,180_000) : null;
  })();
}
