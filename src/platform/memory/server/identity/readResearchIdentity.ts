import type Database from 'better-sqlite3';
import {compatibleResearchIdentifier,normalizeResearchIdentifier,type ResearchIdentifier,type ResearchIdentityMatch} from '../../../../shared/researchIdentity';
import {worldMemoryObjectSourceLivenessSql} from '../worldMemoryReadPolicySql';
/** Bounded exact-identifier suggestions in the unscoped local research workspace.
 * Private/project/dataset records are not cross-matched into a local import. */
export function readResearchIdentityMatches(db:Database.Database,entityType:string,input:ResearchIdentifier,objectId?:string):ResearchIdentityMatch[]{
 const identifier=normalizeResearchIdentifier(input);
 if(!compatibleResearchIdentifier(entityType,identifier.kind))throw Error('Identifier namespace does not match this record type.');
 const value=identifier.kind==='domain'?'LOWER(TRIM(identifier.value))':identifier.kind==='ticker'?'UPPER(TRIM(identifier.value))':'TRIM(identifier.value)';
 const rows=db.prepare(`SELECT o.id,o.display_label,o.revision,(SELECT COUNT(*) FROM intel_world_memory_object_sources os JOIN intel_world_memory_sources s ON s.id=os.source_id WHERE os.object_id=o.id AND s.deleted_at IS NULL) AS source_count
 FROM intel_world_memory_objects o WHERE o.deleted_at IS NULL AND o.kind='entity'
 AND COALESCE(o.project_id,'')='' AND COALESCE(o.dataset_id,'')='' AND o.sensitivity IN ('public','internal')
 AND o.review_status<>'rejected' AND COALESCE(o.quarantine_status,'clear')='clear'
 AND COALESCE(o.epistemic_class,'legacy_candidate') IN ('legacy_candidate','observed_evidence','reviewed_fact','asserted_claim','disputed_claim')
 AND COALESCE(NULLIF(o.subtype,''),json_extract(o.metadata_json,'$.objectType'))=?
 AND ${worldMemoryObjectSourceLivenessSql('o')}
 AND EXISTS(SELECT 1 FROM intel_world_memory_object_sources backing JOIN intel_world_memory_sources original ON original.id=backing.source_id WHERE backing.object_id=o.id AND original.deleted_at IS NULL)
 AND NOT EXISTS(SELECT 1 FROM intel_world_memory_object_redirects redirect WHERE redirect.source_object_id=o.id)
 AND EXISTS(SELECT 1 FROM json_each(o.identifiers_json) identifier WHERE identifier.key=? AND identifier.type='text' AND ${value}=?)
 ${objectId?'AND o.id=?':''} ORDER BY o.display_label,o.id LIMIT 20`).all(entityType,identifier.kind,identifier.value,...(objectId?[objectId]:[])) as Array<{id:string;display_label:string;revision:number;source_count:number}>;
 return rows.map(row=>({objectId:row.id,label:row.display_label,revision:row.revision,sourceCount:row.source_count,entityType,identifier}));
}
