import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import type Database from 'better-sqlite3';
import {deskReferenceSchema,type DeskReference} from '../../../shared/graphReference';
import {studioReportSchema} from '../../../features/report-studio/contracts/report';
import {checkGraphWorksheet} from '../../sheets/shared/sheetGraphReference';
import type {SheetData} from '../../sheets/shared/sheetDocument';
import {deskDigest} from './sources/deskFilingFacts';
import {documentSource,hasDeskPermit} from './deskPermit';
import type {IntelRuntimeStore} from './intelRuntimeStore';

type Db=Database.Database;
export type DeskWitnessJob={ref:DeskReference;stamp:string};
type BodyRow={version:string;payload:string;generation:number;policy:string;review:string;revision:number;original:string|null;packed:string|null};
const hash=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
const SHA=/^[a-f0-9]{64}$/;
const LIMIT=8*1024*1024;
const check=(condition:unknown):void=>{if(!condition)throw Error('Desk owner unavailable.');};
type Obj=Record<string,unknown>;
const rec=(value:unknown):Obj=>{check(value&&typeof value==='object'&&!Array.isArray(value));return value as Obj;};

// Must be called on both sides of asynchronous work. The worker is never
// permitted to mint a recipient or use an arbitrary namespace from a request.
export function currentDeskOwner(db:Db,ref:DeskReference){
  check(hasDeskPermit(db,ref,Date.now()));
  const owner=documentSource(ref);
  const row=db.prepare(
    "SELECT s.content_hash version,b.sha256 payload,l.generation,l.policy_revision policy,o.review_status review,o.revision,"+
    " p.body_original original,p.body_digest packed FROM intel_desk_document_permits p"+
    " JOIN intel_world_memory_sources s ON s.id=p.owner"+
    " JOIN intel_world_memory_source_lifecycle l ON l.source_id=s.id"+
    " JOIN intel_world_memory_objects o ON o.canonical_key='source-record:'||p.owner"+
    " JOIN intel_world_memory_payloads b ON b.source_id=p.owner AND b.namespace='saved-file-'||s.content_hash"+
    " JOIN intel_world_memory_object_sources os ON os.object_id=o.id AND os.source_id=s.id"+
    " WHERE p.owner=? AND p.permit=? AND b.byte_size BETWEEN 1 AND 1048576"
  ).get(owner,ref.permit) as BodyRow|undefined;
  if(!row||!SHA.test(row.payload))throw Error('Missing owner body.');
  return {...row,owner,stamp:deskDigest([owner,row])};
}
type Current=ReturnType<typeof currentDeskOwner>;
export type WitnessOriginal={ciphertext:Buffer;iv:Buffer;tag:Buffer};
type Unlock=(row:WitnessOriginal,context:string)=>Buffer;

function reportBody(db:Db,store:IntelRuntimeStore,own:Current,content:Obj){
  const pointer=rec(rec(content.content).data).largePayload;
  if(pointer===undefined)return content;
  const link=rec(pointer),bytes=Number(link.bytes);
  check(typeof link.sha256==='string'&&SHA.test(link.sha256)&&Number.isSafeInteger(bytes)&&bytes>0&&bytes<=LIMIT);
  const namespace='large-'+String(link.sha256).slice(0,32);
  check(namespace===link.namespace);
  const manifest=rec(store.readStructuredMemoryPayload(own.owner,namespace));
  const parts=Number(manifest.parts);
  check(manifest.schema==='gods-eye.memory-payload-parts/v1'&&manifest.sha256===link.sha256&&manifest.bytes===bytes&&
    Number.isSafeInteger(parts)&&parts>=1&&parts<=Math.ceil(LIMIT/150000));
  const counts=db.prepare('SELECT byte_size FROM intel_world_memory_payloads WHERE source_id=? AND namespace=?');
  let size=0;
  for(let i=0;i<parts;i++){
    const row=counts.get(own.owner,namespace+'-p'+i) as {byte_size:number}|undefined;
    check(row&&row.byte_size>0&&row.byte_size<=1048576);
    size+=row!.byte_size;
    check(size<=2*LIMIT);
  }
  const body=rec(store.readLargeMemoryPayload(own.owner,namespace));
  check(deskDigest(body)===link.sha256&&body.feature===content.feature&&body.id===content.id&&body.scope===content.scope);
  return body;
}

function originalBody(db:Db,own:Current,unlock:Unlock){
  check(own.original&&own.packed&&SHA.test(own.packed));
  const row=db.prepare(
    "SELECT o.bytes,o.metadata,b.ciphertext,b.iv,b.tag FROM workspace_originals o JOIN workspace_original_bytes b ON b.id=o.id"+
    " WHERE o.id=? AND o.sha256=? AND o.sealed='binary/v1' AND o.bytes BETWEEN 1 AND ? AND length(b.ciphertext)=o.bytes"+
    " AND length(b.iv)=12 AND length(b.tag)=16 AND length(CAST(o.metadata AS BLOB))<=16384"
  ).get(own.original,own.packed,LIMIT) as WitnessOriginal&{metadata:string;bytes:number}|undefined;
  if(!row)throw Error('Missing worksheet original.');
  const meta=rec(JSON.parse(row.metadata));
  check(!meta.trashedAt&&!meta.mapParent&&meta.role!=='map-picture'&&meta.id===own.original&&
    meta.sha256===own.packed&&meta.bytes===row.bytes);
  const bytes=unlock(row,own.original+':original');
  check(bytes.length===row.bytes&&hash(bytes)===own.packed);
  return bytes;
}

// These pure validators are shared by the worker and the isolated fixtures.
// Only canonical receipt hashes leave this function. No document rows survive.
export function checkSavedDeskBody(ref:DeskReference,content:unknown,compressed?:Buffer):Set<string>{
  const packet=rec(content),body=rec(packet.content),data=rec(body.data);
  const sheet=ref.kind==='sheet',scope=(sheet?'report-studio-sheet:':'report-studio-report:')+ref.documentId;
  check(packet.feature==='files'&&packet.type==='file'&&packet.scope===scope&&
    packet.id===documentSource(ref).slice('wm_app_data_files_'.length)&&data.id===ref.documentId);
  const permits=new Set<string>(),hashes=new Set<string>();
  const add=(raw:unknown)=>{
    const r=deskReferenceSchema.parse(raw);
    check(r.documentId===ref.documentId&&r.kind===ref.kind&&!permits.has(r.permit)&&permits.size<8);
    permits.add(r.permit);hashes.add(deskDigest(r));
  };
  if(!sheet){
    const {schema,...report}=data;
    check(schema==='gods-eye.report-studio.v1'&&body.type==='report-studio-report');
    // Includes one-to-one marker/sidecar correspondence, exact document
    // identity and exclusion of incompatible map and workflow parents.
    const checked=studioReportSchema.parse(report);
    for(const item of checked.graphReferences||[])if(item.version===2)add(item);
  }else{
    const pointer=rec(data.body),bytes=Number(pointer.bytes);
    check(body.type==='report-studio-sheet'&&data.schema==='gods-eye.sheet.v1'&&data.graphProtected===true&&
      pointer.encoding==='gzip+json'&&pointer.originalId===data.originalId&&
      Number.isSafeInteger(bytes)&&bytes>0&&bytes<=LIMIT&&compressed&&compressed.length<=LIMIT);
    const text=gunzipSync(compressed!,{maxOutputLength:bytes});
    check(text.length===bytes&&hash(text)===pointer.sha256);
    const stored=rec(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(text))),doc=rec(stored.doc);
    check(stored.schema===data.schema&&doc.id===ref.documentId&&Array.isArray(doc.sheets)&&doc.sheets.length<=256);
    const ids=new Set<string>();
    for(const item of doc.sheets as unknown[]){
      const tab=rec(item);
      check(typeof tab.id==='string'&&!ids.has(String(tab.id)));ids.add(String(tab.id));
      if(tab.graphReference===undefined)continue;
      check(tab.graphReference&&tab.cells&&Object.keys(rec(tab.cells)).length===0);
      checkGraphWorksheet({id:ref.documentId},item as SheetData);
      if(rec(tab.graphReference).version===2)add(tab.graphReference);
    }
    check(Array.isArray(data.deskPermits)&&data.deskPermits.length===permits.size&&
      data.deskPermits.every(id=>permits.has(id))&&new Set(data.deskPermits).size===permits.size);
  }
  check(hashes.has(deskDigest(ref)));
  return hashes;
}

export function createDeskWitnessReader(db:Db,store:IntelRuntimeStore,unlock:Unlock){
  // Reader-local cache only. Any database change discards even matching bytes.
  const verified=new Map<string,Set<string>>();
  let generation:unknown;
  return (job:DeskWitnessJob)=>{try{return store.withWorldMemoryReadSnapshot(()=>{
    const now=db.pragma('data_version',{simple:true});
    if(now!==generation){verified.clear();generation=now;}
    const ref=deskReferenceSchema.parse(job.ref),own=currentDeskOwner(db,ref);
    check(own.stamp===job.stamp);
    if(!verified.get(own.stamp)?.has(deskDigest(ref))){
      const header=rec(store.readStructuredMemoryPayload(own.owner,'saved-file-'+own.version));
      check(deskDigest(header)===own.payload);
      if(ref.kind==='sheet')check(rec(rec(header.content).data).originalId===own.original);
      const hashes=ref.kind==='sheet'
        ?checkSavedDeskBody(ref,header,originalBody(db,own,unlock))
        :checkSavedDeskBody(ref,reportBody(db,store,own,header));
      if(verified.size>=16)verified.delete(verified.keys().next().value!);
      verified.set(own.stamp,hashes);
    }
    return own.stamp;
  });}catch{throw Error('Desk owner unavailable.');}};
}
