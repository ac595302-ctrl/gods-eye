import type Database from 'better-sqlite3';
import type {WorldMemoryObject,WorldMemoryRelation} from '../../../../types/worldMemory';
import type {WorldMemoryReadPolicyProfile} from '../../../../features/unified-memory/runtime/worldMemoryReadPolicy';
import {getWorldMemoryRelationDefinition} from '../../../../features/unified-memory/runtime/worldMemoryRelationOntology';

/** Event chains over canonical relationships (connected analysis plan §4, 22 Nov 2026).
 * One read over the relations Unified Memory already holds; there is no second causal graph.
 * Sequence, dependency, association and causal assessment stay distinct. A path is never
 * proof that its first event caused its last, and no confidence is multiplied along it.
 * Nothing here calls a model or writes. */
export const EVENT_CHAIN_CONTRACT='gods-eye.event-chain/v1';
export type ChainEdgeClass='sequence'|'dependency'|'causal';
export type ChainReview='reviewed'|'reported'|'inferred'|'hypothesized'|'disputed';
export type ChainDirection='upstream'|'downstream'|'both';
export type TimePrecision='year'|'month'|'day'|'time';
export interface ChainTime{value?:string;
 /** The same date as ISO text at its own precision (2026, 2026-10, 2026-10-01 or a full time), for ordering. */
 iso?:string;precision?:TimePrecision;basis:'occurrence'|'publication'|'unknown'}
export interface ChainNode{id:string;label:string;kind:string;subtype:string;revision:number;time:ChainTime;
 challenges:Array<{relationId:string;otherId:string;otherLabel:string}>}
export interface ChainSource{sourceId:string;title:string;sourceApp:string;contentHash:string;excerpts:string[];modelProcessing:'allowed'|'local_only'|'prohibited'}
export interface ChainEdge{id:string;relationType:string;edgeClass:ChainEdgeClass;
 /** Upstream end and downstream end, whatever the stored relation's own direction. */
 from:string;to:string;review:ChainReview;/** The stored state, so that a person's decision can be taken back exactly. */status?:string;epistemicStatus:string;revision:number;mechanism?:string;
 sources:ChainSource[];independentSources:number;withdrawnSources:number;namedAlternatives:string[]}
export interface ChainPath{nodeIds:string[];edgeIds:string[];kind:'direct'|'indirect';
 /** A path is only as established as its weakest step. */
 weakest:ChainReview;hasGap:boolean}
export type ChainGapKind='unsupported'|'mechanism-unstated'|'missing-step'|'time-unknown'|'time-conflict';
export interface ChainGap{kind:ChainGapKind;edgeId?:string;nodeId?:string;text:string}
export interface EventChain{contract:typeof EVENT_CHAIN_CONTRACT;subject:{id:string;label:string;kind:string};direction:ChainDirection;depth:number;
 nodes:ChainNode[];edges:ChainEdge[];paths:ChainPath[];
 /** Effects with more than one recorded explanation: rivals until reviewed, never summed. */
 explanations:Array<{effectId:string;edgeIds:string[]}>;
 associations:Array<{relationId:string;a:string;b:string;relationType:string}>;
 gaps:ChainGap[];truncated:{nodes:boolean;edges:boolean;paths:boolean};graphRevision:number;policyProfile:WorldMemoryReadPolicyProfile;limits:string[]}

export interface EventChainOwner{
 db:Pick<Database.Database,'prepare'>;
 getWorldMemoryObject(id:string):WorldMemoryObject|null;
 listWorldMemoryRelations(input:{objectIds:string[];limit:number;includeTotal:false;policyProfile:WorldMemoryReadPolicyProfile}):{relations:WorldMemoryRelation[];graphRevision:number};
}
export interface EventChainInput{subjectId:string;direction?:ChainDirection;depth?:number;policyProfile?:WorldMemoryReadPolicyProfile;
 /** For model context: excerpts from sources whose policy prohibits model processing are left out. */
 forModel?:boolean}

const MAX_DEPTH=4,MAX_NODES=60,MAX_EDGES=200,MAX_PATHS=40,MAX_EXCERPTS=3,EXCERPT_CHARS=400;
const fail=(message:string,statusCode=400)=>Object.assign(Error(message),{statusCode});

/** Stored relation type → chain class and whether the stored source is the downstream end. */
const CHAIN_TYPES:Record<string,{edgeClass:ChainEdgeClass;inverse?:true}>={
 precedes:{edgeClass:'sequence'},
 depends_on:{edgeClass:'dependency',inverse:true},
 delayed_by:{edgeClass:'causal',inverse:true},disrupted_by:{edgeClass:'causal',inverse:true},
 causes:{edgeClass:'causal'},caused_by:{edgeClass:'causal',inverse:true},contributes_to:{edgeClass:'causal'},results_in:{edgeClass:'causal'},
 enables:{edgeClass:'causal'},prevents:{edgeClass:'causal'},mitigates:{edgeClass:'causal'},
};
const ASSOCIATION_TYPES=new Set(['co_occurs_with']);
const REVIEW_ORDER:ChainReview[]=['reviewed','reported','inferred','hypothesized','disputed'];
const weaker=(a:ChainReview,b:ChainReview)=>REVIEW_ORDER.indexOf(a)>=REVIEW_ORDER.indexOf(b)?a:b;

export function chainReview(relation:Pick<WorldMemoryRelation,'status'|'epistemicStatus'|'relationType'>):ChainReview{
 const status=String(relation.epistemicStatus||'').toLowerCase();
 if(/disput|contest|challeng|contradict/.test(status))return 'disputed';
 if(relation.status==='verified')return 'reviewed';
 if(/hypoth|propos|specul|conditional|project/.test(status)||getWorldMemoryRelationDefinition(relation.relationType)?.epistemicClass==='hypothesis')return 'hypothesized';
 if(/infer/.test(status))return 'inferred';
 return 'reported';
}

const MONTH=/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?/i;
const pad=(value:number)=>String(value).padStart(2,'0');
/** A written date as ISO text at the precision it was written with, never finer: "2026" is a year, "October 2026"
 * a month, "October 1, 2026" a day, and only a written clock time is a time. Unreadable text is no date. */
export function normalizeDate(value:string):{iso:string;precision:TimePrecision}|undefined{
 const v=value.trim();
 if(/^\d{4}$/.test(v))return {iso:v,precision:'year'};
 if(/^\d{4}-\d{2}$/.test(v))return {iso:v,precision:'month'};
 if(/^\d{4}-\d{2}-\d{2}$/.test(v))return {iso:v,precision:'day'};
 const parsed=Date.parse(v);
 if(!Number.isFinite(parsed))return undefined;
 if(/^\d{4}-\d{2}-\d{2}T/.test(v)||/\d{1,2}:\d{2}/.test(v))return {iso:new Date(parsed).toISOString(),precision:'time'};
 // Written dates are read in the calendar they were written in (local), so no time zone shifts the day.
 const date=new Date(parsed),month=MONTH.test(v),day=/\b\d{1,2}(st|nd|rd|th)?\b/.test(v.replace(/\b\d{4}\b/,''));
 if(month&&!day)return {iso:`${date.getFullYear()}-${pad(date.getMonth()+1)}`,precision:'month'};
 return {iso:`${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}`,precision:'day'};
}
export const timePrecision=(value:string)=>normalizeDate(value)?.precision;
/** -1, 0 or 1 at the coarser of the two precisions; 0 when the dates cannot be ordered. */
export function compareAtPrecision(a:string,b:string){
 const left=normalizeDate(a),right=normalizeDate(b);if(!left||!right)return 0;
 const width=(item:{precision:TimePrecision})=>({year:4,month:7,day:10,time:24}[item.precision]);
 const n=Math.min(width(left),width(right)),x=left.iso.slice(0,n),y=right.iso.slice(0,n);
 return x<y?-1:x>y?1:0;
}

const text=(value:unknown)=>typeof value==='string'?value.trim():'';
const parse=<T>(value:string|null|undefined,fallback:T):T=>{try{return value?JSON.parse(value) as T:fallback;}catch{return fallback;}};

/** When a record happened (or, failing that, was published), at the precision it was written. Shared with record journeys. */
export function nodeTime(owner:Pick<EventChainOwner,"db">,object:WorldMemoryObject):ChainTime{
 const own=object.metadata||{},nested=(own.metadata&&typeof own.metadata==='object'?own.metadata:{}) as Record<string,unknown>;
 const at=(value:string,basis:ChainTime['basis']):ChainTime=>{const date=normalizeDate(value)!;return {value,iso:date.iso,precision:date.precision,basis};};
 // reportedTime: the event time Reader's analysis read from the article.
 const direct=[own.eventTime,own.occurredAt,own.reportedTime,nested.eventTime,nested.occurredAt,nested.time].map(text).find(value=>normalizeDate(value));
 if(direct)return at(direct,'occurrence');
 // Structured extraction keeps a reported event time on its event claim.
 const sourceId=text(own.provenanceSourceId),localRef=text(own.objectId);
 if(sourceId&&localRef){
  const row=owner.db.prepare(`SELECT a.valid_from value FROM intel_world_memory_observations o JOIN intel_world_memory_assertions a ON a.observation_id=o.id
   WHERE o.source_id=? AND a.object_ref=? AND a.assertion_type='event_claim' AND a.valid_from IS NOT NULL ORDER BY a.updated_at DESC LIMIT 1`).get(sourceId,localRef) as {value:string}|undefined;
  if(row?.value&&normalizeDate(row.value))return at(row.value,'occurrence');
 }
 const published=[own.publishedAt,own.pubDate].map(text).find(value=>normalizeDate(value));
 return published?at(published,'publication'):{basis:'unknown'};
}

function edgeSources(owner:EventChainOwner,relationId:string,forModel:boolean){
 const rows=owner.db.prepare(`SELECT rs.source_id,rs.evidence_json,s.title,s.source_app,s.content_hash,s.deleted_at,COALESCE(s.quarantine_status,'clear') quarantine,
   json_extract(s.metadata_json,'$.policyEnvelope.modelProcessing') model_processing
  FROM intel_world_memory_relation_sources rs JOIN intel_world_memory_sources s ON s.id=rs.source_id WHERE rs.relation_id=? ORDER BY rs.source_id`).all(relationId) as Array<{source_id:string;evidence_json:string;title:string;source_app:string;content_hash:string;deleted_at:string|null;quarantine:string;model_processing:string|null}>;
 let withdrawn=0;const sources:ChainSource[]=[];
 for(const row of rows){
  if(row.deleted_at||row.quarantine!=='clear'){withdrawn++;continue;}
  const modelProcessing=row.model_processing==='prohibited'?'prohibited':row.model_processing==='local_only'?'local_only':'allowed';
  // Two evidence shapes reach this table: extraction packets list quoted spans (their text field is a generated
  // description); promotion batches store each quote as text with its field and offsets.
  const spans=parse<Array<{evidenceSpans?:unknown[];text?:unknown;quote?:unknown;start?:unknown}>>(row.evidence_json,[])
   .flatMap(entry=>Array.isArray(entry?.evidenceSpans)?entry.evidenceSpans:typeof entry?.start==='number'||entry?.quote?[entry.quote??entry.text]:[]).map(text).filter(Boolean);
  const excerpts=forModel&&modelProcessing==='prohibited'?[]:[...new Set(spans)].slice(0,MAX_EXCERPTS).map(span=>span.slice(0,EXCERPT_CHARS));
  sources.push({sourceId:row.source_id,title:row.title,sourceApp:row.source_app,contentHash:row.content_hash,excerpts,modelProcessing});
 }
 return {sources,withdrawn};
}

export function readEventChain(owner:EventChainOwner,input:EventChainInput):EventChain{
 const subject=owner.getWorldMemoryObject(String(input.subjectId||'').trim());
 if(!subject||subject.deletedAt)throw fail('This record is not available.',404);
 const direction:ChainDirection=input.direction==='upstream'||input.direction==='downstream'?input.direction:'both';
 const depth=Math.max(1,Math.min(MAX_DEPTH,Math.floor(Number(input.depth)||3)));
 const policyProfile=input.policyProfile||'investigative',forModel=Boolean(input.forModel);
 const nodes=new Map<string,WorldMemoryObject>([[subject.id,subject]]);
 const edges=new Map<string,{relation:WorldMemoryRelation;from:string;to:string;edgeClass:ChainEdgeClass}>();
 const challenges:WorldMemoryRelation[]=[],associations=new Map<string,WorldMemoryRelation>();
 const truncated={nodes:false,edges:false,paths:false};let graphRevision=0;
 const want=(side:'up'|'down')=>direction==='both'||(direction==='upstream'?side==='up':side==='down');
 let frontier=[subject.id];
 for(let level=0;level<depth&&frontier.length;level++){
  const read=owner.listWorldMemoryRelations({objectIds:frontier.slice(0,100),limit:2_000,includeTotal:false,policyProfile});
  graphRevision=read.graphRevision;const inFrontier=new Set(frontier),next:string[]=[];
  for(const relation of read.relations){
   if(relation.status==='rejected')continue;
   if(relation.relationType==='contradicts'){challenges.push(relation);continue;}
   if(ASSOCIATION_TYPES.has(relation.relationType)){associations.set(relation.id,relation);continue;}
   const type=CHAIN_TYPES[relation.relationType];if(!type)continue;
   const from=type.inverse?relation.targetObjectId:relation.sourceObjectId,to=type.inverse?relation.sourceObjectId:relation.targetObjectId;
   const step=inFrontier.has(to)&&want('up')?from:inFrontier.has(from)&&want('down')?to:null;
   if(!step)continue;
   if(!edges.has(relation.id)){
    if(edges.size>=MAX_EDGES){truncated.edges=true;continue;}
    if(!nodes.has(step)){
     if(nodes.size>=MAX_NODES){truncated.nodes=true;continue;}
     const object=owner.getWorldMemoryObject(step);if(!object||object.deletedAt)continue;
     nodes.set(step,object);next.push(step);
    }
    edges.set(relation.id,{relation,from,to,edgeClass:type.edgeClass});
   }
  }
  frontier=next;
 }

 const chainNodes:ChainNode[]=[...nodes.values()].map(object=>({id:object.id,label:object.displayLabel,kind:object.kind,subtype:object.subtype||'',revision:object.revision,time:nodeTime(owner,object),challenges:[]}));
 const nodeById=new Map(chainNodes.map(node=>[node.id,node]));
 for(const relation of challenges){
  for(const [self,other] of [[relation.sourceObjectId,relation.targetObjectId],[relation.targetObjectId,relation.sourceObjectId]]){
   const node=nodeById.get(self);if(!node)continue;
   node.challenges.push({relationId:relation.id,otherId:other,otherLabel:nodeById.get(other)?.label||owner.getWorldMemoryObject(other)?.displayLabel||'Another record'});
  }
 }
 const gaps:ChainGap[]=[];
 const chainEdges:ChainEdge[]=[...edges.values()].map(({relation,from,to,edgeClass})=>{
  const {sources,withdrawn}=edgeSources(owner,relation.id,forModel),meta=relation.metadata||{};
  const mechanism=text(meta.mechanism)||undefined,review=chainReview(relation);
  const independent=Number(meta.independentSourceCount);
  const edge:ChainEdge={id:relation.id,relationType:relation.relationType,edgeClass,from,to,review,status:relation.status,epistemicStatus:relation.epistemicStatus,revision:relation.revision,
   ...(mechanism?{mechanism}:{}),sources,independentSources:Number.isFinite(independent)&&independent>0?Math.min(independent,sources.length||independent):sources.length,withdrawnSources:withdrawn,
   namedAlternatives:(Array.isArray(meta.alternativeCauses)?meta.alternativeCauses:[]).map(text).filter(Boolean).slice(0,6)};
  const label=(id:string)=>nodeById.get(id)?.label||'a record';
  if(!sources.some(source=>source.excerpts.length)&&!(forModel&&sources.some(source=>source.modelProcessing==='prohibited')))gaps.push({kind:'unsupported',edgeId:edge.id,text:`No retained passage supports “${label(from)}” → “${label(to)}”.`});
  if(edgeClass==='causal'&&!mechanism)gaps.push({kind:'mechanism-unstated',edgeId:edge.id,text:`No source states how “${label(from)}” led to “${label(to)}”.`});
  if(text(meta.missingStep))gaps.push({kind:'missing-step',edgeId:edge.id,text:text(meta.missingStep).slice(0,400)});
  const a=nodeById.get(from)?.time,b=nodeById.get(to)?.time;
  if(a?.basis==='occurrence'&&b?.basis==='occurrence'&&a.value&&b.value&&compareAtPrecision(a.value,b.value)>0)
   gaps.push({kind:'time-conflict',edgeId:edge.id,text:`“${label(from)}” (${a.value}) is dated after “${label(to)}” (${b.value}), so this order cannot hold as recorded.`});
  return edge;
 });
 for(const node of chainNodes)if(node.time.basis!=='occurrence'&&chainEdges.some(edge=>edge.from===node.id||edge.to===node.id))
  gaps.push({kind:'time-unknown',nodeId:node.id,text:node.time.basis==='publication'?`“${node.label}” has only a publication date, not an occurrence date.`:`“${node.label}” has no recorded date, so its order cannot be checked.`});

 const explanations=new Map<string,string[]>();
 for(const edge of chainEdges)if(edge.edgeClass==='causal')explanations.set(edge.to,[...(explanations.get(edge.to)||[]),edge.id]);
 const gapEdges=new Set(gaps.flatMap(gap=>gap.edgeId?[gap.edgeId]:[]));
 const paths=chainPaths(subject.id,chainEdges,direction,depth,gapEdges,truncated);
 return {contract:EVENT_CHAIN_CONTRACT,subject:{id:subject.id,label:subject.displayLabel,kind:subject.kind},direction,depth,
  nodes:chainNodes,edges:chainEdges,paths,
  explanations:[...explanations].filter(([,ids])=>new Set(ids.map(id=>chainEdges.find(edge=>edge.id===id)!.from)).size>1).map(([effectId,edgeIds])=>({effectId,edgeIds})),
  associations:[...associations.values()].filter(relation=>nodes.has(relation.sourceObjectId)&&nodes.has(relation.targetObjectId)).map(relation=>({relationId:relation.id,a:relation.sourceObjectId,b:relation.targetObjectId,relationType:relation.relationType})),
  gaps,truncated,graphRevision,policyProfile,
  limits:['A path shows recorded steps; it is not proof that its first event caused its last.','Confidence values are not calibrated probabilities and are not multiplied along a path.',
   'Several reports of one source statement are not independent corroboration.']};
}

/** Maximal paths from the subject, each step leaving the subject in the read direction. */
function chainPaths(subjectId:string,edges:ChainEdge[],direction:ChainDirection,depth:number,gapEdges:Set<string>,truncated:EventChain['truncated']){
 const paths:ChainPath[]=[];
 const walk=(side:'up'|'down')=>{
  const step=(nodeId:string)=>edges.filter(edge=>side==='up'?edge.to===nodeId:edge.from===nodeId);
  const visit=(nodeId:string,nodeIds:string[],edgeIds:string[])=>{
   if(paths.length>=MAX_PATHS){truncated.paths=true;return;}
   const nextEdges=edgeIds.length<depth?step(nodeId).filter(edge=>!nodeIds.includes(side==='up'?edge.from:edge.to)):[];
   if(!nextEdges.length){
    if(!edgeIds.length)return;
    const ordered=side==='up'?{nodeIds:[...nodeIds].reverse(),edgeIds:[...edgeIds].reverse()}:{nodeIds,edgeIds};
    const steps=ordered.edgeIds.map(id=>edges.find(edge=>edge.id===id)!);
    paths.push({...ordered,kind:steps.length===1?'direct':'indirect',weakest:steps.reduce<ChainReview>((low,edge)=>weaker(low,edge.review),'reviewed'),hasGap:steps.some(edge=>gapEdges.has(edge.id))});
    return;
   }
   for(const edge of nextEdges){const other=side==='up'?edge.from:edge.to;visit(other,[...nodeIds,other],[...edgeIds,edge.id]);}
  };
  visit(subjectId,[subjectId],[]);
 };
 if(direction!=='downstream')walk('up');
 if(direction!=='upstream')walk('down');
 return paths;
}
