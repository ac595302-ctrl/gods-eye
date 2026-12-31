import {createHash,createHmac,randomBytes} from 'node:crypto';
import type Database from 'better-sqlite3';
import {originalsOfRecord,recordFollowsOriginalInTrash,moveFileAwareRecordToTrash,originalOwnerSql,originalMoveMatches} from './fileTrash';
import {appRecordText} from './appRecordText';
import {readEchoMemoLifecycle,withdrawEchoMemo} from './echoMemoLifecycle';
import {ECHO_DELETE_REASON} from '../../../../shared/echoMemoLifecycle';
import {appMemoryRecordType} from '../../../../shared/memoryRecordContracts';
import {textPreview,valuePreview,type ItemPreview} from '../../../../shared/itemPreview';
import type {RetainedOriginal} from '../../../workspace/shared/originals';
import type {WorldMemorySource} from '../../../../types/worldMemory';
import {appDataRestoreRefusal,isOwnerWithdrawal,restoreWithdrawnAppData,type AppDataRestoreOwner,type RestorableRecord} from './appDataRestore';

/** Unified Memory Trash (3 Dec 2026). Saved app records the operator removed wait in the
 * Recycle Bin until they are restored or deleted forever. This replaces the old "Archive all"
 * button: Settings moves one app's saved records to Trash in small batches, and the Recycle
 * Bin restores or deletes them in small batches. Every read is bounded and every write batch
 * is short, so the server stays responsive on a large store. Only saved app data (source kind
 * app_data) is moved; news, connectors and analysis keep their own owners. */
export const TRASH_BATCH=25;
export const MOVED_TO_TRASH_REASON='user_moved_to_trash';
export const DELETED_FROM_TRASH_REASON='user_deleted_forever_from_trash';
const SCAN_ROWS=2000;
const COUNT_ROWS=5000;

type Db={prepare(sql:string):Pick<Database.Statement,'all'|'get'|'run'>};
export interface AppDataTrashOwner extends AppDataRestoreOwner{
 deleteWorldMemorySource(sourceId:string,input?:{reason?:string;hard?:boolean}):boolean;
}
export interface AppCount{sourceApp:string;count:number}
type VersionedRecord=RestorableRecord&{version:string};
export interface TrashPage{records:VersionedRecord[];next:string|null}
export interface TrashSelection{ids?:string[];sourceApp?:string;cursor?:string;expectedVersion?:string}

const appFilter=(sourceApp?:string)=>typeof sourceApp==='string'&&sourceApp.length>0&&sourceApp.length<=160?sourceApp:undefined;

/** Live saved records per app, from the covering live-summary index (no table reads). */
export function liveAppDataByApp(db:Db):AppCount[]{
 return (db.prepare("SELECT source_app sourceApp, COUNT(*) count FROM intel_world_memory_sources INDEXED BY idx_world_memory_sources_live_summary WHERE deleted_at IS NULL AND source_kind='app_data' GROUP BY source_app ORDER BY count DESC, source_app").all() as AppCount[])
  .map(row=>({sourceApp:String(row.sourceApp),count:Number(row.count)||0}));
}

/** Moves up to one batch of an app's live saved records to Trash. They stay restorable. */
export function moveAppDataToTrash(db:Db,owner:AppDataTrashOwner,sourceApp:string,limit=TRASH_BATCH){
 const app=appFilter(sourceApp);if(!app)throw Object.assign(Error('Choose an app.'),{statusCode:400});
 const size=Math.max(1,Math.min(TRASH_BATCH,limit));
 const ids=(db.prepare("SELECT id FROM intel_world_memory_sources INDEXED BY idx_world_memory_sources_live_summary WHERE deleted_at IS NULL AND source_kind='app_data' AND source_app=? LIMIT ?").all(app,size+1) as Array<{id:string}>).map(row=>row.id);
 let moved=0;
 for(const id of ids.slice(0,size)){
  const source=owner.getWorldMemorySourceById(id);
  if(moveFileAwareRecordToTrash(db,owner,source).moved)moved++;
 }
 return {moved,more:ids.length>size};
}

const invalid=(message:string)=>Object.assign(Error(message),{statusCode:400});
const scope=(app?:string)=>{
 if(app===undefined)return undefined;
 if(!appFilter(app)||!app.trim())throw invalid('Choose a valid app for this request.');
 return app;
};
// A cursor is only a position. Authorize each record again as it is scanned.
// A server restart invalidates old cursors rather than starting a mutation over.
const cursorKey=randomBytes(32);
type Position={deletedAt:string;id:string};
function trashCursor(position:Position,app?:string){
 const body=Buffer.from(JSON.stringify([position.deletedAt,position.id])).toString('base64url');
 const tag=createHmac('sha256',cursorKey).update(JSON.stringify([app??null,body])).digest('base64url');
 return body+'.'+tag;
}
function parseCursor(token:string|null|undefined,app?:string):Position|null{
 if(token==null)return null;
 const error=invalid('This Trash page is no longer available. Refresh the list.');
 if(typeof token!=='string'||token.length>2048||!/^[-_\w]+\.[-_\w]{43}$/.test(token))throw error;
 try{
  const [deletedAt,id]=JSON.parse(Buffer.from(token.split('.')[0],'base64url').toString('utf8'));
  if(typeof deletedAt!=='string'||typeof id!=='string'||!id||trashCursor({deletedAt,id},app)!==token)throw error;
  return {deletedAt,id};
 }catch{throw error;}
}
function trashVersion(source:WorldMemorySource){
 return createHash('sha256').update(JSON.stringify([
  source.id,source.sourceApp,source.scopeKey,source.contentHash,source.deletedAt,source.deletedReason,source.updatedAt,
  source.sensitivity,source.projectId,source.datasetId,source.metadata.worldMemoryDelivery,source.metadata.policyEnvelope,
 ])).digest('hex');
}
function validateVersion(value:unknown){
 if(value!==undefined&&(typeof value!=='string'||!/^[a-f0-9]{64}$/.test(value)))throw invalid('Choose the current Trash edition.');
}

/** One page of saved records in Trash, newest first. Only records Restore accepts are listed
 * (the same rules as Restore). At most SCAN_ROWS withdrawn rows are read per page; next
 * continues the scan. */
export function readTrashedAppData(db:Db,owner:AppDataRestoreOwner,input:{sourceApp?:string;cursor?:string|null;limit?:number}={},now=Date.now()):TrashPage{
 const limit=Math.max(1,Math.min(100,input.limit??50)),app=scope(input.sourceApp);
 let cursor=parseCursor(input.cursor,app),scanned=0;
 const records:VersionedRecord[]=[];
 // A range on the pinned deleted-at index; the cursor form keeps later pages as cheap as the first.
 const query=(after:boolean)=>db.prepare(`SELECT id, deleted_at deletedAt FROM intel_world_memory_sources INDEXED BY idx_intel_world_memory_sources_deleted
  WHERE ${after?'deleted_at<=? AND (deleted_at<? OR id>?)':'deleted_at IS NOT NULL'} AND source_kind='app_data'${app?' AND source_app=?':''}
  ORDER BY deleted_at DESC, id LIMIT 200`);
 const first=query(false),later=query(true);
 while(scanned<SCAN_ROWS){
  const rows=(cursor?later.all(cursor.deletedAt,cursor.deletedAt,cursor.id,...(app?[app]:[])):first.all(...(app?[app]:[]))) as Array<{id:string;deletedAt:string}>;
  for(const row of rows){
   scanned++;cursor={deletedAt:row.deletedAt,id:row.id};
   const source=owner.getWorldMemorySourceById(row.id);
   // A record whose file is in Trash too is that file: it is listed once, as the file, and leaves or returns with it.
   if(source?.deletedAt&&!recordFollowsOriginalInTrash(db,source)&&!appDataRestoreRefusal(owner,source,now))records.push({version:trashVersion(source),sourceId:source.id,title:source.title,sourceApp:source.sourceApp,deletedAt:source.deletedAt,deletedReason:String(source.deletedReason||'')});
   if(records.length>=limit)return {records,next:trashCursor(row,app)};
  }
  if(rows.length<200)return {records,next:null};
 }
 return {records,next:cursor?trashCursor(cursor,app):null};
}

/** What one record in Trash holds, for its preview (21 Dec 2026). Only a record that the list shows is read; nothing is
 * restored. `read` gives the saved envelope when it was kept whole, and the readable text otherwise. */
export function trashedRecordPreview(db:Db,owner:AppDataRestoreOwner,sourceId:string,read:{payload(source:WorldMemorySource):unknown;text(source:WorldMemorySource):string},now=Date.now(),expectedVersion?:string):ItemPreview{
 validateVersion(expectedVersion);
 const source=owner.getWorldMemorySourceById(sourceId),gone=(message:string,statusCode:number)=>Object.assign(Error(message),{statusCode});
 if(!source||source.sourceKind!=='app_data'||!source.deletedAt)throw gone('This record is not in Trash.',404);
 if(recordFollowsOriginalInTrash(db,source))throw gone('This record belongs to an original in Trash. Open the original instead.',409);
 if(expectedVersion!==undefined&&trashVersion(source)!==expectedVersion)throw gone('This record changed. Refresh Trash and choose the current edition.',409);
 const refusal=appDataRestoreRefusal(owner,source,now);if(refusal)throw gone(refusal.message,409);
 const text=read.text(source);
 let payload=read.payload(source);
 if(!payload)try{payload=JSON.parse(text);}catch{/* A text record, or the start of a longer one. */}
 const files=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='workspace_originals'").get()?originalsOfRecord(source).map(id=>db.prepare('SELECT metadata FROM workspace_originals WHERE id=?').get(id) as {metadata:string}|undefined).filter(row=>row!==undefined):[];
 const kept=files[0]?JSON.parse(files[0].metadata) as RetainedOriginal:null,file=kept?{id:kept.id,name:kept.name,mimeType:kept.mimeType,bytes:kept.bytes}:undefined;
 if(!payload||typeof payload!=='object')return {...(text.trimStart().startsWith('{')?{show:'none' as const,note:'This record is too long to show here. Restore it to read it.'}:textPreview(text)),...(file?{file}:{})};
 const outer=payload as Record<string,unknown>,content=outer.content&&typeof outer.content==='object'?outer.content as Record<string,unknown>:outer,data=content.data??content.payload??content;
 const said=appRecordText(String(appMemoryRecordType(source.metadata.recordType)||(source.sourceApp==='files'?'saved_file':'app_snapshot')),payload),own=valuePreview(data);
 // The record's own reader gives the words; the other fields stay below them.
 return {...own,...(said&&own.show!=='picture'?{show:'fields' as const,...(own.text&&own.text.length>said.length?{}:{text:said})}:{}),...(file?{file}:{})};
}

/** Saved records in Trash per app, read from the newest COUNT_ROWS withdrawn rows. Quarantined
 * and owner-withdrawn rows are left out, as in the list; a rare expired record or one whose
 * parent is gone is counted here but not listed. capped means there may be more. */
export function trashedAppDataCounts(db:Db){
 const rows=db.prepare(`SELECT s.id, CASE WHEN ${originalOwnerSql('s')} THEN
  CASE WHEN substr(s.id,1,12)='wm_original:' THEN substr(s.id,13) ELSE json_extract(s.metadata_json,'$.originalId') END END original,
  s.source_app app, COALESCE(s.deleted_reason,'') reason, COALESCE(s.quarantine_status,'clear') quarantine
  FROM intel_world_memory_sources s INDEXED BY idx_intel_world_memory_sources_deleted
  WHERE s.deleted_at IS NOT NULL AND s.source_kind='app_data' ORDER BY s.deleted_at DESC LIMIT ?`).all(COUNT_ROWS) as Array<{id:string;original:string|null;app:string;reason:string;quarantine:string}>;
 const counts=new Map<string,number>();
 for(const row of rows)if(row.quarantine==='clear'&&!isOwnerWithdrawal(row.reason)&&!(row.original&&row.reason.startsWith('user_moved_with_original:')&&originalMoveMatches(db,row.original,row.reason)))counts.set(row.app,(counts.get(row.app)??0)+1);
 const apps=[...counts].map(([sourceApp,count])=>({sourceApp,count})).sort((a,b)=>b.count-a.count||a.sourceApp.localeCompare(b.sourceApp));
 return {apps,total:apps.reduce((sum,app)=>sum+app.count,0),capped:rows.length>=COUNT_ROWS};
}

/** The records one batch acts on: the named IDs (at most one batch), or the next batch of an
 * app's (or all) records in Trash. Named IDs that Restore would refuse are reported, never acted on. */
function selectBatch(db:Db,owner:AppDataRestoreOwner,selection:TrashSelection,now:number){
 validateVersion(selection.expectedVersion);
 if(selection.ids!==undefined){
  if(!Array.isArray(selection.ids)||!selection.ids.length||selection.ids.length>TRASH_BATCH||
     selection.ids.some(id=>typeof id!=='string'||!id.trim()||id.length>240)||
     selection.sourceApp!==undefined||selection.cursor!==undefined||
     selection.expectedVersion!==undefined&&selection.ids.length!==1)throw invalid('Provide one batch of up to 25 record IDs.');
  const ids=[...new Set(selection.ids)];
  const refused:Array<{sourceId:string;message:string}>=[],accepted:string[]=[];
  for(const id of ids){
   const source=owner.getWorldMemorySourceById(id);
   const refusal=!source?{message:'This record is no longer in Trash.'}:source.sourceKind!=='app_data'||!source.deletedAt?{message:'This record is not in Trash.'}:recordFollowsOriginalInTrash(db,source)?{message:'This record is in Trash with its original file. Restore or delete that file.'}:appDataRestoreRefusal(owner,source,now);
   if(refusal)refused.push({sourceId:id,message:refusal.message});
   else if(selection.expectedVersion!==undefined&&source&&trashVersion(source)!==selection.expectedVersion)
    refused.push({sourceId:id,message:'This record changed. Refresh Trash and choose the current edition.'});
   else accepted.push(id);
  }
  return {ids:accepted,refused,next:null};
 }
 if(selection.expectedVersion!==undefined)throw invalid('Choose one record for this version.');
 const page=readTrashedAppData(db,owner,{sourceApp:selection.sourceApp,cursor:selection.cursor,limit:TRASH_BATCH},now);
 return {ids:page.records.map(record=>record.sourceId),refused:[],next:page.next};
}

/** Restores one batch from Trash under the records' original IDs, revisions and policy. */
export function restoreTrashedAppData(db:Db,owner:AppDataTrashOwner,selection:TrashSelection,now=Date.now()){
 const batch=selectBatch(db,owner,selection,now);
 let restored=0;const refused=[...batch.refused];
 for(const id of batch.ids){
  try{
   const result=restoreWithdrawnAppData(owner,id,now);
   if(result.status==='refused')refused.push({sourceId:id,message:result.message});else restored++;
  }catch{refused.push({sourceId:id,message:'This record could not be restored. Refresh Trash to check it.'});}
 }
 return {restored,refused,next:batch.next,more:batch.next!==null};
}

/** Deletes one batch from Trash forever. Memory's hard delete removes the content and keeps
 * only the removal note, so an old copy cannot bring the record back. */
export function deleteTrashedAppData(db:Db,owner:AppDataTrashOwner,selection:TrashSelection,now=Date.now()){
 const batch=selectBatch(db,owner,selection,now);
 let deleted=0;const refused=[...batch.refused];
 for(const id of batch.ids){
  try{
   const source=owner.getWorldMemorySourceById(id);
   const isMemo=source?.metadata.recordType==='memo'&&source.sourceApp==='files';
   const memoId=isMemo?source?.metadata.appDataId:undefined;
   const memo=typeof memoId==='string'?readEchoMemoLifecycle(db,owner,memoId):null;
   const removed=isMemo
    ?memo?.state==='trashed'&&memo.pin&&memo.bodyDigest&&withdrawEchoMemo(db,owner,id,ECHO_DELETE_REASON+memo.pin+'.'+memo.bodyDigest,true)
    :owner.deleteWorldMemorySource(id,{reason:DELETED_FROM_TRASH_REASON,hard:true});
   if(removed)deleted++;
   else refused.push({sourceId:id,message:'This edition could not be confirmed for deletion. Refresh Trash to check it.'});
  }catch{refused.push({sourceId:id,message:'Deletion could not be confirmed. Refresh Trash to check this record.'});}
 }
 return {deleted,refused,next:batch.next,more:batch.next!==null};
}
