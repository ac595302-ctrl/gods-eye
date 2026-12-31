import crypto from 'node:crypto';
import {sourcePolicyExpiry,type SourcePolicy} from '../../../platform/memory/adapter/sourcePolicy';
import type {IntelRuntimeStore} from '../../../platform/memory/server/intelRuntimeStore';
import {appDataSourceId,planAppMemoryWrite} from '../../../platform/memory/adapter/appDataAdapter';
import {createWorldMemoryIngressEnvelope} from '../../unified-memory/runtime/worldMemoryIngressIdentity';
import {coverageOf} from '../../../shared/questionCoverage';
import {checkReasons} from './predictionReasons';
import {requirePriceEvidence,requirePricePack} from './requiredPriceProof';
import {evidencePackSourceId,type EvidencePack} from '../../../platform/memory/server/evidence/asOfEvidencePack';
import {
 ENSEMBLE_METHOD,FORECAST_FRAMES,FORECAST_PROTOCOL,PREDICTION_SCHEMA,modelCriticSchema,modelPredictionSchema,modelRecommendationsSchema,modelRevisionSchema,predictionQuestionSchema,
 type PredictionModel,type PredictionQuestion,
} from '../contracts/prediction';

/** Predictions host engine (docs/PREDICTIONS_SPEC_2026-11-05.md §2):
 * Bind → Pack → Predict → Critic → one Revise → validate/commit → Recommend → validate/commit.
 * Host code binds, packs, validates and commits; the model only answers. Every record is a
 * typed canonical Memory record written through the shared adapter, and a prior prediction
 * is never evidence: it is not bound to the subject, so no pack can include it. */
export const PREDICTIONS_FEATURE='predictions';
type Store=Pick<IntelRuntimeStore,'predictionAudienceAllows'|'getWorldMemoryObject'|'readLargeMemoryPayload'|'getWorldMemorySourceById'|'freezeEvidencePack'|'readEvidencePack'|'retainLibraryCapture'|'listWorldMemoryObjects'|'readMemoryRecord'|'readStructuredMemoryPayload'|'parentRecordPolicies'|'predictionPriceSourceCurrent'|'retainPredictionPriceCapture'>;
const fail=(message:string,statusCode=400)=>Object.assign(Error(message),{statusCode});
const parse=<T,>(schema:{safeParse:(value:unknown)=>{success:true;data:T}|{success:false;error:{message:string;issues?:Array<{path:PropertyKey[];message:string}>}}},text:string,step:string):T=>{
 let value:unknown;try{value=JSON.parse(text);}catch{throw fail(`The ${step} answer was not valid JSON.`,422);}
 const result=schema.safeParse(value);
 // What was wrong, in words: the parts of the answer that failed, not the validator's own JSON.
 if(result.success===false){const parts=result.error.issues?.slice(0,3).map(issue=>`${issue.path.map(String).join('.')||'the answer'} (${issue.message.replace(/^Too small: expected array to have >=(\d+) items?$/,'needs at least $1').replace(/^Invalid input: /,'')})`).join(', ');
  throw fail(`The ${step} answer did not match its contract: ${(parts||result.error.message).slice(0,300)}. Nothing was saved.`,422);}
 return result.data;
};

const audienceRefusal=()=>fail('This selection cannot be verified for Predictions. Review its sources in the owning app or choose a narrower selection.',403);
// ---------- Bind ----------
const SUBJECT_KINDS=new Set(['entity','event','location','place']);
type BoundSubject={listingOnly?:true;id:string;label:string;kind:string;subtype:string;listing?:{reviewId:string;mic:string;currency:string}};
export interface BoundQuestion{question:PredictionQuestion;subject:BoundSubject;related:BoundSubject[]}
/** The listing-review decision store (Stock Desk). It is the only authority for whether a
 * research symbol names a reviewed listing; Memory metadata is not consulted. */
export type ListingDecisions=(symbol:string)=>{status:'reviewed';reviewId:string;listingInstrumentId:string;mic:string;currency:string}|{status:'unreviewed'|'rejected'|'ambiguous';reviewIds:string[]};
/** One subject: exactly one confirmed, live canonical record of a predictable kind. */
export function bindSubject(store:Pick<Store,'getWorldMemoryObject'|'predictionAudienceAllows'>,subjectId:string,listings?:ListingDecisions):BoundSubject{
 const subject=store.getWorldMemoryObject(subjectId);
 // A name, alias or embedding match is not confirmation: only an exact live canonical ID binds.
 if(!subject||subject.deletedAt||subject.quarantineStatus!=='clear')throw fail('The subject must be one live canonical record, selected by its exact ID.',409);
 if(subject.id!==subjectId)throw fail('The subject ID was redirected by a merge. Bind to the surviving record explicitly.',409);
 if(subject.reviewStatus==='rejected')throw fail('The subject record was rejected in review.',409);
 // A saved news report stands for the story it tells (1 December 2026): its own sources are the evidence. A story of the day
 // often names nobody in Memory yet, and without this it could not be asked about at all. Analyses and notes stay refused.
 if(!store.predictionAudienceAllows([], [subject.id]))throw audienceRefusal();
 const report=subject.kind==='evidence'&&subject.subtype==='news_article';
 if(!report&&!SUBJECT_KINDS.has(subject.kind))throw fail('A prediction subject is a person, organisation, instrument, place, event or saved news report, not an analysis or a note.',422);
 let listing:BoundSubject['listing'];
 if(subject.subtype==='market_instrument'){
  const decision=listings?.(String(subject.metadata?.symbol||subject.displayLabel));
  if(!decision||decision.status!=='reviewed')throw fail(`An instrument is a subject only once its listing is reviewed in Stock Desk; this research symbol is ${decision?.status==='rejected'?'rejected in listing review':decision?.status==='ambiguous'?'reviewed to more than one listing':'not reviewed to a listing'}.`,422);
  listing={reviewId:decision.reviewId,mic:decision.mic,currency:decision.currency};
 }
 return {id:subject.id,label:subject.displayLabel,kind:subject.kind,subtype:String(subject.subtype||''),...(listing?{listing}:{})};
}
// Inspect only the exact, independently reviewed public listing. Never
// use a provider's name, notes, observations or issuer fields as its label.
export function independentListing(store:Pick<Store,'getWorldMemoryObject'>,id:string,symbol:string,listings?:ListingDecisions):BoundSubject|null{
 if(!/^[A-Z0-9.^=-]{1,24}$/.test(symbol)||!listings)return null;
 const row=store.getWorldMemoryObject(id);
 if(!row||row.id!==id||row.kind!=='entity'||row.subtype!=='market_instrument'||row.deletedAt||
    row.quarantineStatus!=='clear'||['rejected','merged'].includes(row.reviewStatus)||
    !['internal','public'].includes(row.sensitivity)||row.canonicalKey!=='market-symbol:stock-desk:'+symbol||
    row.metadata?.symbol!==symbol||row.metadata?.sourceApp!=='stock-desk'||row.metadata?.providerNamespace!=='stock-desk'||
    row.metadata?.privateTurn||row.metadata?.parentRecords!=null)return null;
 const decision=listings(symbol);
 if(decision.status!=='reviewed'||decision.mic==='XXXX'||!decision.reviewId||!decision.listingInstrumentId)return null;
 return {id,label:symbol,kind:'entity',subtype:'market_instrument',listingOnly:true,
  listing:{reviewId:decision.reviewId,mic:decision.mic,currency:decision.currency}};
}
/** Exactly one confirmed canonical record per subject, and a closed, resolvable question. */
export function bindPrediction(store:Store,input:unknown,now=new Date(),listings?:ListingDecisions):BoundQuestion{
 const parsed=predictionQuestionSchema.safeParse(input);
 if(!parsed.success)throw fail('The question needs a subject ID, two to eight outcomes each with a resolution criterion and resolving source kind, and a horizon. '+parsed.error.message.slice(0,300));
 const question=parsed.data;
 if(Date.parse(question.horizon)<=now.getTime())throw fail('The horizon must be in the future; a question that cannot still resolve is refused.');
 if(!store.predictionAudienceAllows([], question.evidenceRecordIds||[]))throw audienceRefusal();
 const proof=requirePriceEvidence(store,question,now,listings)?.proof;
 const bind=(id:string)=>{
  if(proof){
   const listed=independentListing(store,id,proof.symbol,listings);
   if(listed){
    if(question.memoryReach==='all')throw fail('A price-only listing cannot authorize all linked evidence. Select the measured price history and individual authorized reports instead.',403);
    return listed;
   }
  }
  return bindSubject(store,id,listings);
 };
 return {question,subject:bind(question.subjectId),related:(question.relatedSubjectIds||[]).map(bind)};
}
/** Subjects as one readable label: "A", or "A · B" for a question about several. */
export const subjectsLabel=(subjects:Array<{label:string}>)=>subjects.map(item=>item.label).join(' · ');

// ---------- Records ----------
export function retain(store:Store,input:{id:string;type:string;record:'prediction'|'recommendation'|'decision'|'outcome'|'light_outlook'|'story_facts'|'calculation_receipt';title:string;data:Record<string,unknown>;parents:string[];labels:string[];timestamp:number;
 /** A cloud model made it from evidence it was allowed to read: what its sources allow then holds for the record too. Without
  * this the adapter's own default (local models only) kept a prediction out of Intel Search and Report Studio. */
 modelsMayRead?:boolean}){
 const plan=planAppMemoryWrite(PREDICTIONS_FEATURE,{id:input.id,type:input.type,scope:`${PREDICTIONS_FEATURE}:${input.id}`,timestamp:input.timestamp,
  content:{title:input.title,data:{schema:PREDICTION_SCHEMA,...input.data}},memoryContract:{record:input.record,labels:input.labels,parentRecordIds:[...new Set(input.parents)],...(input.modelsMayRead?{policy:{modelProcessing:'allowed' as const}}:{})}});
 if(plan.mode!=='retained')throw fail('A prediction record must be retained in Unified Memory.',500);
 const priceCapture=input.type==='price_history'&&input.record==='calculation_receipt';
 const packet=priceCapture?{...plan.packet,metadata:{...plan.packet.metadata,predictionPriceOwnerVersion:1}}:plan.packet;
 const envelope=createWorldMemoryIngressEnvelope(packet,{sourceRevisionNumber:input.timestamp});
 const result=(priceCapture?store.retainPredictionPriceCapture(envelope):store.retainLibraryCapture(envelope)) as {objectId?:string;skipped?:true;reason?:string};
 if('skipped' in result&&result.skipped)throw fail(`The record was not retained (${result.reason}).`,409);
 return {sourceId:plan.packet.id!,objectId:String(result.objectId||'')};
}
export const objectForSource=(store:Store,sourceId:string)=>store.listWorldMemoryObjects({provenance:{sourceId},limit:1,includeTotal:false,policyProfile:'operator-catalog'} as any).objects[0]?.id as string|undefined;
export const payloadOf=(store:Store,sourceId:string)=>{const source=store.getWorldMemorySourceById(sourceId);if(!source||source.deletedAt)return null;return (store.readStructuredMemoryPayload(source.id,'saved-file-'+source.contentHash) as any)?.content?.data||null;};

// ---------- Probabilities ----------
/** Measured on 1 December 2026: the same question on the same evidence came back 45/55, because silence in the evidence was read
 * as not knowing. A forecast starts from how often such a thing happens in such a time, and silence leaves it there. */
const CALIBRATION=(now:Date,horizon:string)=>`Today is ${now.toISOString().slice(0,10)}; the question settles by ${horizon.slice(0,10)}, ${Math.max(1,Math.round((Date.parse(horizon)-now.getTime())/86_400_000))} days from now. How to set the probabilities: first ask how often an event of this kind happens within a time this long (what has not been announced usually does not happen by a near date, and the state of things usually holds), then move from there only as far as the evidence itself carries you. Evidence that does not speak of the outcome leaves you at that starting rate; it is never a reason for an even split. Official plans, dates, stated intentions and steps already taken move you most; a market price or a poll of those who decide is strong evidence of the odds, and a measured count of the past is a starting rate. The question asks what happens from today: what happened before today settles nothing unless an outcome's criterion says so.`;

// ---------- Band ----------
/** Host rule, stored with the band. A band is an eligibility label, never a probability. */
export const BAND_RULE='band-v2: an origin is a member\'s publisher, else its web domain, else the app that captured it. High needs ≥8 members from ≥3 distinct origins and no thin-coverage or counter-evidence objection; medium needs ≥3 members and at most one such objection; otherwise low. A band is an eligibility label, not a probability.';
/** Who published a member, and where, from its source's own details. News keeps its address in metadata (normalizedUrl). */
export function memberPublication(source:{metadata?:Record<string,unknown>}|null|undefined):{publisher?:string;link?:string}{
 const meta=(source?.metadata||{}) as Record<string,unknown>,text=(value:unknown)=>typeof value==='string'&&value.trim()?value.trim():undefined;
 // News keeps the publisher's key ("the-example-post") and its readable name side by side.
 const publisher=text(meta.publisherDisplayName)||text(meta.publisherName)||text(meta.sourceName)||text(meta.publisher);
 const link=text(meta.normalizedUrl)||text(meta.url)||text(meta.canonicalUrl)||text(meta.sourceUrl)||text(meta.link);
 return {...(publisher?{publisher}:{}),...(link&&/^https?:\/\//.test(link)?{link}:{})};
}
/** The origin a member counts toward, exactly as BAND_RULE states. */
export function memberOrigin(source:{metadata?:Record<string,unknown>}|null|undefined,sourceApp:string){
 const {publisher:name,link}=memberPublication(source),key=source?.metadata?.publisher,publisher=typeof key==='string'&&key.trim()?key.trim():name;
 if(publisher)return 'publisher:'+publisher.toLowerCase();
 try{const host=link?new URL(link).hostname.replace(/^www\./,''):'';if(host)return 'domain:'+host;}catch{}
 return 'app:'+sourceApp;
}
export function confidenceBand(pack:EvidencePack,unresolvedObjections:number,originOf:(member:EvidencePack['members'][number])=>string=member=>'app:'+member.sourceApp){
 const independent=new Set(pack.members.map(originOf)).size;
 const count=uniqueMembers(pack).length;
 if(count>=8&&independent>=3&&unresolvedObjections===0)return 'high' as const;
 if(count>=3&&unresolvedObjections<=1)return 'medium' as const;
 return 'low' as const;
}

// ---------- Run ----------
export interface PredictionRunResult{status:'dry_run'|'committed'|'rejected'|'stopped';packId:string;predictionId?:string;recommendationIds?:string[];reason?:string;modelCalls:number;plan?:string[];comparables:Comparable[];promptCoverage?:PromptCoverage;baseRate?:BaseRate}
export interface Comparable{predictionId:string;subjectId:string;question:string;outcome:string;resolvedOutcome:string}

/** Both context projections must see exactly the same eligible records. The grant
 * for a new pack does not expand the permissions of unrelated historical records.
 * Keep this bounded to the existing 200 outcomes, with no cross-request caching. */
type HistoryRow=Comparable & {outcomeIds:string[]};
function resolvedHistory(store:Store,local:boolean,now:Date,limit=200,used?:string[][]):HistoryRow[]{
 const allowed=(sourceId:string)=>{
  if(!sourceId)return false;
  const source=store.getWorldMemorySourceById(sourceId);
  if(!source||source.deletedAt||source.quarantineStatus!=='clear')return false;
  const policy=source.metadata?.policyEnvelope as SourcePolicy|undefined;
  // As in universalHandoff, ordinary source-app defaults are provenance.
  // Private records and explicit empty grants remain restrictive.
  const isPrivate=source.sensitivity==='sensitive'||source.sensitivity==='restricted'||policy?.sensitivity==='sensitive'||policy?.sensitivity==='restricted'||source.metadata?.privateTurn===true;
  const apps=policy?.allowedApplications;
  if(apps!==undefined&&(!Array.isArray(apps)||!apps.length||(isPrivate&&!apps.includes(PREDICTIONS_FEATURE))))return false;
  const expires=sourcePolicyExpiry(policy);
  if(expires&&Date.parse(expires)<=now.getTime())return false;
  if(!local&&isPrivate)return false;
  return policy?.modelProcessing==='allowed'||(local&&policy?.modelProcessing==='local_only');
 };
 const outcomes=store.listWorldMemoryObjects({provenance:{apps:[PREDICTIONS_FEATURE],topic:'outcome'},limit:Math.min(limit,200),includeTotal:false,policyProfile:'operator-catalog'} as any).objects;
 const rows:HistoryRow[]=[];
 // A local projection for this run only. Overlapping packs need one current policy read
 // per distinct member. Do not persist policy decisions across permission changes.
 const members=new Map<string,boolean>();
 let remainingMembers=1000;
 for(const object of outcomes){
  const outcomeId=String(object.metadata?.originSourceId||'');
  if(!allowed(outcomeId)||!store.predictionAudienceAllows([outcomeId]))continue;
  const data=payloadOf(store,outcomeId);
  if(data?.kind!=='outcome'||!allowed(data.resolvingSourceId))continue;
  const sourceId=appDataSourceId(PREDICTIONS_FEATURE,String(data.predictionId));
  if(!allowed(sourceId)||!store.predictionAudienceAllows([sourceId,data.resolvingSourceId]))continue;
  const prediction=payloadOf(store,sourceId);
  if(prediction?.kind!=='prediction'||prediction.status!=='committed'||!prediction.packId||!allowed(evidencePackSourceId(prediction.packId)))continue;
  const pack=store.readEvidencePack(prediction.packId,now);
  if(pack?.status!=='available')continue;
  remainingMembers-=pack.members.length;
  if(remainingMembers<0)break;
  if(pack.members.some(member=>{
   if(member.access!=='available')return true;
   if(!members.has(member.sourceId))members.set(member.sourceId,allowed(member.sourceId));
   return !members.get(member.sourceId);
  }))continue;
  const outcomeIds:string[]=prediction.question.outcomes.map((item:{id:string})=>item.id);
  if(!outcomeIds.includes(data.resolvedOutcome))continue;
  const receipts=[outcomeId,data.resolvingSourceId,sourceId,evidencePackSourceId(prediction.packId),...new Set(pack.members.map(item=>item.sourceId))];
  if(!store.predictionAudienceAllows(receipts,[],local?'local':'cloud'))continue;
  used?.push(receipts);
  rows.push({predictionId:data.predictionId,subjectId:prediction.subjectId,question:prediction.question.text,
   outcome:prediction.outcome,resolvedOutcome:data.resolvedOutcome,outcomeIds});
 }
 return rows;
}
function comparableRows(rows:HistoryRow[],subjectId:string,limit=20):Comparable[]{
 const own=rows.filter(row=>row.subjectId===subjectId),other=rows.filter(row=>row.subjectId!==subjectId);
 return [...own,...other].slice(0,limit).map(({outcomeIds,...row})=>row);
}
export function resolvedComparables(store:Store,subjectId:string,limit=20):Comparable[]{
 return comparableRows(resolvedHistory(store,true,new Date()),subjectId,limit);
}
/** Only questions with the same declared outcomes form a reference class.
 * Context only, never evidence. Below five it is not shown as a rate. */
export interface BaseRate{n:number;counts:Record<string,number>;outcomeIds:string[]}
export const BASE_RATE_MINIMUM=5;
function historyRate(rows:HistoryRow[],outcomeIds:string[]):BaseRate{
 const key=JSON.stringify([...outcomeIds].sort());
 const counts:Record<string,number>=Object.fromEntries(outcomeIds.map(id=>[id,0]));
 const seen=new Set<string>();
 for(const row of rows){
  const question=JSON.stringify([row.question,row.subjectId]);
  if(seen.has(question)||JSON.stringify([...row.outcomeIds].sort())!==key)continue;
  seen.add(question);counts[row.resolvedOutcome]++;
 }
 return {n:seen.size,counts,outcomeIds};
}
export function baseRate(store:Store,outcomeIds:string[],limit=200):BaseRate{
 return historyRate(resolvedHistory(store,true,new Date(),limit),outcomeIds);
}
function baseRateText(rate:BaseRate){
 if(rate.n<BASE_RATE_MINIMUM)return '';
 return `\nBase rate (context only, never evidence; do not cite): of ${rate.n} earlier questions in this app with these same outcomes, ${rate.outcomeIds.map(id=>`${id} ${rate.counts[id]||0}`).join(', ')}.`;
}
function comparablesText(comparables:Comparable[],subjectId:string){
 if(!comparables.length)return '';
 const own=comparables.filter(row=>row.subjectId===subjectId);
 return `\nResolved comparables (context only, never evidence; do not cite): ${comparables.length} resolved, ${own.length} for this subject.${own.map(row=>`\n- "${row.question}": predicted ${row.outcome}, resolved ${row.resolvedOutcome}`).join('')}`;
}

/** Records a question can name as its own evidence: reports, measurements, files, tables, notes and what people wrote. Never
 * something a model said (a prediction, a summary, an answer), and never saved work that only shows other records. */
export const EVIDENCE_SUBTYPES=new Set(['news_article','calculation_receipt','saved_file','note','memo','market_packet','geo_layer_snapshot','wire_event','conversation_day','dataset_import','dataset_export','live_dataset','workbook']);
/** A live record that can be read as evidence. */
export const canBeEvidence=(object:{kind:string;subtype?:string|null;deletedAt?:string|null;quarantineStatus?:string;reviewStatus?:string}|null|undefined)=>Boolean(object)&&!object!.deletedAt&&object!.quarantineStatus==='clear'&&object!.reviewStatus!=='rejected'&&(object!.kind==='evidence'||object!.kind==='dataset')&&EVIDENCE_SUBTYPES.has(String(object!.subtype));
/** A prompt holds every pack member or none: above this, the run stops and asks for a
 * narrower knownSince window instead of silently showing part of the pack. */
export const PROMPT_MEMBER_LIMIT=80;
/** The same when the person asks for everything Memory holds: the ones that fit the question best are read in full, the rest briefly. */
export const ALL_MEMBER_LIMIT=240,FULL_TEXT_MEMBERS=60,BRIEF_TEXT_CHARS=500,TABLE_TEXT_CHARS=6000;
/** Characters of each member's frozen text the model sees; a longer text is marked as an excerpt. */
export const MEMBER_TEXT_CHARS=2000;
export interface PromptCoverage{members:number;excerpted:number;memberTextChars:number}
const TEXT_KEYS=['title','headline','summary','description','snippet','contentSnippet','text','body','content','markdown','note','answer'];
/** Readable text of a frozen structured payload: known text fields first, never a guess. */
function payloadText(value:unknown,depth=0):string[]{
 if(depth>4||value==null)return [];
 if(typeof value==='string')return value.trim().length>=3?[value.trim()]:[];
 if(Array.isArray(value))return value.slice(0,50).flatMap(item=>payloadText(item,depth+1));
 if(typeof value!=='object')return [];
 const record=value as Record<string,unknown>;
 return [...TEXT_KEYS.filter(key=>key in record).flatMap(key=>payloadText(record[key],depth+1)),
  ...Object.keys(record).filter(key=>!TEXT_KEYS.includes(key)&&record[key]&&typeof record[key]==='object').flatMap(key=>payloadText(record[key],depth+1))];
}
/** What each member said at the cutoff: its frozen payload revision when one is held, else its
 * chunks, which the pack read has just confirmed still belong to the frozen content hash. */
function memberText(store:Store,member:EvidencePack['members'][number],subjectId:string,cutoff:string){
 const own=memberOwnText(store,member,subjectId),saved=publisherText(store,member.sourceId,cutoff);
 return saved?`${own}\n${saved}`:own;
}
/** The publisher's own text, when it was saved with this revision of the report before the cutoff. The feed keeps a headline
 * and one sentence; the saved text is what the report says. */
function publisherText(store:Store,sourceId:string,cutoff:string):string{
 const source=store.getWorldMemorySourceById(sourceId),namespace=source?.metadata?.readerSourceNamespace;
 if(typeof namespace!=='string'||!/^large-reader-source-[a-f0-9]{48}$/.test(namespace)||!(Date.parse(String(source!.updatedAt))<=Date.parse(cutoff)))return '';
 try{const payload=store.readLargeMemoryPayload(sourceId,namespace) as {schema?:string;revisionId?:string;text?:string}|null;
  return payload?.schema==='gods-eye.reader-source/v1'&&payload.revisionId===source!.metadata.canonicalRevisionId&&typeof payload.text==='string'?payload.text:'';}catch{return '';}
}
function memberOwnText(store:Store,member:EvidencePack['members'][number],subjectId:string){
 if(member.revision.payloadNamespace){
  const payload=store.readStructuredMemoryPayload(member.sourceId,member.revision.payloadNamespace) as any;
  return [...new Set(payloadText(payload?.content??payload))].join('\n');
 }
 // Each member is read through the subject it is bound to (a question can have several subjects).
 const record=store.readMemoryRecord({id:member.subjectId||subjectId,sourceId:member.sourceId} as any) as any;
 return (record?.chunks||[]).map((chunk:any)=>chunk.text||'').join(' ');
}
/** One entry per source: a source bound to two subjects of the question is one piece of evidence. */
export function uniqueMembers<T extends {sourceId:string}>(pack:{members:T[]}):T[]{const seen=new Set<string>();return pack.members.filter(member=>!seen.has(member.sourceId)&&Boolean(seen.add(member.sourceId)));}
/** The members that are read in full when there are more than one prompt normally holds: chosen first, then by the question. */
function readInFull(store:Store,members:EvidencePack['members'],words:string,always:ReadonlySet<string>){
 if(members.length<=PROMPT_MEMBER_LIMIT)return null;
 return new Set(members.map(member=>({id:member.sourceId,at:member.knownAt,score:(always.has(member.sourceId)?1000:0)+coverageOf(store.getWorldMemorySourceById(member.sourceId)?.title||'',words).matched}))
  .sort((a,b)=>b.score-a.score||b.at.localeCompare(a.at)).slice(0,FULL_TEXT_MEMBERS).map(item=>item.id));
}
function evidenceText(store:Store,pack:EvidencePack,subjectId:string,choice:{words:string;always:ReadonlySet<string>;tableText?(objectId:string):string}):{text:string;coverage:PromptCoverage;references:Map<string,string>;/** What the model saw of each source, by the source's ID. */shown:Map<string,string>}{
 const references=new Map<string,string>(),seen=new Map<string,string>();
 let excerpted=0;
 const unique=uniqueMembers(pack),inFull=readInFull(store,unique,choice.words,choice.always);
 const text=unique.map((member,index)=>{
  const reference=`P${index+1}`;
  references.set(reference,member.sourceId);
  const source=store.getWorldMemorySourceById(member.sourceId);
  const rows=choice.tableText&&member.subjectId?choice.tableText(member.subjectId):'';
  const full=[memberText(store,member,subjectId,pack.cutoff).replace(/\s+/g,' ').trim(),rows].filter(Boolean).join('\n');
  const shown=full.slice(0,rows?TABLE_TEXT_CHARS:inFull&&!inFull.has(member.sourceId)?BRIEF_TEXT_CHARS:MEMBER_TEXT_CHARS);if(full.length>shown.length)excerpted++;
  seen.set(member.sourceId,`${source?.title||''}. ${shown}`);
  const note=full.length>shown.length?` [excerpt: first ${shown.length} of ${full.length} characters]`:'';
  return `[${reference}] ${source?.title||''} (learned ${member.knownAt}${member.reportedTimes.publishedAt?', published '+member.reportedTimes.publishedAt:''}${member.reportedTimes.eventTime?', event '+member.reportedTimes.eventTime:''})${note}\n${shown||'(no readable text was retained for this revision)'}`;
 }).join('\n\n');
 return {text,references,shown:seen,coverage:{members:unique.length,excerpted,memberTextChars:MEMBER_TEXT_CHARS}};
}
const ABBREVIATIONS=new Set(['dr','mr','mrs','ms','prof','sen','rep','gov','gen','col','lt','sgt','st','jr','sr','inc','co','corp','ltd','llc','no','vs','etc','e.g','i.e','approx','est','dept','univ','fig','jan','feb','mar','apr','jun','jul','aug','sep','sept','oct','nov','dec','mon','tue','wed','thu','fri','sat','sun']);
/** Sentences of an argument. Splits after . ! or ? followed by space, whatever case comes
 * next, but not after a known abbreviation (Dr., Inc.), a dotted acronym (U.S., e.g.)
 * or a single initial (J.), and not inside a decimal number. */
export function argumentSentences(argument:string){
 const parts=argument.split(/(?<=[.!?])\s+/);
 const sentences:string[]=[];
 for(const part of parts){
  const previous=sentences.at(-1);
  if(previous!==undefined){
   const lastWord=(previous.match(/(\S+)$/)?.[1]||'').replace(/^[("“'\[]+/,'');
   const bare=lastWord.replace(/\.$/,'').toLowerCase();
   const keep=lastWord.endsWith('.')&&(ABBREVIATIONS.has(bare)||/^(?:[a-z]\.)+[a-z]$/i.test(bare)||/^[a-z]$/i.test(bare));
   if(keep){sentences[sentences.length-1]=previous+' '+part;continue;}
  }
  sentences.push(part);
 }
 return sentences.map(item=>item.trim()).filter(Boolean);
}
/** The model's stated probabilities: one per declared outcome, summing to about 1, with the
 * chosen outcome the most probable. Returns normalised values or the problems found. */
export function probabilityProblems(probabilities:Record<string,number>|undefined,outcomeIds:string[],chosen:string):{problems:string[];normalised?:Record<string,number>}{
 if(!probabilities)return {problems:[]};
 const keys=Object.keys(probabilities);
 const problems:string[]=[];
 if(keys.length!==outcomeIds.length||outcomeIds.some(id=>!(id in probabilities)))problems.push('Probabilities must give one value for each declared outcome, and no others.');
 const total=keys.reduce((sum,key)=>sum+probabilities[key],0);
 if(Math.abs(total-1)>0.03)problems.push(`Probabilities must add up to 1 (they add up to ${total.toFixed(2)}).`);
 if(!problems.length&&outcomeIds.some(id=>probabilities[id]>probabilities[chosen]+1e-9))problems.push('The chosen outcome must be the most probable one.');
 if(problems.length)return {problems};
 return {problems,normalised:Object.fromEntries(outcomeIds.map(id=>[id,Math.round(probabilities[id]/total*1000)/1000]))};
}
/** Multi-outcome Brier score: the sum over outcomes of (probability − happened)². 0 is perfect;
 * a uniform guess over k outcomes scores (k−1)/k. */
export function brierScore(probabilities:Record<string,number>,resolved:string){
 return Math.round(Object.entries(probabilities).reduce((sum,[id,p])=>sum+(p-(id===resolved?1:0))**2,0)*10000)/10000;
}

/** Host citation rule: every sentence of the argument cites at least one pack member by
 * ID in brackets, and every bracketed reference is a pack member. */
/** The mean probability per outcome over several forecasts, renormalised to sum to 1. */
export function meanProbabilities(forecasts:Array<Record<string,number>>,outcomeIds:string[]){
 const mean=Object.fromEntries(outcomeIds.map(id=>[id,forecasts.reduce((sum,item)=>sum+(item[id]||0),0)/forecasts.length]));
 const total=Object.values(mean).reduce((sum,value)=>sum+value,0)||1;
 return Object.fromEntries(outcomeIds.map(id=>[id,Math.round(mean[id]/total*1000)/1000]));
}
/** The sample whose distribution is closest to the aggregate (L1), preferring one that chose the aggregate's favourite. */
function closestSample(drawn:Array<{prediction:{outcome:string};probabilities?:Record<string,number>}>,aggregate:Record<string,number>){
 const favourite=Object.entries(aggregate).sort((a,b)=>b[1]-a[1])[0][0];
 const distance=(probabilities:Record<string,number>)=>Object.keys(aggregate).reduce((sum,id)=>sum+Math.abs((probabilities[id]||0)-aggregate[id]),0);
 let best=-1;
 for(let index=0;index<drawn.length;index++){if(drawn[index].prediction.outcome!==favourite)continue;if(best<0||distance(drawn[index].probabilities!)<distance(drawn[best].probabilities!))best=index;}
 return best<0?0:best;
}
export function citationProblems(argument:string,memberIds:Set<string>){
 const problems:string[]=[];
 for(const match of argument.matchAll(/\[([^\]]{1,220})\]/g))if(!memberIds.has(match[1].trim()))problems.push(`The argument cites "${match[1].slice(0,80)}", which is not a pack member.`);
 const sentences=argumentSentences(argument);
 sentences.forEach((sentence,index)=>{
  const cited=[...sentence.matchAll(/\[([^\]]{1,220})\]/g)].some(match=>memberIds.has(match[1].trim()));
  if(!cited)problems.push(`Sentence ${index+1} has no pack citation: "${sentence.slice(0,120)}"`);
 });
 return problems;
}

/** One full run. A dry run binds and packs and makes zero model calls. */
/** The owner's recorded permission for cloud models to read local-only evidence in Predictions. */
export interface CloudGrant{allowed:boolean;basis:string;grantedAt:string}
export type PredictionStep='bind'|'pack'|'predict'|'critic'|'revise'|'validate'|'commit'|'recommend'|'done';
// Evidence and sampling may change, but an update cannot change what counts as a resolution.
function questionIdentity(question:PredictionQuestion){
 const outcomes=question.outcomes.map(({id,label,criterion,resolvingSourceKind})=>[id,label,criterion,resolvingSourceKind]).sort(([a],[b])=>a.localeCompare(b));
 return JSON.stringify([question.subjectId,[...(question.relatedSubjectIds||[])].sort(),question.text,Date.parse(question.horizon),question.form||'categorical',outcomes]);
}
function requireOpenVersion(store:Store,id:string,question:PredictionQuestion){
 const prior=readPrediction(store,id);
 if(prior?.status!=='available'||prior.prediction.status!=='committed'||prior.resolved||laterVersionOf(store,id))throw fail('Only the latest open prediction can be updated.',409);
 const required=prior.prediction.question.requiredPriceEvidence;
 if(required&&(!question.requiredPriceEvidence||required.symbol!==question.requiredPriceEvidence.symbol||
    required.currency!==question.requiredPriceEvidence.currency||required.mic!==question.requiredPriceEvidence.mic||
    required.level!==question.requiredPriceEvidence.level||required.horizon!==question.requiredPriceEvidence.horizon))
  throw fail('An update must keep the required price threshold evidence.',409);
 if(questionIdentity(prior.prediction.question)!==questionIdentity(question))throw fail('An update must keep the same question, horizon and outcome criteria. Start a new prediction for a different question.',409);
}

export async function runPrediction(store:Store,model:PredictionModel,input:unknown,options:{dryRun?:boolean;now?:Date;signal?:AbortSignal;listings?:ListingDecisions;cloudGrant?:CloudGrant;onStep?:(step:PredictionStep)=>void;previousPredictionId?:string;samples?:number;/** The rows of a live table, for a chosen one. */tableText?(objectId:string):string}={}):Promise<PredictionRunResult>{
 const now=options.now||new Date(),signal=options.signal||new AbortController().signal;
 const step=(name:PredictionStep)=>{try{options.onStep?.(name);}catch{}};
 step('bind');
 const {question,subject,related}=bindPrediction(store,input,now,options.listings);
 const subjects=[subject,...related],requiredPrice=requirePriceEvidence(store,question,now,options.listings);
 const samples=options.samples===3?3:1;
 // An update is a new run of the same question on the same subject; the earlier one is kept.
 const previous=options.previousPredictionId?payloadOf(store,appDataSourceId(PREDICTIONS_FEATURE,options.previousPredictionId)):null;
 if(options.previousPredictionId&&(!previous||previous.kind!=='prediction'||previous.subjectId!==subject.id||[...(previous.relatedSubjectIds||[])].sort().join('|')!==related.map(item=>item.id).sort().join('|')))throw fail('An update must continue a prediction about the same subjects.',409);
 if(options.previousPredictionId)requireOpenVersion(store,options.previousPredictionId,question);
 const cutoff=new Date(now.getTime()-(requiredPrice?0:1)).toISOString();
 step('pack');
 // The story's own reports are always read; of a well-covered subject, the sources the question is about (1 December 2026: a
 // country's newest sources put travel offers into a question about a cyberattack, and more than 80 stopped the run).
 const reportIds=[...new Set([...(requiredPrice?[requiredPrice.proof.recordId]:[]),...(question.evidenceRecordIds||[])])].slice(0,40);
 const reports=reportIds.flatMap(id=>{const object=store.getWorldMemoryObject(id);return object&&canBeEvidence(object)&&!subjects.some(item=>item.id===id)?[object]:[];});
 const everything=question.memoryReach==='all',memberLimit=everything?ALL_MEMBER_LIMIT:PROMPT_MEMBER_LIMIT;
 // The words of a few reports help a short question. Those of forty would point to everything.
 const words=[question.text,...question.outcomes.map(item=>item.label),...reports.slice(0,6).map(item=>item.displayLabel)].join(' '),always=reports.map(item=>String(item.metadata?.originSourceId||'')).filter(Boolean);
 // A listed research symbol obtained by independent review is an identity,
 // never a transfer of Stock Desk support. Its actual evidence is the
 // Predictions-owned measurement. All other selected records keep lineage.
 const listingOnly=subjects.filter(item=>item.listingOnly),evidenceSubjects=subjects.filter(item=>!item.listingOnly);
 if(listingOnly.length && (!requiredPrice||listingOnly.length!==1||!reports.some(row=>row.id===requiredPrice.proof.recordId)))throw audienceRefusal();
 const pack=store.freezeEvidencePack({subjectIds:[...evidenceSubjects.map(item=>item.id),...reports.map(item=>item.id)].slice(0,44),cutoff,question:question.text,...(question.knownSince?{knownSince:question.knownSince}:{}),...(options.cloudGrant?.allowed?{modelsMayRead:true}:{}),
  ...(requiredPrice?{requiredMember:{subjectId:requiredPrice.proof.recordId,revisionAtFreeze:requiredPrice.proof.recordRevision,
   sourceId:requiredPrice.proof.sourceId,contentHash:requiredPrice.proof.sourceVersion,payloadNamespace:'saved-file-'+requiredPrice.proof.sourceVersion,
   payloadSha256:requiredPrice.proof.payloadSha256}}:{}),
  select:{words,limit:memberLimit,always,...(everything?{everything:true}:{})}},'predictions').pack;
 const checkRequiredPrice=()=>{
  if(!requiredPrice)return;
  const current=requirePriceEvidence(store,question,options.now||new Date(),options.listings);
  if(listingOnly.some(item=>!independentListing(store,item.id,requiredPrice.proof.symbol,options.listings)))throw audienceRefusal();
  requirePricePack(pack,requiredPrice.proof);
  const live=store.readEvidencePack(pack.packId,options.now||new Date());
  if(!current||live?.status!=='available'||live.pack.packHash!==pack.packHash)
   throw fail('Required price history: the exact evidence pack is unavailable.',409);
  requirePricePack(live.pack,requiredPrice.proof);
  const member=live.members.find(item=>item.subjectId===requiredPrice.proof.recordId&&item.sourceId===requiredPrice.proof.sourceId);
  if(!member||member.access!=='available'||member.modelProcessing==='prohibited')
   throw fail('Required price history: the selected calculation is no longer readable.',409);
 };
 checkRequiredPrice();
 const modelsMayRead=Boolean(options.cloudGrant?.allowed)&&model.locality!=='local';
 const historyInputs:string[][]=[];
 const history=resolvedHistory(store,model.locality==='local',now,200,historyInputs);
 const packInputs=[evidencePackSourceId(pack.packId),...new Set(pack.members.map(item=>item.sourceId))];
 if(!store.predictionAudienceAllows(packInputs))throw audienceRefusal();
 // The checked inputs of a base rate are model context, too. Keep their
 // identifiers only in this run and check them at every release boundary.
 const checkAudience=()=>{
  const use=model.locality==='local'?'local':'cloud';
  if(!store.predictionAudienceAllows(packInputs,[],use)||
    historyInputs.some(ids=>!store.predictionAudienceAllows(ids,[],use)))throw audienceRefusal();
 };
 const comparables=comparableRows(history,subject.id);
 const rate=historyRate(history,question.outcomes.map(item=>item.id));
 const describe=(item:BoundSubject)=>`${item.label}${item.listing?` (listing ${item.listing.mic}, ${item.listing.currency})`:''}`;
 const sourceCount=uniqueMembers(pack).length;
 const tooMany=sourceCount>memberLimit?`The pack has ${sourceCount} members; a prediction prompt holds at most ${memberLimit}, and none is dropped silently. Declare knownSince to narrow the evidence window.`:'';
 const plan=[`${subjects.length>1?'Subjects':'Subject'}: ${subjects.map(describe).join(' · ')}`,`Evidence pack: ${sourceCount} members known now${pack.selection?`, chosen by the question from ${pack.selection.considered}`:''}, ${pack.exclusions.length} excluded${pack.window?`, ${pack.window.outsideCount} learned before the window`:''}`,
  ...(tooMany?[`Stop: ${tooMany}`]:[sourceCount>PROMPT_MEMBER_LIMIT?`The model reads every member's frozen text: the ${FULL_TEXT_MEMBERS} that fit the question best up to ${MEMBER_TEXT_CHARS} characters each, the others up to ${BRIEF_TEXT_CHARS}`:`The model reads every member's frozen text (up to ${MEMBER_TEXT_CHARS} characters each; longer ones are marked as excerpts)`]),samples>1?`The model makes ${samples} separate forecasts with different briefs (outside view, evidence view, red team; ${samples} Predict calls) and one control with no evidence, the app averages their probabilities, a critic objects to the closest one, and the model revises it once`:'The model predicts, a critic objects, and the model revises once',...(rate.n>=BASE_RATE_MINIMUM?[`The model is shown, as context only, how ${rate.n} earlier questions with the same outcomes resolved`]:[]),'The app checks the outcome, every sentence\'s citations and the pack, then saves','The model may suggest up to three actions; the app checks and saves them'];
 checkRequiredPrice();
 if(listingOnly.length)plan.push('Only the independently reviewed listing identifies '+listingOnly[0].label+'. Its linked Stock Desk observations are excluded. The checked price history is evidence.');
 if(options.dryRun)return {status:'dry_run',packId:pack.packId,modelCalls:0,plan,comparables,baseRate:rate};
 // Policy floor: a model-prohibited pack never reaches a model, at freeze or now.
 const packSource=store.getWorldMemorySourceById(evidencePackSourceId(pack.packId));
 const current=store.readEvidencePack(pack.packId,now);
 const prohibited=(packSource?.metadata?.policyEnvelope as any)?.modelProcessing==='prohibited'||(current?.status==='available'&&current.members.some(member=>member.modelProcessing==='prohibited'));
 if(prohibited)return {status:'stopped',packId:pack.packId,modelCalls:0,reason:'A pack member prohibits model processing; the run stopped at Predict.',comparables};
 // Local-only evidence never reaches a model that runs off this machine. A model declares
 // its locality; an undeclared model counts as cloud.
 // The owner can allow cloud models to read local-only evidence for Predictions (a recorded,
 // revocable grant). Private members (sensitive or restricted) stay on local models even then.
 // Judged per member, from each member's own current policy. The pack record's own policy is
 // the adapter default for derived records plus the meet of its members, so it is not evidence
 // of a restriction by itself ('prohibited' on it is still honoured above).
 const localOnly=current?.status==='available'&&current.members.some(member=>member.modelProcessing==='local_only');
 let cloudGrantUsed:CloudGrant|undefined;
 if(localOnly&&model.locality!=='local'){
  if(!options.cloudGrant?.allowed)return {status:'stopped',packId:pack.packId,modelCalls:0,reason:'A pack member allows only local model processing, and this model is not local; nothing was sent. Allow cloud models in Predictions settings, or use a local model.',comparables};
  const privateMembers=current?.status==='available'?current.members.filter(member=>member.modelProcessing==='local_only'&&(member.sensitivity==='sensitive'||member.sensitivity==='restricted')):[];
  if(privateMembers.length)return {status:'stopped',packId:pack.packId,modelCalls:0,reason:`${privateMembers.length} private pack member(s) (sensitive or restricted) stay on local models even with the cloud permission; nothing was sent. Narrow the window with knownSince, or use a local model.`,comparables};
  cloudGrantUsed=options.cloudGrant;
 }
 const blocked=current?.status==='available'?current.members.filter(member=>member.access!=='available'):[];
 if(!current||current.status!=='available'||blocked.length)return {status:'stopped',packId:pack.packId,modelCalls:0,reason:blocked.length?`${blocked.length} pack member(s) are not readable now (${[...new Set(blocked.map(member=>member.access))].join(', ')}).`:'The evidence pack is unavailable.',comparables};
 if(!pack.members.length)return {status:'stopped',packId:pack.packId,modelCalls:0,reason:'No eligible evidence was known at the cutoff; no prediction is made from nothing.',comparables};
 if(tooMany)return {status:'stopped',packId:pack.packId,modelCalls:0,reason:tooMany,comparables};
 const memberIds=new Set(pack.members.map(member=>member.sourceId));
 const outcomeIds=new Set(question.outcomes.map(item=>item.id));
 checkAudience();
 const evidence=evidenceText(store,pack,subject.id,{words,always:new Set(always),tableText:options.tableText});
 if(requiredPrice&&!evidence.shown.get(requiredPrice.proof.sourceId)?.includes(requiredPrice.summary.replace(/\s+/g,' ').trim()))
  throw fail('Required price history: the exact measured summary did not fit in the evidence prompt.',409);
 const contextFor=(reversed:boolean)=>`Subject: ${describe(subject)}\nSubject ID: ${subject.id}\n${related.map(item=>`Also about: ${describe(item)} (ID ${item.id})\n`).join('')}Question: ${question.text}\nHorizon: ${question.horizon}\nOutcomes:\n${(reversed?[...question.outcomes].reverse():question.outcomes).map(item=>`- ${item.id}: ${item.label}. Resolves when: ${item.criterion} (source: ${item.resolvingSourceKind})`).join('\n')}\nEvidence: all ${sourceCount} pack members, as held at the cutoff. Cite only the listed pack labels. Every sentence of an argument must cite at least one label in brackets before its ending period (e.g., "Claim text [P1].").\n${evidence.text}${comparablesText(comparables,subject.id)}${baseRateText(rate)}`;
 const context=contextFor(false);
 let calls=0;
 const ask=async(name:'predict'|'control'|'critic'|'revise'|'recommend',prompt:string)=>{signal.throwIfAborted();if(name!=='control')step(name);checkRequiredPrice();checkAudience();calls++;const response=await model.call(name,prompt,signal);checkRequiredPrice();checkAudience();return response;};
 // A model gives the outcome it reads first a few points more (measured 1 December 2026: 20% and 15% for the same question), so
 // every second forecast reads the outcomes the other way round.
 const predictPromptFor=(reversed:boolean)=>`${contextFor(reversed)}\n\nAnswer JSON {outcome, startingRate, points, wouldChange, argument, citations, probabilities}. probabilities gives your probability for each outcome id (they add up to 1; the chosen outcome is the most probable).\n${CALIBRATION(now,question.horizon)}`;
 const outcomeList=question.outcomes.map(item=>item.id);
 // A combined forecast: independent samples, each validated; invalid ones are excluded and counted.
 const drawn:Array<{prediction:ReturnType<typeof modelPredictionSchema.parse>;probabilities?:Record<string,number>;frame?:string}>=[];
 let excludedSamples=0;
 // The samples do not see one another, so they are asked at the same time: three take about as long as one.
 const sample=async(index:number)=>{
  const frame=samples>1?FORECAST_FRAMES[index%FORECAST_FRAMES.length]:undefined;
  const predictPrompt=predictPromptFor(samples>1&&index%2===1);
  const text=await ask('predict',frame?`${predictPrompt}\nYou are forecaster ${index+1} of ${samples}, each working alone with a different brief. Your brief (${frame.label}): ${frame.brief}\nThe rules above (cite only pack IDs, every sentence cited, probabilities add up to 1) still apply.`:predictPrompt);
  if(samples===1){const value=parse(modelPredictionSchema,text,'Predict');return {prediction:value,probabilities:probabilityProblems(value.probabilities,outcomeList,value.outcome).normalised};}
  try{const value=parse(modelPredictionSchema,text,'Predict');const checked=probabilityProblems(value.probabilities,outcomeList,value.outcome);
   return outcomeIds.has(value.outcome)&&checked.normalised?{prediction:value,probabilities:checked.normalised,frame:frame!.id}:null;}
  catch{return null;}
 };
 // One that fails to run (not one that answers badly) fails the prediction, as before; the others are let finish first.
 // The control: the same question with no evidence. What it says is what the forecast would say anyway; the rest is what the
 // evidence did. It never changes the forecast, and one that does not answer is left out.
 const controlPrompt=`Question: ${question.text}\nHorizon: ${question.horizon}\nOutcomes:\n${question.outcomes.map(item=>`- ${item.id}: ${item.label}. Resolves when: ${item.criterion}`).join('\n')}\nNo evidence is given.\n${CALIBRATION(now,question.horizon)}`;
 const askControl=async()=>{try{const value=JSON.parse(await ask('control',controlPrompt)) as {probabilities?:Record<string,number>},probabilities=value?.probabilities;
  if(!probabilities||outcomeList.some(id=>typeof probabilities[id]!=='number'||!(probabilities[id]>=0&&probabilities[id]<=1)))return null;
  const total=outcomeList.reduce((sum,id)=>sum+probabilities[id],0);return Math.abs(total-1)>.05?null:Object.fromEntries(outcomeList.map(id=>[id,Math.round(probabilities[id]/total*1000)/1000]));}catch(error){if(signal.aborted)throw error;return null;}};
 const sampling=Promise.allSettled(Array.from({length:samples},(_,index)=>sample(index))),controlRun=samples>1?askControl():Promise.resolve(null);
 const answers=await sampling;
 const control=await controlRun.catch(()=>null);
 signal.throwIfAborted();
 for(const answer of answers){if(answer.status==='rejected')throw answer.reason;if(answer.value)drawn.push(answer.value);else excludedSamples++;}
 if(!drawn.length)throw fail(`None of the ${samples} forecasts was valid; nothing was saved.`,422);
 const aggregate=samples>1?meanProbabilities(drawn.map(item=>item.probabilities!),outcomeList):undefined;
 const leadIndex=aggregate?closestSample(drawn,aggregate):0;
 const first=drawn[leadIndex].prediction;
 const critic=parse(modelCriticSchema,await ask('critic',`${context}\n\nProposed: ${JSON.stringify(first)}\nList objections as JSON {objections:[{kind,text}]}.`),'Critic');
 const modelRevision=critic.objections.length?parse(modelRevisionSchema,await ask('revise',`${context}\n\nProposed: ${JSON.stringify(first)}\nObjections: ${JSON.stringify(critic.objections)}\nRevise once. JSON {outcome, startingRate, points, wouldChange, argument, citations, probabilities, response}. An objection improves the argument. It moves the probabilities only when it points to evidence that bears on the outcome; thin coverage by itself is no reason to move them toward an even split.\n${CALIBRATION(now,question.horizon)}`),'Revise'):{...first,response:'No objections.'};
 const sourceId=(reference:string)=>evidence.references.get(reference.trim())||reference;
 const canonicalText=(text:string)=>text.replace(/\[([^\]]{1,220})\]/g,(bracket,reference)=>{
  const id=evidence.references.get(reference.trim());
  return id?`[${id}]`:bracket;
 });
 const canonicalCitations=<T extends {argument:string;citations:string[];points?:Array<{toward:string;text:string}>}>(value:T):T=>({
  ...value, argument:canonicalText(value.argument),...(value.points?{points:value.points.map(point=>({...point,text:canonicalText(point.text)}))}:{}), citations:value.citations.map(sourceId),
 });
 const revised={...canonicalCitations(modelRevision),response:canonicalText(modelRevision.response)};
 step('validate');
 // Host validation: outcome in the declared set, every citation a pack member, pack unchanged.
 const problems=[...(!outcomeIds.has(revised.outcome)?[`Outcome "${revised.outcome}" is not one of the declared outcomes.`]:[]),
  ...revised.citations.filter(citation=>!memberIds.has(citation)).map(citation=>`Citation ${citation} is not a pack member.`),
  ...citationProblems(revised.argument,memberIds)];
 // The parts of the reasons that a person can check. They never stop a forecast.
 const {startingRate,points,wouldChange}=revised.points?.length?revised:{...canonicalCitations(first),startingRate:revised.startingRate||first.startingRate,wouldChange:revised.wouldChange||first.wouldChange};
 const reasons=checkReasons({argument:revised.argument,...(startingRate?{startingRate}:{}),...(points?{points}:{}),...(wouldChange?{wouldChange}:{})},{outcomeIds,textOf:id=>evidence.shown.get(id),sentences:argumentSentences});
 const revisedStated=probabilityProblems(revised.probabilities,outcomeList,revised.outcome);
 // Combined: the committed probabilities are the mean of the revised lead and the other valid samples.
 // A revision without probabilities keeps the lead sample's own, so every valid sample still counts once.
 const combinedInputs=aggregate?[revisedStated.normalised||drawn[leadIndex].probabilities!,...drawn.filter((_,index)=>index!==leadIndex).map(item=>item.probabilities!)]:[];
 const combined=aggregate&&!revisedStated.problems.length?meanProbabilities(combinedInputs,outcomeList):undefined;
 const stated=combined?probabilityProblems(combined,outcomeList,revised.outcome):revisedStated;
 if(combined&&stated.problems.length)stated.problems.splice(0,stated.problems.length,`The combined forecast favours "${Object.entries(combined).sort((x,y)=>y[1]-x[1])[0][0]}", but the revised argument chose "${revised.outcome}"; the forecasts disagree too much to commit one answer.`);
 problems.push(...stated.problems);
 checkRequiredPrice();
 checkAudience();
 const reread=store.readEvidencePack(pack.packId);
 if(!reread||reread.status!=='available'||reread.pack.packHash!==pack.packHash||reread.members.some(member=>member.access!=='available'||member.modelProcessing==='prohibited'))problems.push('The evidence pack changed or became unavailable during the run.');
 const runId=crypto.randomUUID(),timestamp=now.getTime();
 const packObject=objectForSource(store,evidencePackSourceId(pack.packId));
 if(!store.predictionAudienceAllows([],evidenceSubjects.map(item=>item.id))||listingOnly.length&&!packObject)throw audienceRefusal();
 const predictionParents=[...evidenceSubjects.map(item=>item.id),...(packObject?[packObject]:[]),
  ...(listingOnly.length&&requiredPrice?[requiredPrice.proof.recordId]:[])];
 const base={kind:'prediction',runId,...(listingOnly.length?{listingSubjectId:listingOnly[0].id}:{}),subjectId:subject.id,subjectLabel:subjectsLabel(subjects),...(related.length?{relatedSubjectIds:related.map(item=>item.id),relatedSubjects:related.map(item=>({id:item.id,label:item.label}))}:{}),...(subject.listing?{subjectListing:subject.listing}:{}),question,packId:pack.packId,packHash:pack.packHash,cutoff,model:model.id,
  first:canonicalCitations(first),critic:critic.objections.map(item=>({...item,text:canonicalText(item.text)})),...(rate.n>=BASE_RATE_MINIMUM?{baseRate:rate}:{}),...(samples>1?{ensemble:{method:ENSEMBLE_METHOD,requested:samples,used:drawn.length,excluded:excludedSamples,lead:leadIndex,
   samples:drawn.map(item=>({outcome:item.prediction.outcome,probabilities:item.probabilities,...(item.frame?{frame:item.frame}:{})})),aggregate}}:{}),...(control?{control:{method:'same question, no evidence',probabilities:control}}:{}),revision:revised,comparables:comparables.length,promptCoverage:evidence.coverage,
  ...(options.previousPredictionId?{previousPredictionId:options.previousPredictionId}:{}),
  processing:{locality:model.locality||'cloud',...(cloudGrantUsed?{cloudGrant:{basis:cloudGrantUsed.basis,grantedAt:cloudGrantUsed.grantedAt}}:{})}};
 if(problems.length){
  checkRequiredPrice();
  retain(store,{modelsMayRead,id:runId,type:'prediction',record:'prediction',title:`Rejected prediction: ${question.text}`.slice(0,200),timestamp,parents:predictionParents,labels:['Prediction','Rejected'],
   data:{...base,status:'rejected',outcome:revised.outcome,problems}});
  return {status:'rejected',packId:pack.packId,predictionId:runId,reason:problems.join(' '),modelCalls:calls,comparables,promptCoverage:evidence.coverage};
 }
 // Uncited claims cannot reach this point: the host rejected any sentence without a pack
 // citation above. A revision can answer wording, not missing or contrary evidence.
 const unresolved=critic.objections.filter(item=>item.kind==='thin_coverage'||item.kind==='ignored_counter_evidence').length;
 const band=confidenceBand(pack,unresolved,member=>memberOrigin(store.getWorldMemorySourceById(member.sourceId) as any,member.sourceApp));
 step('commit');
 checkAudience();
 // A different window may have updated or settled the parent while the model ran.
 if(options.previousPredictionId)requireOpenVersion(store,options.previousPredictionId,question);
 checkRequiredPrice();
 retain(store,{modelsMayRead,id:runId,type:'prediction',record:'prediction',title:`Prediction: ${question.text}`.slice(0,200),timestamp,parents:predictionParents,labels:['Prediction',`Band ${band}`],
  data:{...base,status:'committed',outcome:revised.outcome,argument:revised.argument,reasons,citations:revised.citations,band,bandRule:BAND_RULE,assertionStatus:'unreviewed_model_claim',
   ...(stated.normalised?{probabilities:stated.normalised,forecastProtocol:FORECAST_PROTOCOL}:{})}});
 // Recommend: only the committed prediction and the same frozen pack.
 // The prediction is already committed: a failed, cancelled or invalid Recommend becomes a
 // recorded zero-recommendation result with its reason, never a lost or half-written run.
 let proposals:{recommendations:Array<any>;explanation?:string}={recommendations:[]};
 const recommendationIds:string[]=[];const refused:string[]=[];
 let recommendText:string|null=null;
 try{recommendText=await ask('recommend',`${context}\n\nCommitted prediction ${runId}: ${modelRevision.outcome}. ${modelRevision.argument}\nPropose zero to three actions as JSON {recommendations:[{action,targetId,rationale,citations,expectedEffect,risk,reversibility,tripwires}], explanation}. Zero is valid when evidence is thin or no action applies.`);}
 catch(error){
  const message=error instanceof Error?error.message:String(error);
  proposals={recommendations:[],explanation:signal.aborted?'Recommend was cancelled after the prediction was committed.':'Recommend failed after the prediction was committed; no proposal was made.'};
  refused.push(signal.aborted?'Recommend cancelled.':`Recommend failed: ${message.slice(0,300)}`);
 }
 // A committed prediction remains historical. A withdrawn calculation must not
 // produce a new recommendation, including after a failed Recommend call.
 try{checkRequiredPrice();checkAudience();}catch{
  step('done');
  return {status:'committed',packId:pack.packId,predictionId:runId,recommendationIds:[],modelCalls:calls,comparables,
   promptCoverage:evidence.coverage,reason:'Evidence access changed. No recommendation was retained.'};
 }
 if(recommendText!==null){
  try{proposals=parse(modelRecommendationsSchema,recommendText,'Recommend');}
  catch(error){proposals={recommendations:[],explanation:'The Recommend answer was invalid and was not used.'};refused.push(error instanceof Error?error.message:String(error));}
 }
 const predictionObject=objectForSource(store,appDataSourceId(PREDICTIONS_FEATURE,runId));
 for(const rawProposal of proposals.recommendations){
  const proposal={...rawProposal,rationale:canonicalText(rawProposal.rationale),citations:rawProposal.citations.map(sourceId)};
  const target=store.getWorldMemoryObject(proposal.targetId);
  const badCitation=proposal.citations.find(citation=>citation!==runId&&!memberIds.has(citation));
  if(!store.predictionAudienceAllows([], [proposal.targetId])){refused.push('A proposed target could not be verified for Predictions.');continue;}
  if(!target||target.deletedAt||target.reviewStatus==='rejected'){refused.push(`${proposal.action}: target ${proposal.targetId} is not a confirmed record.`);continue;}
  if(badCitation){refused.push(`${proposal.action}: citation ${badCitation} is outside the prediction and pack.`);continue;}
  const recommendationId=crypto.randomUUID();
  retain(store,{modelsMayRead,id:recommendationId,type:'recommendation',record:'recommendation',title:`Recommendation: ${proposal.action.replace(/_/g,' ')} · ${target.displayLabel}`.slice(0,200),timestamp,parents:predictionObject?[predictionObject]:[],labels:['Recommendation'],
   data:{kind:'recommendation',predictionId:runId,packId:pack.packId,...proposal,band,status:'proposed'}});
  recommendationIds.push(recommendationId);
 }
 if(!recommendationIds.length){
  // Zero recommendations is a complete result: the explanation is recorded, with no proposal.
  const noneId=crypto.randomUUID();
  retain(store,{modelsMayRead,id:noneId,type:'recommendation',record:'recommendation',title:`No recommendation · ${question.text}`.slice(0,200),timestamp,parents:predictionObject?[predictionObject]:[],labels:['Recommendation','None'],
   data:{kind:'recommendation',predictionId:runId,packId:pack.packId,status:'none',explanation:proposals.explanation||'No action applies to this prediction.',refused}});
 }
 step('done');
 return {status:'committed',packId:pack.packId,predictionId:runId,recommendationIds,modelCalls:calls,comparables,promptCoverage:evidence.coverage,...(refused.length?{reason:refused.join(' ')}:{})};
}

// ---------- Read, decide, resolve ----------
export function readPrediction(store:Store,predictionId:string){
 const record=store.getWorldMemorySourceById(appDataSourceId(PREDICTIONS_FEATURE,predictionId));
 // Withdrawn with its pack or subject (parent lineage): shown as unavailable, never re-run.
 if(record?.deletedAt)return {status:'unavailable' as const,predictionId,reason:'This prediction was withdrawn with its evidence pack or subject.'};
 if(record&&!store.predictionAudienceAllows([record.id]))return {status:'unavailable' as const,predictionId,reason:'The source is unavailable for Predictions.'};
 const data=payloadOf(store,appDataSourceId(PREDICTIONS_FEATURE,predictionId));
 if(!data||data.kind!=='prediction')return null;
 const pack=store.readEvidencePack(String(data.packId));
 // Current grants govern: a withdrawn member makes the prediction unavailable, never re-run silently.
 if(!pack||pack.status!=='available')return {status:'unavailable' as const,predictionId,reason:'Its evidence pack is unavailable (a member was withdrawn).'};
 if(!store.predictionAudienceAllows([evidencePackSourceId(pack.pack.packId),...new Set(pack.members.map(item=>item.sourceId))]))
  return {status:'unavailable' as const,predictionId,reason:'The evidence is unavailable for Predictions.'};
 const blocked=pack.members.filter(member=>member.access!=='available');
 if(blocked.length)return {status:'unavailable' as const,predictionId,reason:`${blocked.length} evidence pack member(s) are not readable now (${[...new Set(blocked.map(member=>member.access))].join(', ')}).`};
 const outcome=payloadOf(store,appDataSourceId(PREDICTIONS_FEATURE,`outcome-${predictionId}`));
 if(outcome&&!store.predictionAudienceAllows([outcome.resolvingSourceId]))
  return {status:'unavailable' as const,predictionId,reason:'The resolving source is unavailable for Predictions.'};
 return {status:'available' as const,predictionId,prediction:data,resolved:outcome?{outcome:outcome.resolvedOutcome,sourceId:outcome.resolvingSourceId,knownAt:outcome.knownAt,...(typeof outcome.brier==='number'?{brier:outcome.brier}:{})}:null};
}
/** The committed prediction that updated this one, if any (an update names its predecessor). */
export function laterVersionOf(store:Store,predictionId:string):string|null{
 // Search beyond the first catalog page. An incomplete read cannot authorize a fork or a settlement.
 const limit=500;
 for(let offset=0;offset<2000;offset+=limit){
  const page=store.listWorldMemoryObjects({provenance:{apps:[PREDICTIONS_FEATURE],topic:'prediction'},limit,offset,includeTotal:false,policyProfile:'operator-catalog'} as any);
  for(const object of page.objects as any[]){
   const data=payloadOf(store,String(object.metadata?.originSourceId||''));
   if(data?.kind==='prediction'&&data.status==='committed'&&data.previousPredictionId===predictionId)return String(data.runId);
  }
  if(!page.hasMore)return null;
 }
 throw fail('Version history is too large to verify the latest prediction safely.',409);
}
export function readRecommendation(store:Store,recommendationId:string){
 if(!store.predictionAudienceAllows([appDataSourceId(PREDICTIONS_FEATURE,recommendationId)]))return null;
 const data=payloadOf(store,appDataSourceId(PREDICTIONS_FEATURE,recommendationId));
 if(!data||data.kind!=='recommendation')return null;
 const decision=payloadOf(store,appDataSourceId(PREDICTIONS_FEATURE,`decision-${recommendationId}`));
 const resolved=payloadOf(store,appDataSourceId(PREDICTIONS_FEATURE,`outcome-${data.predictionId}`));
 // An undecided recommendation expires when its prediction resolves; it stays visible as expired.
 const superseded=!decision&&data.status!=='none'&&!resolved&&laterVersionOf(store,String(data.predictionId));
 const status=decision?decision.decision:data.status==='none'?'none':resolved||superseded?'expired':'open';
 return {...data,recommendationId,status};
}
/** Accept or Reject writes a decision record only: no watch, task, message or trade. */
export function decideRecommendation(store:Store,recommendationId:string,input:{decision:'accept'|'reject';reason?:string},now=new Date()){
 if(input.decision!=='accept'&&input.decision!=='reject')throw fail('The decision must be "accept" or "reject".',422);
 const recommendation=readRecommendation(store,recommendationId);
 if(!recommendation||recommendation.status==='none')throw fail('No open recommendation with this ID.',404);
 if(recommendation.status!=='open')throw fail(`This recommendation is already ${recommendation.status}.`,409);
 const parent=objectForSource(store,appDataSourceId(PREDICTIONS_FEATURE,recommendationId));
 retain(store,{id:`decision-${recommendationId}`,type:'decision',record:'decision',title:`${input.decision==='accept'?'Accepted':'Rejected'}: ${recommendation.action?.replace(/_/g,' ')}`,timestamp:now.getTime(),parents:parent?[parent]:[],labels:['Decision'],
  data:{kind:'decision',recommendationId,decision:input.decision==='accept'?'accepted':'rejected',reason:input.reason||'',decidedAt:now.toISOString(),sideEffects:'none'}});
 return readRecommendation(store,recommendationId);
}
/** Records the resolved outcome with its resolving source; open recommendations expire. */
export function resolvePrediction(store:Store,predictionId:string,input:{outcome:string;resolvingSourceId:string;resolver:'operator'|'host_rule'},now=new Date()){
 const current=readPrediction(store,predictionId);
 if(!current||current.status!=='available')throw fail('The prediction is unavailable.',409);
 if(current.prediction.status!=='committed')throw fail('Only a committed prediction can be resolved.',409);
 if(current.resolved)throw fail('This prediction is already resolved.',409);
 if(laterVersionOf(store,predictionId))throw fail('Resolve the latest version of this prediction.',409);
 if(!current.prediction.question.outcomes.some((item:{id:string})=>item.id===input.outcome))throw fail('The outcome is not one of the declared outcomes.');
 if(!store.predictionAudienceAllows([input.resolvingSourceId]))throw audienceRefusal();
 const source=store.getWorldMemorySourceById(input.resolvingSourceId);
 if(!source||source.deletedAt)throw fail('The resolving source must be a live Memory source.',409);
 // The question is settled once: earlier versions of this forecast are scored with it.
 const chain=[{id:predictionId,data:current.prediction}];
 const seen=new Set([predictionId]);
 for(let previous=current.prediction.previousPredictionId;previous;){
  if(seen.has(String(previous))||chain.length>=500)throw fail('Could not verify the complete version history. No outcomes were recorded.',409);
  seen.add(String(previous));
  const data=payloadOf(store,appDataSourceId(PREDICTIONS_FEATURE,String(previous)));
  if(!data||data.kind!=='prediction'||questionIdentity(data.question)!==questionIdentity(current.prediction.question))break;
  chain.push({id:String(previous),data});previous=data.previousPredictionId;
 }
 const sourceObject=objectForSource(store,source.id);
 for(const item of chain){
  if(item.data.status!=='committed'||payloadOf(store,appDataSourceId(PREDICTIONS_FEATURE,`outcome-${item.id}`)))continue;
  const predictionObject=objectForSource(store,appDataSourceId(PREDICTIONS_FEATURE,item.id));
  retain(store,{id:`outcome-${item.id}`,type:'outcome',record:'outcome',title:`Outcome: ${input.outcome} · ${String(item.data.question.text).slice(0,120)}`,timestamp:now.getTime(),
   parents:[...(predictionObject?[predictionObject]:[]),...(sourceObject?[sourceObject]:[])],labels:['Outcome'],
   data:{kind:'outcome',predictionId:item.id,resolvedOutcome:input.outcome,predictedOutcome:item.data.outcome,correct:input.outcome===item.data.outcome,
    ...(item.data.probabilities?{brier:brierScore(item.data.probabilities,input.outcome),forecastProtocol:item.data.forecastProtocol}:{}),
    resolvingSourceId:source.id,knownAt:source.createdAt,resolver:input.resolver,resolvedAt:now.toISOString()}});
 }
 return readPrediction(store,predictionId);
}
export const predictionRecordId=(id:string)=>appDataSourceId(PREDICTIONS_FEATURE,id);
