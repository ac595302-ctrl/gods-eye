import {JOINED_SCRIPT} from '../../../platform/memory/server/catalog/readCatalog';
import type {IntelRuntimeStore} from '../../../platform/memory/server/intelRuntimeStore';
import type {WorldMemoryCatalogQuery} from '../../../platform/memory/server/worldMemoryReadService';
import {appDataSourceId} from '../../../platform/memory/adapter/appDataAdapter';
import {memoryRecordLabel} from '../../../shared/memoryRecordLabel';
import {independentListing,EVIDENCE_SUBTYPES,canBeEvidence,memberPublication,bindSubject,brierScore,PREDICTIONS_FEATURE,readPrediction,readRecommendation,uniqueMembers,type ListingDecisions} from './predictionEngine';

/** Read models for the Predictions screen. Everything comes from canonical Memory records
 * and the frozen pack; nothing here is a second store. */
type Store=Pick<IntelRuntimeStore,'predictionAudienceAllows'|'listWorldMemoryObjects'|'getWorldMemorySourceById'|'readStructuredMemoryPayload'|'readEvidencePack'|'getWorldMemoryObject'|'freezeEvidencePack'|'retainLibraryCapture'|'readMemoryRecord'|'evidenceLearnedSince'>;
const payloadOf=(store:Store,sourceId:string)=>{const source=store.getWorldMemorySourceById(sourceId);if(!source||source.deletedAt||!store.predictionAudienceAllows([sourceId]))return null;return (store.readStructuredMemoryPayload(source.id,'saved-file-'+source.contentHash) as any)?.content?.data||null;};
const records=(store:Store,subtype:string,limit=200)=>store.listWorldMemoryObjects({provenance:{apps:[PREDICTIONS_FEATURE],topic:subtype},limit,includeTotal:false,policyProfile:'operator-catalog'} as any).objects as any[];

export interface PredictionSummary{predictionId:string;/** Its own record and those of its earlier versions: they go to the Recycle Bin together. */recordIds:string[];question:string;horizon?:string;answers?:Array<{id:string;label:string;value:number}>;subjectId:string;subjectLabel:string;about?:string[];status:string;outcome?:string;outcomeLabel?:string;band?:string;probability?:number;createdAt:string;resolved?:{outcome:string;correct:boolean;brier?:number}|null;available:boolean;supersededBy?:string|null;newEvidence?:number;attention?:AttentionKind[]}
/** All prediction payloads, newest first (bounded). */
function predictionPayloads(store:Store,limit=300){
 return records(store,'prediction',limit).map(object=>({object,data:payloadOf(store,String(object.metadata?.originSourceId||''))})).filter(item=>item.data?.kind==='prediction');
}
const subjectIdsOf=(data:any)=>[String(data.subjectId),...((data.relatedSubjectIds||[]) as string[]).map(String)];
/** Evidence learned since the prediction's cutoff about any of its subjects, one entry per source. */
function learnedSince(store:Store,data:any,limit:number){
 const seen=new Map<string,{sourceId:string;title:string;boundAt:string;excerpt?:string}>();let overflow=0;
 for(const id of subjectIdsOf(data)){if(id===data.listingSubjectId)continue;const found=store.evidenceLearnedSince(id,String(data.cutoff),200);for(const item of found.items)if(!seen.has(item.sourceId)&&store.predictionAudienceAllows([item.sourceId]))seen.set(item.sourceId,item);overflow+=found.count-found.items.length;}
 // Beyond 200 per subject the extra sources are counted, not compared, so a shared source may count twice there.
 const items=[...seen.values()].sort((a,b)=>b.boundAt.localeCompare(a.boundAt)).slice(0,limit);
 if(limit>0){
  const db=(store as any).db;
  for(const item of items){
   try{
    const src=store.getWorldMemorySourceById(item.sourceId);
    const chunkRow=db?.prepare?.('SELECT * FROM intel_world_memory_chunks WHERE source_id=? ORDER BY chunk_index LIMIT 1')?.get(item.sourceId);
    const chunkText=chunkRow&&(store as any).decryptWorldMemoryText?(store as any).decryptWorldMemoryText(chunkRow):'';
    item.excerpt=[typeof src?.metadata?.summary==='string'?src.metadata.summary:'',chunkText.slice(0,600)].filter(Boolean).join(' ').slice(0,800);
   }catch{/* Title matching still works when chunk text is unavailable. */}
  }
 }
 return {count:seen.size+overflow,items};
}
export type AttentionKind='due'|'new_evidence'|'tripwire';
const STOP=new Set(['that','this','with','from','will','have','been','were','than','into','over','after','before','about','their','there','which','would','could','should','other','more','less','does','when','what','where']);
const SYNONYM_STEMS:Readonly<Record<string,string>>={
 halt:'stop',halted:'stop',suspend:'stop',suspended:'stop',closure:'clos',closed:'clos',shut:'clos',shutdown:'clos',
 spike:'surg',surge:'surg',jump:'surg',soar:'surg',drop:'declin',plunge:'declin',fall:'declin',slump:'declin',
 probe:'investigat',inquiry:'investigat',audit:'investigat',breach:'attack',intrusion:'attack',cyberattack:'attack',
 sanction:'penalt',fine:'penalt',tariff:'levy',delay:'postpon',postpone:'postpon',defer:'postpon',
 approve:'clear',approval:'clear',authorize:'clear',cleared:'clear',
};
const normalizeStem=(raw:string)=>{
 const base=raw.replace(/(ing|ed|es|s)$/,'');
 // Own entries only: "constructor" or "valueof" are words, not keys of Object.prototype.
 return (Object.hasOwn(SYNONYM_STEMS,raw)?SYNONYM_STEMS[raw]:undefined)||(Object.hasOwn(SYNONYM_STEMS,base)?SYNONYM_STEMS[base]:undefined)||base;
};
const words=(text:string)=>new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter(word=>word.length>=4&&!STOP.has(word)).map(normalizeStem));
/** A possible tripwire: checks title + retained source excerpt with normalized stems & domain synonyms
 * so paraphrased warnings in body text are surfaced without running a model. Needs >=2 meaningful concepts. */
export function tripwireMatch(tripwire:string,title:string,excerpt=''){
 const needed=[...words(tripwire)];if(needed.length<2)return false;
 const have=words(`${title} ${excerpt}`);const hits=needed.filter(word=>have.has(word)).length;
 return hits>=2&&hits/needed.length>=0.6;
}
/** What needs the operator now, without a model call: a settle date that passed with no outcome, evidence
 * learned since the forecast, and new sources that look like a recommendation's tripwire. */
export function predictionAttention(store:Store,now=new Date()){
 const rows=listPredictions(store).filter(row=>row.status==='committed'&&!row.resolved&&!row.supersededBy&&row.available);
 const items:Array<{predictionId:string;question:string;subjectLabel:string;reasons:Array<{kind:AttentionKind;text:string}>}>=[];
 // Tripwires are read once, and only when some forecast has new evidence to compare.
 let tripwireMap:Map<string,string[]>|null=null;
 const tripwiresFor=()=>tripwireMap??=records(store,'recommendation',500).reduce((map,object)=>{const item=payloadOf(store,String(object.metadata?.originSourceId||''));
  if(item?.kind==='recommendation'&&Array.isArray(item.tripwires))map.set(String(item.predictionId),[...(map.get(String(item.predictionId))||[]),...item.tripwires.map(String)]);return map;},new Map<string,string[]>());
 for(const row of rows){
  const data=payloadOf(store,appDataSourceId(PREDICTIONS_FEATURE,row.predictionId));if(!data)continue;
  const reasons:Array<{kind:AttentionKind;text:string}>=[];
  if(Date.parse(data.question?.horizon)<now.getTime())reasons.push({kind:'due',text:`The settle date (${String(data.question.horizon).slice(0,10)}) has passed. Record what happened.`});
  if(row.newEvidence){
   reasons.push({kind:'new_evidence',text:`${row.newEvidence} new evidence item${row.newEvidence===1?'':'s'} since this forecast.`});
   const fresh=learnedSince(store,data,20).items;
   const tripwires=tripwiresFor().get(row.predictionId)||[];
   for(const tripwire of tripwires){const hit=fresh.find(item=>tripwireMatch(tripwire,item.title,item.excerpt));if(hit)reasons.push({kind:'tripwire',text:`Possible tripwire “${tripwire}”: ${hit.title}`});}
  }
  if(reasons.length)items.push({predictionId:row.predictionId,question:row.question,subjectLabel:row.subjectLabel,reasons});
 }
 return {checkedAt:now.toISOString(),watched:rows.length,items};
}
/** The canonical records of a prediction and of every earlier version it updated. */
function versionRecords(byRun:Map<string,{object:any;data:any}>,predictionId:string):string[]{
 const ids:string[]=[];for(let id=predictionId;id&&ids.length<50;){const item=byRun.get(id);if(!item)break;ids.push(String(item.object.id));id=item.data.previousPredictionId?String(item.data.previousPredictionId):'';}
 return ids;
}
/** All of them, as the track record counts them (24 Dec 2026: the newest 100 only, so an older one whose day had come was
 * never named as due). Each payload is read once. */
export function listPredictions(store:Store,limit=1000):PredictionSummary[]{
 const all=predictionPayloads(store,limit);
 const successor=new Map<string,string>();for(const item of all)if(item.data.status==='committed'&&item.data.previousPredictionId)successor.set(String(item.data.previousPredictionId),String(item.data.runId));
 const byRun=new Map(all.map(item=>[String(item.data.runId),item])),newEvidence=new Map<string,number>();
 const outcomes=new Map<string,any>();
 for(const object of records(store,'outcome',limit)){const data=payloadOf(store,String(object.metadata?.originSourceId||''));if(data?.kind==='outcome')outcomes.set(String(data.predictionId),data);}
 const rows:PredictionSummary[]=[];
 for(const {object,data} of all){
  const label=data.question?.outcomes?.find((item:any)=>item.id===data.outcome)?.label;
  const outcome=outcomes.get(String(data.runId));
  const current=readPrediction(store as any,String(data.runId));
  const supersededBy=successor.get(String(data.runId))||null;
  // Evidence learned since the cutoff, for the latest unresolved version only.
  let fresh:number|undefined;
  if(data.status==='committed'&&!outcome&&!supersededBy){const key=`${subjectIdsOf(data).join(',')}|${data.cutoff}`;if(!newEvidence.has(key))newEvidence.set(key,learnedSince(store,data,0).count);fresh=newEvidence.get(key);}
  rows.push({predictionId:data.runId,recordIds:versionRecords(byRun,String(data.runId)),question:data.question?.text||'',...(data.question?.horizon?{horizon:String(data.question.horizon)}:{}),...(data.probabilities?{answers:(data.question?.outcomes||[]).map((item:any)=>({id:String(item.id),label:String(item.label),value:Number(data.probabilities[item.id])||0}))}:{}),subjectId:data.subjectId,subjectLabel:data.subjectLabel,about:aboutOf(store,data),status:data.status,outcome:data.outcome,outcomeLabel:label,band:data.band,
   probability:data.probabilities?.[data.outcome],createdAt:object.createdAt||object.updatedAt,resolved:outcome?{outcome:outcome.resolvedOutcome,correct:Boolean(outcome.correct),...(typeof outcome.brier==='number'?{brier:outcome.brier}:{})}:null,
   available:current?.status==='available',supersededBy,...(fresh!==undefined?{newEvidence:fresh}:{}),
   ...(data.status==='committed'&&!outcome&&!supersededBy?{attention:[...(Date.parse(data.question?.horizon)<Date.now()?['due' as const]:[]),...(fresh?['new_evidence' as const]:[])]}:{})});
 }
 return rows.sort((left,right)=>right.createdAt.localeCompare(left.createdAt));
}

/** The records a prediction is about. The reports it read are its sources, not its subject: they are listed as such. */
const aboutOf=(store:Store,data:any):string[]=>{const related=(data?.relatedSubjects||[]) as Array<{id:string;label:string}>;
 let own=String(data?.subjectLabel||'');for(const item of related)own=own.replace(` · ${item.label}`,'');
 return [{id:String(data?.subjectId||''),label:own},...related].filter(item=>item.label&&store.getWorldMemoryObject(item.id)?.subtype!=='news_article').map(item=>item.label);};
/** One prediction with its pack (members as they read now), recommendations and outcome. */
export function predictionDetail(store:Store,predictionId:string){
 const current=readPrediction(store as any,predictionId);
 if(!current)return null;
 if(current.status==='unavailable')return {...current,prediction:null,pack:null,history:[],recommendations:[],newEvidence:{count:0,items:[]},supersededBy:null};
 const data:any=current.prediction;
 const pack=data?.packId?store.readEvidencePack(String(data.packId)):null;
 const members=pack&&pack.status==='available'?uniqueMembers(pack).map(member=>{const source=store.getWorldMemorySourceById(member.sourceId);
  return {sourceId:member.sourceId,title:source?.title||member.sourceId,sourceApp:member.sourceApp,...memberPublication(source),knownAt:member.knownAt,publishedAt:member.reportedTimes.publishedAt,eventTime:member.reportedTimes.eventTime,access:member.access,cited:Boolean(data?.citations?.includes(member.sourceId))};}):[];
 const withIds=records(store,'recommendation',500).flatMap(object=>{const sourceId=String(object.metadata?.originSourceId||'');const item=payloadOf(store,sourceId);if(item?.kind!=='recommendation'||item.predictionId!==predictionId)return [];
  const recommendationId=sourceId.replace(appDataSourceId(PREDICTIONS_FEATURE,''),'');const read=readRecommendation(store as any,recommendationId);
  const target=item.targetId&&store.predictionAudienceAllows([],[String(item.targetId)])?store.getWorldMemoryObject(String(item.targetId)):null;
  return [{...read,recommendationId,targetLabel:target?.displayLabel||null}];});
 // The forecast's versions: earlier ones it updated, and a later one that updated it.
 const all=predictionPayloads(store);
 const byId=new Map(all.map(item=>[String(item.data.runId),item]));
 const history:Array<{predictionId:string;outcome?:string;probability?:number;status:string;createdAt:string;cutoff:string}>=[];
 for(let id=String(predictionId),guard=0;id&&guard<50;guard++){const item=byId.get(id);if(!item)break;history.push({predictionId:id,outcome:item.data.outcome,probability:item.data.probabilities?.[item.data.outcome],status:item.data.status,createdAt:item.object.createdAt||item.object.updatedAt,cutoff:item.data.cutoff});id=item.data.previousPredictionId?String(item.data.previousPredictionId):'';}
 const supersededBy=all.find(item=>item.data.status==='committed'&&item.data.previousPredictionId===predictionId)?.data.runId||null;
 const newEvidence=data?.status==='committed'&&!current.resolved&&!supersededBy&&data.cutoff?learnedSince(store,data,5):{count:0,items:[]};
 const own=byId.get(String(predictionId))?.object,ownSource=own&&store.getWorldMemorySourceById(String(own.metadata?.originSourceId||''));
 return {...current,about:aboutOf(store,data),recordId:own?.id as string|undefined,recordIds:versionRecords(byId,String(predictionId)),modelsMayRead:(ownSource?.metadata?.policyEnvelope as {modelProcessing?:string}|undefined)?.modelProcessing==='allowed',prediction:data,history,supersededBy,newEvidence,pack:pack&&pack.status==='available'?{packId:pack.pack.packId,cutoff:pack.pack.cutoff,window:pack.pack.window||null,selection:pack.pack.selection||null,exclusions:pack.pack.exclusions.length,limits:pack.pack.limits,members}:null,recommendations:withIds};
}

const plainName=(value:string)=>value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
/** A company's name without its legal form, so "Netflix, Inc." finds "NETFLIX INC" and the other way round. */
const withoutLegalForm=(value:string)=>value.replace(/[,\s]+(?:incorporated|inc|corporation|corp|company|co|ltd|limited|plc)\.?$/i,'').trim();
/** A list of records. The app reads it on the background reader: a name that is not in the file cache stopped the whole
 * server for 5.1 s (23 Dec 2026). */
export type RecordList=(query:WorldMemoryCatalogQuery)=>{objects:unknown[]}|Promise<{objects:unknown[]}>;
/** Candidate subjects: live canonical people, organisations, places, events and instruments. */
export async function searchSubjects(store:Store,query:string,limit=12,listings?:ListingDecisions,list:RecordList=input=>store.listWorldMemoryObjects(input)){
 const typed=query.trim().slice(0,120),short=withoutLegalForm(typed),text=short.length>1?short:typed;if(text.length<2)return [];
 const result=(await list({query:text,kinds:['entity','event','location','place'] as any,limit:60,includeTotal:false,includeRelations:false,wordStarts:true,policyProfile:'operator-catalog'} as any)).objects as any[];
 // The typed words must start a word of a name; a match in a description offered radio stations for "Fed". Scripts that
 // write no spaces, or join small words to the next one, match anywhere in the name.
 const joined=JOINED_SCRIPT.test(text);
 const word=new RegExp((joined?'':'(?<![\\p{L}\\p{M}\\p{N}])')+text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'iu');
 const named=(object:any)=>[object.displayLabel,...object.aliases||[],...Object.values(object.identifiers||{})].some(value=>word.test(String(value)));
 // The record with exactly this name comes before those that only start with it.
 const wanted=plainName(text),exact=(object:any)=>Number(plainName(withoutLegalForm(String(object.displayLabel||'')))===wanted);
 const candidates=result.flatMap(object=>{
  if(object.deletedAt||object.quarantineStatus!=='clear'||object.reviewStatus==='rejected'||!named(object))return [];
  if(store.predictionAudienceAllows([],[object.id]))return [object];
  // Exact ticker only, as a reviewed listing. Do not return a Desk alias,
  // description or a match obtained only through private metadata.
  if(object.subtype!=='market_instrument'||object.metadata?.symbol!==typed.toUpperCase())return [];
  const listed=independentListing(store,object.id,typed.toUpperCase(),listings);
  return listed?[{id:listed.id,kind:listed.kind,subtype:listed.subtype,displayLabel:listed.label,listingOnly:true,
    description:'Reviewed listing. A forecast needs its verified price history.'}]:[];
 });
 return candidates.sort((a,b)=>exact(b)-exact(a)).slice(0,limit)
  .map(object=>({id:object.id,label:object.displayLabel,kind:object.kind,subtype:object.subtype||'',description:String(object.description||'').slice(0,160),...(object.listingOnly?{}:blockedSubject(store,object.id,listings))}));
}
/** Records that someone can add to a question: reports, files, tables, notes and measurements in Memory, by their words. */
export async function searchEvidence(store:Store,query:string,limit=12,list:RecordList=input=>store.listWorldMemoryObjects(input)){
 const text=query.trim().slice(0,120);if(text.length<2)return [];
 const objects=(await list({query:text,kinds:['evidence','dataset'] as any,subtypes:[...EVIDENCE_SUBTYPES],limit:40,includeTotal:false,includeRelations:false,wordStarts:true,policyProfile:'operator-catalog'} as any)).objects as any[],seen=new Set<string>();
 return objects.filter(object=>canBeEvidence(object)&&store.predictionAudienceAllows([],[object.id])&&!seen.has(plainName(object.displayLabel))&&Boolean(seen.add(plainName(object.displayLabel)))).slice(0,limit).map(object=>{
  // Who published it stands in the report's own source.
  const source=store.getWorldMemorySourceById(String(object.metadata?.originSourceId||'')),own=memberPublication(source||{metadata:object.metadata}),at=[source?.metadata?.publishedAt,object.metadata?.publishedAt,object.metadata?.eventTime,object.createdAt].find(value=>typeof value==='string'&&Number.isFinite(Date.parse(value)));
  return {id:object.id as string,label:String(object.displayLabel),type:object.subtype==='news_article'?'Report':memoryRecordLabel(object),...own,...(at?{at:String(at)}:{})};});
}
/** How much Memory links to each subject, so the page can say what "everything about it" is. */
export function memoryAbout(store:Pick<IntelRuntimeStore,'countSubjectSources'|'predictionAudienceAllows'>,ids:string[]){
 return ids.slice(0,4).filter(id=>store.predictionAudienceAllows([],[id])).map(id=>({id,...store.countSubjectSources(id)}));
}
/** The saved records of these reports, by their addresses. */
export function reportRecords(store:Pick<IntelRuntimeStore,'resolveCanonicalFeedReferences'|'predictionAudienceAllows'>,links:string[]){
 return store.resolveCanonicalFeedReferences(links.slice(0,40).map(url=>({id:'',url}))).flatMap((record,index)=>record.status==='available'&&record.objectId&&store.predictionAudienceAllows([],[record.objectId])?[{link:links[index],objectId:record.objectId,articleId:record.articleId,revisionId:record.revisionId}]:[]);
}
/** Why a record cannot be a subject yet: said where it is chosen, not after Predict. */
function blockedSubject(store:Store,id:string,listings?:ListingDecisions):{blocked?:string}{
 try{bindSubject(store,id,listings);return {};}catch(error){return {blocked:(error as Error).message};}
}

/** Track record over resolved committed predictions. Accuracy and Brier always show their
 * sample size, Brier is shown against the uniform-guess baseline, and below 30 resolved
 * predictions the record is labelled an insufficient sample (spec §5). */
export function trackRecord(store:Store){
 const outcomes=new Map<string,any>();
 for(const object of records(store,'outcome',1000)){const data=payloadOf(store,String(object.metadata?.originSourceId||''));if(data?.kind==='outcome')outcomes.set(String(data.predictionId),data);}
 const committed=predictionPayloads(store,1000).filter(item=>item.data.status==='committed');
 const resolved=committed.map(item=>({data:item.data,outcome:outcomes.get(String(item.data.runId))})).filter(item=>item.outcome);
 const bands:Record<string,{n:number;correct:number}>={};
 for(const item of resolved){const band=String(item.data.band||'low');bands[band]??={n:0,correct:0};bands[band].n++;if(item.outcome.correct)bands[band].correct++;}
 const scored=resolved.filter(item=>typeof item.outcome.brier==='number');
 const mean=(values:number[])=>values.length?Math.round(values.reduce((sum,value)=>sum+value,0)/values.length*1000)/1000:null;
 const bins=[[0.5,0.6],[0.6,0.7],[0.7,0.8],[0.8,0.9],[0.9,1.01]].map(([low,high])=>{const inBin=scored.filter(item=>{const p=item.data.probabilities?.[item.data.outcome];return typeof p==='number'&&p>=low&&p<high;});
  // stated: the average probability these forecasts gave, so the chart draws each band where its forecasts were (18 Dec
  // 2026: dots sat at band middles).
  return {range:`${Math.round(low*100)}–${Math.min(100,Math.round(high*100))}%`,n:inBin.length,hitRate:inBin.length?Math.round(inBin.filter(item=>item.outcome.correct).length/inBin.length*100)/100:null,
   stated:mean(inBin.map(item=>item.data.probabilities[item.data.outcome] as number))};});
 return {predictions:committed.length,resolved:resolved.length,correct:resolved.filter(item=>item.outcome.correct).length,bands,
  brier:{n:scored.length,mean:mean(scored.map(item=>item.outcome.brier)),baseline:mean(scored.map(item=>{const k=item.data.question?.outcomes?.length||2;return (k-1)/k;}))},
  // The same forecasts without their evidence: a forecast that is no better than its control learned nothing from the pack.
  control:(()=>{const pairs=resolved.flatMap(item=>{const own=item.data.probabilities,without=item.data.control?.probabilities,outcome=String(item.outcome.resolvedOutcome||'');return own&&without&&outcome in own&&outcome in without?[{own:brierScore(own,outcome),without:brierScore(without,outcome)}]:[];});
   return {n:pairs.length,forecast:mean(pairs.map(item=>item.own)),withoutEvidence:mean(pairs.map(item=>item.without))};})(),
  calibration:bins,sufficient:resolved.length>=30,minimumSample:30};
}

/** Sources that can settle a question: any live Memory source, found by its title. */
export function searchSources(store:Store,query:string,limit=10){
 const text=query.trim().slice(0,120);if(text.length<2)return [];
 const objects=store.listWorldMemoryObjects({query:text,limit:40,includeTotal:false,includeRelations:false,wordStarts:true,policyProfile:'operator-catalog'} as any).objects as any[];
 const seen=new Set<string>();const rows:Array<{sourceId:string;title:string;createdAt:string}>=[];
 for(const object of objects){const sourceId=String(object.metadata?.originSourceId||'');if(!sourceId||seen.has(sourceId)||!store.predictionAudienceAllows([sourceId]))continue;const source=store.getWorldMemorySourceById(sourceId);if(!source||source.deletedAt)continue;
  seen.add(sourceId);rows.push({sourceId,title:source.title,createdAt:source.createdAt});if(rows.length>=limit)break;}
 return rows;
}
