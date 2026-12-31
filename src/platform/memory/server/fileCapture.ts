import type Database from 'better-sqlite3';
import {isReviewedFilesUpgrade} from './sources/filesLocalModelMigration';
import {readWorldMemoryObjectRedirect} from './identity/readObjects';
import type {WorldMemoryDeliveryIdentity, WorldMemoryIngressEnvelopeV2, WorldMemoryIngressResponseV2, WorldMemoryIngestRequest, WorldMemoryPolicyEnvelope, WorldMemorySource} from '../../../types/worldMemory';
import {createWorldMemoryIngressEnvelope} from '../../../features/unified-memory/runtime/worldMemoryIngressIdentity';
import {resolveWorldMemoryPolicyEnvelope, worldMemoryPolicyRevision} from '../../../features/unified-memory/runtime/worldMemoryEngine';
import {intersectSourcePolicies, sourcePolicyExpiry} from '../adapter/sourcePolicy';

const PREFIX = 'wm_app_data_files_';
const contract = 'unified-memory-adapter/v1';
const conflict = () => Object.assign(Error('The saved file or its permissions changed. The existing record was preserved.'), {statusCode:409});
const invalid = () => Object.assign(Error('This saved file does not match its Files delivery.'), {statusCode:400});
export const typedFile = (packet: WorldMemoryIngestRequest) =>
  packet.sourceApp === 'files' && packet.sourceKind === 'app_data' && packet.metadata?.adapterContract === contract;

export function reservedFile(packet: WorldMemoryIngestRequest) {
  return Boolean(typeof packet.id === 'string' && packet.id.trim().startsWith(PREFIX)) ||
    (packet.sourceApp === 'files' && packet.sourceKind === 'app_data');
}

/** A file projection belongs to its own canonical key, never another record
 * that happens to cite the same source. A missing projection is repairable.
 * A removed membership, redirect or negative review is not a missing record. */
export function fileProjectionOwner(db:Database.Database, sourceId:string) {
  const canonicalKey='source-record:'+sourceId;
  const row=db.prepare(`SELECT o.*,
    EXISTS(SELECT 1 FROM intel_world_memory_object_sources os
      JOIN intel_world_memory_sources s ON s.id=os.source_id
      WHERE os.object_id=o.id AND os.source_id=?
        AND o.project_id IS s.project_id AND o.dataset_id IS s.dataset_id) AS file_member,
    json_extract(o.metadata_json,'$.originSourceId') AS file_origin
    FROM intel_world_memory_objects o WHERE o.canonical_key=?`).get(sourceId,canonicalKey) as
    {id:string;deleted_at:string|null;review_status:string;quarantine_status:string;file_member:number;file_origin:string}|undefined;
  if(readWorldMemoryObjectRedirect({db},{objectId:row?.id,canonicalKey}))return false;
  if(!row)return null;
  if(row.deleted_at || !['unreviewed','verified'].includes(row.review_status) || row.quarantine_status!=='clear' ||
      !row.file_member || row.file_origin!==sourceId)return false;
  return row;
}

/** An unchanged save advances the ordering number on the lifecycle row
 * without rewriting the source. Withdrawal and restore keep that number. */
export function fileRevisionNumber(source:WorldMemorySource, lifecycleNumber:unknown, storedNumber:unknown) {
  const number=storedNumber!=null && Number.isSafeInteger(Number(storedNumber)) ? Number(storedNumber) : null;
  if (source.sourceApp!=='files' || source.sourceKind!=='app_data')
    return Number.isSafeInteger(Number(storedNumber)) ? Number(storedNumber) : null;
  return typeof lifecycleNumber==='number' && Number.isSafeInteger(lifecycleNumber)
    ? Math.max(number??0,lifecycleNumber) : number;
}

/** Only an adapter-owned Files capture can write this namespace. Old migrations
 * have no contract marker or ordering number. They still use the same owner. */
export function checkFileRequest(envelope: WorldMemoryIngressEnvelopeV2, prior: WorldMemorySource | null, content: unknown) {
  const {packet,delivery} = envelope, meta = packet.metadata;
  const typed = typedFile(packet);
  if (typeof packet.id !== 'string' || typeof envelope.idempotencyKey !== 'string' ||
      envelope.idempotencyKey.trim() !== envelope.idempotencyKey) throw invalid();
  const id = packet.id.slice(PREFIX.length);
  const priorProducer = (prior?.metadata.worldMemoryDelivery as {producerId?:unknown}|undefined)?.producerId;
  if (envelope.producerId !== 'legacy-client-bridge' || packet.sourceApp !== 'files' || packet.sourceKind !== 'app_data' ||
      !packet.id.startsWith(PREFIX) || !id || id.length > 180 || id.trim() !== id || /[\x00-\x1f\x7f]/.test(id) ||
      (meta?.appDataId !== undefined && meta.appDataId !== id) || (meta?.feature !== undefined && meta.feature !== 'files') ||
      (meta?.adapterContract !== undefined && !typed) || typeof packet.text !== 'string' ||
      Buffer.byteLength(packet.text) > (typed ? 1024*1024 : 250000) || packet.chunks?.length || packet.entities?.length) throw invalid();
  if (prior && (prior.sourceApp !== 'files' || prior.sourceKind !== 'app_data' || prior.quarantineStatus !== 'clear' ||
      (prior.projectId??null)!==(packet.projectId??null) || (prior.datasetId??null)!==(packet.datasetId??null) ||
      (priorProducer !== undefined && priorProducer !== envelope.producerId) ||
      (prior.metadata.appDataId !== undefined && prior.metadata.appDataId !== id) ||
      (prior.metadata.adapterContract === contract && !typed))) throw conflict();
  if (delivery && delivery.generation !== 0) throw invalid(); // Only captureAfterRestore may advance a file generation.
  if (!typed) {
    if (delivery?.sourceRevisionNumber != null && delivery.sourceRevisionNumber !== meta?.timestamp) throw invalid();
    if (!delivery && (meta?.sourceRevisionNumber != null || meta?.worldMemoryGeneration != null || meta?.lifecycleGeneration != null)) throw invalid();
    return;
  }
  const body = content as Record<string,unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body) || !('content' in body) ||
      Object.keys(body).some(key=>!['feature','id','type','scope','timestamp','content'].includes(key)) || JSON.stringify(body) !== packet.text ||
      meta?.feature !== 'files' || body.feature !== 'files' || meta.appDataId !== id || body.id !== id ||
      typeof body.type !== 'string' || !body.type || body.type !== meta.type || (body.scope || id) !== packet.scopeKey ||
      typeof body.timestamp !== 'number' || !Number.isSafeInteger(body.timestamp) || body.timestamp < 0 ||
      meta.timestamp !== body.timestamp || meta.sourceRevisionNumber !== body.timestamp ||
      !delivery || delivery.sourceRevisionNumber !== body.timestamp || packet.createdAt !== undefined) throw invalid();
}

function livePolicy(source: WorldMemorySource, priorOwner?: Database.Database) {
  const policy = source.metadata.policyEnvelope as WorldMemoryPolicyEnvelope | undefined;
  if (!policy || policy.version !== 1 ||
      (policy.approvedBy !== 'server_policy_v1' && (!priorOwner || !isReviewedFilesUpgrade(priorOwner,source.id,source.metadata))) ||
      !Number.isFinite(Date.parse(policy.approvedAt)) || !Array.isArray(policy.allowedApplications) ||
      (policy.expiresAt != null && !Number.isFinite(Date.parse(policy.expiresAt)))) throw conflict();
  const expiry = sourcePolicyExpiry(policy);
  if (expiry && Date.parse(expiry) <= Date.now()) throw conflict();
  return policy;
}

/** Saving a body is not a grant operation. Keep the prior ceiling even when a
 * client restates its defaults as explicit. A real policy edit has its own owner. */
export function boundFilePolicy(envelope: WorldMemoryIngressEnvelopeV2, prior: WorldMemorySource | null, db:Database.Database) {
  const {packet,delivery} = envelope;
  const requested = resolveWorldMemoryPolicyEnvelope(packet);
  const previous = prior && livePolicy(prior,db);
  const held = prior?.metadata.worldMemoryDelivery as WorldMemoryDeliveryIdentity | undefined;
  // A dated source gets an absolute expiry when first approved. An exact retry
  // must keep that approval without turning it into a different delivery key.
  const retry = delivery && held && held.contentRevision === delivery.contentRevision &&
    held.policyRevision === delivery.policyRevision && held.sourceRevisionNumber === delivery.sourceRevisionNumber;
  const policy = intersectSourcePolicies(
    previous ? {...previous, ...(retry ? {expiresAt:null,approvedAt:undefined} : {})} : undefined,
    {sensitivity:prior?.sensitivity}, packet.metadata?.policyEnvelope as WorldMemoryIngestRequest['policy'],
    packet.policy, {sensitivity:requested.sensitivity});
  const expiry = sourcePolicyExpiry(policy);
  if (expiry && Date.parse(expiry) <= Date.now()) throw conflict();
  const next = {...packet, policy, sensitivity: policy.sensitivity};
  if (packet.sensitivity === next.sensitivity && worldMemoryPolicyRevision(next) === worldMemoryPolicyRevision(packet)) return envelope;
  return createWorldMemoryIngressEnvelope({...next, metadata:{...packet.metadata, policyDefaults:[]}}, {
    producerId:envelope.producerId, originClass:envelope.originClass, requestedProjectionPolicy:envelope.requestedProjectionPolicy,
    idempotencyKey:envelope.idempotencyKey, sourceRevision:delivery?.sourceRevision,
    sourceRevisionNumber:delivery?.sourceRevisionNumber, generation:delivery?.generation,
  });
}

/** A parent-backed file acquires its final delivery identity after lineage is
 * resolved. Its own dated approval is an absolute ceiling on edits. An exact
 * retry must not turn that same ceiling into a new inherited policy revision. */
export function exactFileReplay(envelope:WorldMemoryIngressEnvelopeV2,prior:WorldMemorySource) {
  const {delivery,packet}=envelope;
  const held=prior.metadata.worldMemoryDelivery as WorldMemoryDeliveryIdentity|undefined;
  const approved=prior.metadata.policyEnvelope as WorldMemoryPolicyEnvelope|undefined;
  if(!delivery || !held || !approved?.expiresAt || approved.approvedBy!=='server_policy_v1' ||
     delivery.policyRevision===held.policyRevision || delivery.contentRevision!==held.contentRevision ||
     delivery.contentRevision!==prior.contentHash ||
     delivery.sourceRevisionNumber!==held.sourceRevisionNumber || delivery.sourceRevision!==held.sourceRevision ||
     delivery.generation!==held.generation || delivery.originClass!==held.originClass ||
     delivery.projectionPolicy!==held.projectionPolicy || delivery.producerId!==held.producerId ||
     packet.policy?.expiresAt!==approved.expiresAt ||
     sourcePolicyExpiry({retention:approved.retention,approvedAt:approved.approvedAt})!==approved.expiresAt)return envelope;
  const original={...packet, policy:{...packet.policy,expiresAt:undefined}};
  if(worldMemoryPolicyRevision(original)!==held.policyRevision)return envelope;
  return createWorldMemoryIngressEnvelope(original,{
    producerId:envelope.producerId, originClass:envelope.originClass, requestedProjectionPolicy:envelope.requestedProjectionPolicy,
    idempotencyKey:envelope.idempotencyKey,sourceRevision:delivery.sourceRevision,
    sourceRevisionNumber:delivery.sourceRevisionNumber,generation:delivery.generation,
  });
}

const succeeded = (outcome: unknown) => outcome === 'created' || outcome === 'updated' || outcome === 'reused';

/** Check the actual owned record inside the save transaction. A kept copy has
 * the same payload apart from its save number, so its original content hash
 * may differ from this delivery. Neither receipt grants access to an original. */
export function fileCaptureProof(db:Database.Database, request:WorldMemoryDeliveryIdentity,
  delivery:WorldMemoryDeliveryIdentity, response:WorldMemoryIngressResponseV2, objectId:string|undefined) {
  const source = response.result?.source, receipt = response.receipt;
  if (!objectId || !source || source.deletedAt || source.quarantineStatus !== 'clear' ||
      !succeeded(response.outcome) || receipt.status !== 'completed' || !succeeded(receipt.outcome) ||
      source.id !== request.sourceId || receipt.sourceId !== source.id || delivery.sourceId !== source.id ||
      receipt.deliveryKey !== delivery.deliveryKey || receipt.contentRevision !== delivery.contentRevision ||
      receipt.policyRevision !== delivery.policyRevision || receipt.generation !== delivery.generation ||
      receipt.sourceRevisionNumber !== (request.sourceRevisionNumber ?? null)) throw conflict();
  const policy = livePolicy(source);
  if (Array.isArray(source.metadata.deskPermits) && source.metadata.deskPermits.length &&
      (source.projectId!=null || source.datasetId!=null || !policy.allowedApplications.includes('report-studio') || policy.modelProcessing !== 'prohibited' || policy.exportPolicy !== 'prohibited'))
    throw Object.assign(Error(source.projectId!=null || source.datasetId!=null
      ? 'Use a document outside a project or dataset to save desk references.'
      : 'This document needs approval for Report Studio before saving desk references.'),{statusCode:409});
  const namespace = 'saved-file-'+source.contentHash;
  const row = db.prepare(`SELECT o.revision FROM intel_world_memory_objects o
    JOIN intel_world_memory_object_sources os ON os.object_id=o.id
    JOIN intel_world_memory_sources s ON s.id=os.source_id
    JOIN intel_world_memory_source_lifecycle l ON l.source_id=s.id
    JOIN intel_world_memory_payloads p ON p.source_id=s.id AND p.namespace=?
    WHERE o.id=? AND o.canonical_key=? AND s.id=? AND s.content_hash=?
      AND s.source_app='files' AND s.source_kind='app_data' AND s.deleted_at IS NULL AND s.quarantine_status='clear'
      AND o.project_id IS s.project_id AND o.dataset_id IS s.dataset_id
      AND o.deleted_at IS NULL AND o.review_status IN ('verified','unreviewed') AND o.quarantine_status='clear'
      AND json_extract(o.metadata_json,'$.originSourceId')=s.id AND json_extract(o.metadata_json,'$.savedFile')=1
      AND json_extract(o.metadata_json,'$.librarySourceRevision')=s.content_hash
      AND json_extract(o.metadata_json,'$.payloadNamespace')=p.namespace
      AND l.state='live' AND l.generation=? AND l.policy_revision=? AND l.source_revision_number IS ?
      AND l.content_revision=json_extract(s.metadata_json,'$.worldMemoryDelivery.contentRevision')
      AND l.policy_revision=json_extract(s.metadata_json,'$.worldMemoryDelivery.policyRevision')`)
    .get(namespace,objectId,'source-record:'+source.id,source.id,source.contentHash,
      delivery.generation,delivery.policyRevision,delivery.sourceRevisionNumber ?? null) as {revision:number}|undefined;
  if (!row) throw conflict();
  return {version:1 as const, requestKey:request.deliveryKey, sourceId:source.id,
    sourceRevisionNumber:request.sourceRevisionNumber, objectId, objectRevision:row.revision,
    contentHash:source.contentHash, namespace};
}
