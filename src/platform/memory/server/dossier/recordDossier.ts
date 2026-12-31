import type Database from 'better-sqlite3';
import type {WorldMemoryObject} from '../../../../types/worldMemory';
import type {RecordDossier,JourneyEntry,HistoryEntry,RecordJourney} from '../../../../shared/recordTypeContract';
import {evaluateRecordFacts,recordTypeOf} from '../types/recordTypes';
import {nodeTime,normalizeDate} from '../analysis/eventChain';
import {actionsForObjects,ensureRecordActions,milestonesFor,recordAction} from '../attention/recordActions';
import {invalidateAttention,readRecordAttention,type AttentionOwner} from '../attention/memoryAttention';
import {suggestedLinksFor} from '../attention/relationCandidates';
import {readMergeLifecycles,type OpenSuggestion} from '../identity/mergeLifecycle';

/** One record's dossier (22 Nov 2026): its facts against its type contract, its journey (the dated records linked to
 * it, in time order, at the precision each date was written), its history (receipts, changes, merges and operator
 * actions) and what needs attention on it. A read over canonical owners; it stores nothing. */
export interface DossierOwner extends AttentionOwner{
 readObject(id:string):WorldMemoryObject|null;
 readObjects(ids:string[]):WorldMemoryObject[];
 /** Open record-pair suggestions from the last Possible duplicates read (cached by the store; never computed here). */
 openIdentitySuggestions?(objectId:string):OpenSuggestion[];
}
const JOURNEY_KINDS=new Set(['person','organization','company','market_instrument']);
const JOURNEY_PEERS=new Set(['event','evidence','claim']);
const SAVED=new Set(['market_workspace_snapshot','node_construct','geo_layer_snapshot','app_snapshot','activity_record']);
const PRODUCER:Record<string,string>={'canonical-news-automatic':'Global Feed','canonical-news-auto-promote':'Global Feed admission','legacy-client-bridge':'an older app version',
 'canonical-news-actor-project':'people from news','library-source-project':'Unified Files','stock-workspace-project':'Stock Desk','sports-desk-project':'Sports Desk','stock-earnings-project':'earnings calls','global-feed-video-project':'Global Feed videos','global-feed-social-project':'Bluesky','global-feed-radio-project':'Global Feed radio','cyber-indicator-project':'threat indicators','investigation-project':'Tactical Tools','stock-filings-project':'SEC filings','stock-workspace-intake':'Stock Desk',
 'label-repair-migration':'label repair','research-retention-project':'Intel Search','research-source-retain':'Intel Search','research-analysis-retain':'Intel Search','reader-entity-project':'Article Reader'};
const APP:Record<string,string>={'global-feed':'Global Feed','stock-desk':'Stock Desk','article-reader':'Article Reader','intel-search':'Intel Search','neural-map':'Neural Map','world-map':'World Map','files':'Unified Files','unified-files':'Unified Files','analytics':'Analytics'};
const ACTION_TEXT:Record<string,string>={done:'Marked done',deferred:'Deferred',dismissed:'Dismissed',reopened:'Reopened',comment:'Note',confirmed:'Confirmed',rejected:'Rejected',milestone:'Marked a milestone',unmilestone:'Removed a milestone'};
const RULE_TEXT:Record<string,string>={followed:'news on a followed record','review-required':'review','identity-review':'identity check','chain-changed':'changed chain','coverage-gap':'coverage gap','health-defect':'data health','task-due':'task','news-review':'Memory review','withdrawn-with-source':'withdrawal','cause-without-mechanism':'cause without mechanism','relation-candidate':'suggested links','investigation-source-changed':'changed pinned source','evidence-watch-stopped':'evidence watch','market-rule':'market rule','record':'record'};
const text=(value:unknown)=>typeof value==='string'?value.trim():'';
const parse=<T>(value:string|null|undefined,fallback:T):T=>{try{return value?JSON.parse(value) as T:fallback;}catch{return fallback;}};

function members(db:Database.Database,id:string){
 return (db.prepare('WITH RECURSIVE m(id) AS (SELECT ? UNION SELECT r.source_object_id FROM intel_world_memory_object_redirects r JOIN m ON r.target_object_id=m.id) SELECT id FROM m LIMIT 256').all(id) as Array<{id:string}>).map(row=>row.id);
}

function journey(owner:DossierOwner,object:WorldMemoryObject):RecordJourney|null{
 if(!(JOURNEY_KINDS.has(object.subtype||'')||['location','place'].includes(object.kind)))return null;
 const db=owner.db;
 // "+deleted_at" keeps the planner on the two end indexes: with deleted_at plain it read every live link (6.8 s on a
 // cold 143,000-link store, 19 Dec 2026).
 const links=db.prepare(`SELECT id,relation_type type,label,CASE WHEN source_object_id=@id THEN target_object_id ELSE source_object_id END peer FROM intel_world_memory_relations
  WHERE (source_object_id=@id OR target_object_id=@id) AND +deleted_at IS NULL AND status<>'rejected' ORDER BY updated_at DESC LIMIT 301`).all({id:object.id}) as Array<{id:string;type:string;label:string;peer:string}>;
 const truncated=links.length>300;
 const byPeer=new Map<string,{type:string;label:string}>();
 for(const link of links.slice(0,300))if(!byPeer.has(link.peer))byPeer.set(link.peer,{type:link.type,label:link.label});
 const peers=owner.readObjects([...byPeer.keys()]).filter(peer=>JOURNEY_PEERS.has(peer.kind)&&!SAVED.has(peer.subtype||''));
 const marked=milestonesFor(db,members(db,object.id));
 const published=db.prepare('SELECT json_extract(metadata_json,\'$.publishedAt\') at FROM intel_world_memory_sources WHERE id=? AND deleted_at IS NULL');
 const entries=peers.map(peer=>{
  const link=byPeer.get(peer.id)!,type=recordTypeOf(peer);
  let time=nodeTime(owner,peer);
  if(time.basis==='unknown'){const at=text((published.get(text(peer.metadata.originSourceId)) as {at?:string}|undefined)?.at);const date=at&&normalizeDate(at);if(date)time={value:at,iso:date.iso,precision:date.precision,basis:'publication'};}
  const reported=text(peer.metadata.reportedTime);
  const entry:JourneyEntry={id:peer.id,label:peer.displayLabel,kind:peer.kind,subtype:peer.subtype||'',typeLabel:type?.label||peer.kind,link:link.label||link.type.replace(/_/g,' '),
   ...(time.basis!=='unknown'&&time.iso&&time.precision?{time:{value:time.value!,iso:time.iso,precision:time.precision,basis:time.basis}}:{}),
   ...(reported&&!normalizeDate(reported)&&reported.toLowerCase()!=='unknown'?{reportedAs:reported.slice(0,80)}:{}),milestone:marked.has(peer.id)};
  return entry;
 });
 const dated=entries.filter(entry=>entry.time).sort((a,b)=>a.time!.iso.localeCompare(b.time!.iso)||a.label.localeCompare(b.label));
 return {dated,undated:entries.filter(entry=>!entry.time),total:entries.length,truncated};
}

function history(owner:DossierOwner,object:WorldMemoryObject):{entries:HistoryEntry[];truncated:boolean}{
 const db=owner.db,ids=members(db,object.id),out:HistoryEntry[]=[];
 out.push({at:object.createdAt,kind:'created',text:'Record created',detail:object.revision>1?`now at revision ${object.revision}`:undefined});
 const sources=db.prepare(`SELECT s.id,s.title,s.source_app app,s.created_at at,json_extract(s.metadata_json,'$.canonicalRevisionNumber') version,s.deleted_at deleted FROM intel_world_memory_sources s
  WHERE s.id IN (SELECT source_id FROM intel_world_memory_object_sources WHERE object_id IN (SELECT value FROM json_each(@ids)) UNION SELECT @origin)
  ORDER BY s.created_at DESC LIMIT 25`).all({ids:JSON.stringify(ids),origin:text(object.metadata.originSourceId)}) as Array<{id:string;title:string;app:string;at:string;version:number|null;deleted:string|null}>;
 for(const source of sources)out.push({at:source.at,kind:'received',text:`Received from ${APP[source.app]||source.app.replace(/-/g,' ')}${source.version?` · version ${source.version}`:''}`,detail:source.title+(source.deleted?' · since withdrawn':''),sourceId:source.id});
 const audit=db.prepare(`SELECT producer_id producer,action,target_type target,before_revision before,after_revision after,created_at at FROM intel_world_memory_mutation_audit
  WHERE target_id IN (SELECT value FROM json_each(?)) AND action NOT IN ('ingest') ORDER BY created_at DESC LIMIT 25`).all(JSON.stringify(ids)) as Array<{producer:string;action:string;target:string;before:number|null;after:number|null;at:string}>;
 for(const row of audit)out.push({at:row.at,kind:'changed',text:`${row.action==='label_repair'?'Title repaired':'Changed'} by ${PRODUCER[row.producer]||row.producer.replace(/-/g,' ')}`,detail:row.before&&row.after?`revision ${row.before} → ${row.after}`:undefined});
 for(const entry of (Array.isArray(object.metadata.labelHistory)?object.metadata.labelHistory:[]).slice(-10) as Array<{at?:string;from?:string;to?:string}>)
  if(entry?.at&&entry.from)out.push({at:entry.at,kind:'renamed',text:'Title changed',detail:`“${text(entry.from).slice(0,120)}” → “${text(entry.to).slice(0,120)}”`});
 const merged=db.prepare(`SELECT r.created_at at,o.display_label label FROM intel_world_memory_object_redirects r LEFT JOIN intel_world_memory_objects o ON o.id=r.source_object_id
  WHERE r.target_object_id IN (SELECT value FROM json_each(?)) ORDER BY r.created_at DESC LIMIT 20`).all(JSON.stringify(ids)) as Array<{at:string;label:string|null}>;
 for(const row of merged)out.push({at:row.at,kind:'merged',text:'Merged into this record',detail:row.label||undefined});
 const labels=new Map(owner.readObjects([...new Set(actionsForObjects(db,ids).map(row=>row.relatedId).filter((value):value is string=>Boolean(value)))]).map(item=>[item.id,item.displayLabel]));
 for(const row of actionsForObjects(db,ids))out.push({at:row.createdAt,kind:row.action==='confirmed'||row.action==='rejected'?'review':'action',by:'You',
  text:`${row.rule==='relation-candidate'?(row.action==='confirmed'?'Accepted a suggested link':'Rejected a suggested link'):ACTION_TEXT[row.action]||row.action}${row.rule&&row.rule!=='record'&&row.rule!=='relation-candidate'&&!['milestone','unmilestone','comment','confirmed','rejected'].includes(row.action)?` · ${RULE_TEXT[row.rule]||row.rule}`:''}${row.relatedId?` · ${labels.get(row.relatedId)||'a linked record'}`:''}`,
  detail:[row.comment,row.until&&row.action==='deferred'?`until ${new Date(row.until).toLocaleDateString('en-US',{day:'numeric',month:'short',year:'numeric'})}`:''].filter(Boolean).join(' · ')||undefined});
 out.sort((a,b)=>b.at.localeCompare(a.at));
 return {entries:out.slice(0,80),truncated:out.length>80||sources.length>=25||audit.length>=25};
}

export function readRecordDossier(owner:DossierOwner,id:string,now=new Date()):RecordDossier|null{
 ensureRecordActions(owner.db);
 const object=owner.readObject(id);
 if(!object)return null;
 const facts=evaluateRecordFacts(owner.db,object);
 const {entries,truncated}=history(owner,object);
 return {schema:'gods-eye.record-dossier/v1',objectId:object.id,facts,
  ...(facts?{}:{untypedReason:`Facts are not checked yet for ${(object.subtype||object.kind).replace(/_/g,' ')} records.`}),
  journey:journey(owner,object),history:entries,historyTruncated:truncated,attention:readRecordAttention(owner,object.id,now),suggestedLinks:suggestedLinksFor(owner.db,object.id),
  identity:readMergeLifecycles(owner.db,object.id,20,owner.openIdentitySuggestions?.(object.id)||[])};
}

/** Confirms or rejects model output on the record itself, or marks a journey milestone. Each writes an action row. */
export function actOnRecord(owner:DossierOwner&{reviewObject(object:WorldMemoryObject,status:'verified'|'rejected'):void},input:{id:string;action:'confirmed'|'rejected'|'milestone'|'unmilestone'|'comment';relatedId?:string;comment?:string;now?:Date}){
 const object=owner.readObject(input.id);
 if(!object)throw Object.assign(Error('Record not found.'),{statusCode:404});
 if(input.action==='confirmed'||input.action==='rejected'){
  if(object.reviewStatus!=='unreviewed')throw Object.assign(Error('This record was already reviewed.'),{statusCode:409});
  owner.reviewObject(object,input.action==='confirmed'?'verified':'rejected');
 }
 if((input.action==='milestone'||input.action==='unmilestone')&&(!input.relatedId||!owner.readObject(input.relatedId)))throw Object.assign(Error('Choose a linked record to mark.'),{statusCode:400});
 const key=input.action==='confirmed'||input.action==='rejected'?`review-required:${object.id}`:`record:${object.id}`;
 const row=recordAction(owner.db,{objectId:object.id,itemKey:key,rule:input.action==='confirmed'||input.action==='rejected'?'review-required':'record',
  action:input.action,comment:input.comment,relatedId:input.relatedId||null,fingerprint:String(object.revision),now:input.now});
 invalidateAttention();
 return {action:row};
}
