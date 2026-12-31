import type Database from 'better-sqlite3';
import {deskReferenceSchema,type DeskReference,type GraphBinding} from '../../../shared/graphReference';
import {deskDigest} from './sources/deskFilingFacts';

export function documentSource(binding:GraphBinding){
  return 'wm_app_data_files_report-studio-'+(binding.kind==='sheet'?'sheet-':'')+binding.documentId;
}
// A positive, revocable device-local authorization. The encrypted verifier
// alone never grants access. This table contains no observations, text or
// raw selection. A withdrawn owner or removed reference invalidates old copies.
export function prepareDeskPermits(db:Database.Database){
  db.exec(`
    CREATE TABLE IF NOT EXISTS intel_desk_document_permits(
      permit TEXT PRIMARY KEY,owner TEXT NOT NULL,witness TEXT NOT NULL,until_ms INTEGER NOT NULL,
      owner_version TEXT, body_original TEXT, body_digest TEXT);
    CREATE INDEX IF NOT EXISTS idx_desk_permits_owner ON intel_desk_document_permits(owner);
    CREATE TRIGGER IF NOT EXISTS desk_permit_deleted AFTER DELETE ON intel_world_memory_sources
      WHEN OLD.source_app='files'
      BEGIN DELETE FROM intel_desk_document_permits WHERE owner=OLD.id; END;
    CREATE TRIGGER IF NOT EXISTS desk_permit_detached AFTER UPDATE OF metadata_json,deleted_at,quarantine_status ON intel_world_memory_sources
      WHEN OLD.source_app='files' AND EXISTS(SELECT 1 FROM intel_desk_document_permits WHERE owner=OLD.id)
      BEGIN
        DELETE FROM intel_desk_document_permits WHERE owner=OLD.id AND
          (NEW.deleted_at IS NOT NULL OR NEW.quarantine_status IS NOT 'clear' OR (
            permit IN (SELECT value FROM json_each(OLD.metadata_json,'$.deskPermits') LIMIT 8)
            AND permit NOT IN (SELECT value FROM json_each(NEW.metadata_json,'$.deskPermits') WHERE type='text' LIMIT 8)));
      END;
  `);
}
export function saveDeskPermit(db:Database.Database,ref:DeskReference,now:number){
  db.transaction(()=>{
    db.prepare('DELETE FROM intel_desk_document_permits WHERE until_ms<=?').run(now);
    if(ref.until<=now||db.prepare('SELECT 1 FROM intel_desk_document_permits LIMIT 1 OFFSET 1023').get())throw Error('Permit unavailable');
    db.prepare('INSERT INTO intel_desk_document_permits(permit,owner,witness,until_ms) VALUES(?,?,?,?)')
      .run(ref.permit,documentSource(ref),deskDigest(ref),ref.until);
  })();
}
export function revokeDeskPermit(db:Database.Database,ref:DeskReference){
  db.transaction(()=>{
    const result=db.prepare('DELETE FROM intel_desk_document_permits WHERE permit=? AND owner=? AND witness=?')
      .run(ref.permit,documentSource(ref),deskDigest(ref));
    // Retrying after a dropped response is safe. A mismatched sidecar must
    // not tell the owner that an active permit was successfully withdrawn.
    if(result.changes===0&&db.prepare('SELECT 1 FROM intel_desk_document_permits WHERE permit=?').get(ref.permit))
      throw Error('Could not confirm revocation.');
  })();
}
// Called inside the existing owner write transaction. A source-only header
// is not evidence that the protected document body was committed.
export function acknowledgeDeskBody(db:Database.Database,owner:string,version:string,payload:unknown){
  const root=payload as {feature?:string;id?:string;content?:{data?:{
    id?:string;graphReferences?:unknown[];answer?:string;graphProtected?:boolean;
    body?:{originalId?:string};deskAnchors?:{permit:string;witness:string}[];
  }}};
  const data=root?.content?.data;
  if(root?.feature!=='files'||typeof data?.id!=='string'||owner!=='wm_app_data_files_'+root.id)return;
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='intel_desk_document_permits'").get())return;
  const ack=db.prepare('UPDATE intel_desk_document_permits SET owner_version=?,body_original=?,body_digest=? WHERE owner=? AND permit=? AND witness=?');
  if(root.id==='report-studio-'+data.id&&Array.isArray(data.graphReferences)&&data.graphReferences.length<=8&&typeof data.answer==='string'){
    const markers=new Map<string,number>();
    for(const m of data.answer.matchAll(/^[ \t]*\x60{3}godseye-graph-ref-v1[ \t]*\r?\n([A-Za-z0-9-]{1,180})[ \t]*\r?\n\x60{3}[ \t]*$/gmi))
      markers.set(m[1],(markers.get(m[1])||0)+1);
    for(const raw of data.graphReferences){
      const check=deskReferenceSchema.safeParse(raw);
      if(!check.success)continue;
      const ref=check.data;
      if(ref.kind==='report'&&ref.documentId===data.id&&markers.get(ref.elementId)===1)
        ack.run(version,null,null,owner,ref.permit,deskDigest(ref));
    }
  }else if(root.id==='report-studio-sheet-'+data.id&&data.graphProtected===true&&
    typeof data.body?.originalId==='string'&&Array.isArray(data.deskAnchors)&&data.deskAnchors.length<=8){
    const original=data.body.originalId;
    const row=db.prepare("SELECT sha256 FROM workspace_originals WHERE id=? AND json_extract(metadata,'$.trashedAt') IS NULL").get(original) as {sha256:string}|undefined;
    if(row)for(const anchor of data.deskAnchors){
      if(typeof anchor?.permit==='string'&&typeof anchor.witness==='string')
        ack.run(version,original,row.sha256,owner,anchor.permit,anchor.witness);
    }
  }
}

export function hasDeskPermit(db:Database.Database,ref:DeskReference,now:number){
  // Fails closed for drafts, superseded saves, protected record withdrawal,
  // Play/Undo of an older version or a copied sidecar under another owner.
  const scope=(ref.kind==='sheet'?'report-studio-sheet:':'report-studio-report:')+ref.documentId;
  const row=db.prepare(`SELECT p.body_original,p.body_digest FROM intel_desk_document_permits p
    JOIN intel_world_memory_sources s ON s.id=p.owner
    JOIN intel_world_memory_source_lifecycle l ON l.source_id=s.id
    JOIN intel_world_memory_objects o ON o.canonical_key='source-record:'||s.id
    WHERE p.permit=? AND p.owner=? AND p.witness=? AND p.until_ms=? AND p.until_ms>?
      AND p.owner_version=s.content_hash AND s.project_id IS NULL AND s.dataset_id IS NULL
      AND EXISTS(SELECT 1 FROM intel_world_memory_payloads WHERE source_id=s.id AND namespace='saved-file-'||s.content_hash)
      AND s.source_app='files'  AND s.scope_key=? AND s.source_kind='app_data'
      AND s.deleted_at IS NULL AND s.quarantine_status='clear' AND s.sensitivity IN ('public','internal')
      AND o.deleted_at IS NULL AND o.quarantine_status='clear' AND o.review_status IN ('verified','unreviewed')
      AND o.subtype=? AND json_extract(o.metadata_json,'$.librarySourceRevision')=s.content_hash
      AND l.state='live' AND l.content_revision=s.content_hash
      AND l.generation=json_extract(s.metadata_json,'$.worldMemoryDelivery.generation')
      AND l.policy_revision=json_extract(s.metadata_json,'$.worldMemoryDelivery.policyRevision')
      AND json_extract(s.metadata_json,'$.policyEnvelope.approvedBy')='server_policy_v1'
      AND json_extract(s.metadata_json,'$.policyEnvelope.modelProcessing')='prohibited'
      AND json_extract(s.metadata_json,'$.policyEnvelope.exportPolicy')='prohibited'
      AND json_extract(s.metadata_json,'$.policyEnvelope.retention')='indefinite'
      AND json_extract(s.metadata_json,'$.policyEnvelope.expiresAt') IS NULL
      AND EXISTS(SELECT 1 FROM json_each(s.metadata_json,'$.policyEnvelope.allowedApplications') WHERE value='report-studio')
      AND json_array_length(s.metadata_json,'$.deskPermits') BETWEEN 1 AND 8
      AND (SELECT COUNT(*) FROM json_each(s.metadata_json,'$.deskPermits') WHERE value=p.permit)=1`)
    .get(ref.permit,documentSource(ref),deskDigest(ref),ref.until,now,scope,ref.kind==='sheet'?'workbook':'report') as {body_original:string|null;body_digest:string|null}|undefined;
  if(!row)return false;
  if(ref.kind==='report')return row.body_original===null;
  return !!row.body_original&&!!db.prepare("SELECT 1 FROM workspace_originals WHERE id=? AND sha256=? AND json_extract(metadata,'$.trashedAt') IS NULL")
    .get(row.body_original,row.body_digest);
}
