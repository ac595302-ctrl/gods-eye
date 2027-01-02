import {listenForMemoryChanges,invalidatedSources,isSeenMedia} from '../../unified-memory/runtime/worldMemoryInvalidation';
import {reportEvidenceRecordIds} from './reportContext';
import { isMapReport, hasGraphReport, markStudioDisplay, requireStudioDraft } from '../contracts/reportScope';
import {appDataSourceId,planAppMemoryWrite,writeAppMemory,writeAppMemoryItem,type AdapterItem,type AdapterPlan,type AppMemoryWriteDeps} from '../../../platform/memory/adapter/appDataAdapter';
import type {RetainedOriginal} from '../../../platform/workspace/shared/originals';
import {studioReportSchema,type StudioReport} from '../contracts/report';
import type {ReceivedAppRecord,RetainedAppRecordRef} from '../../../platform/memory/adapter/appDataReceiver';

/** A Studio report is an analysis artifact: its answer, citations and evidence
 * snapshot belong in canonical Unified Memory, not only in this device's report
 * library. One stable item ID per report, shared with "Save to Files", so a report
 * is one canonical record whose revisions follow its edits. */
export const reportMemoryItemId=(reportId:string)=>'report-studio-'+reportId;
export const reportMemoryScope=(reportId:string)=>'report-studio-report:'+reportId;
// A report starts with its editor and library as readers. Older documents
// keep their existing grants and parent restrictions still intersect these.
const MEMORY={record:'report' as const,labels:['Report Studio'],policy:{allowedApplications:['files','report-studio']}};
const INLINE_LIMIT=1024*1024-4096;

/** The adapter's item timestamp is the canonical source revision number. Memory refuses one number
 * carrying two different payloads (R11-07: a report re-sent after its lineage or payload shape changed,
 * with the same edit time, stayed paused with HTTP 409). Every send therefore gets a fresh number at or
 * after the report's own edit time. The number is not content: an unchanged report under a newer number costs one
 * receipt and no second copy (the store's keptCaptureReceipt; tests/savedCopiesOnce.test.ts). */
export function reportRevisionNumber(report:Pick<StudioReport,'updatedAt'>,now=Date.now()){return Math.max(Math.trunc(report.updatedAt),Math.trunc(now));}
// Backfill, edits and an immediate retry can share a millisecond. Never reuse
// that source revision for different payloads. Keep the deterministic helper
// above for explicit delivery replays, which must retain their original number.
const recentSends = new Map<string, number>();
export function nextReportRevision(report: StudioReport) {
 const revision = Math.max(reportRevisionNumber(report), (recentSends.get(report.id) ?? -1) + 1);
 recentSends.delete(report.id);
 recentSends.set(report.id, revision);
 if (recentSends.size > 512) recentSends.delete(recentSends.keys().next().value);
 return revision;
}
export function reportParentRecords(report: StudioReport) {
 if (report.flowParents && report.mapEvidence) throw Error('Check the map and workflow sources separately.');
 const parentRecordPins = report.flowParents || report.mapEvidence?.parents;
 const parentRecordIds = [...new Set([...reportEvidenceRecordIds(report), ...(parentRecordPins || []).map(pin => pin.objectId)])];
 if (parentRecordPins && parentRecordPins.length !== parentRecordIds.length)
   throw Error('These report sources require separate version checks before saving.');
 return { ...(parentRecordIds.length ? { parentRecordIds } : {}), ...(parentRecordPins ? { parentRecordPins } : {}) };
}
export function studioReportFileItem(report:StudioReport,data:Record<string,unknown>={schema:'gods-eye.report-studio.v1',...report},revision=report.updatedAt):AdapterItem{
 return {id:reportMemoryItemId(report.id),type:'file',scope:reportMemoryScope(report.id),timestamp:Math.max(report.updatedAt,revision),
  content:{name:report.title,type:'report-studio-report',kind:'report-studio-report',data,sourceApp:'Report Studio'},memoryContract:{...MEMORY,...reportParentRecords(report),...(hasGraphReport(report)?{bodyStorage:'source' as const,
    deskPermits:report.graphReferences?.flatMap(ref=>ref.version===2?[ref.permit]:[]),policy:{modelProcessing:'prohibited' as const,exportPolicy:'prohibited' as const,...MEMORY.policy}}:{})}};
}

export const MAP_REPORT_LOCAL_ONLY = 'Saved on this device. Unified Memory has not confirmed this map report edition. Check the saved sources and retry.';
export const MAP_REPORT_DEVICE_SCOPE = 'Saved only on this device. The selected map sources do not grant both Unified Files and Report Studio access.';
export interface ReportMemoryDeps{
 readMapSources?:typeof fetch;
 retainLarge?:AppMemoryWriteDeps['retainLarge'];
 write:(plan:AdapterPlan)=>Promise<unknown>;
 retainOriginal:(file:File,signal:AbortSignal,options?:{role?:'record-body'})=>Promise<RetainedOriginal>;
}
const defaults:ReportMemoryDeps={write:writeAppMemory,retainOriginal:async(file,signal,options)=>(await import('../../../platform/workspace/client/originalClient')).retainOriginal(file,signal,options)};

// A standalone record-body original cannot enforce map or workflow source pins.
// The existing Memory adapter commits a pinned reference before storing the
// complete multipart body under that source. Never fall back if either fails.
async function retainPinnedReport(item: AdapterItem, deps: ReportMemoryDeps, signal: AbortSignal, workflow: boolean, basis?:string|null) {
 const refuse = async (): Promise<never> => { throw Error(workflow
   ? 'The report sources could not be checked. The report stays on this device.' : MAP_REPORT_LOCAL_ONLY); };
 if (!item.memoryContract?.parentRecordPins?.length) return refuse();
 return writeAppMemoryItem('files', item, { memory: { bodyStorage: 'source' } }, {
   write: plan => plan.mode === 'retained' ? deliverReportPlan(plan,deps,basis) : refuse(),
   retainOriginal: refuse,
   // A caller with its own transport must never implicitly use the live one.
   retainLarge: deps === defaults ? undefined : deps.retainLarge ?? refuse,
 }, signal);
}

function deliverReportPlan(plan:AdapterPlan,deps:ReportMemoryDeps,basis?:string|null){
 if(plan.mode==='retained'&&basis!==undefined)plan={...plan,packet:{...plan.packet,metadata:{...plan.packet.metadata,studioWriteBasis:basis}}};
 return deps.write(plan);
}

/** Keep ordinary reports' established inline and original formats. */
export async function retainStudioReport(report:StudioReport,deps:ReportMemoryDeps=defaults,signal:AbortSignal=new AbortController().signal,revision=nextReportRevision(report),basis?:string|null){
 requireStudioDraft(report);
 const full={schema:'gods-eye.report-studio.v1',...report};
 if (hasGraphReport(report)) {
   const refuse = async (): Promise<never> => { throw Error('The protected report stays on this device until Memory can save its reference.'); };
   return writeAppMemoryItem('files', studioReportFileItem(report,full,revision), { memory:{bodyStorage:'source'} }, {
     write: plan => plan.mode === 'retained' ? deliverReportPlan(plan,deps,basis) : refuse(), retainOriginal: refuse,
     retainLarge: deps === defaults ? undefined : deps.retainLarge ?? refuse,
   }, signal);
 }
 // Only a confirmed absence supplies null. A producer-only map pin may
 // support local actions but its intersection would create an unreadable
 // report. Never reinterpret an existing edition or a failed status read.
 if (basis===null && isMapReport(report)) {
   const fetcher=deps===defaults ? fetch : deps.readMapSources;
   if(!fetcher) throw Error(MAP_REPORT_LOCAL_ONLY);
   const {readMapParentPolicies}=await import('./reportActions');
   const policies=await readMapParentPolicies(report.mapEvidence?.parents ?? [],signal,fetcher);
   if(policies.some(policy=>!MEMORY.policy.allowedApplications.every(app=>policy.allowedApplications.includes(app))))
     throw Error(MAP_REPORT_DEVICE_SCOPE);
 }
 if (isMapReport(report) || report.flowParents?.length) return retainPinnedReport(studioReportFileItem(report,full,revision), deps, signal, Boolean(report.flowParents),basis);
 const json=JSON.stringify(full);
 if(new TextEncoder().encode(json).byteLength<=INLINE_LIMIT)return deliverReportPlan(planAppMemoryWrite('files',studioReportFileItem(report,full,revision)),deps,basis);
 const original=await deps.retainOriginal(new File([json],'report-'+report.id+'.json',{type:'application/json'}),signal,{role:'record-body'});
 signal.throwIfAborted();
 const reference={schema:'gods-eye.report-studio.v1',id:report.id,title:report.title,question:report.question,createdAt:report.createdAt,updatedAt:report.updatedAt,
  citationCount:report.citations?.length||0,originalId:original.id,originalSha256:original.sha256,originalBytes:original.bytes,
  ...(report.basedOn?{basedOn:report.basedOn}:{}),note:'The complete report (answer, citations and evidence snapshot) is the referenced original.'};
 return deliverReportPlan(planAppMemoryWrite('files',studioReportFileItem(report,reference,revision)),deps,basis);
}

// Offline migration helper only. No default writer: a partial/empty catalog
// is never permission to replace a report from a legacy browser snapshot.
export const REPORT_MEMORY_MARKER_KEY='gods-eye:report-studio:memory-retained:v2';
export async function backfillStudioReports(reports:StudioReport[],storage:Pick<Storage,'getItem'|'setItem'>,deps:ReportMemoryDeps,
 onMapFailure?:(report:StudioReport)=>void){
 let marker:Record<string,number>={};
 try{const parsed=JSON.parse(storage.getItem(REPORT_MEMORY_MARKER_KEY)||'{}');if(parsed&&typeof parsed==='object')marker=parsed;}catch{marker={};}
 const result={retained:0,failed:[] as string[]};
 for(const report of reports){
  if(marker[report.id]===report.updatedAt)continue;
  try{
   const outcome=await retainStudioReport(report,deps) as {fileProof?:{sourceId:string;objectId:string}} | undefined;
   if(outcome?.fileProof?.sourceId!==appDataSourceId('files',reportMemoryItemId(report.id))||!outcome.fileProof.objectId)
     throw Error('No confirmed receipt for this report.');
   marker[report.id]=report.updatedAt;result.retained++;
  }
  catch(error){
   result.failed.push(report.id+': '+(error instanceof Error?error.message:String(error)));
   if (isMapReport(report)) onMapFailure?.(report);
  }
 }
 try{storage.setItem(REPORT_MEMORY_MARKER_KEY,JSON.stringify(marker));}catch{/* marker is an optimisation only */}
 return result;
}

/** The read-back half: Report Studio's library is filled from the canonical
 * records, so a report survives a cleared browser profile or another window.
 * Browser storage stays a quick cache. A report too large for an inline record
 * is read from its referenced original and checked against its recorded hash. */
export interface ReportReadDeps{
 list:(input:{limit:number;topic:string;signal?:AbortSignal})=>Promise<RetainedAppRecordRef[]>;
 receive:<T>(ref:RetainedAppRecordRef,decode:(payload:unknown)=>T|null,signal?:AbortSignal)=>Promise<ReceivedAppRecord<T>>;
 original:(id:string,signal?:AbortSignal)=>Promise<string>;
}
class MissingStudioBody extends Error{
 constructor(readonly pin:string,readonly hash:string,readonly bytes:number){
  super('The saved report is missing its body. Retry delivery from the device that saved this edition.');
 }
}
async function studioRead(ref:RetainedAppRecordRef,signal?:AbortSignal,pin?:string){
 const result=await fetch('/api/world-memory/studio/open',{method:'POST',cache:'no-store',redirect:'error',credentials:'same-origin',
  headers:{'Content-Type':'application/json'},body:JSON.stringify({recordId:ref.recordId,sourceId:ref.sourceId,namespace:ref.namespace,pin}),signal});
 if(result.status===409&&pin===undefined){
  const pending=await result.json().catch(()=>null);
  if(pending?.code==='studio_body_pending'&&typeof pending.pin==='string'&&/^[a-f0-9]{64}$/.test(pending.pin)&&
    typeof pending.sha256==='string'&&/^[a-f0-9]{64}$/.test(pending.sha256)&&Number.isSafeInteger(pending.bytes)&&pending.bytes>0)
    throw new MissingStudioBody(pending.pin,pending.sha256,pending.bytes);
 }
 if(!result.ok)throw Error('Report Studio needs access to this edition and its sources. Review the saved record in Unified Files.');
 const json=await result.json();
 if(!/^[a-f0-9]{64}$/.test(json?.pin)||pin&&pin!==json.pin)throw Error('This saved edition changed.');
 return json;
}
const pins=new WeakMap<RetainedAppRecordRef,Access>();
type Access={ref:RetainedAppRecordRef;pin:string;expiresAt:number|null;parents:boolean;sources:readonly string[]};
const views=new WeakMap<StudioReport,Access>();
export const studioReportPin=(report:StudioReport)=>views.get(report)?.pin;
export const studioReportRef=(report:StudioReport)=>views.get(report)?.ref;
export function checkStudioDisplay(report:StudioReport,signal?:AbortSignal){
 const access=views.get(report);
 if(!access)throw Error('The saved report has no current display receipt.');
 if(access.expiresAt!==null&&access.expiresAt<=Date.now())throw Error('The saved report expired.');
 return studioRead(access.ref,signal,access.pin);
}
export type StudioReportStatus={state:'absent'}|{state:'available';recordId:string;sourceId:string;namespace:string;pin:string;expiresAt:number|null};
export async function readStudioStatus(reportId:string,signal?:AbortSignal,purpose:'display'|'local'|'outbound'|'model'='display',expectedPin?:string|null):Promise<StudioReportStatus>{
 const response=await fetch('/api/world-memory/studio/status',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',signal,
  headers:{'Content-Type':'application/json'},body:JSON.stringify({reportId,purpose,expectedPin})});
 const result=await response.json().catch(()=>null);
 if(!response.ok)throw Error(typeof result?.error==='string'?result.error:'The current saved report could not be verified.');
 if(result?.state==='absent'&&expectedPin!==undefined&&expectedPin!==null)throw Error('The saved report disappeared.');
 if(result?.state==='absent')return result;
 if(result?.state!=='available'||result.sourceId!==appDataSourceId('files',reportMemoryItemId(reportId))||
    typeof result.recordId!=='string'||!/^saved-file-(?:[a-f0-9]{16}|[a-f0-9]{64})$/.test(result.namespace)||!(/^[a-f0-9]{64}$/).test(result.pin)||
    expectedPin!==undefined&&expectedPin!==result.pin)throw Error('The saved report changed or could not be verified.');
 return result;
}
export async function readStudioStatusBody(status:Extract<StudioReportStatus,{state:'available'}>,signal?:AbortSignal):Promise<StudioReport>{
 const result=await readOne({...status,title:'Saved report'},readDefaults,signal);
 if(!result.report||studioReportPin(result.report)!==status.pin)throw Error('The saved report changed or could not be verified.');
 return result.report;
}
// Only an explicit delivery attempt may fill a missing body. Reads and
// previews stay side-effect free. Reuse the adapter's selected byte sequence
// without queueing a header, minting a save number or attaching an original.
export async function readStudioDeliveryBody(status:Extract<StudioReportStatus,{state:'available'}>,
 report:StudioReport,signal:AbortSignal,stillCurrent:()=>boolean){
 try{return await readStudioStatusBody(status,signal);}
 catch(error){
  if(!(error instanceof MissingStudioBody)||error.pin!==status.pin||
    status.sourceId!==appDataSourceId('files',reportMemoryItemId(report.id)))throw error;
  requireStudioDraft(report);
  const refuse=():never=>{throw Error('This device copy does not match the pending report edition. Review the record in Unified Files.');};
  let attempted=false;
  await writeAppMemoryItem('files',studioReportFileItem(report),{memory:{bodyStorage:'source'}},{
   write:async plan=>{if(plan.mode!=='retained'||plan.packet.id!==status.sourceId)refuse();},
   retainOriginal:async()=>refuse(),
   retainLarge:async(sourceId,namespace,text)=>{
    const body=new Blob([text]);
    if(sourceId!==status.sourceId||namespace!=='large-'+error.hash.slice(0,32)||
       body.size!==error.bytes||await sha256Hex(text)!==error.hash||!stillCurrent())refuse();
    signal.throwIfAborted();
    const response=await fetch('/api/world-memory/sources/'+encodeURIComponent(sourceId)+'/large-payload?namespace='+namespace,{
      method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',signal,body,
      headers:{'Content-Type':'application/octet-stream','If-Match':'"'+status.pin+'"'}});
    // A simultaneous delivery may have filled the exact same header.
    if(!response.ok&&response.status!==409)throw error;
    attempted=true;
   },
  },signal);
  if(!attempted||!stillCurrent())refuse();
  const found=await readStudioStatusBody(status,signal);
  if(!sameStudioReport(report,found)||!stillCurrent())refuse();
  await readStudioStatus(report.id,signal,'display',status.pin);
  return found;
 }
}

export function watchStudioReport(item:StudioReport,retire:()=>void){
 const view=views.get(item);
 if(!view||typeof window==='undefined')return ()=>{};
 const release=listenForMemoryChanges();
 const known=new Set(view.sources);
 let expiry:ReturnType<typeof setTimeout>|undefined;
 let disposed=false;
 const changed=(event:Event)=>{
  if(isSeenMedia(event))return;
  const ids=invalidatedSources(event);
  if(ids&&!ids.some(id=>known.has(id)))return;
  retire();
 };
 const expire=()=>{
  if(view.expiresAt===null||disposed)return;
  const ms=view.expiresAt-Date.now();
  if(ms<=0)retire();else expiry=setTimeout(expire,Math.min(ms,2_147_483_647));
 };
 queueMicrotask(expire);
 window.addEventListener('world-memory:invalidated',changed);
 return ()=>{
  disposed=true;clearTimeout(expiry);release();
  window.removeEventListener('world-memory:invalidated',changed);
 };
}

const readDefaults:ReportReadDeps={
 list:async input=>(await import('../../../platform/memory/adapter/appDataReceiver')).listRetainedAppRecords('files',input),
 receive:async(ref,decode,signal)=>{
  const result=await studioRead(ref,signal),value=decode(result.body);
  if(value===null)throw Error('This saved report format cannot be opened.');
  if(result.expiresAt!==null&&(!Number.isFinite(result.expiresAt)||result.expiresAt<=Date.now()))throw Error('This report expired.');
  if(!Array.isArray(result.witnessSources)||result.witnessSources.length<1||result.witnessSources.length>2002||
    !result.witnessSources.includes(ref.sourceId)||result.witnessSources.some((id:unknown)=>typeof id!=='string'||id.length>256))throw Error('The exact retained source witness is invalid.');
  pins.set(ref,{ref,pin:result.pin,expiresAt:result.expiresAt,parents:result.parents===true,sources:result.witnessSources});
  return {status:'received',contract:'unified-memory-receive/v1',ref,value} as const;
 },
 original:async()=>{throw Error('The checked report owner has not resolved its complete original.');},
};
type RetainedReport={report:StudioReport}|{reference:{originalId:string;originalSha256:string;id:string}};
const asRecord=(value:unknown):Record<string,any>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,any>:{};
/** Exactly a report or a reference to one; anything else is unsupported, never coerced. */
export function decodeRetainedReport(payload:unknown):RetainedReport|null{
 const root=asRecord(payload),data=[asRecord(root.content).data,asRecord(asRecord(root.data).content).data,root.data].map(asRecord).find(item=>item.schema==='gods-eye.report-studio.v1');
 if(!data)return null;
 const {schema:_schema,...rest}=data;
 if(typeof rest.originalId==='string'&&typeof rest.originalSha256==='string'&&typeof rest.id==='string')return {reference:{originalId:rest.originalId,originalSha256:rest.originalSha256,id:rest.id}};
 const parsed=studioReportSchema.safeParse(rest);
 return parsed.success?{report:parsed.data}:null;
}
const sha256Hex=async(text:string)=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(byte=>byte.toString(16).padStart(2,'0')).join('');
/** One report by its ID, for a feature that made it (a workflow run). Null when Memory does not have it any more. */
export async function readRetainedStudioReport(reportId:string,deps:Pick<ReportReadDeps,'receive'|'original'>&{find?:(sourceId:string,signal?:AbortSignal)=>Promise<RetainedAppRecordRef|null>}=readDefaults,signal?:AbortSignal){
 if(deps===readDefaults){const status=await readStudioStatus(reportId,signal);return status.state==='available'?readStudioStatusBody(status,signal):null;}
 const sourceId=appDataSourceId('files',reportMemoryItemId(reportId));
 const ref=await (deps.find??(await import('../../../platform/memory/adapter/appDataReceiver')).findRetainedAppRecord)(sourceId,signal);
 if(!ref)return null;
 if(ref.sourceId!==sourceId)throw Error('Memory returned a different report.');
 const {report,problem}=await readOne(ref,deps,signal);
 if(!report)throw Error(problem);
 signal?.throwIfAborted();
 return report.id===reportId?report:null;
}
async function readOne(ref:RetainedAppRecordRef,deps:Pick<ReportReadDeps,'receive'|'original'>,signal?:AbortSignal):Promise<{report?:StudioReport;problem?:string}>{
 const received=await deps.receive(ref,decodeRetainedReport,signal);
 if(received.status!=='received')return {problem:received.message};
 const mismatch={problem:'The saved report does not match this record.'};
 const id='report' in received.value?received.value.report.id:received.value.reference.id;
 if(!id||ref.sourceId!==appDataSourceId('files',reportMemoryItemId(id)))return mismatch;
 if('report' in received.value){
  const pin=pins.get(ref);
  if(pin)views.set(received.value.report,pin);
  return {report:markStudioDisplay(received.value.report)};
 }
 const {originalId,originalSha256}=received.value.reference,text=await deps.original(originalId,signal);
 if(await sha256Hex(text)!==originalSha256)throw Error('Its original does not match the recorded hash.');
 const full=decodeRetainedReport({data:JSON.parse(text)});
 if(deps===readDefaults){
  const pin=pins.get(ref);
  if(!pin)throw Error('The report has no source receipt.');
  await studioRead(ref,signal,pin.pin);
  if(full&&'report' in full)views.set(full.report,pin);
 }
 if(full&&'report' in full&&full.report.id!==id)return mismatch;
 return full&&'report' in full?{report:markStudioDisplay(full.report)}:{problem:'the saved format is not readable.'};
}
export async function readRetainedStudioReports(deps:ReportReadDeps=readDefaults,signal?:AbortSignal){
 const refs=await deps.list({limit:200,topic:MEMORY.labels[0],signal});
 const reports:StudioReport[]=[],unavailable:string[]=[];
 let remaining=4*1024*1024;
 for(const ref of refs){
  signal?.throwIfAborted();
  try{
   const {report,problem}=await readOne(ref,deps,signal);
   signal?.throwIfAborted();
   if(report){
    remaining-=new TextEncoder().encode(JSON.stringify(report)).byteLength;
    if(remaining<0){unavailable.push('Only part of this library fits in the opening view.');break;}
    reports.push(report);
   }else unavailable.push(`${ref.title}: ${problem}`);
  }catch(error){if(signal?.aborted)throw error;unavailable.push(`${ref.title}: ${error instanceof Error?error.message:String(error)}`);}
 }
 return {reports,unavailable,partial:refs.length>=200||remaining<0};
}
/** Newer revision wins, by report ID. Local-only reports stay. */
export function mergeStudioReports(local:StudioReport[],retained:StudioReport[]){
 const byId=new Map(local.map(report=>[report.id,report]));
 let added=0;
 for(const report of retained){const current=byId.get(report.id);if(!current||report.updatedAt>current.updatedAt){byId.set(report.id,report);added++;}}
 return {reports:[...byId.values()].sort((a,b)=>b.updatedAt-a.updatedAt),added};
}

// Neither queue admission nor another save of this source confirms this body.
// The schema and JSON persistence may reorder fields or omit an undefined
// property. Compare bounded JSON structurally without serializing two entire
// report bodies on each delivery check. Array order, including citations, matters.
function sameReportValue(a:unknown,b:unknown):boolean{
 if(a===b)return true;
 if(!a||!b||typeof a!=='object'||typeof b!=='object')return false;
 if(Array.isArray(a)||Array.isArray(b))
   return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((value,i)=>sameReportValue(value,b[i]));
 const left=a as Record<string,unknown>,right=b as Record<string,unknown>;
 const keys=Object.keys(left).filter(key=>left[key]!==undefined);
 return keys.length===Object.keys(right).filter(key=>right[key]!==undefined).length&&
   keys.every(key=>Object.hasOwn(right,key)&&sameReportValue(left[key],right[key]));
}
export const sameStudioReport=(a:StudioReport,b:StudioReport)=>
 a.id===b.id&&a.updatedAt===b.updatedAt&&sameReportValue(a,b);

export async function confirmStudioReport(report:StudioReport,admission:unknown,signal:AbortSignal,
 wait: (sourceId:string,signal:AbortSignal)=>Promise<{phase:string}>=async(id,abort)=>
  (await import('../../unified-memory/runtime/memoryDeliveryState')).waitForMemoryDelivery(id,abort),
 read:(id:string,signal:AbortSignal)=>Promise<StudioReport|null>=(id,abort)=>readRetainedStudioReport(id,undefined,abort),
 confirmed?:(report:StudioReport)=>void){
 const receipt=admission as {sourceId?:string;status?:string}|undefined;
 const sourceId=appDataSourceId('files',reportMemoryItemId(report.id));
 signal.throwIfAborted();
 if(receipt?.sourceId!==sourceId||!['stored-pending','session-pending'].includes(receipt.status||''))return false;
 if((await wait(sourceId,signal)).phase!=='committed')return false;
 signal.throwIfAborted();
 const found=await read(report.id,signal);
 signal.throwIfAborted();
 if(!found||!sameStudioReport(report,found))return false;
 confirmed?.(found);return true;
}


// The action gate is requested only for a genuine local draft. A source
// receipt (and each inherited source's live permissions) is checked at the
// action; an independently authored file with no retained inputs stays usable.
const checkedLocal=new WeakMap<StudioReport,{pin:string;digest:string}>();
export async function requireLocalStudioAction(report:StudioReport,purpose:'local'|'outbound'|'model',signal:AbortSignal){
 requireStudioDraft(report);
 const status=await readStudioStatus(report.id,signal,purpose);
 if(status.state==='absent'){
  if(reportParentRecords(report).parentRecordIds?.length&&!isMapReport(report))
   throw Error('Save and verify this report’s source edition in Unified Memory before sharing or using a model.');
  return;
 }
 const bodyDigest=await sha256Hex(JSON.stringify(report)), previous=checkedLocal.get(report);
 if(previous?.pin!==status.pin||previous.digest!==bodyDigest){
  const found=await readStudioStatusBody(status,signal);
  if(!sameStudioReport(report,found))throw Error('The local draft differs from its saved edition. Confirm the current edition in Unified Memory before this action.');
  checkedLocal.set(report,{pin:status.pin,digest:bodyDigest});
 }
 await readStudioStatus(report.id,signal,purpose,status.pin);
 signal.throwIfAborted();
}
