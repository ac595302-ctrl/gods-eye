import {noJson} from '../../../shared/noJson';
import {requestError} from '../../../platform/keptState';
import {coverageOf} from '../../../shared/questionCoverage';
import {intelRuntimeClient} from '../../../application/clients/intelRuntimeClient';
import type {Article} from '../../../store/useNewsStore';
import type {PricePreview,PriceSelection} from '../../../shared/priceHistory';
import type {PriceReceiptProof} from '../contracts/prediction';
import {retainReaderSource} from '../../../shared/readerSource';
/** Predictions API client. Every call is same-origin and local-operator only. */
export interface Outcome{id:string;label:string;criterion:string;resolvingSourceKind:string}
export type QuestionForm='categorical'|'numeric_range'|'date_range';
export interface Question{subjectId:string;relatedSubjectIds?:string[];evidenceRecordIds?:string[];requiredPriceEvidence?:PriceReceiptProof;/** What fits the question (the default), or everything that Memory links to it. */memoryReach?:'best'|'all';form?:QuestionForm;text:string;outcomes:Outcome[];horizon:string;knownSince?:string}
export interface Subject{id:string;label:string;kind:string;subtype:string;description:string;/** Why it cannot be chosen yet. */blocked?:string}
/** A record of Memory that someone adds to a question by hand. */
export interface AddedRecord{id:string;label:string;type:string;publisher?:string;link?:string;at?:string}
/** A saved light outlook: what may happen next in a story, in likelihood words. */
export interface SavedOutlook{outlook:Array<OutlookDraft&{question?:string}>;caveat?:string;model:string;createdAt:string}
export interface Summary{predictionId:string;/** Its record and those of its earlier versions. */recordIds?:string[];question:string;/** The settle time, and each answer with its saved chance. */horizon?:string;answers?:Array<{id:string;label:string;value:number}>;subjectId:string;subjectLabel:string;/** The records it is about, without the reports it read. */about?:string[];status:string;outcome?:string;outcomeLabel?:string;band?:string;probability?:number;createdAt:string;resolved?:{outcome:string;correct:boolean;brier?:number}|null;available:boolean;supersededBy?:string|null;newEvidence?:number;attention?:Array<'due'|'new_evidence'|'tripwire'>}
export interface Attention{checkedAt:string;watched:number;items:Array<{predictionId:string;question:string;subjectLabel:string;reasons:Array<{kind:'due'|'new_evidence'|'tripwire';text:string}>}>}
export interface Settings{cloud:{allowed:boolean;basis:string;changedAt:string};limits:{runsPerDay:number;minimumRemainingPercent:number};usage:{day:string;runs:number};forecast?:{samples:1|3}}
export type Step='bind'|'pack'|'predict'|'critic'|'revise'|'validate'|'commit'|'recommend'|'done';
export interface RunResult{status:'dry_run'|'committed'|'rejected'|'stopped';packId:string;predictionId?:string;recommendationIds?:string[];reason?:string;modelCalls:number;plan?:string[];comparables:Array<{predictionId:string;subjectId:string;question:string;outcome:string;resolvedOutcome:string}>;promptCoverage?:{members:number;excerpted:number;memberTextChars:number};baseRate?:{n:number;counts:Record<string,number>;outcomeIds:string[]}}
export interface Job{jobId:string;status:'running'|'finished'|'failed'|'cancelled';step:Step;steps:Array<{step:Step;at:string}>;startedAt:string;finishedAt?:string;model:string;/** What is asked. */question?:{text:string;horizon:string;outcomes?:Outcome[]};result?:RunResult;error?:string}
export interface Member{sourceId:string;title:string;sourceApp:string;/** Who published it and where, when it is a report. */publisher?:string;link?:string;knownAt:string;publishedAt?:string;eventTime?:string;access:string;cited:boolean}
export interface Recommendation{recommendationId:string;status:string;action?:string;targetId?:string;targetLabel?:string|null;rationale?:string;citations?:string[];expectedEffect?:string;risk?:string;reversibility?:string;tripwires?:string[];explanation?:string;refused?:string[]}
export interface TrackRecord{predictions:number;resolved:number;correct:number;bands:Record<string,{n:number;correct:number}>;brier:{n:number;mean:number|null;baseline:number|null};control?:{n:number;forecast:number|null;withoutEvidence:number|null};calibration:Array<{range:string;n:number;hitRate:number|null;stated?:number|null}>;sufficient:boolean;minimumSample:number}
export interface Detail{status:'available'|'unavailable';predictionId:string;/** Whether a research model may read that record. */modelsMayRead?:boolean;/** The prediction's own canonical record. */recordId?:string;recordIds?:string[];/** The records it is about, without the reports it read. */about?:string[];reason?:string;prediction:any;resolved?:{outcome:string;sourceId:string;knownAt:string;brier?:number}|null;
 history:Array<{predictionId:string;outcome?:string;probability?:number;status:string;createdAt:string;cutoff:string}>;supersededBy:string|null;newEvidence:{count:number;items:Array<{sourceId:string;title:string;boundAt:string}>};
 pack:{packId:string;cutoff:string;window:{knownSince:string;outsideCount:number}|null;selection?:{considered:number;kept:number}|null;exclusions:number;limits:string[];members:Member[]}|null;recommendations:Recommendation[]}

/** A Coverage Lens story handed to Predictions (owner, 24 Nov): the articles by link, and the outlook item chosen. */
/** Details let an article that is not saved yet join the evidence when someone predicts. */
export interface StoryDraft{storyTitle:string;articles:Array<{link:string;title:string;publisher?:string;publishedAt?:string;snippet?:string;image?:string}>}
export interface OutlookDraft{development:string;likelihood:'likely'|'possible'|'unlikely';by?:string;why?:string;watch?:string}
export interface StorySubject{id:string;label:string;kind:string;subtype:string;type:string;description:string;articles:string[]}
export interface StoryContext{key:string;storyTitle:string;unlinkedArticles:number;unsaved?:string[];subjects:StorySubject[];outlook:unknown;
 articles:Array<{id:string;link:string;title:string;publisher?:string;publishedAt?:string;image?:string;objectId?:string;articleId?:string;revisionId?:string}>}

async function call<T>(url:string,init:RequestInit={},signal?:AbortSignal):Promise<T>{
 const response=await fetch(url,{credentials:'same-origin',cache:'no-store',...init,signal,headers:{Accept:'application/json',...(init.body?{'Content-Type':'application/json'}:{}),...(init.headers||{})}});
 const body=await response.json().catch(noJson);
 if(!response.ok)throw requestError(typeof body?.error==='string'?body.error:`Request failed (${response.status}).`,response.status);
 return body as T;
}
const post=<T,>(url:string,body:unknown,signal?:AbortSignal)=>call<T>(url,{method:'POST',body:JSON.stringify(body)},signal);
/** Saved reports about the same story, found by what its headline says (no model call). */
async function relatedReports(title:string,signal?:AbortSignal):Promise<Array<{link:string;title:string}>>{
 const found=await call<{hits:Array<{object:{displayLabel:string;description?:string;subtype?:string|null;metadata?:Record<string,unknown>}}>}>('/api/world-memory/search',{method:'POST',body:JSON.stringify({query:title,mode:'auto',subtypes:['news_article'],limit:24})},signal);
 return found.hits.flatMap(({object})=>{const link=String(object.metadata?.url||object.metadata?.sourceUrl||''),covered=coverageOf(`${object.displayLabel} ${object.description||''}`,title);
  return object.subtype==='news_article'&&/^https?:/.test(link)&&covered.matched>=3&&covered.share>=.4?[{link,title:object.displayLabel}]:[];});
}
/** The words of a question that a news index can use: no question words, no dates, no bare numbers. */
const ASKING=new Set('will would could should does do did is are was were be been has have had can may might the a an of and or in on at by to for with from before after until than any its their this that what when who which how many much end year month day week january february march april may june july august september october november december close closes closed above below higher lower settle settles settlement'.split(' '));
export const searchWords=(question:string)=>question.replace(/[^\p{L}\p{N}\s'&.-]/gu,' ').split(/\s+/).map(word=>word.replace(/^[.'-]+|[.'-]+$/g,'')).filter(word=>word&&!ASKING.has(word.toLowerCase())&&!/^\d+(?:[.]\d+)?(?:st|nd|rd|th|%)?$/.test(word)).slice(0,8).join(' ');
/** Current reports about a question: dated, from the feed's news index (no model). */
const newReports=(query:string,signal?:AbortSignal)=>call<{articles:Article[]}>(`/api/news/new-reports?q=${encodeURIComponent(query)}`,{},signal).then(body=>body.articles||[]);
/** Reports someone chose become Memory records through the feed's own admission, so they can be evidence. */
const saveReports=(articles:Article[])=>intelRuntimeClient.automaticallyProjectCanonicalNewsArticles(articles,'WORLD',undefined,true);
/** Saves the publisher's text of each report (free, through the Reader), five at a time. One that cannot be read stays a
 * preview; the answer is how many. */
async function readReports(references:Array<{articleId:string;revisionId:string}>,progress:(done:number,total:number)=>void):Promise<number>{
 const queue=references.slice(0,40),total=queue.length,signal=AbortSignal.timeout(25_000);let done=0,previews=0;
 await Promise.all(Array.from({length:5},async()=>{for(let next=queue.shift();next;next=queue.shift()){await retainReaderSource(next,signal).catch(()=>{previews+=1;});progress(++done,total);}}));
 return previews;
}
/** Three years of daily closes from the Stock Desk's own provider read (no model). */
const dailyCloses=(symbol:string,currency:string,signal?:AbortSignal)=>
 post<PricePreview>('/api/predictions/price-history/preview',{symbol,currency},signal);
const keepPriceHistory=async(input:PriceSelection)=>{
 const result=await post<{recordId:string;edition:string;receipt:PriceReceiptProof}>('/api/predictions/price-history',input);
 if(!result.recordId||result.edition!==input.edition||!result.receipt||result.receipt.recordId!==result.recordId||
  result.receipt.edition!==input.edition||result.receipt.symbol!==input.symbol||result.receipt.currency!==input.currency||
  result.receipt.horizon!==input.horizon||result.receipt.level!==input.level)throw Error('Unconfirmed price history.');
 return result;
};
export const predictionsClient={
 dailyCloses,keepPriceHistory,
 relatedReports,newReports,saveReports,readReports,
 list:(signal?:AbortSignal)=>call<{predictions:Summary[]}>('/api/predictions',{},signal),
 detail:(id:string,signal?:AbortSignal)=>call<Detail>(`/api/predictions/${encodeURIComponent(id)}`,{},signal),
 storyContext:(story:StoryDraft,signal?:AbortSignal)=>post<StoryContext>('/api/predictions/story-context',story,signal),
 outlookSaved:(story:unknown,signal?:AbortSignal)=>post<{outlook:SavedOutlook|null}>('/api/predictions/light-outlook/lookup',story,signal),
 outlookRun:(story:object,selection:{model:string;effort?:string})=>post<{outlook:SavedOutlook}>('/api/predictions/light-outlook',{...story,model:selection.model,effort:selection.effort||undefined}),
 /** Reports, tables, notes and files of Memory, by their words. */
 evidence:(query:string,signal?:AbortSignal)=>call<{records:AddedRecord[]}>(`/api/predictions/evidence?q=${encodeURIComponent(query)}`,{},signal).then(body=>body.records||[]),
 memoryAbout:(ids:string[],signal?:AbortSignal)=>call<{subjects:Array<{id:string;count:number;more:boolean}>}>(`/api/predictions/memory-about?ids=${ids.map(encodeURIComponent).join(',')}`,{},signal).then(body=>body.subjects||[]),
 /** The saved records of these reports, by their addresses. */
 reportRecords:(links:string[])=>post<{records:Array<{link:string;objectId:string;articleId?:string;revisionId?:string}>}>('/api/predictions/report-records',{links}).then(body=>body.records||[]),
 subjects:(query:string,signal?:AbortSignal)=>call<{subjects:Subject[]}>(`/api/predictions/subjects?q=${encodeURIComponent(query)}`,{},signal),
 settings:(signal?:AbortSignal)=>call<Settings>('/api/predictions/settings',{},signal),
 saveSettings:(input:Partial<{cloudAllowed:boolean;runsPerDay:number;minimumRemainingPercent:number;samples:1|3}>)=>call<Settings>('/api/predictions/settings',{method:'PUT',body:JSON.stringify(input)}),
 plan:(question:Question)=>post<RunResult>('/api/predictions/run',{question,dryRun:true}),
 run:(question:Question,selection:{model:string;effort?:string},previousPredictionId?:string)=>post<Job>('/api/predictions/run',{question,dryRun:false,model:selection.model,effort:selection.effort||undefined,previousPredictionId}),
 active:(signal?:AbortSignal)=>call<{job:Job|null;jobs?:Job[]}>('/api/predictions/runs/active',{},signal),
 attention:(signal?:AbortSignal)=>call<Attention>('/api/predictions/attention',{},signal),
 trackRecord:(signal?:AbortSignal)=>call<TrackRecord>('/api/predictions/track-record',{},signal),
 sources:(query:string,signal?:AbortSignal)=>call<{sources:Array<{sourceId:string;title:string;createdAt:string}>}>(`/api/predictions/sources?q=${encodeURIComponent(query)}`,{},signal),
 job:(jobId:string,signal?:AbortSignal)=>call<Job>(`/api/predictions/runs/${encodeURIComponent(jobId)}`,{},signal),
 cancel:(jobId:string)=>post<Job>(`/api/predictions/runs/${encodeURIComponent(jobId)}/cancel`,{}),
 decide:(recommendationId:string,decision:'accept'|'reject',reason:string)=>post<Recommendation>(`/api/predictions/recommendations/${encodeURIComponent(recommendationId)}/decision`,{decision,reason}),
 resolve:(predictionId:string,outcome:string,resolvingSourceId:string)=>post<Detail>(`/api/predictions/${encodeURIComponent(predictionId)}/resolve`,{outcome,resolvingSourceId}),
};
