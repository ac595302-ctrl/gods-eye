import {canonicalWorldMemoryRelationKey} from '../../../features/unified-memory/runtime/worldMemoryEngine';
import {hierarchyRelationKey} from './hierarchy/hierarchyWrite';
import {worldGraphPins} from './worldGraphPins';
import type Database from 'better-sqlite3';
import type {IntelRuntimeStore} from './intelRuntimeStore';
import {resolveWorldMemoryReadPolicy,worldMemoryReadPolicyFingerprint} from '../../../features/unified-memory/runtime/worldMemoryReadPolicy';
import {graphHandoffRequestSchema,type GraphHandoffRequest,type GraphRecord,type GraphRelation,type ResolvedGraphHandoff} from '../../../shared/graphHandoff';
import {sourceMetadataAnchor} from '../../../shared/worldMetadataAnchor';
import {hierarchySchemeSpec,normalizeHierarchyBoundary} from '../../../shared/memoryHierarchy';
import {editorKey} from './identity/editorConnections';
import {GraphRefusal,hashGraphProof,requireGraphInput,selectionProof} from './graphSelectionProof';

type Db=Pick<Database.Database,'prepare'>;
type ObjectRow={id:string;canonical_key:string;display_label:string;kind:string;subtype:string|null;
  metadata_json:string;revision:number;review_status:string;epistemic_class:string;sensitivity:string;
  project_id:string|null;dataset_id:string|null;created_at:string;owned:number|null;
  version:number|null;last_operation:string|null;reset:string|null;authority:string|null};
type EdgeRow={id:string;relation_key:string;source_object_id:string;target_object_id:string;revision:number;
  relation_type:string;direction:string;label:string;status:string;epistemic_status:string;validation_status:string;
  hierarchy_scheme:string|null;valid_from:string|null;valid_to:string|null;metadata_json:string;origin_source_id:string|null;created_at:string};
const allowed=(values:readonly string[],value:string)=>values.includes('*')||values.includes(value);
const token=(value:string)=>typeof value==='string'&&/^[a-zA-Z0-9_.:-]{1,100}$/.test(value);
function boundary(value:unknown,stated:unknown){
  if(value==null){requireGraphInput(stated==null);return null;}
  requireGraphInput(typeof value==='string'&&value.length<=40&&value.length>0);
  if(value.includes('T'))normalizeHierarchyBoundary(value.slice(0,10));
  const parsed=normalizeHierarchyBoundary(value);
  requireGraphInput(parsed);
  if(stated==null||stated===parsed.precision)return parsed;
  if(stated==='unknown')return {...parsed,precision:'unknown' as const};
  // The hierarchy stores a sortable start boundary alongside the stated
  // precision. A month must actually begin on day one of that month.
  requireGraphInput(stated==='month'||stated==='year');
  const original=normalizeHierarchyBoundary(parsed.value.slice(0,stated==='year'?4:7));
  requireGraphInput(original&&original.value===parsed.value);
  return original;
}
// Internal only. A trusted transfer owner binds an exact format. Public
// display callers cannot select or receive the export-only projection.
export function resolveSnapshot(store:IntelRuntimeStore,input:GraphHandoffRequest,now:number,format?:string,native=false){
  if(native){
    requireGraphInput(!format&&input.consumer&&input.origin==='neural-map',403);
    requireGraphInput(input.records.length<=12&&input.relations.length<=20,422);
  }
  requireGraphInput(!input.consumer||!format,403);
  const relationKeys:string[]=[];
  let internal=false;
  const db=(store as unknown as {db:Db}).db;
  const policy=resolveWorldMemoryReadPolicy(input.scope);
  const proof=selectionProof(db,input,now,!!format,native);
  // Only the private utility process can enter native mode. Never decrypt any
  // personal field or interpret a renderer approval flag.
  function operation(id:string){
    const row=db.prepare(`SELECT result_json,fingerprint FROM intel_world_memory_entity_operations
      WHERE id=? AND undone_by IS NULL AND length(CAST(result_json AS BLOB))<=32768`).get(id) as
      {result_json:string;fingerprint:string}|undefined;
    requireGraphInput(row,403);
    proof.authority.push(['editor',id,row.fingerprint,hashGraphProof(row.result_json)]);
    return JSON.parse(row.result_json) as {undone?:boolean;records:{id:string;stamp:string}[];
      links:{id:string;revision:number;endpointIds:string[];stamp:string}[]};
  }
  function proveCurrentEdit(row:ObjectRow){
    // Undo intentionally clears last_operation to prevent undoing twice.
    // Only the exact reset operation can witness the new edition.
    const restored=row.last_operation==='';
    const id=restored?row.reset:row.last_operation;
    requireGraphInput(id,403);
    const receipt=operation(id);
    const stamp=hashGraphProof([row.authority,row.created_at,row.version,row.last_operation,row.reset]);
    requireGraphInput((receipt.undone===true)===restored&&receipt.records.some(r=>r.id===row.id&&r.stamp===stamp),403);
  }
  const editors=new Map<string,string>();
  const safeLabel=(label:string)=>label.trim().length>0&&label.length<=100&&!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(label);
  const mapPins=input.records.flatMap(r=>r.mapPin?[r.mapPin]:[]);
  if(mapPins.length){
    requireGraphInput(!format&&input.origin==='world-map'&&input.destination==='neural-map'&&
      mapPins.length===input.records.length&&input.relations.length===0);
    requireGraphInput(JSON.stringify(worldGraphPins(store,mapPins))===JSON.stringify(mapPins));
  }
  const object=db.prepare(`SELECT o.id,o.canonical_key,o.kind,o.subtype,o.display_label,o.revision,
      o.review_status,o.epistemic_class,o.sensitivity,o.metadata_json,o.project_id,o.dataset_id,o.created_at,e.owned,
      e.version,e.last_operation,e.authority,r.operation AS reset
    FROM intel_world_memory_objects o LEFT JOIN intel_world_memory_entity_edits e ON e.object_id=o.id
    LEFT JOIN intel_world_memory_annotation_resets r ON r.object_id=o.id
    WHERE o.id=? AND o.deleted_at IS NULL AND o.quarantine_status='clear'
      AND o.sensitivity IN ('public','internal') AND length(CAST(o.metadata_json AS BLOB))<=131072
      AND length(CAST(o.display_label AS BLOB)) BETWEEN 1 AND 2048`);
  const owned=new Set<string>();
  const items:GraphRecord[]=input.records.map(req=>{
    const row=object.get(req.objectId) as ObjectRow|undefined;
    requireGraphInput(row&&row.id===req.objectId&&row.revision===req.expectedRevision&&
      allowed(policy.objectReviewStatuses,row.review_status)&&allowed(policy.objectEpistemicClasses,row.epistemic_class)&&
      token(row.kind)&&token(row.epistemic_class)&&(!row.subtype||token(row.subtype)));
    const meta=proof.metadata(row.metadata_json);
    if(native){
      requireGraphInput(row.owned===1&&row.version&&row.sensitivity==='internal'&&
        row.epistemic_class==='asserted_claim'&&!row.project_id&&!row.dataset_id&&meta.originClass==='operator'&&
        Object.keys(meta).every(key=>['sourceApp','originClass','descriptionBasis','eventTime'].includes(key))&&
        row.authority===hashGraphProof([row.id,row.revision,row.sensitivity,[]])&&safeLabel(row.display_label),403);
      editors.set(row.id,row.authority);
      requireGraphInput(row.canonical_key==='operator-entity:'+row.id,403);
    }else if(input.consumer){
      requireGraphInput(!row.owned&&!row.version&&!row.last_operation&&!row.reset,403);
      // A new publisher edition can precede projection into the old graph record.
      // The stable record alone cannot prove this title is still current.
      if(row.subtype==='news_article'||row.canonical_key.startsWith('upstream:evidence:canonical-news-article:')){
        requireGraphInput(typeof meta.canonicalArticleId==='string'&&typeof meta.canonicalRevisionId==='string'&&
          typeof meta.originSourceId==='string'&&row.canonical_key==='upstream:evidence:canonical-news-article:'+meta.canonicalArticleId.toLowerCase()&&
          db.prepare(`SELECT 1 FROM intel_news_articles a
            CROSS JOIN intel_news_memory_projections p ON p.revision_id=a.current_revision_id AND p.projection_policy='candidate_only'
            CROSS JOIN intel_world_memory_promotion_decisions d INDEXED BY idx_memory_promotion_batch_target
              ON d.batch_id=p.promotion_batch_id AND d.candidate_type='object' AND d.canonical_target_id=?
            WHERE a.id=? AND a.current_revision_id=? AND p.world_memory_source_id=?
              AND p.status='projected' AND p.promoted_at IS NOT NULL AND coalesce(p.review_status,'')!='rejected' LIMIT 1`)
            .get(row.id,meta.canonicalArticleId,meta.canonicalRevisionId,meta.originSourceId));
      }
    }
    const operator=row.owned===1&&row.canonical_key==='operator-entity:'+row.id;
    if(operator){
      requireGraphInput(row.version&&row.last_operation!==null&&row.authority&&meta.sourceApp==='manual'&&
        ['operator','model_extraction'].includes(String(meta.originClass)));
      if(native||!row.last_operation)proveCurrentEdit(row);
      owned.add(row.id);
    }else requireGraphInput(!row.owned&&!row.canonical_key.startsWith('operator-entity:'));
    if(row.sensitivity==='internal'||operator)internal=true;
    // Bind edit and undo generations without reading any protected_json.
    proof.authority.push(['edition',row.version,row.last_operation,row.reset,row.authority]);
    const witness=proof.witness(req,meta,null,operator);
    if(meta.librarySourceRevision!=null)requireGraphInput(witness.sourceIds.some(s=>
      s.sourceId===meta.originSourceId&&s.version===meta.librarySourceRevision));
    proof.authority.push(['record',row.canonical_key,row.created_at,row.project_id,row.dataset_id,row.sensitivity,operator]);
    if(req.mapPin?.article)requireGraphInput(req.mapPin.article.id===meta.canonicalArticleId&&
      req.mapPin.article.revision===meta.canonicalRevisionId&&req.mapPin.sourceId===meta.originSourceId);
    // A public publication is evidence of reporting, not a recorded location.
    const point=native||req.mapPin?.article?undefined:sourceMetadataAnchor(meta,'geographic').coordinate;
    if(req.mapPin)requireGraphInput(witness.sourceIds.some(s=>s.sourceId===req.mapPin!.sourceId&&s.version===req.mapPin!.version));
    return {...witness,...(req.mapPin?{mapPin:req.mapPin}:{}),objectId:row.id,title:row.display_label,kind:row.kind,subtype:row.subtype,
      reviewStatus:row.review_status,epistemicClass:row.epistemic_class,
      location:point?{lat:point.lat,lng:point.lng,basis:'recorded' as const}:null};
  });
  requireGraphInput(format||input.destination!=='world-map'||items.some(item=>item.location),422);
  const byId=new Map(items.map(item=>[item.objectId,item]));
  const edge=db.prepare(`SELECT id,relation_key,source_object_id,target_object_id,revision,relation_type,direction,
    label,status,epistemic_status,validation_status,hierarchy_scheme,valid_from,valid_to,metadata_json,origin_source_id,created_at
    FROM intel_world_memory_relations WHERE id=? AND deleted_at IS NULL AND quarantine_status='clear'
    AND length(CAST(metadata_json AS BLOB))<=131072 AND length(CAST(label AS BLOB)) BETWEEN 1 AND 2048`);
  const dependencies=db.prepare('SELECT kind,dependency FROM intel_world_memory_editor_edge_inputs WHERE relation_id=? LIMIT ?');
  let remaining=8000;
  const relations:GraphRelation[]=input.relations.map(req=>{
    const r=edge.get(req.relationId) as EdgeRow|undefined;
    requireGraphInput(r&&r.id===req.relationId&&r.revision===req.expectedRevision&&
      r.source_object_id===req.sourceObjectId&&r.target_object_id===req.targetObjectId&&
      r.direction===req.direction&&r.relation_type===req.relationType&&r.status===req.status&&
      allowed(policy.relationStatuses,r.status)&&allowed(policy.relationEpistemicStatuses,r.epistemic_status)&&
      ['provisional','asserted','observed','corroborated'].includes(r.epistemic_status)&&
      token(r.relation_type)&&token(r.validation_status)&&!['rejected','invalid','superseded'].includes(r.validation_status));
    const meta=proof.metadata(r.metadata_json);
    const operator=editorKey(r.relation_key);
    if(format||native){
      requireGraphInput(typeof r.relation_key==='string'&&r.relation_key.length>0&&r.relation_key.length<=300);
      // Free-form keys on legacy imports can contain arbitrary private text.
      const generated=r.hierarchy_scheme?
        hierarchyRelationKey(r.hierarchy_scheme,r.source_object_id,r.target_object_id,r.valid_from):
        canonicalWorldMemoryRelationKey({sourceObjectId:r.source_object_id,targetObjectId:r.target_object_id,
          relationType:r.relation_type,direction:req.direction});
      requireGraphInput(r.relation_key===generated||(operator&&/^operator-link:[0-9a-f-]{36}$/.test(r.relation_key)),403);
      relationKeys.push(r.relation_key);
    }
    if(operator){
      internal=true;
      // Operator links are assertions. Prove both endpoint dependencies,
      // without treating the records' sources as evidence for the assertion.
      const rows=dependencies.all(r.id,remaining+1) as {kind:string;dependency:string}[];
      remaining-=rows.length;
      requireGraphInput(remaining>=0,422);
      const expected=new Set<string>();
      const receipt=rows.find(item=>item.kind==='operation');
      if(receipt)expected.add('operation:'+receipt.dependency);
      if(native){
        requireGraphInput(receipt&&safeLabel(r.label)&&r.epistemic_status==='asserted'&&
          (r.hierarchy_scheme==='operator_branch'?Object.keys(meta).every(k=>k==='hierarchy'||k==='confidenceOrigin')&&
            (meta.hierarchy as {basis?:string})?.basis==='operator':
            !r.hierarchy_scheme&&meta.basis==='operator'&&Object.keys(meta).every(k=>['basis','validFrom','validTo','confidenceOrigin'].includes(k))),403);
        const link=operation(receipt.dependency).links.find(e=>e.id===r.id);
        requireGraphInput(link&&link.revision===r.revision&&link.endpointIds?.[0]===r.source_object_id&&
          link.endpointIds[1]===r.target_object_id&&link.stamp===hashGraphProof([
            r.id,r.relation_key,r.revision,r.created_at,r.source_object_id,r.target_object_id,r.relation_type,
            r.direction,r.status,r.epistemic_status,r.validation_status,r.hierarchy_scheme?
              {scheme:r.hierarchy_scheme,validFrom:r.valid_from,validTo:r.valid_to}:null,
            meta.validFrom??null,meta.validTo??null,editors.get(r.source_object_id),editors.get(r.target_object_id)]),403);
      }
      for(const id of [req.sourceObjectId,req.targetObjectId]){
        expected.add('object:'+id);
        if(!owned.has(id))expected.add('foreign:'+id);
        for(const pin of byId.get(id)!.sourceIds)expected.add('source:'+pin.sourceId);
      }
      requireGraphInput(rows.length===expected.size&&rows.every(row=>expected.has(row.kind+':'+row.dependency)));
    }else requireGraphInput(r.hierarchy_scheme!=='operator_branch');
    const witness=proof.witness(req,meta,r.origin_source_id,operator);
    if(r.hierarchy_scheme)requireGraphInput(r.direction==='directed'&&hierarchySchemeSpec(r.hierarchy_scheme)?.relationType===r.relation_type);
    const stated=r.hierarchy_scheme?(meta.hierarchy as {validityPrecision?:{from?:unknown;to?:unknown}})?.validityPrecision:null;
    const from=boundary(r.valid_from??meta.validFrom,stated?.from),to=boundary(r.valid_to??meta.validTo,stated?.to);
    const validFrom=from?.value??null,validTo=to?.value??null;
    requireGraphInput((!validFrom||Date.parse(validFrom)<=now)&&(!validTo||now<Date.parse(validTo)));
    proof.expiresAt(validTo);
    proof.authority.push(['relation',r.relation_key,r.created_at,r.origin_source_id,meta.originSourceId]);
    return {...witness,relationId:r.id,sourceObjectId:r.source_object_id,targetObjectId:r.target_object_id,
      direction:req.direction,relationType:r.relation_type,label:r.label,status:req.status,
      epistemicStatus:r.epistemic_status,validationStatus:r.validation_status,scheme:r.hierarchy_scheme,
      validFrom,validTo,...(from?{validFromPrecision:from.precision}:{}),...(to?{validToPrecision:to.precision}:{}),
      basis:operator?'operator' as const:'source' as const};
  });
  const {version,purpose,stage,origin,destination,scope}=input;
  const policyFingerprint=worldMemoryReadPolicyFingerprint(policy);
  const selected={version,purpose,origin,destination,scope,policyFingerprint,items,relations,expiresAt:proof.expiry(),
    ...(input.consumer?{consumer:input.consumer}:{})};
  // Opaque consistency digest, never a bearer credential. All authority
  // above is checked again on verify, including original Trash and time.
  const proofDigest=hashGraphProof([native?['native-operator-display']:format?['local-export',format]:['display'],selected,proof.authority]);
  requireGraphInput(stage==='prepare'||proofDigest===input.proofDigest);
  const graphRevision=(db.prepare('SELECT value FROM intel_world_memory_graph_revision_cache WHERE id=1').get() as {value?:number}|undefined)?.value;
  requireGraphInput(typeof graphRevision==='number'&&Number.isSafeInteger(graphRevision)&&graphRevision>=0);
  const selection:ResolvedGraphHandoff={...selected,stage,proofDigest,graphRevision,resolvedAt:new Date(now).toISOString()};
  const sensitivity:'internal'|'public'=proof.internal||internal?'internal':'public';
  return {selection,relationKeys,sources:proof.approvedSources,sensitivity};
}

export function resolveGraphHandoff(store:IntelRuntimeStore,body:unknown){
  const parsed=graphHandoffRequestSchema.safeParse(body);
  if(!parsed.success)return {ok:false as const,status:400,error:'Invalid or incomplete graph selection.'};
  try{
    const value=store.withWorldMemoryReadSnapshot(()=>resolveSnapshot(store,parsed.data,Date.now()).selection);
    // A raw display read is not consent to move an operator assertion.
    if(value.origin!==value.destination)requireGraphInput(value.items.every(item=>item.sourceIds.length>0)&&
      value.relations.every(edge=>edge.basis!=='operator'),403);
    requireGraphInput(!value.expiresAt||Date.parse(value.expiresAt)>Date.now());
    return {ok:true as const,value};
  }catch(error){
    // Never echo a protected label, source ID or database exception.
    const failure=error instanceof GraphRefusal?error:new GraphRefusal();
    return {ok:false as const,status:failure.status,error:failure.message};
  }
}
