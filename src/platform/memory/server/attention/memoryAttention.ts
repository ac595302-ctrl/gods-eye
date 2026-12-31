import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type {AttentionItem,AttentionList,AttentionActionKind} from '../../../../shared/recordTypeContract';
import type {MemoryHealthReport} from '../health/memoryHealth';
import {applyNeedOverrides,readTypeCoverage,recordTypeOf,typeOverrideRevision} from '../types/recordTypes';
import type {OperationalCounts} from './operationalScan';
import {ensureRecordActions,latestDecisions,recordAction,type RecordActionRow} from './recordActions';
import {relationCandidateGroups} from './relationCandidates';

/** One list of what needs attention across Unified Memory (22 Nov 2026). Every item comes from a deterministic
 * rule over canonical records, never from a model. Priority is a sum of named, visible reasons ("waiting 11 days",
 * "4 linked records"), not a probability. Acting on an item either opens the editor that resolves it (the item
 * leaves when its condition clears) or writes an operator action on the record (done, deferred, dismissed, a note),
 * which the record's history shows. A dismissed item returns when its facts change. */
export interface AttentionOwner{
 db:Database.Database;
 readMemoryHealth():MemoryHealthReport;
 /** Completes a workspace task through its own owner, so its audit stays in one place. */
 completeTask?(id:string):void;
 /** Changes whenever records, sources, reviews or tasks change; the list is recomputed when it does. */
 marker?():string;
 /** Coverage and health defect counts from the background scan; without it they are counted here, whole-table. */
 operational?():{counts:OperationalCounts|null;counting:boolean};
 /** Pairs of records that can still be decided. A stored pair stays in its table after its records were joined or kept apart another way. */
 openIdentityPairs?():number;
 readAnalysisChain(bundleId:string):{status:'available'|'withdrawn';bundle?:{subject:{label:string}};steps?:Array<{edgeId:string;needsReview:boolean;changes:Array<{kind:string}>}>;summary?:{steps:number;needsReview:number}}|null;
}
const LIVE="o.deleted_at IS NULL AND COALESCE(o.quarantine_status,'clear')='clear'";
const DAY=86_400_000;
const days=(from:string|undefined,now:number)=>from&&Number.isFinite(Date.parse(from))?Math.max(0,Math.floor((now-Date.parse(from))/DAY)):0;
const plural=(n:number,one:string,many=one+'s')=>`${n.toLocaleString('en-US')} ${n===1?one:many}`;
const hash=(value:unknown)=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,24);
/** Counted items return when the count doubles from what it was when they were handled, not on every new record. */
const counted=(n:number)=>({fingerprint:String(n),reopen:'doubled' as const});
const hasTable=(db:Database.Database,name:string)=>Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
const hasColumn=(db:Database.Database,table:string,column:string)=>(db.prepare(`PRAGMA table_info(${table})`).all() as Array<{name:string}>).some(row=>row.name===column);

interface Candidate extends AttentionItem{fingerprint:string;reopen?:'changed'|'doubled'}
/** An item a feature contributes to the one list (23 Nov 2026), for work its own store owns, such as investigation
 * sources that changed after they were pinned. Same contract as the Memory rules: a fixed rule, named reasons, an
 * editor to open and a fingerprint, so dismiss, defer and history behave identically. */
export type AttentionContribution=Candidate;
export interface AttentionContributor{id:string;rules:AttentionItem['rule'][];
 /** Cheap and changes whenever the contributor's items may have changed; part of the list's cache key. */
 marker():string;read(now:number):AttentionContribution[]}
const contributors=new Map<string,AttentionContributor>();
/** Registers (or replaces) a feature's contributor. A contributor's failure drops only its own items. */
export function registerAttentionContributor(contributor:AttentionContributor){contributors.set(contributor.id,contributor);invalidateAttention();return()=>{if(contributors.get(contributor.id)===contributor)contributors.delete(contributor.id);invalidateAttention();};}
function contributed(now:number):Candidate[]{
 return [...contributors.values()].flatMap(contributor=>{try{return contributor.read(now).filter(item=>contributor.rules.includes(item.rule)).slice(0,50);}catch{return [];}});
}
const contributorMarker=()=>[...contributors.values()].map(contributor=>{try{return contributor.id+':'+contributor.marker();}catch{return contributor.id+':?';}}).join('|');
function priority(parts:Array<[number,string|false|undefined]>){
 const used=parts.filter((part):part is [number,string]=>Boolean(part[1])&&part[0]>0);
 return {score:used.reduce((sum,[value])=>sum+value,0),because:used.map(([,text])=>text)};
}

function reviewRequired(db:Database.Database,now:number,objectId?:string):Candidate[]{
 const rows=db.prepare(`SELECT o.id,o.display_label label,o.kind,o.subtype,o.created_at createdAt,o.revision,
   (SELECT count(*) FROM intel_world_memory_relations r WHERE r.source_object_id=o.id AND r.deleted_at IS NULL)+(SELECT count(*) FROM intel_world_memory_relations r WHERE r.target_object_id=o.id AND r.deleted_at IS NULL) links
  FROM intel_world_memory_objects o ${objectId?'':'INDEXED BY idx_wm_objects_review_required '}WHERE ${LIVE} AND json_extract(o.metadata_json,'$.reviewRequired')=1 AND o.review_status='unreviewed'${objectId?' AND o.id=@objectId':''}
  ORDER BY o.created_at LIMIT 200`).all(objectId?{objectId}:{}) as Array<{id:string;label:string;kind:string;subtype:string;createdAt:string;revision:number;links:number}>;
 return rows.map(row=>{
  const age=days(row.createdAt,now),event=row.kind==='event';
  return {key:`review-required:${row.id}`,rule:'review-required',group:'review',objectId:row.id,title:row.label,typeLabel:recordTypeOf(row)?.label||'Record',
   reason:event?'A model reported this event from an article. Nobody has confirmed it.':'A model drew this connection from an article. Nobody has confirmed it.',
   facts:[plural(row.links,'linked record')],since:row.createdAt,owner:'You',
   priority:priority([[30,'AI result waiting for review'],[Math.min(30,age),age?`waiting ${plural(age,'day')}`:undefined],[Math.min(30,3*row.links),row.links?plural(row.links,'linked record'):undefined]]),
   open:{kind:'record',objectId:row.id,focus:'attention',label:'Review'},confirm:true,fingerprint:String(row.revision)};
 });
}

/** Single items of a counted entry that Memory Review put off (`news-article:<id>`, `identity-pair:<id>`), read by the key index. */
function putOff(db:Database.Database,prefix:string,table:string,status:string,now:number){
 return (db.prepare(`SELECT count(*) n FROM (SELECT item_key,max(created_at) at FROM intel_world_memory_record_actions WHERE item_key>=@from AND item_key<@to AND action<>'comment' GROUP BY item_key) last
  JOIN intel_world_memory_record_actions a ON a.item_key=last.item_key AND a.created_at=last.at WHERE a.action='deferred' AND a.until_at>@now
  AND EXISTS(SELECT 1 FROM ${table} t WHERE t.id=substr(a.item_key,@cut) AND t.status=@status)`).get({from:prefix,to:prefix.slice(0,-1)+';',now:new Date(now).toISOString(),cut:prefix.length+1,status}) as {n:number}).n;
}

function identityReview(db:Database.Database,now:number,objectId?:string,openPairs?:()=>number):Candidate[]{
 const flagged=db.prepare(`SELECT o.id,o.display_label label,o.kind,o.subtype,o.updated_at at,o.revision FROM intel_world_memory_objects o ${objectId?'':'INDEXED BY idx_wm_objects_identity_review'}
  WHERE ${LIVE} AND json_extract(o.metadata_json,'$.identityReviewRequired')=1 AND o.review_status='unreviewed'${objectId?' AND o.id=@objectId':''} ORDER BY o.updated_at LIMIT 100`).all(objectId?{objectId}:{}) as Array<{id:string;label:string;kind:string;subtype:string;at:string;revision:number}>;
 const items:Candidate[]=flagged.map(row=>({key:`identity-review:${row.id}`,rule:'identity-review',group:'review',objectId:row.id,title:row.label,typeLabel:recordTypeOf(row)?.label||'Record',
  reason:'The name and the ID code saved with it may belong to different things.',facts:[],since:row.at,owner:'You',
  priority:priority([[35,'not confirmed who this is'],[Math.min(20,days(row.at,now)),days(row.at,now)?`waiting ${plural(days(row.at,now),'day')}`:undefined]]),
  open:{kind:'record',objectId:row.id,focus:'facts',label:'Check who this is'},fingerprint:String(row.revision)}));
 if(!objectId&&hasTable(db,'intel_world_memory_identity_candidates')){
  const row=db.prepare("SELECT count(*) n,min(created_at) since FROM intel_world_memory_identity_candidates WHERE status='review'").get() as {n:number;since:string|null};
  if(row.n)row.n=Math.max(0,(openPairs?.()??row.n)-putOff(db,'identity-pair:','intel_world_memory_identity_candidates','review',now));
  if(row.n)items.push({key:'identity-review:candidates',rule:'identity-review',group:'review',title:`${plural(row.n,'possible duplicate')} of people or organisations`,typeLabel:'Duplicates',
   reason:'Two entries may be the same person or organisation. Nothing is merged until you review it.',facts:[],since:row.since||undefined,owner:'You',
   priority:priority([[35,'duplicates waiting for your decision'],[Math.min(25,row.n),plural(row.n,'possible duplicate')]]),open:{kind:'identity-review',label:'Review identities'},...counted(row.n)});
 }
 return items;
}

function newsReview(db:Database.Database,now:number):Candidate[]{
 if(!hasTable(db,'intel_news_memory_projections'))return [];
 const review=hasColumn(db,'intel_news_memory_projections','review_status');
 const items:Candidate[]=[];
 // Two reads, each from its own index: asked for together, min(created_at) fetched every waiting row (3 s, 21 Dec 2026).
 const waiting=`FROM intel_news_memory_projections WHERE status='pending'${review?" AND review_status='pending'":''}`;
 const pending=db.prepare(`SELECT (SELECT count(*) ${waiting}) n,(SELECT min(created_at) ${review?waiting.replace(' WHERE',' INDEXED BY idx_news_projections_waiting_since WHERE'):waiting}) since`).get() as {n:number;since:string|null};
 if(pending.n)pending.n=Math.max(0,pending.n-putOff(db,'news-article:','intel_news_memory_projections','pending',now));
 if(pending.n)items.push({key:'news-review:pending',rule:'news-review',group:'review',title:`${plural(pending.n,'article')} waiting for Memory review`,typeLabel:'Articles',
  reason:'Global Feed holds these until you approve them into Unified Memory.',facts:[],since:pending.since||undefined,owner:'You',
  priority:priority([[15,'articles waiting'],[Math.min(25,Math.ceil(pending.n/10)),plural(pending.n,'article')],[Math.min(15,days(pending.since||undefined,now)),days(pending.since||undefined,now)?`oldest ${plural(days(pending.since||undefined,now),'day')}`:undefined]]),
  open:{kind:'news-review',status:'pending',label:'Open Memory review'},...counted(pending.n)});
 const failed=db.prepare("SELECT count(*) n,min(updated_at) since FROM intel_news_memory_projections WHERE status='failed'").get() as {n:number;since:string|null};
 if(failed.n)failed.n=Math.max(0,failed.n-putOff(db,'news-article:','intel_news_memory_projections','failed',now));
 if(failed.n)items.push({key:'news-review:failed',rule:'news-failed',group:'review',title:`${plural(failed.n,'article')} could not be saved to Memory`,typeLabel:'Articles',
  reason:'Saving stopped with an error. The article is still in Global Feed; retry or skip it in Memory review.',facts:[],since:failed.since||undefined,owner:'You',
  priority:priority([[45,'saving failed'],[Math.min(20,5*failed.n),plural(failed.n,'article')]]),open:{kind:'news-review',status:'failed',label:'See the error'},fingerprint:String(failed.n)});
 return items;
}

const CHAIN_PREFIX='wm_app_data_analysis-chains_';
/** The first id after every chain source ("_" is followed by "`"): a key range instead of a scan of all sources. */
const CHAIN_END=CHAIN_PREFIX.slice(0,-1)+'`';
function changedChains(owner:AttentionOwner,objectId?:string):Candidate[]{
 const rows=owner.db.prepare(`SELECT s.id,o.id objectId FROM intel_world_memory_sources s INDEXED BY sqlite_autoindex_intel_world_memory_sources_1 LEFT JOIN intel_world_memory_objects o ON o.canonical_key='source-record:'||s.id AND o.deleted_at IS NULL
  WHERE s.id>='${CHAIN_PREFIX}' AND s.id<'${CHAIN_END}' AND s.deleted_at IS NULL${objectId?' AND o.id=@objectId':''} ORDER BY s.created_at DESC LIMIT 30`).all(objectId?{objectId}:{}) as Array<{id:string;objectId:string|null}>;
 return rows.flatMap(row=>{
  let read;try{read=owner.readAnalysisChain(row.id.slice(CHAIN_PREFIX.length));}catch{return [];}
  if(!read||read.status!=='available'||!read.summary?.needsReview)return [];
  const kinds=new Map<string,number>();
  for(const step of read.steps||[])for(const change of step.changes)kinds.set(change.kind,(kinds.get(change.kind)||0)+1);
  const words:Record<string,string>={'source-revised':'source revised','source-withdrawn':'source withdrawn','source-added':'new source','review-changed':'review changed','mechanism-changed':'explanation changed','relation-removed':'step removed','date-changed':'date changed'};
  return [{key:`chain-changed:${row.id}`,rule:'chain-changed' as const,group:'changed' as const,objectId:row.objectId||undefined,title:`Event chain: ${read.bundle?.subject.label||'saved chain'}`,typeLabel:'Saved chain',
   reason:`${read.summary.needsReview} of ${plural(read.summary.steps,'step')} changed since you saved it. The saved chain is unchanged; review what moved.`,
   facts:[...kinds].map(([kind,n])=>`${n} ${words[kind]||kind}`),owner:'You',
   priority:priority([[45,'saved analysis affected by a change'],[Math.min(30,6*read.summary.needsReview),plural(read.summary.needsReview,'changed step')]]),
   open:row.objectId?{kind:'record' as const,objectId:row.objectId,focus:'chain' as const,label:'Review changes'}:{kind:'removed' as const,label:'Open'},
   fingerprint:hash((read.steps||[]).filter(step=>step.needsReview).map(step=>[step.edgeId,step.changes.map(change=>change.kind)]))}];
 });
}

function withdrawnWithSource(db:Database.Database,now:number):Candidate[]{
 const since=new Date(now-30*DAY).toISOString();
 const rows=db.prepare("SELECT id,display_label label,deleted_at at FROM intel_world_memory_objects INDEXED BY idx_wm_objects_parent_withdrawn WHERE deleted_reason='parent_withdrawn' AND deleted_at>=? ORDER BY deleted_at DESC LIMIT 51").all(since) as Array<{id:string;label:string;at:string}>;
 if(!rows.length)return [];
 const shown=rows.slice(0,50);
 return [{key:'withdrawn-with-source',rule:'withdrawn-with-source',group:'changed',title:`${plural(shown.length,'saved record')}${rows.length>50?'+':''} removed with their sources`,typeLabel:'Removed records',
  reason:'Each relied on a source that was removed, so it was removed too. Restore the source to bring them back, or leave them removed.',
  facts:shown.slice(0,6).map(row=>row.label),examples:shown.slice(0,10).map(row=>({id:row.id,label:row.label})),since:shown[shown.length-1].at,owner:'You',
  priority:priority([[30,'saved work removed'],[Math.min(20,4*shown.length),plural(shown.length,'record')]]),open:{kind:'removed',label:'Open removed records'},
  fingerprint:hash([shown.length,shown[0].at])}];
}

/** The causal-link index drives the read (CROSS JOIN fixes the order): with a plain JOIN the planner started from every
 * live record (idx_world_memory_objects_deleted) and probed each for causal links, a cold full read of the records table
 * that took 16.6 s on the operator's store with no causal links at all (25 Nov 2026). */
export const CAUSE_WITHOUT_MECHANISM_SQL=`SELECT r.target_object_id id,t.display_label label,count(*) n FROM intel_world_memory_relations r INDEXED BY idx_wm_relations_causal CROSS JOIN intel_world_memory_objects t ON t.id=r.target_object_id AND t.deleted_at IS NULL
  WHERE r.deleted_at IS NULL AND r.status<>'rejected' AND r.relation_type IN ('contributes_to','causes') AND COALESCE(json_extract(r.metadata_json,'$.mechanism'),'')=''
  GROUP BY r.target_object_id ORDER BY n DESC LIMIT 20`;
function causeWithoutMechanism(db:Database.Database):Candidate[]{
 const rows=db.prepare(CAUSE_WITHOUT_MECHANISM_SQL).all() as Array<{id:string;label:string;n:number}>;
 if(!rows.length)return [];
 const total=rows.reduce((sum,row)=>sum+row.n,0);
 return [{key:'cause-without-mechanism',rule:'cause-without-mechanism',group:'gaps',objectId:undefined,title:`${plural(total,'reported cause')} with no explanation`,typeLabel:'Cause and effect',
  reason:'A source says one event led to another but not how. It is shown as reported, not proven. Open the event to check it.',facts:rows.slice(0,4).map(row=>row.label),
  examples:rows.slice(0,10).map(row=>({id:row.id,label:row.label})),owner:'You',priority:priority([[12,'cause without an explanation'],[Math.min(10,total),plural(total,'link')]]),
  open:{kind:'record',objectId:rows[0].id,focus:'chain',label:'Open the event'},...counted(total)}];
}

function suggestedLinks(db:Database.Database,now:number,objectId?:string):Candidate[]{
 return relationCandidateGroups(db,objectId,now).map(group=>{
  const age=days(group.since,now);
  return {key:`relation-candidate:${group.objectId}`,rule:'relation-candidate' as const,group:'review' as const,objectId:group.objectId,title:group.label,typeLabel:recordTypeOf({kind:group.kind,subtype:''})?.label||'Record',
   reason:`${plural(group.n,'suggested link')} did not pass an automatic check and ${group.n===1?'waits':'wait'} for you. None is added to your records until you accept it.`,
   facts:[group.acceptable?`${group.acceptable.toLocaleString('en-US')} can be accepted`:'none can be accepted as proposed'],since:group.since,owner:'You',
   priority:priority([[20,'links waiting for review'],[Math.min(20,3*group.n),plural(group.n,'link')],[Math.min(15,age),age?`waiting ${plural(age,'day')}`:undefined]]),
   open:{kind:'record' as const,objectId:group.objectId,focus:'links' as const,label:'Review links'},fingerprint:group.fingerprint};
 });
}

function tasksDue(db:Database.Database,now:number):Candidate[]{
 if(!hasTable(db,'workspace_tasks'))return [];
 const soon=new Date(now+3*DAY).toISOString();
 const rows=db.prepare("SELECT id,title,due_at dueAt,created_at createdAt,priority FROM workspace_tasks WHERE status NOT IN ('done','completed','archived','cancelled') AND due_at IS NOT NULL AND due_at<=? ORDER BY due_at LIMIT 50").all(soon) as Array<{id:string;title:string;dueAt:string;createdAt:string;priority:string}>;
 return rows.map(row=>{
  const late=Math.floor((now-Date.parse(row.dueAt))/DAY),overdue=Date.parse(row.dueAt)<now;
  return {key:`task-due:${row.id}`,rule:'task-due',group:'tasks',title:row.title,typeLabel:'Task',
   reason:overdue?(late>0?`Overdue by ${plural(late,'day')}.`:'Due earlier today.'):`Due ${new Date(row.dueAt).toLocaleDateString('en-US',{weekday:'short',day:'numeric',month:'short'})}.`,
   facts:row.priority&&row.priority!=='normal'?[`${row.priority} priority`]:[],since:row.createdAt,dueAt:row.dueAt,owner:'You',
   priority:priority([[overdue?50:20,overdue?'overdue':'due within 3 days'],[overdue?Math.min(40,5*Math.max(0,late)):0,late>0?`${plural(late,'day')} late`:undefined],[row.priority==='high'?15:0,'high priority']]),
   open:{kind:'task',taskId:row.id,label:'Mark done'},complete:true,fingerprint:row.dueAt};
 });
}

/** "3 of 10 events have no date", "All 8 events have no source receipt", "The only analysis has no source it was drawn from". */
export function gapTitle(missing:number,records:number,one:string,many:string,phrase:string){
 if(missing===records)return records===1?`The only ${one} has no ${phrase}`:`All ${records.toLocaleString('en-US')} ${many} have no ${phrase}`;
 return `${missing.toLocaleString('en-US')} of ${records.toLocaleString('en-US')} ${many} ${missing===1?'has':'have'} no ${phrase}`;
}
function coverageGaps(db:Database.Database,marker:string,counts?:OperationalCounts|null):Candidate[]{
 return (counts===undefined?readTypeCoverage(db,marker):applyNeedOverrides(db,counts?.coverage||[])).flatMap(type=>type.requirements.filter(item=>item.need==='required'&&item.missing>0&&type.records>0).map(item=>{
  const share=item.missing/type.records;
  return {key:`coverage-gap:${type.type}:${item.key}`,rule:'coverage-gap' as const,group:'gaps' as const,title:gapTitle(item.missing,type.records,type.label.toLowerCase(),type.plural,item.phrase),
   typeLabel:type.label,reason:`Each ${type.label.toLowerCase()} should have ${item.kind==='link'?'this link':'this fact'}. Open the records to see which lack it.`,
   facts:[`${Math.round(100*(1-share))}% complete`],owner:'You',
   priority:priority([[10,'marked as required'],[Math.round(20*share),`${Math.round(100*share)}% of ${type.plural} affected`],[item.missing>=100?5:0,'100 or more records']]),
   open:{kind:'coverage' as const,type:type.type,key:item.key,label:'Show the records'},...counted(item.missing)};
 }));
}

function healthDefects(owner:AttentionOwner,counts?:OperationalCounts|null):Candidate[]{
 if(counts!==undefined)return (counts?.defects||[]).filter(check=>check.count>0).map(check=>({key:`health-defect:${check.id}`,rule:'health-defect' as const,group:'gaps' as const,
  title:`${plural(check.count,'record')}: ${check.title.replace(/^Record /,'').replace(/^./,letter=>letter.toLowerCase())}`,typeLabel:'Data health',reason:check.fix,facts:[],owner:'You',
  priority:priority([[20,'data health problem'],[Math.min(20,Math.ceil(check.count/50)),plural(check.count,'record')]]),open:{kind:'health' as const,check:check.id,label:'Open data health'},...counted(check.count)}));
 let report:MemoryHealthReport;try{report=owner.readMemoryHealth();}catch{return [];}
 return report.checks.filter(check=>check.severity==='defect'&&check.count>0).map(check=>({key:`health-defect:${check.id}`,rule:'health-defect' as const,group:'gaps' as const,
  title:`${plural(check.count,'record')}: ${check.title.replace(/^Record /,'').replace(/^./,letter=>letter.toLowerCase())}`,typeLabel:'Data health',reason:check.fix,facts:[],
  examples:check.examples.map(example=>({id:example.id,label:example.label})),owner:'You',
  priority:priority([[20,'data health problem'],[Math.min(20,Math.ceil(check.count/50)),plural(check.count,'record')]]),open:{kind:'health' as const,check:check.id,label:'Open data health'},...counted(check.count)}));
}

/** The items of the fixed rules over canonical records, made by the background reader on its own connection. */
export interface AttentionRuleItems{items:AttentionContribution[];/** What the server knew when it asked. */marker:string;turn:number}
/** The rules that read whole tables (24 Dec 2026: after a quiet period they held the server's own thread for 1.8 to 4.3 s,
 * and every other request waited). Reads only. */
export function readAttentionRules(owner:AttentionOwner,now=Date.now()):AttentionContribution[]{
 const db=owner.db;
 return [...reviewRequired(db,now),...identityReview(db,now,undefined,owner.openIdentityPairs),...suggestedLinks(db,now),...newsReview(db,now),...changedChains(owner),
  ...withdrawnWithSource(db,now),...causeWithoutMechanism(db)];
}

let cache:{at:number;db:Database.Database;marker:string;items:Candidate[]}|null=null;
/** Counts the operator's own changes: a list that was read before one of them is not used after it. */
let turn=0;
export function invalidateAttention(){cache=null;turn++;}
const markerOf=(owner:AttentionOwner,operational=owner.operational?.())=>(owner.marker?.()||'')+'|'+(operational?.counts?.countedAt||'')+'|'+contributorMarker()+'|'+typeOverrideRevision(owner.db);
const fresh=(owner:AttentionOwner,marker:string,now:number)=>cache&&cache.db===owner.db&&cache.marker===marker&&now-cache.at<60_000&&now>=cache.at?cache.items:null;
/** What to give back with the background reader's items, or null when the kept list still serves. */
export function attentionReadNeeded(owner:AttentionOwner,now=Date.now()):Pick<AttentionRuleItems,'marker'|'turn'>|null{
 ensureRecordActions(owner.db);
 const marker=markerOf(owner);
 return fresh(owner,marker,now)?null:{marker,turn};
}
export const attentionReadStillGood=(rules:Pick<AttentionRuleItems,'turn'>)=>rules.turn===turn;
function candidates(owner:AttentionOwner,now:number,rules?:AttentionRuleItems):Candidate[]{
 ensureRecordActions(owner.db);
 const operational=owner.operational?.();
 const marker=rules?.marker??markerOf(owner,operational);
 const kept=fresh(owner,marker,now);
 if(kept)return kept;
 const db=owner.db;
 const items=[...(rules?.items??readAttentionRules(owner,now)),...contributed(now),...tasksDue(db,now),...coverageGaps(db,marker,operational?operational.counts:undefined),...healthDefects(owner,operational?operational.counts:undefined)];
 cache={at:now,db,marker,items};
 return items;
}
const visible=(item:Candidate,decision:RecordActionRow|undefined,now:number)=>{
 if(!decision||decision.action==='reopened')return 'shown';
 if(decision.action==='deferred')return decision.until&&Date.parse(decision.until)>now?'deferred':'shown';
 if(decision.action==='dismissed'||decision.action==='done'){
  if(item.reopen==='doubled')return Number(item.fingerprint)<2*Math.max(1,Number(decision.fingerprint)||0)?'dismissed':'shown';
  return decision.fingerprint===item.fingerprint?'dismissed':'shown';
 }
 return 'shown';
};
const strip=({fingerprint:_fingerprint,reopen:_reopen,...item}:Candidate):AttentionItem=>item;

export function readAttention(owner:AttentionOwner,input:{now?:Date;limit?:number;offset?:number;group?:AttentionItem['group']}={},rules?:AttentionRuleItems):AttentionList{
 const now=(input.now||new Date()).getTime();
 const all=candidates(owner,now,rules);
 const decisions=latestDecisions(owner.db,all.map(item=>item.key));
 const hidden={deferred:0,handled:0};
 const shown=all.filter(item=>{const state=visible(item,decisions.get(item.key),now);if(state==='deferred')hidden.deferred++;if(state==='dismissed')hidden.handled++;return state==='shown';})
  .sort((a,b)=>b.priority.score-a.priority.score||String(a.since||'').localeCompare(String(b.since||''))||a.key.localeCompare(b.key));
 const counts={review:0,changed:0,gaps:0,tasks:0};for(const item of shown)counts[item.group]++;
 const filtered=input.group?shown.filter(item=>item.group===input.group):shown;
 const offset=Math.max(0,input.offset||0),limit=Math.max(1,Math.min(200,input.limit||50));
 const operational=owner.operational?.();
 const counted=operational?.counts?`Coverage and data health counted ${Math.max(0,Math.round((now-Date.parse(operational.counts.countedAt))/60_000))} min ago.`:operational?'Coverage and data health are being counted; their items appear when the count finishes.':'';
 return {checkedAt:new Date(now).toISOString(),items:filtered.slice(offset,offset+limit).map(strip),total:filtered.length,hidden,counts,
  counting:Boolean(operational?.counting),...(operational?.counts?{countedAt:operational.counts.countedAt}:{}),
  limits:['Every item comes from a fixed rule over your records, not from an AI guess.',...(contributors.has('investigations')?['Investigations add pinned sources that changed and watches that stopped.']:[]),...(contributors.has('market-rules')?['Stock Desk adds market rules that fired: quotes checked each minute, news every 5 minutes, SEC filings every 30.']:[]),...(counted?[counted]:[]),'At most 200 items to review, 100 unconfirmed names and 30 saved chains are checked.','A dismissed item comes back when its details change; missing facts come back when their number doubles.']};
}

/** Items for one record, for its inspector. Reads only that record's own rules. */
export function readRecordAttention(owner:AttentionOwner,objectId:string,now=new Date()):AttentionItem[]{
 ensureRecordActions(owner.db);
 const at=now.getTime();
 const items=[...reviewRequired(owner.db,at,objectId),...identityReview(owner.db,at,objectId),...suggestedLinks(owner.db,at,objectId),...changedChains(owner,objectId)];
 const decisions=latestDecisions(owner.db,items.map(item=>item.key));
 return items.filter(item=>visible(item,decisions.get(item.key),at)==='shown').map(strip);
}

const fail=(message:string,statusCode=400)=>Object.assign(Error(message),{statusCode});
/** Writes the operator's decision about one item. The item is recomputed here, so its rule, record and facts come
 * from Memory, never from the request. */
export function actOnAttention(owner:AttentionOwner,input:{key:string;action:AttentionActionKind;comment?:string;until?:string;now?:Date},rules?:AttentionRuleItems){
 const now=input.now||new Date();
 invalidateAttention();
 const item=candidates(owner,now.getTime(),rules).find(entry=>entry.key===input.key)
  ||(input.key.startsWith('review-required:')||input.key.startsWith('identity-review:')?[...reviewRequired(owner.db,now.getTime(),input.key.split(':')[1]),...identityReview(owner.db,now.getTime(),input.key.split(':')[1])].find(entry=>entry.key===input.key):undefined);
 if(!item&&input.action!=='reopened'&&input.action!=='comment')throw fail('This item no longer needs attention.',409);
 if(item?.rule==='task-due'&&input.action==='done'){
  if(!owner.completeTask)throw fail('Tasks cannot be completed from here.',501);
  owner.completeTask(input.key.slice('task-due:'.length));
 }
 const row=recordAction(owner.db,{objectId:item?.objectId||null,itemKey:input.key,rule:item?.rule||input.key.split(':')[0],action:input.action,comment:input.comment,until:input.until,fingerprint:item?.fingerprint||'',now});
 invalidateAttention();
 return {action:row,item:item?strip(item):null};
}
