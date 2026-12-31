import type Database from 'better-sqlite3';
import {createHash} from 'node:crypto';
import type {WorldMemorySource} from '../../../../types/worldMemory';
import {trashOriginalRows} from '../../../workspace/server/originalTrash';
import {restoreWithdrawnAppData} from './appDataRestore';
import type {AppDataTrashOwner} from './appDataTrash';

/** A source file and the record that stands for it leave and return together (21 Dec 2026).
 * Before this, "Move source file to Trash" left its record in Unified Files and in Lens, and moving the record left
 * the file. Only records that are the file are joined to it: a saved file (`wm_original:<id>` or a Files record) and a
 * Lens finding about one picture. A note, memo or report that only attaches the file keeps its own life. */
export const FILE_RECORD_APPS=['files','lens-findings'] as const;
const REASON='user_moved_to_trash',ORIGINAL='wm_original:';
type Db={prepare(sql:string):Pick<Database.Statement,'all'|'get'|'run'>};
type Owner=AppDataTrashOwner;
const ids=(values:readonly unknown[],limit:number)=>[...new Set(values.filter((value):value is string=>typeof value==='string'&&value.length>0&&value.length<=240))].slice(0,limit);

/** Only a retained original's own canonical record and a typed Lens finding
 * about one original establish ownership. Typed memos, notes, reports and
 * generic saved-file records may attach originals independently. */
export const originalOwnerSql=(alias:string)=>`(${alias}.source_kind='app_data' AND (
 (${alias}.source_app='files' AND substr(${alias}.id,1,12)='wm_original:')
 OR (${alias}.source_app='lens-findings' AND
  COALESCE(json_extract(${alias}.metadata_json,'$.recordType'),json_extract(${alias}.metadata_json,'$.type'))='image_finding'
  AND COALESCE(json_array_length(${alias}.metadata_json,'$.originalIds'),0)<=1)))`;

export function originalsOfRecord(source:WorldMemorySource|null):string[]{
 if(!source||source.sourceKind!=='app_data')return [];
 if(source.sourceApp==='files'&&source.id.startsWith(ORIGINAL))return ids([source.id.slice(ORIGINAL.length)],1);
 const meta=source.metadata;
 if(source.sourceApp!=='lens-findings'||(meta.recordType??meta.type)!=='image_finding'||
    (Array.isArray(meta.originalIds)&&meta.originalIds.length>1))return [];
 return ids([meta.originalId],1);
}
const linkedReason=(originalId:string,trashedAt:string)=>'user_moved_with_original:'+
 createHash('sha256').update(JSON.stringify([originalId,trashedAt])).digest('hex');

function originalTrashDate(db:Db,id:string):string|null{
 if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='workspace_originals'").get())return null;
 const row=db.prepare("SELECT json_extract(metadata,'$.trashedAt') at FROM workspace_originals WHERE id=? AND json_extract(metadata,'$.role') IS NULL AND json_extract(metadata,'$.mapParent') IS NULL").get(id) as {at:string|null}|undefined;
 return row?.at||null;
}
/** A record is hidden behind an original only for their exact shared move.
 * Earlier independent or ambiguous withdrawals remain separate recoverable records. */
export function originalMoveMatches(db:Db,originalId:string,reason:string):boolean{
 const at=originalTrashDate(db,originalId);
 return !!at&&reason===linkedReason(originalId,at);
}
export function recordFollowsOriginalInTrash(db:Db,source:WorldMemorySource|null):boolean{
 return !!source?.deletedAt&&originalsOfRecord(source).some(id=>originalMoveMatches(db,id,String(source.deletedReason||'')));
}

function ordinaryOriginal(db:Db,id:string):boolean{
 if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='workspace_originals'").get())return false;
 return !!db.prepare("SELECT 1 FROM workspace_originals WHERE id=? AND json_extract(metadata,'$.role') IS NULL AND json_extract(metadata,'$.mapParent') IS NULL").get(id);
}
function liveRecords(db:Db,originalId:string,except=''):string[]{
 return (db.prepare(`SELECT s.id FROM intel_world_memory_sources s INDEXED BY idx_world_memory_sources_live_summary
  WHERE s.deleted_at IS NULL AND s.source_kind='app_data' AND s.source_app IN ('files','lens-findings') AND ${originalOwnerSql('s')}
  AND s.id<>? AND (s.id=? OR (s.source_app='lens-findings' AND json_extract(s.metadata_json,'$.originalId')=?)) LIMIT 2000`)
  .all(except,ORIGINAL+originalId,originalId) as Array<{id:string}>).map(row=>row.id);
}
function trashedRecords(db:Db,originalId:string,trashedAt:string|undefined):string[]{
 if(!trashedAt||!Number.isFinite(Date.parse(trashedAt)))return [];
 // Only this precise move can carry the records back or permanently delete them.
 return (db.prepare(`SELECT s.id FROM intel_world_memory_sources s INDEXED BY idx_intel_world_memory_sources_deleted
  WHERE s.deleted_at>=? AND s.source_kind='app_data' AND s.source_app IN ('files','lens-findings') AND ${originalOwnerSql('s')}
  AND s.deleted_reason=? AND (s.id=? OR (s.source_app='lens-findings' AND json_extract(s.metadata_json,'$.originalId')=?)) LIMIT 2000`)
  .all(trashedAt,linkedReason(originalId,trashedAt),ORIGINAL+originalId,originalId) as Array<{id:string}>).map(row=>row.id);
}

export function trashRecordsOfFiles(db:Db,owner:Owner,originalIds:string[]):number{
 let moved=0;
 for(const originalId of ids(originalIds,500)){
  const at=originalTrashDate(db,originalId);if(!at)continue;
  for(const sourceId of liveRecords(db,originalId))if(owner.deleteWorldMemorySource(sourceId,{reason:linkedReason(originalId,at)}))moved++;
 }
 return moved;
}
export function restoreRecordsOfFile(db:Db,owner:Owner,originalId:string,trashedAt:string|undefined):number{
 let restored=0;
 for(const sourceId of trashedRecords(db,originalId,trashedAt))if(restoreWithdrawnAppData(owner,sourceId).status==='restored')restored++;
 return restored;
}
export function deleteRecordsOfFile(db:Db,owner:Owner,originalId:string,trashedAt:string|undefined):number{
 let deleted=0;
 for(const sourceId of trashedRecords(db,originalId,trashedAt))if(owner.deleteWorldMemorySource(sourceId,{reason:'user_deleted_forever_from_trash',hard:true}))deleted++;
 return deleted;
}

/** The caller owns a transaction. Move an original only when the chosen
 * record is its last live owning record. Attachment references never confer
 * ownership. Both sides receive the same exact move identity. */
export function moveFileAwareRecordToTrash(db:Db,owner:Owner,source:WorldMemorySource|null):{moved:boolean;files:number}{
 if(!source||source.deletedAt)return {moved:false,files:0};
 const [originalId]=originalsOfRecord(source);
 const at=new Date().toISOString();
 const originalMoved=originalId&&ordinaryOriginal(db,originalId)&&!liveRecords(db,originalId,source.id).length?trashOriginalRows(db,[originalId],true,at):0;
 const moved=owner.deleteWorldMemorySource(source.id,{reason:originalMoved?linkedReason(originalId,at):REASON});
 if(!moved&&originalMoved)throw Error('The file move could not be confirmed.');
 return {moved,files:originalMoved};
}

export interface TrashedSelection{moved:Array<{sourceId:string;title:string}>;files:number;kept:Array<{objectId:string;title:string;reason:'news'|'other-owner'|'made-from-sources'|'gone'}>}
/** Moves chosen library records to Trash. Only saved work moves: a record whose one live source is app data. News,
 * connector records and analysis belong to the feature that keeps them (so does a snapshot seen more than once), and
 * people, places, topics and publishers exist through their sources; each of these is named in `kept` with its reason.
 * `preview` moves nothing: the same answer, shown before the person confirms. */
export function moveRecordsToTrash(db:Db,owner:Owner,objectIds:unknown,preview=false,limit=60):TrashedSelection{
 const result:TrashedSelection={moved:[],files:0,kept:[]};
 const live=db.prepare(`SELECT s.id FROM intel_world_memory_object_sources os JOIN intel_world_memory_sources s ON s.id=os.source_id WHERE os.object_id=? AND s.deleted_at IS NULL LIMIT 3`);
 const record=db.prepare('SELECT kind,subtype,display_label title FROM intel_world_memory_objects WHERE id=? AND deleted_at IS NULL');
 for(const objectId of ids(Array.isArray(objectIds)?objectIds:[],limit)){
  const row=record.get(objectId) as {kind:string;subtype:string|null;title:string}|undefined;
  if(!row){result.kept.push({objectId,title:'',reason:'gone'});continue;}
  const sources=(live.all(objectId) as Array<{id:string}>).map(item=>owner.getWorldMemorySourceById(item.id)).filter((item):item is WorldMemorySource=>Boolean(item)),own=sources[0];
  const news=row.kind!=='entity'&&(/news|article/.test(row.subtype||'')||sources.some(item=>/news|article/.test(item.sourceKind)));
  const reason=news?'news':['entity','event','location','concept'].includes(row.kind)||row.kind==='source'&&!sources.length?'made-from-sources':own?.sourceKind!=='app_data'||sources.length!==1?'other-owner':null;
  if(reason){result.kept.push({objectId,title:row.title,reason});continue;}
  if(preview){result.moved.push({sourceId:own.id,title:row.title});continue;}
  const move=moveFileAwareRecordToTrash(db,owner,own);
  if(!move.moved)continue;
  result.moved.push({sourceId:own.id,title:row.title});result.files+=move.files;
 }
 return result;
}
