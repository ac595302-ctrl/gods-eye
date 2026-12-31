import {editorCreation,editorKey} from './editorConnections';
import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type {IntelRuntimeStore} from '../intelRuntimeStore';
import {pictureCodec} from '../../../media/server/smallPicture';
import {sourcePolicyExpiry} from '../../adapter/sourcePolicy';
import {editorActionSchema,editorCheckSchema,editorLookupSchema,editorOpenSchema,editorTypes,emptyEditorPersonal,editorRef,
  editorRelationLabel,type EditorAction,type EditorBasics,type EditorCommit,type EditorLink,type EditorMatch,
  type EditorPersonal,type EditorRecord,type EditorRef,type EditorSave,type EditorType} from '../../../../shared/entityEditing';
import {normalizeHierarchyBoundary} from '../../../../shared/memoryHierarchy';
import {sanitizeWorldMemoryLabel} from '../../../../features/unified-memory/runtime/worldMemoryEngine';
import {hierarchyRelationKey} from '../hierarchy/hierarchyWrite';
import {refreshHierarchyClosure} from '../hierarchy/hierarchyClosure';
import {normalizeEntityAlias,synchronizeEntitySearchAliases} from './entityIdentity';

type Db=Database.Database;
type Edition={object_id:string;owned:number;version:number;authority:string;updated_at:string;last_operation:string};
type Personal={settings:EditorPersonal;photo?:string};
type Before={basics?:EditorBasics;personal?:Personal};
type LinkWitness={id:string;revision:number;stamp:string;endpointIds?:[string,string]};
type Receipt={records:EditorRef[];added:string[];links:LinkWitness[];touched:EditorRef[];edited?:string;undone?:boolean;affectedRecordIds?:string[]};
type Operation={id:string;fingerprint:string;result_json:string;undone_by:string|null};
type Cipher={seal:(data:unknown)=>string;read:(payload:string)=>unknown};
type WriteLink={from:string;until:string;kind:EditorLink;direction?:'outgoing'|'incoming';label?:string};
type ObjectRecord=NonNullable<ReturnType<IntelRuntimeStore['getWorldMemoryObjectIdentity']>>;
const digest=(data:unknown)=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
const error=(message:string,statusCode=409)=>Object.assign(Error(message),{statusCode});
const conflict=()=>error('This record or its sources changed. Reopen it to review the latest version.');
const date=()=>new Date().toISOString();
const recordType=(object:ObjectRecord):EditorType=>editorTypes.find(type=>type===object.subtype)
  ??(object.kind==='event'||object.kind==='location'?object.kind:object.kind==='evidence'?'document':'other');
const kindOf=(type:EditorType)=>type==='event'||type==='location'?type:type==='document'?'evidence':'entity';
const asBasics=(r:ObjectRecord):EditorBasics=>({name:r.displayLabel,type:recordType(r),description:r.description,
  eventTime:r.kind==='event'&&typeof r.metadata.eventTime==='string'?r.metadata.eventTime:''});

function parse<T>(result:{success:true;data:T}|{success:false;error:{issues:{message:string}[]}}):T{
  if(result.success===false)throw error(result.error.issues[0]?.message||'Check the fields in this entry.',400);
  return result.data;
}

// Decode and strip EXIF outside the transaction. The editor retains only a
// small local avatar. A photo is never a public original or a graph field.
let decoding=0;
async function preparePhoto(raw:string){
  const match=/^data:image\/(png|jpeg|webp);base64,([a-zA-Z0-9+/]+={0,2})$/.exec(raw);
  if(!match)throw error('Select a JPEG, PNG or WebP image.',400);
  const sharp=pictureCodec();
  if(!sharp)throw error('Image processing is unavailable. Try again without the photo.',503);
  if(decoding>=2)throw error('Another picture is processing. Try again in a moment.',429);
  decoding++;
  try{
    const bytes=Buffer.from(match[2],'base64');
    if(bytes.byteLength>524288||bytes.toString('base64')!==match[2])throw Error();
    const image=sharp(bytes,{limitInputPixels:8_000_000,animated:false,failOn:'warning'});
    const meta=await image.metadata();
    if(meta.format!==match[1]||(meta.pages||1)>1)throw Error();
    const avatar=await image.rotate().resize(320,320,{fit:'cover',withoutEnlargement:true}).webp({quality:84,effort:3}).toBuffer();
    if(avatar.length>196608)throw Error();
    return 'data:image/webp;base64,'+avatar.toString('base64');
  }catch{throw error('Use a still JPEG, PNG or WebP up to 512 KiB and 8 megapixels.',400);}
  finally{decoding--;}
}

export function createEntityEditor(store:IntelRuntimeStore,db:Db,cipher:Cipher) {
  function edition(id:string){
    return db.prepare(`SELECT object_id,owned,version,authority,updated_at,last_operation
      FROM intel_world_memory_entity_edits WHERE object_id=?`).get(id) as Edition|undefined;
  }
  function details(id:string){
    const row=db.prepare('SELECT protected_json FROM intel_world_memory_entity_edits WHERE object_id=?').get(id) as {protected_json:string}|undefined;
    return row?cipher.read(row.protected_json) as Personal:undefined;
  }
  function active(id:string){
    const object=store.getWorldMemoryObjectIdentity(id);
    if(!object||object.id!==id||!['verified','unreviewed'].includes(object.reviewStatus)||object.quarantineStatus!=='clear'||object.metadata.privateTurn===true)throw conflict();
    return object;
  }
  function sourceStamp(object:ObjectRecord){
    const [owner]=store.parentRecordPolicies([object.id],{completeSourceBudget:8000-sourceChecks});
    if(!owner?.live||owner.objectId!==object.id||owner.revision!==object.revision)throw conflict();
    sourceChecks+=owner.sources.length;
    if(sourceChecks>8000)throw error('This selection has more than 8,000 source checks. Save a smaller group.',422);
    const sources=owner.sources.sort((a,b)=>a.sourceId.localeCompare(b.sourceId));
    let earliest=Infinity;
    for(const source of sources){
      const p=source.policy;
      if(!p||p.version!==1||p.approvedBy!=='server_policy_v1'||typeof p.approvedAt!=='string'||!Number.isFinite(Date.parse(p.approvedAt))
        ||!Array.isArray(p.allowedApplications)||!p.allowedApplications.includes('neural-map')||p.sensitivity!==source.sensitivity
        ||!['indefinite','30_days','1_year'].includes(String(p.retention))||
        (p.expiresAt!=null&&!Number.isFinite(Date.parse(String(p.expiresAt)))))throw error('This record is unavailable in the entity editor under its current source permissions.',403);
      const expiry=sourcePolicyExpiry(p);
      if(expiry){earliest=Math.min(earliest,Date.parse(expiry));if(earliest<=Date.now())throw conflict();}
    }
    return {stamp:digest([object.id,object.revision,object.sensitivity,sources]),hasSources:!!sources.length,
      sources,expiresAt:Number.isFinite(earliest)?new Date(earliest).toISOString():undefined};
  }
  function resolveFresh(id:string){
    const object=active(id);
    const row=edition(id);
    const proof=sourceStamp(object);
    const owned=!!row?.owned&&!proof.hasSources&&object.canonicalKey==='operator-entity:'+id;
    // No-op and undo can return to an earlier payload, never to an earlier
    // consent. The last reset survives deletion of the personal row.
    const reset=db.prepare('SELECT operation FROM intel_world_memory_annotation_resets WHERE object_id=?').get(id) as {operation:string}|undefined;
    const stamp=digest([proof.stamp,object.createdAt,row?.version??0,row?.last_operation??null,reset?.operation??null]);

    const match:EditorMatch={id,name:object.displayLabel,type:object.subtype||object.kind,kind:object.kind,
      updatedAt:object.updatedAt,review:object.reviewStatus,revision:object.revision,owned,stamp,expiresAt:proof.expiresAt};
    return {object,row,match,proof};
  }
  // All uses are synchronous within one SQLite snapshot. Expensive receipt
  // resolution is shared for repeated endpoints only inside that snapshot.
  const reads=new Map<string,ReturnType<typeof resolveFresh>>();
  let sourceChecks=0,edgeInputs=0;
  function snapshot<T>(work:()=>T){
    sourceChecks=0;edgeInputs=0;
    try{return work();}finally{reads.clear();}
  }
  function resolve(id:string,expected?:EditorRef){
    const record=reads.get(id)??resolveFresh(id);
    reads.set(id,record);
    if(expected&&(expected.id!==id||expected.stamp!==record.match.stamp))throw conflict();
    return record;
  }
  function reference(ref:EditorRef){return resolve(ref.id,ref).match;}
  function nullable<T>(work:()=>T): T|null {
    try{return work();}catch(e){if([403,409].includes((e as {statusCode?:number}).statusCode||0))return null;throw e;}
  }
  function check(input:unknown){
    const {refs,destination}=parse(editorCheckSchema.safeParse(input));
    // Echo positions only. This endpoint checks known versions and must not
    // become another title/identity or personal-data lookup endpoint.
    return {valid:refs.map(ref=>!!nullable(()=>{
      const {proof}=resolve(ref.id,ref);
      return !destination||proof.sources.every(({policy})=>
        Array.isArray(policy.allowedApplications)&&policy.allowedApplications.includes(destination));
    }))};
  }
  function profile(input:unknown) {
    const {id}=parse(editorOpenSchema.safeParse(input));
    const {match,row,proof}=resolve(id);
    if(!row||row.authority!==proof.stamp||!!row.owned!==match.owned)return match;
    const saved=details(id);
    if(!saved)return match;
    const {icon,tone,customType}=saved.settings;
    return {...match,customized:{icon,tone,customType,photo:saved.photo}};
  }
  function open(input:unknown):EditorRecord{
    const {id}=parse(editorOpenSchema.safeParse(input));
    const {object,row,match,proof}=resolve(id);
    const current=!!row&&row.authority===proof.stamp&&!!row.owned===match.owned;
    const saved=current?details(id):undefined;
    const personal=saved?.settings??emptyEditorPersonal(recordType(object));
    const evidence=personal.evidence.flatMap(ref=>nullable(()=>reference(ref))??[]);
    return {...match,personal:{...personal,evidence:evidence.map(editorRef)},...(match.owned?{basics:asBasics(object)}:{}),photo:saved?.photo,
      evidence,blockedEvidence:personal.evidence.length-evidence.length,stalePersonal:!!row&&!current,
      ...(current&&row.last_operation?{changeId:row.last_operation}:{})};
  }

  // Only indexed terms enter the typing path. Prefix selection is explicit
  // and bounded, including digits and languages that are not in the word FTS.
  function lookup(input:unknown){
    const {name,type,except,search}=parse(editorLookupSchema.safeParse(input));
    type Candidate={id:string;subtype:string;display_label:string};
    const label=name.trim(),term=normalizeEntityAlias(label);
    const live=`o.deleted_at IS NULL AND o.quarantine_status='clear'
      AND o.review_status NOT IN ('rejected','merged') AND o.id<>?`;
    const exact=db.prepare(`SELECT id,subtype,display_label FROM intel_world_memory_objects o
      INDEXED BY idx_world_memory_objects_label WHERE normalized_label=lower(?) AND ${live} LIMIT 33`)
      .all(label,except||'') as Candidate[];
    const aliases=term?db.prepare(`SELECT o.id,o.subtype,o.display_label FROM intel_world_memory_identity_anchors a
      INDEXED BY idx_memory_identity_anchor_lookup CROSS JOIN intel_world_memory_objects o ON o.id=a.object_id
      WHERE a.scheme IN ('approved_alias','search_alias') AND a.value=? AND ${live} LIMIT 33`).all(term,except||'') as Candidate[]:[];
    const starts=search?db.prepare(`SELECT id,subtype,display_label FROM intel_world_memory_objects o
      INDEXED BY idx_world_memory_objects_label WHERE normalized_label>=lower(?) AND normalized_label<lower(?)||char(1114111)
        AND ${live} LIMIT 33`).all(label,label,except||'') as Candidate[]:[];
    const aliasStarts=search&&term.length>=2?db.prepare(`SELECT o.id,o.subtype,o.display_label FROM intel_world_memory_identity_anchors a
      INDEXED BY idx_memory_identity_anchor_lookup CROSS JOIN intel_world_memory_objects o ON o.id=a.object_id
      WHERE a.scheme IN ('approved_alias','search_alias') AND a.value>=? AND a.value<?||char(1114111) AND ${live} LIMIT 33`)
      .all(term,term,except||'') as Candidate[]:[];
    if(!search&&(exact.length>32||aliases.length>32))
      throw error('Too many records share this name. Include a distinguishing detail or open the intended record.',422);
    const rows=[...new Map([...exact,...aliases,...starts,...aliasStarts].map(o=>[o.id,o])).values()];
    if(type)rows.sort((a,b)=>Number(b.subtype===type)-Number(a.subtype===type));
    const result:EditorMatch[]=[];
    for(const row of rows){
      const hit=nullable(()=>resolve(row.id).match);
      if(hit)result.push(hit);
      if(search&&result.length===8)break;
      if(result.length>8)throw error('More than eight records match. Use a more specific name or open the intended record.',422);
    }
    return result;
  }
  function checkName(basics:EditorBasics){
    const clean=sanitizeWorldMemoryLabel(basics.name,220,{allowAttributedQuote:basics.type==='document',wholeHeadline:['event','document'].includes(basics.type)});
    if(!clean||clean!==basics.name)throw error('Use a short, readable name with no surrounding quotes or repeated spaces.',400);
  }
  function checkEvidence(personal:EditorPersonal,id?:string){
    for(const ref of personal.evidence){
      if(ref.id===id)throw error('Choose another record as evidence.',400);
      reference(ref);
    }
  }
  function put(id:string,personal:Personal,owned:boolean,operation:string){
    reads.delete(id);
    const object=active(id);
    const proof=sourceStamp(object);
    db.prepare(`INSERT INTO intel_world_memory_entity_edits
      (object_id,owned,version,authority,protected_json,updated_at,last_operation) VALUES(?,?,1,?,?,?,?)
      ON CONFLICT(object_id) DO UPDATE SET version=version+1,authority=excluded.authority,owned=excluded.owned,
        protected_json=excluded.protected_json,updated_at=excluded.updated_at,last_operation=excluded.last_operation`)
      .run(id,Number(owned),proof.stamp,cipher.seal(personal),date(),operation);
    db.prepare('DELETE FROM intel_world_memory_annotation_owners WHERE object_id=?').run(id);
    if(!owned&&proof.hasSources){
      const attach=db.prepare('INSERT INTO intel_world_memory_annotation_owners(object_id,source_id) VALUES(?,?)');
      for(const source of proof.sources)attach.run(id,source.sourceId);
    }
  }
  function create(basics:EditorBasics,personal:Personal,operation:string,parsed=false){
    checkName(basics);
    const id='wmobj_'+randomUUID();
    const {type,name,description,eventTime}=basics;
    const object=store.upsertWorldMemoryObject({id,canonicalKey:'operator-entity:'+id,kind:kindOf(type),subtype:type,displayLabel:name,
      description,metadata:{sourceApp:'manual',originClass:parsed?'model_extraction':'operator',...(eventTime?{eventTime}:{})},
      sensitivity:'internal',epistemicClass:parsed?'legacy_candidate':'asserted_claim',reviewStatus:'unreviewed'},
      undefined,{newOperatorRecord:true});
    if(object.id!==id)throw conflict();
    put(id,personal,true,operation);
    return id;
  }
  function change(object:ObjectRecord,basics:EditorBasics){
    checkName(basics);
    if (basics.type!==recordType(object))throw error('Keep the original record class. You can change the custom type.');
    const metadata={...object.metadata,descriptionBasis:'operator'};
    if(basics.eventTime)Object.assign(metadata,{eventTime:basics.eventTime});else Reflect.deleteProperty(metadata,'eventTime');
    const result=db.prepare(`UPDATE intel_world_memory_objects SET display_label=?,normalized_label=lower(?),description=?,
      metadata_json=?,updated_at=?,revision=revision+1,review_status='unreviewed'
      WHERE id=? AND revision=? AND deleted_at IS NULL AND canonical_key=?`)
      .run(basics.name,basics.name,basics.description,JSON.stringify(metadata),date(),object.id,object.revision,'operator-entity:'+object.id);
    if(!result.changes)throw conflict();
    synchronizeEntitySearchAliases(db,object.id);
  }
  function connect(subject:string,to:string,link:WriteLink) {
    // A broad, durable edge cannot inherit time-limited material into open readers.
    const endpoints=[resolve(subject),resolve(to)];
    const sources=new Set<string>();
    for(const {object,proof} of endpoints){
      if(object.metadata.parentRecords!==undefined||proof.expiresAt||proof.sources.some(source=>
          !['public','internal'].includes(source.sensitivity)||source.policy.retention!=='indefinite'||
          source.policy.modelProcessing!=='allowed'||source.policy.exportPolicy!=='allowed'))
        throw error('This source needs a private reference. Keep it in Evidence.',403);
      for(const {sourceId} of proof.sources)sources.add(sourceId);
    }
    edgeInputs+=sources.size+4;
    if(edgeInputs>8000)throw error('Too many link dependencies. Save a smaller selection.',422);
    const relation=connectChecked(subject,to,link);
    const keep=db.prepare('INSERT INTO intel_world_memory_editor_edge_inputs(kind,dependency,relation_id) VALUES(?,?,?)');
    for(const {object,match} of endpoints){
      keep.run('object',object.id,relation.id);
      if(!match.owned)keep.run('foreign',object.id,relation.id);
    }
    for(const sourceId of sources)keep.run('source',sourceId,relation.id);
    return relation;
  }
  function connectChecked(subject:string,to:string,link:WriteLink) {
    if(subject===to)throw error('Choose two different records.',400);
    if(link.direction==='incoming') [subject,to]=[to,subject];
    const a=active(subject),b=active(to);
    if([a,b].some(o=>!['internal','public'].includes(o.sensitivity))||a.projectId!==b.projectId||a.datasetId!==b.datasetId)
      throw error('Choose two records with the same project and data access. A private citation can be kept in Evidence.',403);
    const start=normalizeHierarchyBoundary(link.from)?.value||null;
    const end=normalizeHierarchyBoundary(link.until)?.value||null;
    if(start&&end&&start>=end)throw error('The end must be later than the start.',400);
    if(link.kind==='child'||link.kind==='parent'){
      const [childId,parentId]=link.kind==='child'?[subject,to]:[to,subject];
      const key=hierarchyRelationKey('operator_branch',childId,parentId,start);
      // A new, explicit creation after Undo is a distinct assertion. Retain
      // the tombstone and its old id so no saved receipt can be revived.
      db.prepare(`UPDATE intel_world_memory_relations SET relation_key='operator-link:archived:'||id
        WHERE relation_key=? AND hierarchy_scheme='operator_branch' AND deleted_at IS NOT NULL
          AND deleted_reason IN ('editor_undo','editor_authority_changed') AND source_object_id=? AND target_object_id=?`)
        .run(key,childId,parentId);
      if(db.prepare('SELECT 1 FROM intel_world_memory_relations WHERE relation_key=?').get(key))
        throw error('This branch already exists. Review it in Memory before making changes.');
      return store.linkWorldMemoryHierarchy({childId,parentId,scheme:'operator_branch',basis:'operator',
        validFrom:link.from||null,validTo:link.until||null,description:'Grouped by the operator.'},editorCreation).relation;
    }
    const direction=link.kind==='related_to'&&!link.label?'symmetric':'directed';
    if(!link.label){
      // Match an existing operator assertion by ordered endpoints (or both
      // orders for a symmetric link) and its normalized time interval. The
      // original date precision remains in the relation metadata.
      const period=(field:'validFrom'|'validTo')=>`CASE length(json_extract(metadata_json,'$.${field}'))
        WHEN 4 THEN json_extract(metadata_json,'$.${field}')||'-01-01'
        WHEN 7 THEN json_extract(metadata_json,'$.${field}')||'-01'
        ELSE coalesce(json_extract(metadata_json,'$.${field}'),'') END`;
      const duplicate=db.prepare(`SELECT 1 FROM intel_world_memory_relations
        WHERE source_object_id=? AND target_object_id=? AND relation_type=? AND direction=?
          AND deleted_at IS NULL AND relation_key GLOB 'operator-link:*' AND json_extract(metadata_json,'$.basis')='operator'
          AND ${period('validFrom')}=? AND ${period('validTo')}=? LIMIT 1`);
      const present=(a:string,b:string)=>duplicate.get(a,b,link.kind,direction,start||'',end||'');
      if(present(subject,to)||(direction==='symmetric'&&present(to,subject)))
        throw error('This connection is already recorded. Review it in Memory before making changes.');
    }
    // An operator link is an assertion, not a fact extracted from either
    // endpoint. Never reuse or combine its key with a publisher's assertion.
    return store.upsertWorldMemoryRelation({sourceObjectId:subject,targetObjectId:to,relationKey:'operator-link:'+randomUUID(),
      relationType:link.kind,direction,
      label:link.label||editorRelationLabel[link.kind],status:'draft',epistemicStatus:'asserted',
      validationStatus:'pending_review',metadata:{basis:link.label?'reviewed_import':'operator',...(start?{validFrom:link.from}:{}),...(end?{validTo:link.until}:{})}},false,false,editorCreation);
  }
  function existing(id:string){
    return db.prepare('SELECT id,fingerprint,result_json,undone_by FROM intel_world_memory_entity_operations WHERE id=?').get(id) as Operation|undefined;
  }
  // Read back the stored row. The hierarchy owner finalizes scheme and
  // window after upsert, before returning to the editor transaction.
  function witness(id:string):LinkWitness{
    const r=store.getWorldMemoryRelation(id);
    if(!r||r.deletedAt||r.status==='rejected'||r.quarantineStatus!=='clear'||!editorKey(r.relationKey)
       ||r.originSourceId||['superseded','rejected','disputed'].includes(r.epistemicStatus))throw conflict();
    const a=resolve(r.sourceObjectId),b=resolve(r.targetObjectId);
    const stamp=digest([r.id,r.relationKey,r.revision,r.createdAt,r.sourceObjectId,r.targetObjectId,
      r.relationType,r.direction,r.status,r.epistemicStatus,r.validationStatus,r.hierarchy??null,
      r.metadata.validFrom??null,r.metadata.validTo??null,a.proof.stamp,b.proof.stamp]);
    return {id,revision:r.revision,stamp,endpointIds:[r.sourceObjectId,r.targetObjectId]};
  }
  function validate(receipt:Receipt){
    for(const expected of receipt.touched)reference(expected);
    for(const l of receipt.links){
      const current=witness(l.id);
      if(current.revision!==l.revision||current.stamp!==l.stamp)throw conflict();
    }
    return receipt.records.map(reference);
  }
  function affectedRecords(receipt:Receipt){
    // Evidence refs are witnesses; adding one does not change its source record.
    const endpoints=receipt.links.flatMap(link=>{
      if(link.endpointIds)return link.endpointIds;
      const relation=store.getWorldMemoryRelation(link.id);
      return relation?[relation.sourceObjectId,relation.targetObjectId]:[];
    });
    return [...new Set([...(receipt.affectedRecordIds||[]),...receipt.records.map(ref=>ref.id),...receipt.added,...endpoints])];
  }
  function response(id:string,result:Receipt):EditorCommit{
    return {changeId:id,records:validate(result),links:result.links.length,added:result.added.length,
      affectedRecordIds:affectedRecords(result),...(result.undone?{undone:true}:{})};
  }
  function undo(id:string,operation:string):Receipt{
    const previous=existing(id);
    if(!previous||previous.undone_by)throw error('This change is no longer available to undo.');
    const receipt:Receipt=JSON.parse(previous.result_json);
    if(receipt.undone)throw error('That change has already been undone.');
    validate(receipt);
    const affectedRecordIds=affectedRecords(receipt);
    const restore:EditorRef[]=[];
    const hierarchy=receipt.links.some(link=>store.getWorldMemoryRelation(link.id)?.hierarchy);
    for(const {id} of receipt.links)if(!store.deleteWorldMemoryRelation(id,'editor_undo'))throw conflict();
    for(const objectId of receipt.added){
      const {match,proof}=resolve(objectId);
      if(!match.owned||proof.hasSources||db.prepare(`SELECT 1 FROM intel_world_memory_relations WHERE
        (source_object_id=? OR target_object_id=?) AND deleted_at IS NULL LIMIT 1`).get(objectId,objectId))
        throw error('This entity is now in use. Review its newer links first.');
    }
    store.undoNewEditorRecords(receipt.added);
    if(receipt.edited){
      const objectId=receipt.edited;
      const {object,row,match}=resolve(objectId);
      if(!row||row.last_operation!==id)throw conflict();
      const inverse=db.prepare('SELECT protected_json FROM intel_world_memory_entity_inverse WHERE object_id=? AND operation_id=?').get(objectId,id) as {protected_json:string}|undefined;
      if(!inverse)throw conflict();
      const before=cipher.read(inverse.protected_json) as Before;
      if(before.basics){
        if(!match.owned)throw conflict();
        change(object,before.basics);
      }
      if(before.personal)checkEvidence(before.personal.settings,objectId);
      db.prepare('INSERT OR REPLACE INTO intel_world_memory_annotation_resets(object_id,operation) VALUES(?,?)').run(objectId,operation);
      if(!before.personal&&!match.owned){
        db.prepare('DELETE FROM intel_world_memory_entity_edits WHERE object_id=?').run(objectId);
        reads.delete(objectId);
      }else put(objectId,before.personal??{settings:emptyEditorPersonal(recordType(object))},match.owned,'');
      db.prepare('DELETE FROM intel_world_memory_entity_inverse WHERE object_id=?').run(objectId);
      restore.push(editorRef(resolve(objectId).match));
    }
    if(hierarchy)refreshHierarchyClosure(db);
    db.prepare('UPDATE intel_world_memory_entity_operations SET undone_by=? WHERE id=?').run(operation,id);
    return {records:restore,added:[],touched:[],links:[],undone:true,affectedRecordIds};
  }
  function save(action:EditorSave,photo:string|null|undefined){
    const {basics,expected,operationId,personal}=action;
    const links=action.links??(action.link?[action.link]:[]);
    checkEvidence(personal,expected?.id);
    for(const link of links)reference(link.to);
    const target=expected?resolve(expected.id,expected):null;
    if(target&&target.match.owned!==!!basics)throw error('Provider fields stay with their source. Reopen this record to edit your own details.');
    if(!target&&!basics)throw error('Enter a name and type.',400);
    const matches=basics&&(!target||basics.name!==target.object.displayLabel)
      ?lookup({name:basics.name,type:basics.type,except:expected?.id}):[];
    if(matches.length&&!action.separate)
      throw error('Memory already has a possible match. Review it or choose to keep this record separate.');
    if(matches.length!==(action.separateFrom?.length||0)||matches.some(hit=>!action.separateFrom?.some(ref=>ref.id===hit.id&&ref.stamp===hit.stamp)))
      throw error('The possible matches changed. Review them before saving.');
    const before:Before={};
    let id:string;
    if(target){
      id=target.object.id;
      const priorCurrent=!target.row||(target.row.authority===target.proof.stamp&&!!target.row.owned===target.match.owned);
      if(!priorCurrent&&!action.replaceStale)throw error('The source has changed since your note was saved. Review before replacing the private fields.');
      if(priorCurrent){
        before.personal=details(id);
        // Do not bring an unavailable assertion back through the undo stack.
        if(before.personal)before.personal.settings.evidence=before.personal.settings.evidence.filter(ref=>nullable(()=>reference(ref)));
      }
      if(basics){
        const old=asBasics(target.object);
        if(digest(old)!==digest(basics)){
          before.basics=old;
          change(target.object,basics);
        }
      }
      put(id,{settings:personal,photo:photo===undefined?before.personal?.photo:photo||undefined},target.match.owned,operationId);
    }else id=create(basics!,{settings:personal,photo:photo||undefined},operationId);
    for(const hit of matches)store.keepWorldMemoryEntitiesSeparate(id,hit.id,'Explicitly created a separate record.');
    const relations=links.map(link=>connect(id,link.to.id,link));
    const touched=new Map([...personal.evidence,...links.map(link=>link.to)].map(ref=>[ref.id,ref]));
    const result:Receipt={records:[editorRef(resolve(id).match)],added:target?[]:[id],edited:target?id:undefined,
      links:relations.map(relation=>witness(relation.id)),touched:[...touched.values()]};
    return {result,before:target?before:undefined};
  }
  function importDraft(action:Extract<EditorAction,{action:'import'}>):Receipt{
    const {draft,decisions,operationId}=action;
    const choices=new Map(decisions.map(d=>[d.id,d]));
    if(choices.size!==decisions.length||decisions.some(d=>!draft.entities.some(e=>e.id===d.id)))throw error('Check the records selected for import.',400);
    const ids=new Map<string,string>(),added:string[]=[];
    // Review against the original snapshot. Entries created by this import
    // cannot be silently substituted for other items in the same draft.
    const names=new Map<string,string[]>();
    const reviewed=draft.entities.map(entry=>lookup({name:entry.name,type:entry.type}));
    for(const [index,entry] of draft.entities.entries()){
      const choice=choices.get(entry.id),key=normalizeEntityAlias(entry.name);
      const matches=reviewed[index];
      if(choice?.reuse){
        const ref=reference(choice.reuse);
        if(!matches.some(m=>m.id===ref.id)||choice.separate||choice.separateFrom?.length)throw conflict();
        ids.set(entry.id,ref.id);
      }else{
        if(!choice?.separate&&(matches.length||names.has(key)))throw error('Check possible matches before saving.');
        if(matches.length!==(choice?.separateFrom?.length||0)||
          matches.some(hit=>!choice?.separateFrom?.some(ref=>ref.id===hit.id&&ref.stamp===hit.stamp)))throw conflict();
        const id=create({name:entry.name,type:entry.type,description:entry.description,eventTime:''},
          {settings:emptyEditorPersonal(entry.type)},operationId,true);
        const rejected=new Set([...matches.map(hit=>hit.id),...(names.get(key)||[])]);
        for(const other of rejected)store.keepWorldMemoryEntitiesSeparate(id,other,'Explicitly kept separate during review.');
        ids.set(entry.id,id);added.push(id);
      }
      names.set(key,[...(names.get(key)||[]),ids.get(entry.id)!]);
    }
    const links=draft.connections.map(c=>{
      const r=connect(ids.get(c.sourceId)!,ids.get(c.targetId)!,{kind:'related_to',label:c.label,from:'',until:''});
      return witness(r.id);
    });
    return {added,records:[...new Set(ids.values())].map(id=>editorRef(resolve(id).match)),links,touched:[]};
  }

  async function commit(input:unknown,signal?:AbortSignal) {
    const action=parse(editorActionSchema.safeParse(input));
    if(Buffer.byteLength(JSON.stringify(action))>900000)throw error('Save fewer records at once.',413);
    const fingerprint=digest(action),operation=action.operationId;
    const photo=action.action==='save'&&action.photo?await preparePhoto(action.photo):action.action==='save'?action.photo:undefined;
    signal?.throwIfAborted();
    return snapshot(()=>store.inWorldMemoryTransaction(()=>{
      const prior=existing(operation);
      if(prior){
        if(prior.fingerprint!==fingerprint||prior.undone_by)throw conflict();
        return response(operation,JSON.parse(prior.result_json));
      }
      let result:Receipt,before:Before|undefined;
      switch(action.action){
        case 'save':({result,before}=save(action,photo));break;
        case 'import':result=importDraft(action);break;
        case 'link':{
          const from=reference(action.subject),target=reference(action.to);
          const r=connect(from.id,target.id,action);
          result={added:[],records:[action.subject],touched:[action.to],links:[witness(r.id)]};
          break;
        }
        case 'undo':result=undo(action.changeId,operation);break;
      }
      db.prepare(`INSERT INTO intel_world_memory_entity_operations(id,fingerprint,result_json,created_at) VALUES(?,?,?,?)`)
        .run(operation,fingerprint,JSON.stringify(result),date());
      if(result.links.length&&action.action!=='import'){
        // Atomic reverse receipt lookup for native, manual-assertion display.
        const witness=db.prepare("INSERT INTO intel_world_memory_editor_edge_inputs(kind,dependency,relation_id) VALUES('operation',?,?)");
        for(const link of result.links)witness.run(operation,link.id);
      }
      if(result.edited&&before)db.prepare(`INSERT INTO intel_world_memory_entity_inverse(object_id,operation_id,protected_json) VALUES(?,?,?)
        ON CONFLICT(object_id) DO UPDATE SET operation_id=excluded.operation_id, protected_json=excluded.protected_json`)
        .run(result.edited,operation,cipher.seal(before));
      reads.clear();sourceChecks=0;
      return response(operation,result);
    }));
  }
  return {
    profile:(input:unknown)=>snapshot(()=>store.withWorldMemoryReadSnapshot(()=>profile(input))),
    check:(input:unknown)=>snapshot(()=>store.withWorldMemoryReadSnapshot(()=>check(input))),
    open:(input:unknown)=>snapshot(()=>store.withWorldMemoryReadSnapshot(()=>open(input))),
    lookup:(input:unknown)=>snapshot(()=>store.withWorldMemoryReadSnapshot(()=>lookup(input))),commit,
  };
}
