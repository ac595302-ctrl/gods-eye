import type Database from 'better-sqlite3';
import {approvedPolicyRevision} from '../../../features/unified-memory/runtime/worldMemoryEngine';
import {sourcePolicyExpiry} from '../../memory/adapter/sourcePolicy';
import {isReviewedFilesUpgrade} from '../../memory/server/sources/filesLocalModelMigration';
import type {WorldMemorySource,WorldMemoryPolicyEnvelope} from '../../../types/worldMemory';
import type {RetainedOriginal} from '../shared/originals';

function requireDownload(ok:unknown):asserts ok{
 if(!ok)throw Object.assign(Error('This file is unavailable for download. Check the current record or restore it first.'),{statusCode:403});
}

// wm_original:<id> is an independent authority. A memo or report that
// mentions the same original neither owns it nor grants a new download.
function uploadedFileGrant(db:Database.Database,file:RetainedOriginal,live:()=>void){
 const tables=db.prepare(`SELECT count(*) AS n FROM sqlite_schema WHERE type='table'
   AND name IN ('intel_world_memory_sources','intel_world_memory_source_lifecycle','intel_world_memory_tombstones')`).pluck();
 if(!tables.get())return ()=>{live();requireDownload(!file.buildingView&&!tables.get());};
 requireDownload(tables.get()===3);
 const sourceId='wm_original:'+file.id;
 const history=db.prepare(`SELECT 1 FROM intel_world_memory_source_lifecycle WHERE source_id=?
   UNION ALL SELECT 1 FROM intel_world_memory_tombstones WHERE former_source_id=? LIMIT 1`);
 let pinned:string|undefined;
 const read=db.prepare(`SELECT s.project_id AS project,s.dataset_id AS dataset,s.source_app AS app,s.source_kind AS kind,s.scope_key AS scope,
   s.sensitivity,s.content_hash AS hash,s.deleted_at AS deleted,s.quarantine_status AS quarantine,
   CASE WHEN length(CAST(s.metadata_json AS BLOB))<=131072 THEN s.metadata_json END AS data,
   l.source_id AS lifecycle,l.state,l.generation,l.content_revision AS content,l.policy_revision AS policy
   FROM intel_world_memory_sources s LEFT JOIN intel_world_memory_source_lifecycle l ON l.source_id=s.id
   WHERE s.id=?`);
 return ()=>{
  live();
  const row=read.get(sourceId) as {app:string;kind:string;scope:string;project:string|null;dataset:string|null;sensitivity:WorldMemorySource['sensitivity'];hash:string;
    deleted:string|null;quarantine:string;data:string|null;lifecycle:string|null;state:string|null;generation:number|null;
    content:string|null;policy:string|null}|undefined;
  // A newly registered or restored grant requires a new download. Never
  // continue a stream across an ownership or policy transition.
  const currentGrant=JSON.stringify(row??null);
  pinned??=currentGrant;
  requireDownload(pinned===currentGrant);
  // A restricted footprint import is not an unregistered ordinary upload
  // while Files is still reconciling its independent owner.
  if(!row){requireDownload(!file.buildingView&&!history.get(sourceId,sourceId));return;}
  requireDownload(row.app==='files'&&row.kind==='app_data'&&row.scope==='retained-original:'+file.id&&
    row.project===null&&row.dataset===null&&!row.deleted&&row.quarantine==='clear'&&row.data);
  const m=JSON.parse(row.data),p=m?.policyEnvelope as WorldMemoryPolicyEnvelope|undefined;
  const now=Date.now();
  requireDownload(m?.originalId===file.id&&m.sha256===file.sha256&&m.bytes===file.bytes&&
   p&&p.version===1&&p.sensitivity===row.sensitivity&&['public','internal'].includes(p.sensitivity)&&
   (p.approvedBy==='server_policy_v1'||isReviewedFilesUpgrade(db,sourceId,m))&&
   Number.isFinite(Date.parse(p.approvedAt))&&Date.parse(p.approvedAt)<=now&&
   Array.isArray(p.allowedApplications)&&p.allowedApplications.includes('files')&&
   ['allowed','restricted'].includes(p.exportPolicy)&&['indefinite','30_days','1_year'].includes(p.retention)&&
   (p.expiresAt==null||Number.isFinite(Date.parse(p.expiresAt))));
  const expiry=sourcePolicyExpiry(p);
  requireDownload(!expiry||Date.parse(expiry)>now);
  const d=m.worldMemoryDelivery;
  if(d==null){requireDownload(row.lifecycle===null&&!history.get(sourceId,sourceId));return;}
  requireDownload(row.state==='live'&&row.hash===row.content&&row.content===d.contentRevision&&
    row.policy===d.policyRevision&&Number.isSafeInteger(row.generation)&&row.generation===d.generation);
  const current={sourceApp:row.app,scopeKey:row.scope,sensitivity:row.sensitivity,createdAt:p.approvedAt};
  requireDownload(p.approvedBy!=='server_policy_v1'||approvedPolicyRevision(current,p,row.policy)===row.policy);
 };
}

// Only an explicit local copy. Do not use this to authorize model access,
// a remote transfer, or a read of a record merely mentioning the file.
export function originalDownloadCheck(db:Database.Database,file:RetainedOriginal){
 requireDownload(!file.buildingView);
 const active=db.prepare(`SELECT 1 FROM workspace_originals WHERE id=? AND sha256=? AND bytes=?
   AND json_extract(metadata,'$.trashedAt') IS NULL AND json_extract(metadata,'$.role') IS ?`);
 const live=()=>requireDownload(active.get(file.id,file.sha256,file.bytes,file.role??null));
 if(!file.role)return uploadedFileGrant(db,file,live);
 requireDownload(file.role==='map-picture');
 return live; // also passes checkMapParent
}
