import type { WorldMemoryIngestRequest, WorldMemorySourceKind } from '../../../types/worldMemory';
import { deleteWorldMemorySource, ingestWorldMemory, restoreWorldMemorySource, WorldMemoryDeliveryRetired } from './worldMemoryClient';
import { setMemoryDeliveryPhase } from './memoryDeliveryState';
import { stableHash } from '../../../utils/stableHash';
import { worldMemoryContentHash,worldMemoryPolicyRevision } from './worldMemoryEngine';
import { deriveWorldMemorySourceId } from './worldMemoryIngressIdentity';
import {mergeWorldMemoryRetries} from './worldMemoryQueueRetry';
import {WorldMemoryDeliveryJournal,MemoryJournalError,MEMORY_JOURNAL_LIMITS} from './worldMemoryDeliveryJournal';
import {serializeWorldMemoryCapture} from './worldMemoryStructuredCapture';
import {WorldMemoryWithdrawalDelivery,createWithdrawalJournal,type WithdrawalOutcome} from './worldMemoryWithdrawalDelivery';
import { listenForMemoryChanges, sendMemoryChange, type WorldMemorySourceInvalidation } from './worldMemoryInvalidation';

const FLUSH_DELAY_MS = 1_200;
const MAX_QUEUE_ITEMS = 1_000;
const MAX_PACKET_RETRIES = 5;
const MAX_FLUSH_BATCH = 2;
const INGEST_COALESCE_MS = 2_000;
const FINGERPRINT_TTL_MS = 60_000;
const DEAD_LETTER_KEY = 'wm-ingest-dead-letter-v1';

type QueueItem = Omit<WorldMemoryIngestRequest, 'title' | 'sourceApp' | 'sourceKind'> & {
  title?: string;
  sourceApp?: string;
  sourceKind?: WorldMemorySourceKind;
};

let queue: WorldMemoryIngestRequest[] = [];
let timer: number | null = null;
let flushChain: Promise<void> = Promise.resolve();
const recentIngestFingerprints = new Map<string, number>();
type CaptureAcceptance={status:'stored-pending'|'session-pending'|'not-retained'|'superseded';sourceId?:string};
const recentCaptureResults=new Map<string,Promise<CaptureAcceptance>>();
const cancelledIngestIds = new Set<string>();
let lifecycleHooksRegistered = false;
const deliveryJournal=new WorldMemoryDeliveryJournal();
const withdrawals=new WorldMemoryWithdrawalDelivery(createWithdrawalJournal(),deleteWorldMemorySource);
type CaptureRef={token:string;durable:boolean};
const captureRefs=new WeakMap<WorldMemoryIngestRequest,CaptureRef>();
const latestCaptures=new Map<string,string>();
const pendingCaptures=new Set<Promise<unknown>>();
let captureError:string|null=null;
let rejectedCaptures=0;
const journalChanged=()=>{if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('world-memory:delivery'));};
function reportCaptureFailure(error:unknown,unretained=true){
  captureError=error instanceof Error?error.message:'Local capture could not be retained.';
  if(unretained)rejectedCaptures++;journalChanged();
}
function releaseCapture(packet:WorldMemoryIngestRequest){
  const ref=captureRefs.get(packet);
  if(packet.id&&ref&&latestCaptures.get(packet.id)===ref.token)latestCaptures.delete(packet.id);
}
function retryPacket(packet:WorldMemoryIngestRequest,metadata:Record<string,unknown>){
  const retry={...packet,metadata:{...packet.metadata,...metadata}},ref=captureRefs.get(packet);
  if(ref)captureRefs.set(retry,ref);return retry;
}



function ingestFingerprint(packet: WorldMemoryIngestRequest) {
  // Local coalescing is only an efficiency hint. The server recomputes the
  // same semantic identity and remains the correctness authority. Include
  // structured metadata, facets, chunks, and image fields so a meaningful
  // update is not silently discarded while an older packet is queued.
  return stableHash([packet.id || '', worldMemoryContentHash(packet),worldMemoryPolicyRevision(packet)].join('\n'));
}

function pruneIngestFingerprints(now = Date.now()) {
  recentIngestFingerprints.forEach((seenAt, key) => {
    if (now - seenAt > FINGERPRINT_TTL_MS) {recentIngestFingerprints.delete(key);recentCaptureResults.delete(key);}
  });
  while(recentIngestFingerprints.size>MAX_QUEUE_ITEMS){const key=recentIngestFingerprints.keys().next().value!;recentIngestFingerprints.delete(key);recentCaptureResults.delete(key);}
}

function readDeadLetter(): WorldMemoryIngestRequest[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(DEAD_LETTER_KEY);
    if (!raw) return [];
    if(raw.length>32*1024*1024)throw Error('Oversized legacy recovery cache');
    const parsed = JSON.parse(raw);
    if(!Array.isArray(parsed))throw Error('Malformed legacy recovery cache');
    return parsed;
  } catch {
    captureError='The legacy recovery cache could not be read. Its original bytes were preserved.';
    return [];
  }
}

function replaceDeadLetter(packets: WorldMemoryIngestRequest[]) {
  if (typeof window === 'undefined') return;
  try {
    if (packets.length) {
      window.localStorage.setItem(DEAD_LETTER_KEY, JSON.stringify(packets));
    } else {
      window.localStorage.removeItem(DEAD_LETTER_KEY);
    }
    window.dispatchEvent(new CustomEvent('world-memory:dead-letter', { detail: { count: packets.length } }));
  } catch (error) {
    reportCaptureFailure(Error('Legacy recovery cleanup failed. Its original records were preserved.'),false);
    throw error;
  }
}

function retireLegacyForStagedSource(sourceId:string){
  const previous=readDeadLetter(),remaining=previous.filter(packet=>deriveWorldMemorySourceId(packet)!==sourceId);
  if(remaining.length!==previous.length)replaceDeadLetter(remaining);
}

function notifyWorldMemoryInvalidated(sourceIds: string[] | null) {
  if (typeof window === 'undefined') return;
  const detail: WorldMemorySourceInvalidation | { type: 'invalidated'; at: number } = sourceIds?.length
    ? { type: 'invalidated', version: 1, at: Date.now(), scope: 'sources', sourceIds }
    : { type: 'invalidated', at: Date.now() };
  sendMemoryChange(detail);
}

function registerWorldMemoryLifecycleHooks() {
  if (lifecycleHooksRegistered || typeof window === 'undefined') return;
  lifecycleHooksRegistered = true;
  if (typeof BroadcastChannel !== 'undefined') {
    listenForMemoryChanges();
    window.addEventListener('storage', (event) => {
      if (event.key === DEAD_LETTER_KEY) {
        window.dispatchEvent(new CustomEvent('world-memory:dead-letter', { detail: { count: readDeadLetter().length } }));
      }
    });
  }
  const onUnloadFlush = () => {
    // The journal already owns pending data. Do not bypass revision ownership
    // with an unvalidated keepalive request during teardown.
    void flushQueuedWorldMemoryNow();
  };
  window.addEventListener('pagehide', onUnloadFlush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') onUnloadFlush();
  });
  window.addEventListener('online', () => {
    window.dispatchEvent(new CustomEvent('world-memory:dead-letter', { detail: { count: readDeadLetter().length } }));
  });
  // Dead letters are intentionally not replayed during app boot. A previous
  // automatic replay retried every stored packet (and each packet's own retry
  // budget) while the operator was simply changing routes. When storage or the
  // runtime was unhealthy this produced a request storm that made the whole UI
  // appear frozen. The Settings recovery action remains the explicit replay
  // boundary, so failed packets are preserved without taxing normal startup.
}

async function flushWorldMemoryQueueOnce(prioritySourceId?: string) {
  // A targeted caller has already awaited this source's durable staging. Other
  // captures must not hold that explicit save behind an unrelated upload.
  if (!prioritySourceId) await Promise.allSettled([...pendingCaptures]);
  else {
    const index = queue.findIndex(packet => packet.id === prioritySourceId);
    if (index > 0) queue.unshift(...queue.splice(index, 1));
  }
  const batch = queue.splice(0, MAX_FLUSH_BATCH);
  if (!batch.length) return;
  const failed: WorldMemoryIngestRequest[] = [];
  const deadLetter: WorldMemoryIngestRequest[] = [];
  let delivered=0;
  let deliveredSources: string[] | null = [];
  // SQLite-backed ingestion is serialized server-side. Sending eight writes at
  // once only creates lock/contention pressure and starves interactive reads.
  // A tiny sequential batch keeps background capture moving without producing
  // the route-switching CPU and latency spikes seen with Promise.all fan-out.
  for (const packet of batch) {
    if (packet.id && cancelledIngestIds.has(packet.id)) continue;
    const bridgeAttempts = Number((packet.metadata as any)?.bridgeAttempts || 0);
    const ref=captureRefs.get(packet);
    try {
      if(ref?.durable&&packet.id&&!await deliveryJournal.current(packet.id,ref.token)){releaseCapture(packet);continue;}
      const result = await ingestWorldMemory(packet);
      const sourceId = deriveWorldMemorySourceId(packet);
      // If the host reports a different identity, keep the event unscoped.
      if (result.source?.id !== sourceId) deliveredSources = null;
      else deliveredSources?.push(sourceId);
      delivered++;
      setMemoryDeliveryPhase(packet.id,'committed');
      if(ref?.durable&&packet.id){
        try{await deliveryJournal.complete(packet.id,ref.token);}catch(error){reportCaptureFailure(error,false);}
      }
      releaseCapture(packet);journalChanged();
    } catch (error) {
      if (packet.id && cancelledIngestIds.has(packet.id)) continue;
      if(error instanceof WorldMemoryDeliveryRetired){
        setMemoryDeliveryPhase(packet.id,'superseded','A newer version or a withdrawal replaced this save.');
        // A host-confirmed newer version/withdrawal settles only this obsolete
        // delivery token. Never replay it as a new observation or restore data.
        if(ref?.durable&&packet.id){try{await deliveryJournal.complete(packet.id,ref.token);}catch(journalError){reportCaptureFailure(journalError,false);}}
        releaseCapture(packet);journalChanged();continue;
      }
      const status=Number((error as {status?:number})?.status||0);
      const failureCode=error instanceof MemoryJournalError?'local-journal':status?'http-'+status:'transport';
      // 507: Memory's room for complete copies is full. The answer says what to do; a retry cannot help before that.
      const needsAction=error instanceof MemoryJournalError||[400,401,403,404,409,410,413,422,429,507].includes(status);
      console.warn('World memory ingest failed', {
        sourceId: packet.id,
        sourceApp: packet.sourceApp,
        attempt: bridgeAttempts + 1,
        error,
      });
      const failureMessage=error instanceof Error ? error.message : String(error);
      if (!needsAction&&bridgeAttempts + 1 < MAX_PACKET_RETRIES) setMemoryDeliveryPhase(packet.id,'staged','Memory is unreachable right now; this save will retry.');
      else setMemoryDeliveryPhase(packet.id,'held',failureMessage||'Memory refused this save. Your local copy is kept.');
      if (!needsAction&&bridgeAttempts + 1 < MAX_PACKET_RETRIES) {
        failed.push(retryPacket(packet,{
            bridgeAttempts: bridgeAttempts + 1,
            lastBridgeError: error instanceof Error ? error.message : String(error),
            lastBridgeFailureAt: new Date().toISOString(),
            bridgeFailureCode:failureCode,
        }));
      } else {
        deadLetter.push(retryPacket(packet,{
            bridgeAttempts: bridgeAttempts + 1,
            deadLetteredAt: new Date().toISOString(),
            lastBridgeError: error instanceof Error ? error.message : String(error),
            bridgeFailureCode:failureCode,
        }));
      }
    }
  }
  const activeDeadLetter = deadLetter.filter((packet) => !packet.id || !cancelledIngestIds.has(packet.id));
  if(activeDeadLetter.length)await preserveFailedCaptures(activeDeadLetter);
  if (failed.length) {
    const activeFailed = failed.filter((packet) => !packet.id || !cancelledIngestIds.has(packet.id));
    const retry=mergeWorldMemoryRetries(queue,activeFailed,MAX_QUEUE_ITEMS);
    queue=retry.queue;
    // Capacity pressure must not silently slice retry packets off the queue.
    // They use the existing explicit recovery boundary instead. Its separate
    // durable capacity/quota limitations remain visible recovery work.
    if(retry.deferred.length)await preserveFailedCaptures(retry.deferred);
  }
  if (delivered) notifyWorldMemoryInvalidated(deliveredSources);
  if (queue.length) scheduleWorldMemoryFlush();
}

async function preserveFailedCaptures(packets:WorldMemoryIngestRequest[]){
  for(const packet of packets){
    const ref=captureRefs.get(packet);
    if(ref?.durable&&packet.id){
      try{await deliveryJournal.requireRecovery(packet.id,ref.token,String(packet.metadata?.bridgeFailureCode||'capacity-deferred'),packet);}catch(error){reportCaptureFailure(error,false);}
      releaseCapture(packet);
    }else {
      reportCaptureFailure(Error(packet.policy?.retention==='session'
        ?'Session-only Memory sync failed. This change cannot be recovered after restart; repeat its source action.'
        :'A capture has no durable delivery receipt. Repeat its source action.'));
      releaseCapture(packet);
    }
  }
  journalChanged();
}

async function flushWorldMemoryQueue(prioritySourceId?: string) {
  const flush = () => flushWorldMemoryQueueOnce(prioritySourceId);
  flushChain = flushChain.then(flush, flush);
  return flushChain;
}

function scheduleWorldMemoryFlush() {
  if (typeof window === 'undefined' || timer != null) return;
  timer = window.setTimeout(() => {
    timer = null;
    void flushWorldMemoryQueue();
  }, FLUSH_DELAY_MS);
}

/** F-075: a capture over the journal's packet bound keeps its complete packet as an
 * encrypted, content-addressed original; the journal and canonical source carry
 * a bounded reference, never a truncated copy. The embedding index reads the
 * referenced JSON original. Captures whose grants/retention cannot be represented
 * by the originals store are not moved there and keep the
 * journal's explicit size rejection. Existing source-file references are never
 * overwritten: multiple-original admission needs its own lifecycle contract. */
const CAPTURE_REFERENCE_EXCERPT_CHARS=4_000;
export async function referenceOversizedCapture(packet:WorldMemoryIngestRequest,retain:(file:File,signal:AbortSignal)=>Promise<{id:string;sha256:string;bytes:number}>=async(file,signal)=>(await import('../../../platform/workspace/client/originalClient')).retainOriginal(file,signal)):Promise<WorldMemoryIngestRequest>{
  const bytes=new TextEncoder().encode(JSON.stringify(packet)).byteLength;
  if(bytes<=MEMORY_JOURNAL_LIMITS.packetBytes-8_192)return packet;
  // A Files envelope must remain the exact structured adapter payload. An excerpt
  // would fail its receipt after orphaning a second copy in Originals.
  if(packet.sourceApp==='files'&&packet.sourceKind==='app_data')return packet;
  if(packet.sensitivity==='restricted'||packet.policy?.sensitivity==='restricted'||packet.policy?.exportPolicy==='prohibited'||(packet.policy?.retention&&packet.policy.retention!=='indefinite'))return packet;
  if(packet.metadata?.originalId)throw Error('This large capture has an attached file. Memory could not save it without replacing that file; existing files were not changed.');
  // The bridge-generated receipt time remains on the canonical reference. It
  // must not mint a different content-addressed original on each unchanged replay.
  // No nested/source fields are normalized or removed from the saved packet.
  const sourcePacket=packet.metadata?.bridge==='client_world_memory_queue_v1'
    ?{...packet,metadata:Object.fromEntries(Object.entries(packet.metadata).filter(([key])=>key!=='bridge'&&key!=='capturedAt'))}:packet;
  const complete=JSON.stringify(sourcePacket);
  const name=String(packet.title||packet.id||'capture').replace(/[\\/\u0000-\u001f\u007f:]/g,'-').trim().slice(0,150)+'.json';
  const excerpt=packet.text.slice(0,CAPTURE_REFERENCE_EXCERPT_CHARS);
  const {chunks,...rest}=packet;
  const reference=(original:{id:string;sha256:string;bytes:number})=>({...rest,
    text:excerpt?excerpt+(packet.text.length>excerpt.length?'…':''):packet.title||'Retained capture',
    metadata:{...(packet.metadata||{}),originalId:original.id,originalSha256:original.sha256,originalBytes:original.bytes,
      referencedCapture:{format:'gods-eye.capture-original/v1',reason:'exceeds-journal-packet-bound',capturedBytes:bytes,...(chunks?.length?{producerChunkCount:chunks.length}:{})}}});
  // Do not upload an original if its reference still cannot fit the journal.
  // Original IDs are UUIDs; reserve a generous ID budget before committing bytes.
  if(new TextEncoder().encode(JSON.stringify(reference({id:'x'.repeat(256),sha256:'0'.repeat(64),bytes:bytes}))).byteLength>MEMORY_JOURNAL_LIMITS.packetBytes-8_192)throw Error('Capture metadata is too large to save safely. Existing records were not changed.');
  const original=await retain(new File([complete],name,{type:'application/json'}),AbortSignal.timeout(120_000));
  return reference(original);
}

export function queueWorldMemoryIngest(item: QueueItem):Promise<CaptureAcceptance>|undefined {
  if (typeof window === 'undefined') return;
  if (item.id) cancelledIngestIds.delete(item.id);
  registerWorldMemoryLifecycleHooks();
  let text:string;
  try{
    text = typeof item.text === 'string' ? item.text : item.chunks?.length ? item.chunks.map(chunk=>chunk.text).join('\n\n') : serializeWorldMemoryCapture((item as any).data ?? item.metadata ?? item);
  }catch(error){
    reportCaptureFailure(error);
    return Promise.resolve({status:'not-retained',sourceId:item.id});
  }
  if (!text.trim()) return;
  let packet: WorldMemoryIngestRequest = {
    id: item.id,
    title: item.title || `${item.sourceApp || 'app'} memory packet`,
    sourceApp: item.sourceApp || 'app',
    sourceKind: item.sourceKind || 'app_data',
    scopeKey: item.scopeKey || 'global',
    projectId: item.projectId || null,
    datasetId: item.datasetId || null,
    sensitivity: item.sensitivity || 'internal',
    text,
    chunks: item.chunks,
    createdAt: item.createdAt,
    tags: item.tags || [],
    labels: item.labels || [],
    entities: item.entities || [],
    policy: item.policy,
    metadata: {
      ...(item.metadata || {}),
      bridge: 'client_world_memory_queue_v1',
      capturedAt: new Date().toISOString(),
    },
  };
  try{packet=JSON.parse(JSON.stringify(packet));}
  catch(error){reportCaptureFailure(error);return Promise.resolve({status:'not-retained',sourceId:item.id});}
  packet.id=deriveWorldMemorySourceId(packet);
  const now=Date.now(),fingerprint=ingestFingerprint(packet);pruneIngestFingerprints(now);
  if(now-(recentIngestFingerprints.get(fingerprint)||0)<INGEST_COALESCE_MS&&recentCaptureResults.has(fingerprint))return recentCaptureResults.get(fingerprint);
  const token=crypto.randomUUID();latestCaptures.set(packet.id,token);
  // Staged before it can be sent, so a fast commit can never be overwritten by a late 'staged'.
  setMemoryDeliveryPhase(packet.id,'staged');

  const enqueuePacket = (readyPacket: WorldMemoryIngestRequest) => {
    if (readyPacket.id && cancelledIngestIds.has(readyPacket.id)) return;
    if(latestCaptures.get(packet.id!)!==token)return;
    const ref=captureRefs.get(packet);if(ref)captureRefs.set(readyPacket,ref);
    if (readyPacket.id) queue = queue.filter((existing) => existing.id !== readyPacket.id);
    if(queue.length>=MAX_QUEUE_ITEMS){void preserveFailedCaptures([readyPacket]);return;}
    if(readyPacket.id&&typeof indexedDB!=='undefined')void withdrawals.supersede(readyPacket.id);
    queue.push(readyPacket);
    scheduleWorldMemoryFlush();
  };

  const stage:Promise<CaptureAcceptance>=(async()=>{
    try{
      const sessionOnly=packet.policy?.retention==='session';
      if(sessionOnly){if(typeof indexedDB!=='undefined')await deliveryJournal.cancel(packet.id!);}
      else{
        const referenced=await referenceOversizedCapture(packet);
        if(referenced!==packet){const ref=captureRefs.get(packet);if(ref)captureRefs.set(referenced,ref);packet=referenced;}
        await deliveryJournal.stage(packet,token);
      }
      captureRefs.set(packet,{token,durable:!sessionOnly});
      if(cancelledIngestIds.has(packet.id!)||latestCaptures.get(packet.id!)!==token)return {status:'superseded' as const};
      try{retireLegacyForStagedSource(packet.id!);}
      catch{
        releaseCapture(packet);journalChanged();
      return {status:sessionOnly?'session-pending' as const:'stored-pending' as const,sourceId:packet.id};
      }
      journalChanged();
      enqueuePacket(packet);
      return {status:sessionOnly?'session-pending' as const:'stored-pending' as const,sourceId:packet.id};
    }catch(error){
      if(latestCaptures.get(packet.id!)===token)latestCaptures.delete(packet.id!);
      reportCaptureFailure(error);
      setMemoryDeliveryPhase(packet.id,'held',error instanceof Error?error.message:'This save could not be staged for Memory. Your local copy is kept.');
      return {status:'not-retained' as const,sourceId:packet.id};
    }
  })();
  pendingCaptures.add(stage);void stage.finally(()=>pendingCaptures.delete(stage));
  recentIngestFingerprints.set(fingerprint,now);recentCaptureResults.set(fingerprint,stage);
  void stage.then(result=>{if(result.status==='not-retained'&&recentCaptureResults.get(fingerprint)===stage){recentIngestFingerprints.delete(fingerprint);recentCaptureResults.delete(fingerprint);}});
  return stage;

}

export async function cancelQueuedWorldMemoryIngest(sourceId: string) {
  if (!sourceId) return;
  cancelledIngestIds.add(sourceId);
  setMemoryDeliveryPhase(sourceId,'cancelled');
  if (cancelledIngestIds.size > MAX_QUEUE_ITEMS) {
    const oldest = cancelledIngestIds.values().next().value;
    if (oldest) cancelledIngestIds.delete(oldest);
  }
  queue = queue.filter((packet) => packet.id !== sourceId);
  latestCaptures.delete(sourceId);
  recentIngestFingerprints.clear();recentCaptureResults.clear();
  replaceDeadLetter(readDeadLetter().filter((packet) => deriveWorldMemorySourceId(packet) !== sourceId));
  // If this source is already inside a network flush, wait for that request to
  // settle before the caller issues DELETE. This makes deletion the final
  // server-side operation and prevents an in-flight ingest from resurrecting it.
  await Promise.allSettled([...pendingCaptures]);
  await flushChain.catch(() => undefined);
  queue = queue.filter((packet) => packet.id !== sourceId);
  if(typeof indexedDB!=='undefined')await deliveryJournal.cancel(sourceId);
  journalChanged();
}

export async function deleteWorldMemorySourceFromBridge(sourceId: string, reason = 'client_source_removed', hard = false):Promise<WithdrawalOutcome|undefined> {
  if (typeof window === 'undefined' || !sourceId) return;
  try { await cancelQueuedWorldMemoryIngest(sourceId); }
  catch (error) { console.warn('World memory capture cancellation failed', { sourceId, error }); }
  // F-020: the removal is journaled before the request and completed on confirmation.
  const outcome=await withdrawals.withdraw(sourceId, reason, hard);
  journalChanged();
  return outcome;
}

/** Operator undo of a withdrawal. An unsent removal is cancelled first, so a
 * journaled retry cannot withdraw the record again after it is restored. */
export async function restoreWorldMemorySourceFromBridge(sourceId: string,expectedMemoPin?:string) {
  if (typeof window === 'undefined' || !sourceId) return;
  await withdrawals.supersede(sourceId);
  journalChanged();
  return restoreWorldMemorySource(sourceId,expectedMemoPin);
}

/** A source-specific flush is for a caller that already awaited its staging.
 * It moves only that source ahead of the bounded queue; delivery stays serial. */
export function flushQueuedWorldMemoryNow(prioritySourceId?: string) {
  if (timer != null && typeof window !== 'undefined') {
    window.clearTimeout(timer);
    timer = null;
  }
  return flushWorldMemoryQueue(prioritySourceId);
}

/** Other canonical-write journals (for example inspector entity/link edits)
 * report into the one Memory sync status and recovery action, so the operator
 * sees a single notice rather than one per writer. */
export interface MemoryDeliveryParticipant{
  status():Promise<{waiting:number;held:number;failureCounts:Record<string,number>;error:string|null}>;
  /** Explicit recovery: retry held writes. Returns how many were requeued. */
  recover():Promise<number>;
}
const participants=new Set<MemoryDeliveryParticipant>();
export function registerMemoryDeliveryParticipant(participant:MemoryDeliveryParticipant){
  participants.add(participant);
  return()=>{participants.delete(participant);};
}
const memoryDeliveryParticipants=()=>[...participants];
registerMemoryDeliveryParticipant({status:()=>withdrawals.status(),recover:()=>withdrawals.recover()});
// The inspector entity/link delivery queue ships in this chunk: one Memory
// delivery owner, and no extra shared chunk for every route to preload.
export {EntityMemoryDelivery,createEntityMemoryJournal} from './entityMemoryDelivery';

export async function getWorldMemoryDeliveryStatus(){
  let persisted=0,bytes=0,recoverable=0,failureCounts:Record<string,number>={};
  try{
    const status=await deliveryJournal.status();persisted=status.items;bytes=status.bytes;
    failureCounts=status.failureCounts;
    recoverable=status.ids.filter(id=>!latestCaptures.has(id)).length;
  }catch(error){captureError=error instanceof Error?error.message:'Local delivery status is unavailable.';}
  let error=captureError;
  for(const participant of memoryDeliveryParticipants()){
    try{
      const other=await participant.status();
      persisted+=other.waiting+other.held;recoverable+=other.waiting+other.held;error=error||other.error;
      for(const [code,count] of Object.entries(other.failureCounts))failureCounts[code]=(failureCounts[code]||0)+count;
    }catch(participantError){error=error||(participantError instanceof Error?participantError.message:'Local delivery status is unavailable.');}
  }
  return {persisted,bytes,recoverable:recoverable+readDeadLetter().length,rejectedCaptures,failureCounts,error};
}
export function acknowledgeMemoryCaptureFailure(){captureError=null;rejectedCaptures=0;journalChanged();}

/** Explicit local inspection only. No source text, replay, model or network call. */
export async function inspectPausedMemoryChanges(){
  return (await deliveryJournal.recover(20)).filter(entry=>entry.state==='recovery').map(entry=>({
    id:entry.id,sourceApp:entry.packet.sourceApp,code:entry.failureCode||'unknown',
    reason:typeof entry.packet.metadata?.lastBridgeError==='string'?entry.packet.metadata.lastBridgeError.slice(0,1000):'This older capture did not retain its failure message. Resume once to record the current reason; the original stays local.',
  }));
}

async function sendAgain(entries:Awaited<ReturnType<typeof deliveryJournal.recover>>){
  let count=0;
  for(const entry of entries){
    if(queue.length>=MAX_QUEUE_ITEMS)break;
    if(latestCaptures.has(entry.id)||cancelledIngestIds.has(entry.id))continue;
    const packet={...entry.packet,metadata:{...entry.packet.metadata,bridgeAttempts:0}};
    latestCaptures.set(entry.id,entry.token);captureRefs.set(packet,{token:entry.token,durable:true});
    queue.push(packet);count++;
  }
  if(count){await flushQueuedWorldMemoryNow();if(queue.length)scheduleWorldMemoryFlush();}
  return count;
}

let finishing:Promise<void>|undefined;
/** Saves that a closing window left unsent go out once when the app is there again: at most twenty, one after the other
 * (22 Dec 2026: "2 saved changes waiting to sync" stood over the controls after a restart, though nothing had failed). A
 * save that Memory refused, or could not take after its tries, waits for the person's own step as before. A row of the
 * last seconds can still be in another window's hands. */
export function finishUnsentMemoryChanges(){
  return finishing??=(async()=>{try{await sendAgain(await deliveryJournal.recover(20,true,Date.now()-3_000));}catch(error){reportCaptureFailure(error,false);}journalChanged();})();
}

/** Explicit recovery of refused saves: reopening the app cannot replay paid or network work.
 * Recover at most twenty journal records per action, without another model run. */
export async function recoverWorldMemoryDeliveries(){
  await Promise.allSettled([...pendingCaptures]);
  await migrateLegacyDeadLetters();
  let count=await sendAgain(await deliveryJournal.recover());
  for(const participant of memoryDeliveryParticipants())count+=await participant.recover();
  journalChanged();return count;
}


/** Legacy localStorage failures migrate only during explicit recovery. Keep
 * each original until an encrypted journal row is committed. A newer journal
 * capture supersedes its older legacy predecessor without another admission. */
async function migrateLegacyDeadLetters(){
  const migrated=new Set<string>();
  for(const legacy of readDeadLetter().slice(0,20)){
    if(legacy.policy?.retention==='session'){
      captureError='A legacy session-only capture is not eligible for persistent recovery. It remains in the old cache for inspection.';
      continue;
    }
    const packet={...legacy,id:deriveWorldMemorySourceId(legacy)};
    if(latestCaptures.has(packet.id))continue;
    if(!await deliveryJournal.ownership(packet.id))await deliveryJournal.stage(packet,crypto.randomUUID());
    migrated.add(ingestFingerprint(legacy));
  }
  if(migrated.size)replaceDeadLetter(readDeadLetter().filter(packet=>!migrated.has(ingestFingerprint(packet))));
}
