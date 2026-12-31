import { isPlaceQuery } from '../../../../shared/placePath';
import {separateNameSenses,type NameSense} from './nameSenses';
import express,{type Express,type RequestHandler} from 'express';
import type {WorldMemoryCatalogResult,WorldMemoryObject,WorldMemoryObjectKind} from '../../../../types/worldMemory';
import type {WorldMemoryReadPolicyProfile} from '../../../../features/unified-memory/runtime/worldMemoryReadPolicy';
import {normalizeMemoryProvenance,type MemoryProvenanceFilter} from '../../../../shared/memoryProvenance';
import type {EmbeddingModality} from '../embedding/embeddingSpace';
import type {SearchResult} from '../embedding/embeddingIndexer';
import type {EmbeddingInput} from '../embedding/embeddingProvider';
import type {EmbeddingSearchOptions} from '../embedding/embeddingIndexStore';
import type {WorldMemoryModelUse} from '../catalog/readCatalog';
import type {LexicalRecordHit} from './lexicalRecordSearch';
import {fuseHybrid,tokenize,type HybridCandidate} from './hybridRanking';

/** The one canonical search every feature uses: keyword (catalog) and meaning
 * (embedding space) lanes over the same canonical records, fused by rank. Meaning
 * hits are re-read through the catalog so read policy, provenance scope and
 * identity redirects apply exactly as they do to keyword hits. */
export interface UnifiedMemorySearchInput{
 query?:string;
 /** Records similar to this canonical object (meaning lane only, no model call). */
 similarTo?:string;
 /** Server-only: a decoded image/audio/video query (never parsed from request JSON). */
 media?:EmbeddingInput;
 kinds?:WorldMemoryObjectKind[];
 /** Exact record subtypes (typed records such as memo/report), applied before ranking. */
 subtypes?:string[];
 provenance?:MemoryProvenanceFilter;
 sourceIds?:string[];
 /** Server-owned exact-record boundary, e.g. a narrowed map. Missing = unbounded; [] = none. */
 objectIds?:string[];
 modalities?:EmbeddingModality[];
 mode?:'auto'|'keyword'|'meaning';
 policyProfile?:WorldMemoryReadPolicyProfile;
 /** Results will enter model context: only records whose sensitivity and source
  * model-processing policy allow that use. Omitted = operator display. */
 modelUse?:WorldMemoryModelUse;
 /** Server-only. parseUnifiedMemorySearchInput intentionally ignores it. */
 modelAudience?:import('../worldMemoryReadPolicySql').MemoryModelAudience;
 limit?:number;
}
export type UnifiedMemorySearchLane='keyword'|'meaning';
export interface UnifiedMemorySearchHit{
 object:WorldMemoryObject;
 score:number;
 lanes:UnifiedMemorySearchLane[];
 /** Best meaning-lane passages (modality + locator such as page or seconds). */
 matches?:SearchResult['matches'];
}
export interface UnifiedMemorySearchResult{
 query:string;
 hits:UnifiedMemorySearchHit[];
 lanes:{keyword:'used'|'skipped';meaning:'used'|'empty'|'off'|'skipped'|'failed';meaningError?:string};
 graphRevision:number;
 policyProfile:WorldMemoryReadPolicyProfile;
 /** Query words the word lane also searched under other spellings of the same name (Zelensky: Zelenskyy, Zelenskiy). */
 spellings?:string[];
 /** Present when the query names something that is also part of longer, different names (see nameSenses.ts). */
 senses?:NameSense[];
}
export interface UnifiedMemorySearchDeps{
 catalog(query:Record<string,unknown>,signal?:AbortSignal):Promise<WorldMemoryCatalogResult>;
 /** requested object ID -> surviving canonical ID (identity redirects); unknown/deleted IDs are omitted. */
 resolveRedirects(ids:string[]):Map<string,string>;
 /** Ranked lexical candidates (BM25 over title, summary and aliases). Without it the catalog word search is used. */
 lexical?(query:string,options:{limit:number;kinds?:string[]}):LexicalRecordHit[]|Promise<LexicalRecordHit[]>;
 /** Transliteration spellings the word lane also searched (lexicalRecordSearch.spellingVariants). */
 spellings?(query:string):Array<{word:string;variants:string[]}>|Promise<Array<{word:string;variants:string[]}>>;
 /** Optional English cross-encoder second stage; returns the reordered ids or null when not used. */
 rerank?(query:string,docs:Array<{id:string;text:string;dense?:number}>):Promise<string[]|null>;
 semantic?:{
  readonly enabled:boolean;
  search(input:EmbeddingInput,options:EmbeddingSearchOptions,signal?:AbortSignal):Promise<SearchResult[]>;
  similar(objectId:string,options:EmbeddingSearchOptions):SearchResult[];
  /** The same, compared on the background reader. */
  similarRecords?(objectId:string,options:EmbeddingSearchOptions,signal?:AbortSignal):Promise<SearchResult[]>;
  /** Name senses (nameSenses.ts): a vector per record and exact-phrase record counts. */
  recordVectors?(objectIds:string[]):Map<string,Float32Array>;
  nameCount?(phrase:string):number;
 };
}

const RRF_K=60;
export const UNIFIED_SEARCH_MAX_LIMIT=50;
export const UNIFIED_SEARCH_MAX_QUERY_CHARS=4_000;
function searchQuery(value:string){
 const query=value.trim();
 if(query.length>UNIFIED_SEARCH_MAX_QUERY_CHARS)throw Object.assign(Error('Search descriptions must be at most 4,000 characters.'),{statusCode:400});
 return query;
}

export async function unifiedMemorySearch(deps:UnifiedMemorySearchDeps,input:UnifiedMemorySearchInput,signal?:AbortSignal):Promise<UnifiedMemorySearchResult>{
 const query=searchQuery(String(input.query||''));
 const limit=Math.max(1,Math.min(UNIFIED_SEARCH_MAX_LIMIT,Math.floor(Number(input.limit)||12)));
 const policyProfile=input.policyProfile||'investigative';
 const mode=input.mode||'auto';
 const allowedIds=input.objectIds===undefined?undefined:new Set(deps.resolveRedirects([...new Set(input.objectIds)]).values());
 const scope={...(allowedIds?{objectIds:[...allowedIds]}:{}),kinds:input.kinds,subtypes:input.subtypes,provenance:input.provenance,sourceIds:input.sourceIds,policyProfile,...(input.modelUse?{modelUse:input.modelUse,...(input.modelAudience?{modelAudience:input.modelAudience}:{})}:{})};
 const lanes:UnifiedMemorySearchResult['lanes']={keyword:'skipped',meaning:'skipped'};
 if(allowedIds?.size===0||input.sourceIds?.length===0||input.provenance?.apps?.length===0)return {query,hits:[],lanes,graphRevision:0,policyProfile};
 // A geographic constraint qualifies the publication itself. Semantic
 // similarity, a shared actor or an alias must never broaden it.
 if (!input.similarTo && !input.media && isPlaceQuery(query)) {
   const page=await deps.catalog({...scope,query,limit,compactMetadata:true,includeTotal:false},signal);
   lanes.keyword='used';
   const hits=page.objects.map((object,rank):UnifiedMemorySearchHit=>({object,score:1/(RRF_K+rank+1),lanes:['keyword']}));
   return {query,hits,lanes,graphRevision:page.graphRevision,policyProfile};
 }
 let graphRevision=0,lexicalCandidates=0;
 const fused=new Map<string,UnifiedMemorySearchHit>();
 // Hybrid ranking inputs (21 Nov 2026): best meaning score per record, lexical score and coverage, exact labels.
 const denseScore=new Map<string,number>(),lexicalScore=new Map<string,{score:number;coverage:number}>(),exact=new Set<string>();
 const add=(object:WorldMemoryObject,rank:number,lane:UnifiedMemorySearchLane,matches?:SearchResult['matches'])=>{
  if(allowedIds&&!allowedIds.has(object.id))return;
  const current=fused.get(object.id)||{object,score:0,lanes:[] as UnifiedMemorySearchLane[]};
  current.score+=1/(RRF_K+rank+1);
  if(!current.lanes.includes(lane))current.lanes.push(lane);
  if(matches?.length)current.matches=matches;
  fused.set(object.id,current);
 };

 const keyword=(async()=>{
  if(!query||input.similarTo||input.media||(mode==='meaning'&&(!deps.lexical||(input.modalities?.length&&!input.modalities.includes('text')))))return;
  // In meaning mode the word lane only scores (support and boost); rankHits keeps meaning results only.
  if(deps.lexical){
   // Ranked lexical lane: BM25 candidates, then the catalog re-read applies policy, scope and redirects.
   // Hybrid ranking fuses up to 150 word candidates with meaning; a word-only read needs a few per shown hit (each
   // candidate is a full record read; 150 cold reads took seconds on a cold copy of the operator store, 23 Nov).
   const ranked=await deps.lexical(query,{limit:mode==='keyword'?Math.min(150,Math.max(24,limit*4)):150,...(input.kinds?.length?{kinds:input.kinds}:{})});
   lexicalCandidates=ranked.length;
   const survivorFor=deps.resolveRedirects([...new Set(ranked.map(hit=>hit.id))]);
   const ids=[...new Set(ranked.map(hit=>survivorFor.get(hit.id)).filter((id):id is string=>Boolean(id)&&(!allowedIds||allowedIds.has(id!))))];
   const [page,allowed]=await Promise.all([
    // Only its exact label and alias matches are used here (the ranked lane supplies the rest), so no page is scanned.
    deps.catalog({...scope,query,wordSearch:true,includeExactLabelMatches:true,exactMatchesOnly:true,includeTotal:false,compactMetadata:true,limit:Math.min(limit,8)},signal),
    // includeTotal:false: the total was unused, and counting it scanned every record (5 s on a cold copy, 23 Nov).
    ids.length?deps.catalog({...scope,objectIds:ids,compactMetadata:true,includeTotal:false,limit:Math.min(400,ids.length)},signal):Promise.resolve(null as WorldMemoryCatalogResult|null),
   ]);
   graphRevision=Math.max(graphRevision,page.graphRevision||0,allowed?.graphRevision||0);
   lanes.keyword='used';
   const byId=new Map((allowed?.objects||[]).map(object=>[object.id,object]));
   (page.exactMatches||[]).forEach((object,rank)=>{exact.add(object.id);add(object,rank,'keyword');});
   let rank=0;
   for(const hit of ranked){
    const id=survivorFor.get(hit.id),object=id?byId.get(id):undefined;
    if(!object||lexicalScore.has(object.id))continue;
    lexicalScore.set(object.id,{score:hit.score,coverage:hit.coverage});
    add(object,rank++,'keyword');
   }
   return;
  }
  const page=await deps.catalog({...scope,query,wordSearch:true,includeExactLabelMatches:true,compactMetadata:true,includeTotal:false,limit:limit*2},signal);
  graphRevision=Math.max(graphRevision,page.graphRevision||0);
  lanes.keyword='used';
  const ordered=[...(page.exactMatches||[]),...page.objects];
  const seen=new Set<string>();
  ordered.filter(object=>!seen.has(object.id)&&seen.add(object.id)).forEach((object,rank)=>add(object,rank,'keyword'));
 })();

 const meaning=(async()=>{
  if(mode==='keyword'||(!query&&!input.similarTo&&!input.media))return;
  if(!deps.semantic?.enabled){lanes.meaning='off';return;}
  try{
   let seed=input.similarTo;
   if(seed){
    const survivor=deps.resolveRedirects([seed]).get(seed);
    if(!survivor||(allowedIds&&!allowedIds.has(survivor))){lanes.meaning='used';return;}
    const allowedSeed=await deps.catalog({...scope,objectIds:[survivor],compactMetadata:true,includeTotal:false,limit:1},signal);
    graphRevision=Math.max(graphRevision,allowedSeed.graphRevision||0);
    if(!allowedSeed.objects.some(object=>object.id===survivor)){lanes.meaning='used';return;}
    seed=survivor;
   }
   const options={limit:limit*2,modalities:input.modalities,provenance:input.provenance,sourceIds:input.sourceIds,modelUse:input.modelUse};
   const results=input.similarTo
    ?await (deps.semantic.similarRecords?.(seed!,options,signal)??deps.semantic.similar(seed!,options))
    :await deps.semantic.search(input.media||{modality:'text',role:'query',text:query},options,signal);
   const ranked=results.filter(result=>result.objectId);
   if(!ranked.length){lanes.meaning='used';return;}
   // Index-time object IDs can be stale after a merge: follow identity redirects
   // to the surviving record, then apply the caller's policy/scope via the catalog.
   const survivorFor=deps.resolveRedirects([...new Set(ranked.map(result=>result.objectId!))]);
   const survivors=[...new Set(survivorFor.values())].filter(id=>!allowedIds||allowedIds.has(id));
   if(!survivors.length){lanes.meaning='used';return;}
   const allowed=await deps.catalog({...scope,objectIds:survivors,compactMetadata:true,includeTotal:false,limit:Math.min(400,survivors.length)},signal);
   graphRevision=Math.max(graphRevision,allowed.graphRevision||0);
   const byId=new Map(allowed.objects.map(object=>[object.id,object]));
   let rank=0;
   const used=new Set<string>();
   for(const result of ranked){
    const survivor=survivorFor.get(result.objectId!);
    const object=survivor?byId.get(survivor):undefined;
    if(!object||used.has(object.id))continue;
    if(seed&&object.id===seed)continue;
    used.add(object.id);
    denseScore.set(object.id,Math.max(denseScore.get(object.id)??-1,result.score));
    add(object,rank++,'meaning',result.matches);
   }
   lanes.meaning='used';
  }catch(error){
   if(signal?.aborted)throw error;
   lanes.meaning='failed';
   lanes.meaningError=error instanceof Error?error.message:String(error);
  }
 })();

 await Promise.all([keyword,meaning]);
 const hybrid=Boolean(deps.lexical)&&!input.similarTo&&!input.media&&Boolean(query);
 let ranked=rankHits([...fused.values()],{mode,hybrid,denseScore,lexicalScore,exact});
 if(hybrid&&mode!=='keyword'&&denseScore.size&&deps.rerank){
  const pinned=ranked.filter(hit=>exact.has(hit.object.id)),rest=ranked.filter(hit=>!exact.has(hit.object.id));
  const order=await deps.rerank(query,rest.map(hit=>({id:hit.object.id,text:(hit.object.displayLabel+'. '+(hit.object.description||'')).trim(),dense:denseScore.get(hit.object.id)}))).catch(()=>null);
  if(order){const byId=new Map(rest.map(hit=>[hit.object.id,hit]));ranked=[...pinned,...order.map(id=>byId.get(id)!).filter(Boolean)];}
 }
 // A rare name (F-304): when the asked words are in only a few records, those records come before meaning-only
 // neighbours ("Kherson" no longer shows a Mykolaiv story between two Kherson ones). The neighbours stay, after them.
 if(hybrid&&mode!=='keyword'&&lexicalCandidates>0&&lexicalCandidates<RARE_NAME_RECORDS){
  const words=tokenize(query).length;
  const named=(hit:UnifiedMemorySearchHit)=>exact.has(hit.object.id)||(lexicalScore.get(hit.object.id)?.coverage??0)>=1;
  if(words>0&&words<=3&&namedQueryWords(query,ranked.filter(named).flatMap(hit=>[hit.object.displayLabel||'',hit.object.description||''])).length){
   ranked=[...ranked.filter(named),...ranked.filter(hit=>!named(hit))];
  }
 }
 // Results of a different, longer name ("Indian Premier League" for "Premier League") follow the asked name's results.
 let senses:NameSense[]|undefined;
 if(hybrid&&ranked.length>1){
  let vectors:Map<string,Float32Array>|undefined;
  const vectorOf=(id:string)=>(vectors??=deps.semantic?.recordVectors?.(ranked.slice(0,60).map(hit=>hit.object.id))??new Map()).get(id);
  const separated=separateNameSenses(query,ranked.slice(0,60).map(hit=>({id:hit.object.id,title:hit.object.displayLabel||'',text:hit.object.description||''})),vectorOf,phrase=>deps.semantic?.nameCount?.(phrase)??0);
  if(separated.senses.length){const byId=new Map(ranked.map(hit=>[hit.object.id,hit]));ranked=[...separated.order.map(id=>byId.get(id)!),...ranked.slice(60)];senses=separated.senses;}
 }
 const hits=ranked.slice(0,limit);
 if(lanes.meaning==='used'&&!hits.some(hit=>hit.lanes.includes('meaning')))lanes.meaning='empty';
 let spellings:string[]|undefined;
 if(query&&!input.similarTo&&!input.media&&deps.spellings){try{const found=(await deps.spellings(query)).map(item=>item.word);if(found.length)spellings=found;}catch{spellings=undefined;}}
 return {query,hits,lanes,graphRevision,policyProfile,...(senses?{senses}:{}),...(spellings?{spellings}:{})};
}

/** Final order. With the lexical lane present, hybrid score fusion replaces rank fusion:
 * - keyword mode: exact title matches, then BM25 order;
 * - meaning mode: meaning results reordered with a lexical boost; weak meaning-only tails dropped;
 * - auto: meaning results plus lexical-only records that cover most of the query, same fusion and floor.
 * Exact title matches stay first. Measured on the operator corpus (scripts/evaluateMemorySearchRanking.ts). */
export function rankHits(hits:UnifiedMemorySearchHit[],context:{mode:'auto'|'keyword'|'meaning';hybrid:boolean;denseScore:Map<string,number>;lexicalScore:Map<string,{score:number;coverage:number}>;exact:Set<string>}):UnifiedMemorySearchHit[]{
 const byLabel=(left:UnifiedMemorySearchHit,right:UnifiedMemorySearchHit)=>left.object.displayLabel.localeCompare(right.object.displayLabel);
 if(!context.hybrid)return hits.sort((left,right)=>right.score-left.score||byLabel(left,right));
 const first=hits.filter(hit=>context.exact.has(hit.object.id));
 const rest=hits.filter(hit=>!context.exact.has(hit.object.id));
 // Without meaning results (index off, failed or empty) the ranked word matches decide the order.
 if(context.mode==='keyword'||context.denseScore.size===0)return [...first,...rest.sort((left,right)=>(context.lexicalScore.get(right.object.id)?.score??0)-(context.lexicalScore.get(left.object.id)?.score??0)||byLabel(left,right))];
 const eligible=rest.filter(hit=>context.denseScore.has(hit.object.id)||(context.mode==='auto'&&(context.lexicalScore.get(hit.object.id)?.coverage??0)>=HYBRID.lexicalOnlyCoverage));
 const candidates:HybridCandidate[]=eligible.map(hit=>({id:hit.object.id,dense:context.denseScore.get(hit.object.id),lexical:context.lexicalScore.get(hit.object.id)?.score,coverage:context.lexicalScore.get(hit.object.id)?.coverage}));
 const order=fuseHybrid(candidates,{lexicalWeight:HYBRID.lexicalWeight}).filter(hit=>hit.keep);
 const byId=new Map(eligible.map(hit=>[hit.object.id,hit]));
 return [...first,...order.map(item=>({...byId.get(item.id)!,score:item.score}))];
}
/** Query words the matching records write as a name (F-304): capitalized after the first word of a sentence, and
 * never in lower case. "Kherson" in "Shelling in Kherson" is a name; "traffic" in "Air traffic control fails" is not.
 * A Title Case headline alone can look like a name; its summary decides when it has one. */
export function namedQueryWords(query:string,texts:string[]):string[]{
 const words=[...new Set((query.normalize('NFKC').match(/[\p{L}\p{N}]+/gu)||[]).map(word=>word.toLowerCase()).filter(word=>word.length>=3))];
 return words.filter(word=>{
  let upper=0,lower=0;
  const pattern=new RegExp(`(^|[^\\p{L}\\p{N}])(${word})(?![\\p{L}\\p{N}])`,'giu');
  for(const text of texts)for(const match of text.matchAll(pattern)){
   const before=text.slice(0,(match.index??0)+match[1].length);
   if(!before.trim()||/[.!?:]\s*$/.test(before))continue;
   const first=match[2][0];
   if(first!==first.toLowerCase())upper++;else lower++;
  }
  return upper>0&&lower===0;
 });
}
/** Fewer word candidates than this (before policy) marks the asked words as rare (F-304). */
export const RARE_NAME_RECORDS=25;
/** Tuned on the operator corpus, 30 judged queries (see the evaluation script). */
export const HYBRID={lexicalWeight:0.3,lexicalOnlyCoverage:0.75};

const KINDS=new Set<WorldMemoryObjectKind>(['entity','event','location','identifier','source','evidence','claim','hypothesis','contradiction','agent','task','investigation_run','dataset']);
const MODALITIES=new Set<EmbeddingModality>(['text','image','audio','video']);
const PROFILES=new Set<WorldMemoryReadPolicyProfile>(['legacy-compatible','factual-default','investigative','operator-catalog'] as WorldMemoryReadPolicyProfile[]);

export function parseUnifiedMemorySearchInput(body:any):UnifiedMemorySearchInput{
 const list=(value:unknown)=>Array.isArray(value)?value.map(String):typeof value==='string'&&value?value.split(','):[];
 const kinds=list(body?.kinds).filter((kind):kind is WorldMemoryObjectKind=>KINDS.has(kind as WorldMemoryObjectKind));
 const modalities=list(body?.modalities).filter((item):item is EmbeddingModality=>MODALITIES.has(item as EmbeddingModality));
 const sourceIds=body?.sourceIds===undefined ? undefined : list(body.sourceIds).filter(id=>id.length>0&&id.length<=300).slice(0,800);
 const subtypes=list(body?.subtypes).filter(value=>/^[a-z0-9_-]{1,60}$/.test(value)).slice(0,8);
 const mode=['auto','keyword','meaning'].includes(body?.mode)?body.mode:'auto';
 const policyProfile=PROFILES.has(body?.policyProfile)?body.policyProfile:undefined;
 const modelUse=body?.modelUse==='cloud'||body?.modelUse==='local'?body.modelUse as WorldMemoryModelUse:undefined;
 const similarTo=typeof body?.similarTo==='string'&&body.similarTo.length<=300?body.similarTo:undefined;
 const query=searchQuery(typeof body?.query==='string'?body.query:'');
 if(!query.trim()&&!similarTo)throw Object.assign(Error('Enter a search or choose a record to find similar records.'),{statusCode:400});
 return {
  query,similarTo,mode,policyProfile,limit:Number(body?.limit)||undefined,...(modelUse?{modelUse}:{}),
  ...(kinds.length?{kinds}:{}),...(subtypes.length?{subtypes}:{}),...(modalities.length?{modalities}:{}),...(sourceIds!==undefined?{sourceIds}:{}),
  ...(body?.provenance?{provenance:normalizeMemoryProvenance(body.provenance)}:{}),
 };
}

let serverDeps:UnifiedMemorySearchDeps|null=null;
/** Exact selected references for cloud context, with current redirects and the
 * same catalog policy as search. No text query can accidentally omit a parent. */
export async function readModelEligibleMemoryObjects(ids:string[],signal:AbortSignal,scope:Pick<UnifiedMemorySearchInput,'provenance'|'sourceIds'|'objectIds'>={}):Promise<WorldMemoryObject[]|null>{
 if(!serverDeps)return null;
 if(ids.length>200)throw Error('A build can reuse at most200 distinct source records. Narrow the construct before refining.');
 const redirected=serverDeps.resolveRedirects(ids),objectIds=[...new Set(ids.flatMap(id=>redirected.has(id)?[redirected.get(id)!]:[]))];
 if(!objectIds.length)return [];
 const allowed=scope.objectIds===undefined?undefined:new Set(serverDeps.resolveRedirects(scope.objectIds).values());
 const scopedIds=objectIds.filter(id=>!allowed||allowed.has(id));
 if(!scopedIds.length)return [];
 const page=await serverDeps.catalog({provenance:scope.provenance,sourceIds:scope.sourceIds,objectIds:scopedIds,limit:200,compactMetadata:true,policyProfile:'investigative',modelUse:'cloud'},signal);
 return page.objects;
}
/** Same canonical search for server-side callers (agent tools); null until mounted. */
export function serverUnifiedMemorySearch(input:UnifiedMemorySearchInput,signal?:AbortSignal):Promise<UnifiedMemorySearchResult|null>{
 return serverDeps?unifiedMemorySearch(serverDeps,input,signal):Promise.resolve(null);
}

export function registerUnifiedMemorySearchRoute(app:Express,read:RequestHandler,deps:UnifiedMemorySearchDeps){
 serverDeps=deps;
 app.post('/api/world-memory/search',read,express.json({limit:'64kb'}),async(req,res)=>{
  const owner=new AbortController();
  res.once('close',()=>{if(!res.writableEnded)owner.abort(Error('Request closed.'));});
  res.setHeader('Cache-Control','no-store');
  try{res.json(await unifiedMemorySearch(deps,parseUnifiedMemorySearchInput(req.body),owner.signal));}
  catch(error:any){if(!res.headersSent)res.status(Number(error?.statusCode)||500).json({error:error instanceof Error?error.message:'Memory search failed.'});}
 });
}
