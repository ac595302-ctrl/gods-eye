import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type {WorldMemoryObject,WorldMemorySource} from '../../../../types/worldMemory';
import type {WorldMemoryIngressEnvelopeV2} from '../../../../types/worldMemory';
import {coverageOf,normalizeName} from '../../../../shared/questionCoverage';
import {planAppMemoryWrite} from '../../adapter/appDataAdapter';
import {intersectSourcePolicies,type SourcePolicy} from '../../adapter/sourcePolicy';
import {createWorldMemoryIngressEnvelope} from '../../../../features/unified-memory/runtime/worldMemoryIngressIdentity';

/** An immutable record of what Unified Memory knew about a subject at a cutoff.
 * Members are references with revision hashes, never copied content: reading a
 * pack later rechecks each member, so withdrawal and current grants still govern.
 * Eligibility uses when the app learned a revision and when the subject binding
 * was made, never the reported event time, so a scheduled event known at the
 * cutoff is in and a backdated report learned later is out. */
export const EVIDENCE_PACK_CONTRACT='gods-eye.as-of-evidence-pack/v1';
export const EVIDENCE_PACK_TRANSFORM='as-of-membership/v1';
export const EVIDENCE_PACK_FEATURE='evidence-packs';
const MAX_SUBJECTS=48,DEFAULT_MEMBERS=500,MAX_MEMBERS=2000,MAX_SCANNED_BINDINGS=20000;

export type PackExclusionReason='bound-after-cutoff'|'learned-after-cutoff'|'revision-at-cutoff-not-retained'|'withdrawn'|'quarantined';
export interface PackMember{
 subjectId:string;sourceId:string;sourceApp:string;sourceKind:string;
 bindingKind:'object-source'|'news-promotion';boundAt:string;
 /** When the app first held this exact revision. */
 knownAt:string;
 revision:{contentHash:string;payloadNamespace?:string;payloadSha256?:string};
 /** Reported times are kept for reading, not used for eligibility. */
 reportedTimes:{publishedAt?:string;eventTime?:string};
}
export interface PackExclusion{subjectId:string;sourceId:string;reason:PackExclusionReason}
export interface EvidencePack{
 contract:typeof EVIDENCE_PACK_CONTRACT;transform:typeof EVIDENCE_PACK_TRANSFORM;
 packId:string;packHash:string;cutoff:string;frozenAt:string;question?:string;
 subjects:Array<{objectId:string;displayLabel:string;kind:string;revisionAtFreeze:number}>;
 /** The object revision counter is current state, not a historical snapshot. */
 limits:string[];
 /** A declared evidence window: revisions the app learned before knownSince are
  * outside it, counted here rather than listed. Absent means no lower bound. */
 window?:{knownSince:string;outsideCount:number};
 /** A subject with more sources than a question can read: the ones its words point to, how many there were, how many stayed. */
 selection?:{rule:string;considered:number;kept:number};
 members:PackMember[];exclusions:PackExclusion[];
}
export interface FreezeEvidencePackInput{subjectIds:string[];cutoff:string;question?:string;maxMembers?:number;now?:Date;
 /** Explicit mandatory calculation membership, checked before retaining a pack. */
 requiredMember?:{subjectId:string;revisionAtFreeze:number;sourceId:string;contentHash:string;payloadNamespace:string;payloadSha256:string};
 /** Optional lower bound on when the app learned a revision. A well-covered subject
  * may have more receipts than a pack holds; a declared window keeps membership
  * complete inside it instead of truncating. */
 knownSince?:string;
 /** Choose among the sources of a well-covered subject by what the question says. Without it every source is a member. */
 select?:{words:string;limit:number;always?:readonly string[];/** Every source up to the limit, not only those the words point to. */everything?:boolean};
 /** The list itself says nothing its members do not: what they allow models holds for it. */
 modelsMayRead?:boolean}

export interface EvidencePackOwner{
 getWorldMemoryObject(id:string):WorldMemoryObject|null;
 getWorldMemorySourceById(id:string):WorldMemorySource|null;
 retainLibraryCapture(envelope:WorldMemoryIngressEnvelopeV2):unknown;
 readStructuredMemoryPayload(sourceId:string,namespace:string):unknown|null;
 parentSourcePolicies(sourceIds:string[]):Array<{sourceId:string;live:boolean;version?:string;sensitivity?:string;policy?:Record<string,unknown>}>;
}

const fail=(message:string,statusCode=400)=>Object.assign(Error(message),{statusCode});
const iso=(value:unknown)=>typeof value==='string'&&Number.isFinite(Date.parse(value))?new Date(value).toISOString():undefined;
const canonical=(value:unknown):string=>Array.isArray(value)?`[${value.map(canonical).join(',')}]`
 :value&&typeof value==='object'?`{${Object.keys(value).sort().filter(key=>(value as any)[key]!==undefined).map(key=>JSON.stringify(key)+':'+canonical((value as any)[key])).join(',')}}`
 :JSON.stringify(value);
const sha256=(text:string)=>crypto.createHash('sha256').update(text).digest('hex');
export const evidencePackSourceId=(packId:string)=>`wm_app_data_${EVIDENCE_PACK_FEATURE}_${packId}`;

interface Binding{source_id:string;bound_at:string;kind:'object-source'|'news-promotion'}
const MAX_ABSORBED=200;
/** Records merged into the subject, directly or through a chain, with the time each
 * one's links reached the subject (the latest merge on the path). Reversed merges
 * are skipped. A merge copies moved links with their original link time, so the
 * merge time is what says when the identity decision behind them was known. */
function absorbedRecords(db:Database.Database,objectId:string){
 const reached=new Map<string,{at:number;primaryId:string;before:string}>();
 const queue:Array<{id:string;at:number}>=[{id:objectId,at:-Infinity}];
 const merges=db.prepare(`SELECT m.secondary_object_id id,m.created_at at,c.before_json before FROM intel_world_memory_object_merges m
  JOIN intel_world_memory_merge_corrections c ON c.merge_id=m.id WHERE m.primary_object_id=? AND c.reversed_at IS NULL ORDER BY m.created_at`);
 while(queue.length){
  const {id,at}=queue.shift()!;
  for(const row of merges.all(id) as Array<{id:string;at:string;before:string}>){
   if(row.id===objectId||reached.has(row.id))continue;
   if(reached.size>=MAX_ABSORBED)throw fail(`More than ${MAX_ABSORBED} records were merged into this subject. Review its merges before freezing.`,422);
   const when=Math.max(at,Date.parse(row.at));
   reached.set(row.id,{at:when,primaryId:id,before:row.before});
   queue.push({id:row.id,at:when});
  }
 }
 return reached;
}
/** When each moved link reached the subject: links the merged record had and its merge
 * target did not have, according to the merge's before-snapshot. */
function mergedLinkTimes(absorbed:ReturnType<typeof absorbedRecords>){
 const times=new Map<string,number>();
 for(const [secondaryId,entry] of absorbed){
  let sources:Array<{object_id:string;source_id:string}>=[];
  try{sources=(JSON.parse(entry.before)?.sources||[]) as typeof sources;}catch{sources=[];}
  const primaryHad=new Set(sources.filter(row=>row.object_id===entry.primaryId).map(row=>row.source_id));
  for(const row of sources)if(row.object_id===secondaryId&&!primaryHad.has(row.source_id)){
   const prior=times.get(row.source_id);if(prior===undefined||entry.at<prior)times.set(row.source_id,entry.at);
  }
 }
 return times;
}
function subjectBindings(db:Database.Database,objectId:string):Binding[]{
 const absorbed=absorbedRecords(db,objectId),moved=mergedLinkTimes(absorbed);
 const later=(bound:string,at:number|undefined)=>at===undefined||Date.parse(bound)>=at?bound:new Date(at).toISOString();
 const rows=(db.prepare(`SELECT source_id,MIN(created_at) bound_at,'object-source' kind FROM intel_world_memory_object_sources WHERE object_id=? GROUP BY source_id`).all(objectId) as Binding[])
  .map(row=>({...row,bound_at:later(row.bound_at,moved.get(row.source_id))}));
 // News promotions name the record they targeted, which may since have been merged in.
 const promotions=db.prepare(`SELECT p.world_memory_source_id source_id,MIN(p.promoted_at) bound_at,'news-promotion' kind FROM intel_world_memory_promotion_decisions d INDEXED BY idx_memory_promotion_target
   CROSS JOIN intel_news_memory_projections p INDEXED BY idx_news_projection_promotion_batch ON p.promotion_batch_id=d.batch_id
   WHERE d.candidate_type='object' AND d.canonical_target_id=? AND p.status='projected' AND p.promoted_at IS NOT NULL GROUP BY p.world_memory_source_id`);
 for(const target of [objectId,...absorbed.keys()]){
  const reach=target===objectId?undefined:absorbed.get(target)!.at;
  for(const row of promotions.all(target) as Binding[])rows.push({...row,bound_at:later(row.bound_at,reach)});
 }
 // One source can be bound several ways; the earliest binding is when the link was first known.
 const earliest=new Map<string,Binding>();
 for(const row of rows){const prior=earliest.get(row.source_id);if(!prior||Date.parse(row.bound_at)<Date.parse(prior.bound_at))earliest.set(row.source_id,row);}
 return [...earliest.values()];
}

export const EVERYTHING_RULE='all-sources/v1: every source linked to the subjects up to the limit; past it, those whose titles share the most words with the question, the newest first among equals';
export const SELECTION_RULE='question-words/v1: sources whose titles share the most words with the question (the subjects\' own names do not count), the newest first among equals; the reports the question started from always stay; at least twelve stay';
/** Which of many sources a question is about. Read from titles, so that thousands cost milliseconds. Nothing is dropped in
 * silence: the pack says how many were considered and how many stayed. */
function selectedSources(db:Database.Database,bindings:Binding[],subjectLabels:string[],select:NonNullable<FreezeEvidencePackInput['select']>){
 const bound=new Map<string,number>();for(const row of bindings)bound.set(row.source_id,Math.max(bound.get(row.source_id)??0,Date.parse(row.bound_at)||0));
 const names=new Set(subjectLabels.flatMap(label=>normalizeName(label).split(' '))),words=normalizeName(select.words).split(' ').filter(word=>!names.has(word)).join(' ');
 const always=new Set(select.always||[]),ids=[...bound.keys()],ranked:Array<{id:string;score:number;at:number}>=[];
 for(let from=0;from<ids.length;from+=500){const part=ids.slice(from,from+500);
  for(const row of db.prepare(`SELECT id,title FROM intel_world_memory_sources WHERE id IN (${part.map(()=>'?').join(',')}) AND deleted_at IS NULL AND quarantine_status='clear'`).all(...part) as Array<{id:string;title:string}>)
   ranked.push({id:row.id,score:(always.has(row.id)?1000:0)+coverageOf(row.title||'',words).matched,at:bound.get(row.id)!});}
 ranked.sort((a,b)=>b.score-a.score||b.at-a.at||a.id.localeCompare(b.id));
 const about=ranked.filter(item=>item.score>=2).length;
 return {considered:ranked.length,kept:new Set(ranked.slice(0,select.everything?select.limit:Math.min(select.limit,Math.max(12,about))).map(item=>item.id))};
}

/** How many sources are linked to a subject, counted up to a limit so that a much reported one costs no more than others. */
export function countSubjectSources(db:Database.Database,objectId:string,limit=1000):{count:number;more:boolean}{
 const {n}=db.prepare(`SELECT COUNT(*) n FROM (SELECT source_id FROM intel_world_memory_object_sources WHERE object_id=? UNION
   SELECT p.world_memory_source_id FROM intel_world_memory_promotion_decisions d INDEXED BY idx_memory_promotion_target
   CROSS JOIN intel_news_memory_projections p INDEXED BY idx_news_projection_promotion_batch ON p.promotion_batch_id=d.batch_id
   WHERE d.candidate_type='object' AND d.canonical_target_id=? AND p.status='projected' LIMIT ?)`).get(objectId,objectId,limit+1) as {n:number};
 return {count:Math.min(n,limit),more:n>limit};
}

/** Live sources bound to the subject after a time: the evidence a forecast made then has not
 * seen. Read-only; nothing is frozen or written. */
export function evidenceLearnedSince(db:Database.Database,owner:Pick<EvidencePackOwner,'getWorldMemorySourceById'>,objectId:string,since:string,limit=5){
 const sinceMs=Date.parse(since);
 const rows=subjectBindings(db,objectId).filter(row=>Date.parse(row.bound_at)>sinceMs)
  .map(row=>({row,source:owner.getWorldMemorySourceById(row.source_id)})).filter(item=>item.source&&!item.source.deletedAt&&item.source.quarantineStatus==='clear');
 rows.sort((left,right)=>right.row.bound_at.localeCompare(left.row.bound_at));
 return {count:rows.length,items:rows.slice(0,limit).map(item=>({sourceId:item.row.source_id,title:item.source!.title,boundAt:new Date(item.row.bound_at).toISOString()}))};
}

/** The newest retained revision the app held at the cutoff, or why there is none. */
function revisionAtCutoff(db:Database.Database,source:WorldMemorySource,cutoffMs:number):{knownAt:string;revision:PackMember['revision']}|PackExclusionReason{
 if(Date.parse(source.createdAt)>cutoffMs)return 'learned-after-cutoff';
 const payloads=db.prepare("SELECT namespace,sha256,created_at FROM intel_world_memory_payloads WHERE source_id=? AND namespace LIKE 'saved-file-%' ORDER BY created_at DESC,namespace").all(source.id) as Array<{namespace:string;sha256:string;created_at:string}>;
 if(payloads.length){
  const held=payloads.find(row=>Date.parse(row.created_at)<=cutoffMs);
  if(!held)return 'revision-at-cutoff-not-retained';
  return {knownAt:new Date(held.created_at).toISOString(),revision:{contentHash:held.namespace.slice('saved-file-'.length),payloadNamespace:held.namespace,payloadSha256:held.sha256}};
 }
 // Without retained per-revision payloads, a source changed after the cutoff
 // cannot prove what it said at the cutoff. Fail closed rather than guess.
 // contentChangedAt is recorded on real content changes. Older rows have no marker:
 // their text chunks are rebuilt on every content change (and never on withdrawal,
 // restore or enrichment, which only move updated_at), so the newest chunk time is
 // when the content was last written. updated_at is the last resort.
 const marker=iso(source.metadata?.contentChangedAt);
 const chunks=marker?undefined:(db.prepare('SELECT MAX(created_at) at FROM intel_world_memory_chunks WHERE source_id=?').get(source.id) as {at:string|null}|undefined)?.at;
 const changedAt=marker||iso(chunks)||source.updatedAt;
 if(Date.parse(changedAt)>cutoffMs)return 'revision-at-cutoff-not-retained';
 return {knownAt:new Date(source.createdAt).toISOString(),revision:{contentHash:source.contentHash}};
}

export function buildEvidencePack(db:Database.Database,owner:EvidencePackOwner,input:FreezeEvidencePackInput):EvidencePack{
 const subjectIds=[...new Set((input.subjectIds||[]).map(id=>String(id||'').trim()).filter(Boolean))];
 if(!subjectIds.length||subjectIds.length>MAX_SUBJECTS)throw fail(`Choose 1 to ${MAX_SUBJECTS} confirmed subject records.`);
 const cutoff=iso(input.cutoff);if(!cutoff)throw fail('A pack needs a valid cutoff time.');
 const now=input.now||new Date();
 if(Date.parse(cutoff)>now.getTime())throw fail('A cutoff cannot be in the future; nothing after now is known yet.');
 const cutoffMs=Date.parse(cutoff),limit=Math.min(Math.max(1,input.maxMembers||DEFAULT_MEMBERS),MAX_MEMBERS);
 const question=typeof input.question==='string'&&input.question.trim()?input.question.trim().slice(0,2000):undefined;
 const knownSince=input.knownSince===undefined?undefined:iso(input.knownSince);
 if(input.knownSince!==undefined&&(!knownSince||Date.parse(knownSince)>=cutoffMs))throw fail('An evidence window must start before the cutoff.');
 const sinceMs=knownSince?Date.parse(knownSince):-Infinity;let outsideCount=0;
 const subjects:EvidencePack['subjects']=[],members:PackMember[]=[],exclusions:PackExclusion[]=[];
 const bound=subjectIds.map(subjectId=>{
  const object=owner.getWorldMemoryObject(subjectId);
  if(!object||object.quarantineStatus!=='clear'||object.reviewStatus==='rejected')throw fail(`Subject ${subjectId} is unavailable.`,409);
  const known=subjectBindings(db,object.id);
  return {object,bindings:input.select?known.sort((a,b)=>b.bound_at.localeCompare(a.bound_at)).slice(0,MAX_SCANNED_BINDINGS):known};
 });
 const everyBinding=bound.flatMap(item=>item.bindings).filter(row=>Date.parse(row.bound_at)<=cutoffMs&&Date.parse(row.bound_at)>=sinceMs);
 const chosen=input.select&&new Set(everyBinding.map(row=>row.source_id)).size>12?selectedSources(db,everyBinding,bound.filter(item=>item.object.subtype!=='news_article').map(item=>item.object.displayLabel),input.select):undefined;
 for(const {object,bindings:all} of bound){
  subjects.push({objectId:object.id,displayLabel:object.displayLabel,kind:object.kind,revisionAtFreeze:object.revision});
  const bindings=chosen?all.filter(row=>chosen.kept.has(row.source_id)):all;
  if(bindings.length>MAX_SCANNED_BINDINGS)throw fail(`A subject has ${bindings.length} source receipts, more than the ${MAX_SCANNED_BINDINGS} a freeze may scan. Narrow the subject; nothing was silently dropped.`,422);
  for(const binding of bindings){
   const source=owner.getWorldMemorySourceById(binding.source_id);
   if(!source)continue;// hard-deleted: nothing remains to reference
   const exclude=(reason:PackExclusionReason)=>exclusions.push({subjectId:object.id,sourceId:source.id,reason});
   if(source.deletedAt){exclude('withdrawn');continue;}
   if(source.quarantineStatus!=='clear'){exclude('quarantined');continue;}
   if(Date.parse(binding.bound_at)>cutoffMs){exclude(Date.parse(source.createdAt)>cutoffMs?'learned-after-cutoff':'bound-after-cutoff');continue;}
   const held=revisionAtCutoff(db,source,cutoffMs);
   if(typeof held==='string'){exclude(held);continue;}
   if(Date.parse(held.knownAt)<sinceMs){outsideCount++;continue;}
   const metadata=source.metadata||{};
   members.push({subjectId:object.id,sourceId:source.id,sourceApp:source.sourceApp,sourceKind:source.sourceKind,bindingKind:binding.kind,boundAt:new Date(binding.bound_at).toISOString(),...held,
    reportedTimes:{...(iso(metadata.publishedAt)?{publishedAt:iso(metadata.publishedAt)}:{}),...(iso(metadata.eventTime??metadata.occurredAt)?{eventTime:iso(metadata.eventTime??metadata.occurredAt)}:{})}});
  }
  if(members.length>limit)throw fail(`These subjects have more than ${limit} eligible sources${knownSince?' in this evidence window':''}. Choose a later evidence window or narrow the selection; nothing was silently dropped.`,422);
 }
 const order=(a:{subjectId:string;sourceId:string},b:{subjectId:string;sourceId:string})=>a.subjectId.localeCompare(b.subjectId)||a.sourceId.localeCompare(b.sourceId);
 members.sort(order);exclusions.sort(order);subjects.sort((a,b)=>a.objectId.localeCompare(b.objectId));
 if(input.requiredMember){
  const pin=input.requiredMember,subject=subjects.find(item=>item.objectId===pin.subjectId);
  const member=members.find(item=>item.subjectId===pin.subjectId&&item.sourceId===pin.sourceId);
  if(subject?.revisionAtFreeze!==pin.revisionAtFreeze||!member||member.revision.contentHash!==pin.contentHash||
     member.revision.payloadNamespace!==pin.payloadNamespace||member.revision.payloadSha256!==pin.payloadSha256)
   throw fail('Required price history: the exact calculation was excluded from the evidence pack. Check the evidence window and selection.',409);
 }
 // Identity of the pack is its frozen content; the moment it was frozen is not part of it.
 const window=knownSince?{knownSince,outsideCount}:undefined;
 const selection=chosen&&chosen.kept.size<chosen.considered?{rule:input.select?.everything?EVERYTHING_RULE:SELECTION_RULE,considered:chosen.considered,kept:new Set(members.map(member=>member.sourceId)).size}:undefined;
 const packHash=sha256(canonical({contract:EVIDENCE_PACK_CONTRACT,transform:EVIDENCE_PACK_TRANSFORM,cutoff,question,window,...(selection?{selection}:{}),subjects:subjects.map(subject=>subject.objectId),members,exclusions}));
 return {contract:EVIDENCE_PACK_CONTRACT,transform:EVIDENCE_PACK_TRANSFORM,packId:`evidence-pack:${packHash.slice(0,32)}`,packHash,cutoff,frozenAt:now.toISOString(),...(question?{question}:{}),subjects,
  limits:['Subject display fields are current at freeze; its identity (merges) is applied as of the cutoff.','Eligibility is when the app learned each revision, not when events occurred or were published.',...(selection?[`Chosen by the question: ${selection.kept} of ${selection.considered} sources. ${selection.rule}.`]:[])],
  ...(window?{window}:{}),...(selection?{selection}:{}),members,exclusions};
}

/** Names the subjects that fit whole, then how many more: a title is never cut inside a word. */
export function evidencePackTitle(pack:{cutoff:string;subjects:Array<{displayLabel:string}>}){
 const names=pack.subjects.map(subject=>subject.displayLabel),start=`Evidence as of ${pack.cutoff.slice(0,10)}`;
 for(let shown=names.length;shown>0;shown--){const title=`${start}: ${names.slice(0,shown).join(', ')}${shown<names.length?` and ${names.length-shown} more`:''}`;if(title.length<=220)return title;}
 return names.length?`${start}: ${names.length} ${names.length===1?'record':'records'}`:start;
}

/** Freezes and retains a pack once. The same inputs give the same pack; a later
 * freeze that sees new enrichment has new content and so a new pack ID. */
export function freezeEvidencePack(db:Database.Database,owner:EvidencePackOwner,input:FreezeEvidencePackInput,allow?:(ids:string[])=>boolean){
 const pack=buildEvidencePack(db,owner,input);
 // Include support from absorbed identities. Do this before reusing a pack
 // or writing a new one. Other pack consumers keep their existing checks.
 if(allow&&!allow([...new Set(pack.members.map(member=>member.sourceId))]))throw fail('Evidence outside this destination is unavailable.',403);
 const existing=owner.getWorldMemorySourceById(evidencePackSourceId(pack.packId));
 if(existing&&!existing.deletedAt)return {pack:readFrozenPack(owner,existing)||pack,created:false};
 if(existing?.deletedAt)throw fail('This exact pack was withdrawn. It is not recreated silently.',409);
 const title=evidencePackTitle(pack);
 const plan=planAppMemoryWrite(EVIDENCE_PACK_FEATURE,{id:pack.packId,type:'evidence_pack',scope:pack.packId,timestamp:Date.parse(pack.frozenAt),content:{title,...pack}},
  {memory:{record:'evidence_bundle',labels:['Evidence pack'],titleFields:['content.title'],...(input.modelsMayRead?{policy:{modelProcessing:'allowed' as const}}:{})}});
 if(plan.mode!=='retained')throw fail('An evidence pack must be retained in Unified Memory.',500);
 // Lineage is the subject plus exactly the member sources, so the pack is withdrawn
 // with any member and restored with it, and takes the policy meet of its members.
 // Sources outside the pack (excluded or learned later) neither constrain nor withdraw it.
 const sourcesBySubject=new Map<string,string[]>();
 for(const member of pack.members){
  const group=sourcesBySubject.get(member.subjectId);
  if(group)group.push(member.sourceId);
  else sourcesBySubject.set(member.subjectId,[member.sourceId]);
 }
 const sourceIds=[...new Set(pack.members.map(member=>member.sourceId))];
 const memberPolicies=owner.parentSourcePolicies(sourceIds);
 if(memberPolicies.length!==sourceIds.length||memberPolicies.some((parent,i)=>!parent.live||
    parent.sourceId!==sourceIds[i]||!parent.version||!parent.policy||
    !['prohibited','local_only','allowed'].includes(String(parent.policy.modelProcessing))))throw fail('A member or its permissions could not be verified. Nothing was retained.',409);
 const versions=new Map(memberPolicies.map(parent=>[parent.sourceId,parent.version]));
 const subjectSensitivity=pack.subjects.map(subject=>({sensitivity:owner.getWorldMemoryObject(subject.objectId)?.sensitivity as SourcePolicy['sensitivity']}));
 const policy=intersectSourcePolicies(plan.packet.policy as SourcePolicy,{sensitivity:plan.packet.sensitivity},...subjectSensitivity,
  ...memberPolicies.flatMap(parent=>[{sensitivity:parent.sensitivity as SourcePolicy['sensitivity']},parent.policy as SourcePolicy]));
 const parentRecords=pack.subjects.map(subject=>({objectId:subject.objectId,revision:subject.revisionAtFreeze,
  sources:(sourcesBySubject.get(subject.objectId)||[]).map(sourceId=>({sourceId,version:versions.get(sourceId)}))}));
 owner.retainLibraryCapture(createWorldMemoryIngressEnvelope({...plan.packet,sensitivity:policy.sensitivity||plan.packet.sensitivity,policy:policy as typeof plan.packet.policy,
  metadata:{...plan.packet.metadata,policyDefaults:[],parentRecords}}));
 return {pack,created:true};
}

function readFrozenPack(owner:EvidencePackOwner,source:WorldMemorySource):EvidencePack|null{
 const payload=owner.readStructuredMemoryPayload(source.id,'saved-file-'+source.contentHash) as {content?:EvidencePack}|null;
 const pack=payload?.content;
 return pack&&pack.contract===EVIDENCE_PACK_CONTRACT?pack:null;
}

export type MemberAccess='available'|'withdrawn'|'quarantined'|'expired'|'revision-missing'|'integrity-mismatch';
/** Reads a frozen pack and rechecks every member now. Membership never changes;
 * access does, so a withdrawn, expired or revoked member is reported, not returned.
 * Each member also carries its current model-processing policy: a later prohibition
 * applies to every use from then on, including packs frozen before it. */
export function readEvidencePack(db:Database.Database,owner:EvidencePackOwner,packId:string,now=new Date()){
 const source=owner.getWorldMemorySourceById(evidencePackSourceId(packId));
 if(!source)return null;
 if(source.deletedAt||source.quarantineStatus!=='clear')return {status:'withdrawn' as const,packId};
 const pack=readFrozenPack(owner,source);
 if(!pack)throw fail('This record is not a readable evidence pack.',422);
 if(sha256(canonical({contract:pack.contract,transform:pack.transform,cutoff:pack.cutoff,question:pack.question,window:pack.window,...(pack.selection?{selection:pack.selection}:{}),subjects:pack.subjects.map(subject=>subject.objectId),members:pack.members,exclusions:pack.exclusions}))!==pack.packHash)throw fail('Evidence pack integrity check failed.',500);
 const ids=[...new Set(pack.members.map(member=>member.sourceId))];
 const policies=new Map(owner.parentSourcePolicies(ids).map(row=>[row.sourceId,row]));
 if(ids.some(id=>!policies.has(id)))throw fail('The complete evidence pack permissions could not be checked.',409);
 const members=pack.members.map(member=>{
  const current=owner.getWorldMemorySourceById(member.sourceId);
  const policy=(policies.get(member.sourceId)?.policy||{}) as {expiresAt?:string;modelProcessing?:string};
  const modelProcessing=!policies.get(member.sourceId)?.live?'prohibited' as const:
    policy.modelProcessing==='allowed'?'allowed' as const:policy.modelProcessing==='local_only'?'local_only' as const:'prohibited' as const;
  let access:MemberAccess='available';
  if(!current||current.deletedAt)access='withdrawn';
  else if(current.quarantineStatus!=='clear')access='quarantined';
  else if(policy.expiresAt&&Date.parse(policy.expiresAt)<=now.getTime())access='expired';
  else if(member.revision.payloadNamespace){
   const row=db.prepare('SELECT sha256 FROM intel_world_memory_payloads WHERE source_id=? AND namespace=?').get(member.sourceId,member.revision.payloadNamespace) as {sha256:string}|undefined;
   access=!row?'revision-missing':row.sha256!==member.revision.payloadSha256?'integrity-mismatch':'available';
  }else if(current.contentHash!==member.revision.contentHash)access='revision-missing';
  const sensitivity=String(policies.get(member.sourceId)?.sensitivity||'internal');
  return {...member,access,modelProcessing,sensitivity};
 });
 return {status:'available' as const,pack,members};
}
