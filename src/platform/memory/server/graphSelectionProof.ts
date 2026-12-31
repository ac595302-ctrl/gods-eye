import {defaultMapArticle} from './publicMapArticle';
import {approvedPolicyRevision,worldMemoryPolicyRevision} from '../../../features/unified-memory/runtime/worldMemoryEngine';
import type Database from 'better-sqlite3';
import {createHash} from 'node:crypto';
import {graphSelectionLimits as limits,type GraphHandoffRequest,type GraphOriginalPin,type GraphSourcePin,type GraphWitness} from '../../../shared/graphHandoff';
import {sourcePolicyExpiry} from '../adapter/sourcePolicy';
import type {WorldMemoryPolicyEnvelope} from '../../../types/worldMemory';

type Db=Pick<Database.Database,'prepare'>;
type Meta=Record<string,unknown>;
type Expected=GraphHandoffRequest['records'][number]|GraphHandoffRequest['relations'][number];
export function hashGraphProof(value:unknown){return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
export class GraphRefusal extends Error {
  constructor(readonly status:number=409){super(status===422?'Narrow the selection. No records were omitted.':'The selection changed or is unavailable under current access.');}
}
export function requireGraphInput(value:unknown,status=409):asserts value{
  if(!value)throw new GraphRefusal(status);
}
function sorted(ids:Iterable<string>){return Array.from(ids).sort();}
const sourceId=/^[^\x00-\x1f\x7f]{1,300}$/;
const hash=/^(?:[a-f0-9]{16}|[a-f0-9]{64})$/;
const keys=['originalId','retainedPayloadOriginalId'];
function attachments(meta:Meta){
  const values=keys.filter(k=>meta[k]!=null).map(k=>meta[k]);
  if(meta.originalIds!=null){
    requireGraphInput(Array.isArray(meta.originalIds)&&meta.originalIds.length<=limits.originals);
    values.push(...meta.originalIds);
  }
  requireGraphInput(values.every(x=>typeof x==='string'&&x.length>0&&x.length<=180&&x===x.trim()));
  return new Set(values as string[]);
}
function policyFor(meta:Meta,sensitivity:string,apps:readonly string[],now:number){
  const p=meta.policyEnvelope as WorldMemoryPolicyEnvelope|undefined;
  requireGraphInput(p&&p.version===1&&p.approvedBy==='server_policy_v1'&&
    typeof p.approvedAt==='string'&&Number.isFinite(Date.parse(p.approvedAt))&&
    p.sensitivity===sensitivity&&['public','internal'].includes(sensitivity)&&
    ['allowed','restricted','prohibited'].includes(p.exportPolicy)&&
    ['allowed','local_only','prohibited'].includes(p.modelProcessing)&&
    ['indefinite','1_year','30_days'].includes(p.retention)&&
    Array.isArray(p.allowedApplications)&&p.allowedApplications.every(app=>typeof app==='string')&&
    apps.every(app=>p.allowedApplications.includes(app))&&
    (p.expiresAt==null||(typeof p.expiresAt==='string'&&Number.isFinite(Date.parse(p.expiresAt)))),403);
  const expiry=sourcePolicyExpiry(p);
  requireGraphInput(!expiry||Date.parse(expiry)>now,403);
  return {expiry,policy:p};
}

// A synchronous capability check scoped to one SQLite snapshot. It never
// opens a blob, decrypts personal fields or constructs a model/reader context.
export function selectionProof(db:Db,input:GraphHandoffRequest,now:number,exporting=false,native=false){
  let internal=false;
  const approvedSources:(GraphSourcePin&{sourceApp?:string})[]=[];
  const authority:unknown[]=[];
  let expires=Infinity,bytes=0,originalCount=0,sourceCount=0;
  const originals=new Map<string,GraphOriginalPin>();
  const sources=new Map<string,{pin:GraphSourcePin;attachments:Set<string>}>();
  function metadata(raw:string){
    bytes+=Buffer.byteLength(raw);
    requireGraphInput(bytes<=4*1024*1024,422);
    const meta=JSON.parse(raw) as Meta;
    // Parent-bound, alert and private material needs a separate scope
    // resolver. Never widen it to a root-only display.
    requireGraphInput(meta&&typeof meta==='object'&&!Array.isArray(meta)&&!meta.privateTurn&&!meta.linkedSituationAlert&&
      meta.parentRecords==null&&meta.parentRecordPins==null&&meta.parentSourceIds==null&&meta.mapParent==null,403);
    return meta;
  }
  function expiresAt(value:string|null){if(value)expires=Math.min(expires,Date.parse(value));}
  function original(originalId:string){
    const prior=originals.get(originalId);if(prior)return prior;
    const row=db.prepare(`SELECT sha256,metadata FROM workspace_originals
      WHERE id=? AND length(CAST(metadata AS BLOB))<=16384`).get(originalId) as {sha256:string;metadata:string}|undefined;
    requireGraphInput(row&&/^[a-f0-9]{64}$/.test(row.sha256));
    const meta=metadata(row.metadata);
    requireGraphInput(!meta.trashedAt&&meta.id===originalId&&meta.sha256===row.sha256&&
      meta.role!=='map-picture'&&meta.mapParent==null,403);
    const pin={originalId,sha256:row.sha256};
    originals.set(originalId,pin);
    authority.push(['original',pin,meta.createdAt,meta.role]);
    return pin;
  }
  // Preserve the membership path and its owner independently of any origin
  // fields on the projected row. An origin field alone proves no support.
  const memberships=new Map<string,Set<string>>();
  let scanned=0;
  function gather(kind:'object'|'relation',ids:string[]){
    if(!ids.length)return;
    const marks=ids.map(()=>'?').join(',');
    const sql=`SELECT ${kind}_id AS owner,source_id AS sourceId,
      json_array(created_at,updated_at,${kind==='object'?'role,extraction_method':"'edge'"}) AS witness
      FROM intel_world_memory_${kind}_sources WHERE ${kind}_id IN (${marks})
      UNION ALL SELECT d.canonical_target_id,p.world_memory_source_id,d.batch_id
      FROM intel_world_memory_promotion_decisions d INDEXED BY idx_memory_promotion_target
      CROSS JOIN intel_news_memory_projections p INDEXED BY idx_news_projection_promotion_batch
        ON p.promotion_batch_id=d.batch_id
      WHERE d.candidate_type='${kind}' AND d.canonical_target_id IN (${marks})
        AND p.status='projected' AND p.promoted_at IS NOT NULL LIMIT ?`;
    const rows=db.prepare(sql).all(...ids,...ids,4001-scanned) as {owner:string;sourceId:string;witness:string}[];
    scanned+=rows.length;
    requireGraphInput(scanned<=4000,422);
    const witnesses:string[]=[];
    for(const row of rows){
      requireGraphInput(typeof row.sourceId==='string'&&sourceId.test(row.sourceId));
      const key=kind+':'+row.owner,set=memberships.get(key)??new Set<string>();
      set.add(row.sourceId);
      memberships.set(key,set);
      witnesses.push(JSON.stringify([row.owner,row.sourceId,row.witness]));
    }
    authority.push([kind,witnesses.sort()]);
  }
  gather('object',input.records.map(r=>r.objectId));
  gather('relation',input.relations.map(r=>r.relationId));
  const ids=new Set<string>();
  for(const set of memberships.values()){
    sourceCount+=set.size;
    requireGraphInput(sourceCount<=limits.sources,422);
    for(const id of set)ids.add(id);
  }
  const wanted=sorted(ids);
  const sourceProofs=new Map<string,unknown>();
  for(let i=0;i<wanted.length;i+=250){
    const group=wanted.slice(i,i+250);
    const rows=db.prepare(`SELECT s.id,s.content_hash,s.sensitivity,s.metadata_json,s.source_app,s.scope_key,s.project_id,
        s.dataset_id,s.updated_at,s.created_at,l.state,l.generation,l.content_revision,l.policy_revision,l.updated_at AS lifecycle_at
      FROM intel_world_memory_sources s LEFT JOIN intel_world_memory_source_lifecycle l ON l.source_id=s.id
      WHERE s.id IN (${group.map(()=>'?').join(',')}) AND s.deleted_at IS NULL
      AND s.quarantine_status='clear' AND length(CAST(s.metadata_json AS BLOB))<=131072`).iterate(...group);
    for(const row of rows as Iterable<{id:string;content_hash:string;sensitivity:string;metadata_json:string;
      state:string|null;generation:number|null;content_revision:string|null;policy_revision:string|null;lifecycle_at:string|null;
      source_app:string;scope_key:string;project_id:string|null;dataset_id:string|null;updated_at:string;created_at:string}>){
      requireGraphInput(hash.test(row.content_hash));
      const meta=metadata(row.metadata_json);
      const registered=defaultMapArticle(db,input,row.id,meta,exporting);
      if(registered){
        // One and only one untouched publisher item may use this lookup.
        const item=input.records.find(r=>r.mapPin?.sourceId===row.id);
        const affected=[...memberships].filter(([,ids])=>ids.has(row.id));
        requireGraphInput(item&&affected.length===1&&affected[0][0]==='object:'+item.objectId&&
          affected[0][1].size===1&&attachments(meta).size===0,403);
      }
      // The original system policy grants Neural Map already. Its World Map
      // origin is accepted only for this current public projection display.
      const {expiry,policy}=policyFor(meta,row.sensitivity,registered?['global-feed','neural-map']:[input.origin,input.destination],now);
      if(registered)authority.push(['public-map-article-v1',row.id]);
      const delivery=meta.worldMemoryDelivery as Meta|undefined;
      // A legacy local display can lack both lifecycle fields. Never treat a
      // partial, withdrawn or re-created receipt as an exact current edition.
      if(input.consumer){
        // A saved text hash alone is insufficient for a cross-application view.
        // No implicit grant for a producer, public record or registered map article.
        requireGraphInput(!registered&&!exporting&&delivery&&
          row.source_app!=='stock-desk-lists'&&!row.id.startsWith('wm_app_data_stock-desk-lists_')&&
          row.source_app!=='gmail'&&row.source_app!=='external-apps'&&!meta.privatePositions&&
          !meta.accountId&&!meta.sourceRecords&&!meta.packetId,403);
        requireGraphInput(approvedPolicyRevision({sourceApp:row.source_app,scopeKey:row.scope_key,
          sensitivity:policy.sensitivity},policy,row.policy_revision)===row.policy_revision,403);
      }
      if(delivery!=null||row.state!=null||exporting){
        requireGraphInput(delivery&&row.state==='live'&&row.generation!==null&&Number.isSafeInteger(row.generation)&&
          row.generation>=0&&delivery.generation===row.generation&&row.content_revision===row.content_hash&&
          delivery.contentRevision===row.content_revision&&row.policy_revision&&delivery.policyRevision===row.policy_revision);
      }
      if(!expiry&&policy.retention==='indefinite'&&delivery){
        requireGraphInput(worldMemoryPolicyRevision({sourceApp:row.source_app,scopeKey:row.scope_key,
          sensitivity:policy.sensitivity,policy,createdAt:policy.approvedAt})===row.policy_revision,403);
      }
      if(exporting){
        // Local files cannot be retracted when a temporary retention grant ends.
        requireGraphInput(policy.exportPolicy==='allowed'&&policy.retention==='indefinite'&&!expiry,403);
      }
      if(row.sensitivity==='internal')internal=true;
      expiresAt(expiry);
      const pin={sourceId:row.id,version:row.content_hash};
      approvedSources.push({...pin,...(/^[a-z0-9_.:-]{1,100}$/.test(row.source_app)?{sourceApp:row.source_app}:{})});
      sources.set(row.id,{pin,attachments:attachments(meta)});
      sourceProofs.set(row.id,[pin,row.source_app,row.scope_key,row.project_id,row.dataset_id,
        row.created_at,row.updated_at,policy,delivery,meta.contentChangedAt,row.lifecycle_at]);
    }
  }
  requireGraphInput(sources.size===ids.size);
  authority.push(['sources',wanted.map(id=>sourceProofs.get(id))]);
  function witness(expected:Expected,meta:Meta,origin:string|null,owner:boolean):GraphWitness{
    const key='objectId' in expected?'object:'+expected.objectId:'relation:'+expected.relationId;
    const members=memberships.get(key)??new Set<string>();
    requireGraphInput(owner?members.size===0:members.size>0);
    for(const id of [origin,meta.originSourceId,meta.provenanceSourceId]){
      if(id!=null)requireGraphInput(typeof id==='string'&&members.has(id));
    }
    const files=new Set<string>();
    const sourceIds=sorted(members).map(id=>{
      const source=sources.get(id)!;
      for(const file of source.attachments)files.add(file);
      return source.pin;
    });
    for(const file of attachments(meta))requireGraphInput(files.has(file));
    originalCount+=files.size;
    requireGraphInput(originalCount<=limits.originals,422);
    const pinned=sorted(files).map(original);
    if(expected.expectedSources)requireGraphInput(JSON.stringify(expected.expectedSources)===JSON.stringify(sourceIds));
    if(expected.expectedOriginals)requireGraphInput(JSON.stringify(expected.expectedOriginals)===JSON.stringify(pinned));
    if(input.consumer)requireGraphInput(native?owner&&!sourceIds.length&&!pinned.length:!owner&&sourceIds.length>0,403);
    return {revision:expected.expectedRevision,sourceIds,originals:pinned};
  }
  return {metadata,witness,authority,expiresAt,internal,
    approvedSources:approvedSources.sort((a,b)=>a.sourceId<b.sourceId?-1:a.sourceId>b.sourceId?1:0),expiry:()=>Number.isFinite(expires)?new Date(expires).toISOString():null};
}
