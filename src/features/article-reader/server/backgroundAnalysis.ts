import {sourcePolicyExpiry} from '../../../platform/memory/adapter/sourcePolicy';
import type {WorldMemoryPolicyEnvelope} from '../../../types/worldMemory';
import {extractReaderBatch,readerBatchModelAvailable,BATCH_ARTICLE_CHARACTERS,BATCH_EXTRACTION_POLICY} from './batchExtraction';
import { statfs } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import type { ResearchService } from '../../ask-ai/server/research/researchService';
import type { IntelRuntimeStore } from '../../../platform/memory/server/intelRuntimeStore';
import type { BackgroundReaderSettings, BackgroundReaderStatus } from '../../../shared/backgroundReader';
import { memoryReadsFor } from '../../../platform/memory/server/sharedMemoryReads';
import { normalizeCanonicalNewsUrl } from '../../global-feed/runtime/canonical-news/canonicalNewsIdentity';
import { isPublisherChromeText } from '../contracts/readerTextQuality';
import type { ReaderAnalysisSource } from './analysisSources';
import { ReaderAnalysisStore, READER_ANALYSIS_POLICY, readerAnalysisKey, readerAnalysisHash, readerSummarySource, backgroundReaderSettingsSchema, type AnalysisCacheEntry } from './analysisStore';
import { summarizeReader, readerSummaryInput, readerSummaryOutput, type ReaderSummaryInput, type ReaderSummary } from './readerSummary';
import { godsEyeDataDirectory } from '../../../server/dataDirectory';
import { automaticallyProjectUnifiedNewsArticles } from '../../global-feed/server/canonical/canonicalNewsBridge';
import type { UnifiedNewsArticle } from '../../global-feed/server/ingestion/unifiedNewsService';
import {revalidateReaderKnowledge} from './revalidateReaderKnowledge';
import {currentReaderOwner,readerOwnerCheck,ReaderOwnerChanged,sameOwnerUrl,liveReaderObject} from './readerOwner';
import {readLegacyReaderAnalysis} from './legacyRetainedAnalysis';

/** The opened article as a canonical News observation (publisher text stays the Reader's). */
function readerUnifiedArticle(input: ReaderSummaryInput, url: string): UnifiedNewsArticle {
  let host = '';
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { host = ''; }
  return { id: 'reader:' + readerAnalysisHash([url]), title: input.title, link: url, url, pubDate: input.publishedAt || '',
    source: input.publisher || host, sourceId: host || 'reader', contentSnippet: input.content.slice(0, 1200), image: '', category: 'reader', tags: [], provider: 'custom' };
}

type Dependencies = { service: ResearchService; memory: IntelRuntimeStore; cache: ReaderAnalysisStore;
  publisherText(source: ReaderAnalysisSource, signal: AbortSignal): Promise<string>;
  resourceAvailable?(): Promise<boolean>; intervalMs?: number;
  /** Candidate discovery; by default the read-only long-scan worker, never the server thread. */
  discover?(settings: BackgroundReaderSettings): Promise<Array<Pick<ReaderAnalysisSource, 'projectionId' | 'revisionId' | 'title' | 'publisher'>>> };
const usable = (text: string) => text.trim().split(/\s+/).length >= 100 && !isPublisherChromeText(text);
const cancelled = () => Object.assign(Error('Reader analysis stopped.'), { code: 'cancelled' });

/** One server-owned queue, no renderer work and no per-card model jobs. */
/** The Feed's selection bound (newsHandoff). */
export const READER_SELECTION_LIMIT=60;

export class BackgroundReaderAnalysis {
  private timer?: ReturnType<typeof setTimeout>;
  private active?: { controller: AbortController; promise: Promise<unknown>; background: boolean; key: string };
  private ticking = false;
  private disposed = false;
  private pendingInputs: ReaderSummaryInput[] = [];
  private preparing: () => boolean = () => false;
  private phase: BackgroundReaderStatus['state'] = 'idle';
  private note = '';
  private blockedUntil = 0;
  private nextScan = 0;
  /** The newest delivery of News into Memory at the last scan: the same one means the same candidates. */
  private scannedNews?: string;
  private discovered=0;
  private selectedPublishers:string[]=[];
  /** Jobs the operator explicitly started. In memory only: after a restart nothing spends
   * again without a new click. */
  private explicit=new Set<string>();
  constructor(private readonly deps: Dependencies) {}
  setPreparationBusy(read: () => boolean) { this.preparing = read; }
  start() { this.schedule(); }
  private selectionSources(revisionIds:string[]){
    const settings=this.deps.cache.settings();
    return [...new Set(revisionIds)].slice(0,READER_SELECTION_LIMIT).map(revisionId=>{
      const source=this.deps.memory.readerAnalysisSources({revisionId})[0];
      if(!source)return {revisionId};
      const existing=this.articleAnalysis(source);
      return {revisionId,source,id:readerAnalysisHashForJob(source,settings.model,settings.effort),analysed:Boolean(existing&&this.eligible(existing))};
    });
  }
  /** Free: no publisher read, no model call. What an explicit enrichment would spend. */
  selectionPreview(revisionIds:string[]){
    const settings=this.deps.cache.settings(),today=this.deps.cache.usage(),rows=this.selectionSources(revisionIds);
    const toAnalyse=rows.filter(row=>row.source&&!row.analysed).length,batchSize=settings.batchSize||8;
    const batchesLeft=Math.max(0,settings.dailyCalls-today.calls),articlesLeft=Math.max(0,(settings.dailyArticles||400)-(today.articles||0));
    return {total:rows.length,alreadyAnalysed:rows.filter(row=>row.analysed).length,toAnalyse,unavailable:rows.filter(row=>!row.source).length,batches:Math.ceil(toAnalyse/batchSize),
      model:settings.model,effort:settings.effort,batchesLeftToday:batchesLeft,articlesLeftToday:articlesLeft,withinDailyBudget:Math.ceil(toAnalyse/batchSize)<=batchesLeft&&toAnalyse<=articlesLeft};
  }
  /** The explicit send: the trigger for spend, under the same budgets and usage guard as
   * background work. It runs even when automatic background analysis is off. */
  selectionStart(revisionIds:string[]){
    for(const row of this.selectionSources(revisionIds)){
      if(!row.source||row.analysed||!row.id)continue;
      this.deps.cache.enqueue(row.id,row.revisionId,row.source.title);
      this.deps.cache.finish(row.id,'queued');
      this.explicit.add(row.id);
    }
    this.blockedUntil=0;this.schedule();
    return this.selectionProgress(revisionIds);
  }
  selectionProgress(revisionIds:string[]){
    const rows=this.selectionSources(revisionIds),ids=rows.flatMap(row=>row.id?[row.id]:[]);
    const states=new Map(this.deps.cache.jobsByIds(ids).map(job=>[job.id,job.state]));
    const counts={total:rows.length,done:0,queued:0,running:0,failed:0,unavailable:rows.filter(row=>!row.source).length};
    for(const row of rows){
      if(!row.id)continue;
      const state=states.get(row.id);
      if(row.analysed||state==='completed'||state==='cached')counts.done+=1;
      else if(state==='queued')counts.queued+=1;
      else if(state==='running')counts.running+=1;
      else if(state==='unavailable'||state==='excluded')counts.unavailable+=1;
      else counts.failed+=1;
    }
    return {...counts,active:counts.queued+counts.running>0,note:this.note,state:this.phase};
  }
  /** Stops queued articles and any batch in flight. Saved results stay. */
  async selectionCancel(revisionIds:string[]){
    const rows=this.selectionSources(revisionIds),ids=new Set(rows.flatMap(row=>row.id?[row.id]:[]));
    for(const job of this.deps.cache.jobsByIds([...ids]))if(job.state==='queued')this.deps.cache.finish(job.id,'excluded','Stopped by the operator.');
    for(const id of ids)this.explicit.delete(id);
    if(this.active?.background&&!this.explicit.size&&!this.deps.cache.settings().enabled)await this.yieldToForeground();
    return this.selectionProgress(revisionIds);
  }
  private explicitJobs(limit:number){
    const jobs=this.deps.cache.jobsByIds([...this.explicit]);
    const live=new Set(jobs.filter(job=>job.state==='queued'||job.state==='running').map(job=>job.id));
    for(const id of this.explicit)if(!live.has(id))this.explicit.delete(id);
    return jobs.filter(job=>job.state==='queued').slice(0,limit);
  }
  private schedule() {
    if (this.disposed || this.timer) return;
    this.timer = setTimeout(() => { this.timer = undefined; void this.tick().catch(error => { this.phase = 'blocked'; this.note = error instanceof Error ? error.message : 'Background analysis is unavailable.'; }).finally(() => this.schedule()); }, this.deps.intervalMs || 60000);
    this.timer.unref?.();
  }
  status(): BackgroundReaderStatus {
    const settings = this.deps.cache.settings();
    return { settings, state: !settings.enabled&&!this.explicit.size ? 'paused' : this.active?.background ? 'running' : this.phase, note: this.note,coverage:{discovered:this.discovered,windowLimit:2000,selectedPublishers:this.selectedPublishers}, ...this.deps.cache.snapshot() };
  }
  async configure(raw: unknown) {
    const validated=backgroundReaderSettingsSchema.parse(raw);
    // Pause first, including when model/budget changes, so no stale selection is
    // dispatched after the operator sees the new settings.
    await this.yieldToForeground();
    const old=this.deps.cache.settings();
    const settings = this.deps.cache.configure(validated);
    if(JSON.stringify({...old,enabled:false})!==JSON.stringify({...settings,enabled:false})){this.deps.cache.excludeQueued();this.nextScan=0;this.scannedNews=undefined;}
    this.blockedUntil = 0; this.note = ''; this.phase = 'idle'; this.schedule();
    return { ...this.status(), settings };
  }
  async retry() {
    await this.yieldToForeground();
    if(this.deps.service.isBusy || this.preparing())throw Error('Wait for interactive research before retrying.');
    for(const {key,entry} of this.deps.cache.pendingProjection()){
      const source=entry.projectionId && this.deps.memory.readerAnalysisSources({projectionId:entry.projectionId})[0];
      if(!source || !this.eligible(entry))continue;
      this.deps.memory.retainReaderAnalysis(source,entry.input,entry.result);
      entry.result.entityProjection=this.deps.memory.projectReaderEntities(source,entry.input,entry.result);
      delete entry.result.entityProjectionError;
      this.deps.memory.retainReaderAnalysis(source,entry.input,entry.result);
      this.deps.cache.put(key,entry);
      this.deps.cache.finish(readerAnalysisHashForJob(source,entry.input.model,entry.input.effort),'completed');
      await new Promise<void>(resolve=>setImmediate(resolve));
    }
    this.deps.cache.retry(); this.blockedUntil = 0; this.note = ''; this.phase = 'idle';
  }
  async yieldToForeground() {
    if (this.active?.background) { const task = this.active; task.controller.abort(cancelled()); await task.promise.catch(() => {}); }
  }
  private ownerFor(input:ReaderSummaryInput) {
    if(!input.readerOwner){if(this.deps.memory.resolveCanonicalFeedReferences([{id:'',url:input.url}])[0]?.status==='withdrawn')throw new ReaderOwnerChanged();return undefined;}
    if(!sameOwnerUrl(input.url,input.readerOwner.url))throw new ReaderOwnerChanged();
    return currentReaderOwner(this.deps.memory,input.readerOwner,'model');
  }
  private sourceFor(input: ReaderSummaryInput) {
    if(input.readerOwner)return this.ownerFor(input)?.analysisSource;
    const url = normalizeCanonicalNewsUrl(input.url);
    return url ? this.deps.memory.readerAnalysisSources({ url })[0] : undefined;
  }
  private eligible(entry: AnalysisCacheEntry) {
    if(entry.input.readerOwner){
      try{this.ownerFor(entry.input);}catch{return false;}
    }
    const analysisId = entry.result.memoryRetention?.objectId;
    const object = analysisId ? this.deps.memory.getWorldMemoryObject(analysisId) : undefined;
    if (analysisId && (!object || object.reviewStatus === 'rejected' || object.quarantineStatus !== 'clear')) return false;
    const served = entry.servedFor || entry;
    return !served.projectionId || this.deps.memory.readerAnalysisSources({ projectionId: served.projectionId })[0]?.revisionId === served.revisionId;
  }
  /** Canonical retained output wins. The expendable queue/cache is only a
   * recovery source for old or pending paid output, never a competing authority. */
  private readAnalysis(query:{key?:string;revisionId?:string;objectId?:string;exactRevision?:boolean}):AnalysisCacheEntry|null {
    const canonical=this.deps.memory.readReaderAnalysis(query);
    if(canonical)return canonical;
    const cached=query.key?this.deps.cache.get(query.key):query.revisionId?this.deps.cache.byRevision(query.revisionId):null;
    if(!cached||!this.eligible(cached)||(query.key&&readerAnalysisKey(cached.input,cached.result.analysisDepth)!==query.key))return null;
    if(!cached.projectionId)return cached; // Text-only/noncanonical result: explicit Analyze can attach it.
    const source=this.deps.memory.readerAnalysisSources({projectionId:cached.projectionId})[0];
    if(!source||source.revisionId!==cached.revisionId)return null;
    const entry=structuredClone(cached);
    try{
      this.deps.memory.retainReaderAnalysis(source,entry.input,entry.result);
      return this.deps.memory.readReaderAnalysis(query);
    }catch{
      // Paid bytes remain in the local recovery queue. Do not label a failed
      // canonical write as retained, or start another model call to repair it.
      delete entry.result.memoryRetention;
      entry.result.entityProjectionError='Analysis retained locally; canonical Memory retention is pending. Retry incomplete work in Global Feed settings without another inference.';
      try{this.deps.cache.put(readerAnalysisKey(entry.input,entry.result.analysisDepth),entry);}catch{ /* Existing recovery bytes are preserved. */ }
      return entry;
    }
  }
  /** This revision's analysis, else one of the same article record that covers it (F-095). */
  private articleAnalysis(source: ReaderAnalysisSource) {
    return this.readAnalysis({revisionId:source.revisionId}) || this.readAnalysis({objectId:source.articleObjectId});
  }
  lookup(raw: unknown, reuseExistingSelection = false) {
    const input = readerSummarySource(readerSummaryInput.parse(raw));
    let owner:ReturnType<BackgroundReaderAnalysis['ownerFor']>;
    try{owner=this.ownerFor(input);}catch{return null;}
    const matches=(entry:AnalysisCacheEntry|null|undefined)=>{
      if(!entry||!this.eligible(entry))return false;
      if(!owner)return true;
      if(owner.analysisSource)return entry.revisionId===owner.analysisSource.revisionId&&entry.projectionId===owner.analysisSource.projectionId&&!entry.servedFor;
      return !entry.projectionId&&entry.input.readerOwner?.reference.articleId===owner.binding.reference.articleId&&entry.input.readerOwner.reference.revisionId===owner.binding.reference.revisionId;
    };
    let entry = this.readAnalysis({key:readerAnalysisKey(input)});
    if(!matches(entry))entry=null;
    // Existing versioned analyses have pre-binding keys. Reuse only the exact
    // revision and projection when the analyzed body and model key also match.
    if(!entry&&owner?.analysisSource){
      const {readerOwner:_,...legacyInput}=input;
      const previous=this.readAnalysis({key:readerAnalysisKey(legacyInput)});
      if(matches(previous))entry=previous;
    }
    if (!entry && reuseExistingSelection) {
      const source = this.sourceFor(input);
      const previous = source && (owner?this.readAnalysis({revisionId:source.revisionId}):this.articleAnalysis(source));
      // Opening may reuse an existing model's result with its attribution;
      // explicit Analyze still uses the requested model/effort cache key.
      if (previous && matches(previous) && (previous.input.content === input.content || (previous.result.analysisDepth==='extraction' && previous.input.content===input.content.slice(0,BATCH_ARTICLE_CHARACTERS)))) entry = previous;
    }
    return entry && matches(entry) ? { ...entry.result, cache: { hit: true, policy: READER_ANALYSIS_POLICY } } : null;
  }
  private matchesPending(input: ReaderSummaryInput) {
    return this.pendingInputs.some(pending =>
      (!input.readerOwner||pending.readerOwner?.reference.articleId===input.readerOwner.reference.articleId&&pending.readerOwner.reference.revisionId===input.readerOwner.reference.revisionId)&&
      normalizeCanonicalNewsUrl(pending.url) === normalizeCanonicalNewsUrl(input.url)
      && (pending.content === input.content || pending.content===input.content.slice(0,BATCH_ARTICLE_CHARACTERS)));
  }
  /** A reader owns its wait, never the shared model operation. Closing a reader
   * detaches it; the already-paid background call can still finish and cache. */
  async prepared(raw: unknown, signal: AbortSignal) {
    const input=readerSummarySource(readerSummaryInput.parse(raw));
    const check=input.readerOwner?readerOwnerCheck(this.deps.memory,input.readerOwner,'model'):undefined;
    this.ownerFor(input);
    const cached=this.lookup(input,true);if(cached){check?.();return cached;}
    const task=this.active;
    if(task && this.matchesPending(input))await waitForSharedAnalysis(task.promise,signal);
    signal.throwIfAborted();check?.();return this.lookup(input,true);
  }
  readRevision(revisionId: string, url: string,articleId?:string) {
    const owner=articleId?currentReaderOwner(this.deps.memory,{reference:{articleId,revisionId},url},'display'):undefined;
    const normalized = normalizeCanonicalNewsUrl(url);
    const source = normalized ? this.deps.memory.readerAnalysisSources({ revisionId, url: normalized })[0] : undefined;
    if (!source) return null;
    const entry = owner?this.readAnalysis({revisionId,exactRevision:true}):this.articleAnalysis(source);
    return entry && (!owner||entry.revisionId===revisionId&&!entry.servedFor&&entry.projectionId===source.projectionId) && this.eligible(entry) ? { ...entry.result, cache: { hit: true, policy: READER_ANALYSIS_POLICY } } : null;
  }
  readSavedAnalysis(ref:{id:string;sourceId:string;analysisVersion:string;url?:string}) {
    const memory=this.deps.memory;
    return memory.withWorldMemoryReadSnapshot(()=>{
      const object=memory.getWorldMemoryObject(ref.id),source=memory.getWorldMemorySourceById(ref.sourceId);
      if(!object||object.id!==ref.id||!source||source.id!==ref.sourceId||!liveReaderObject(object)||source.deletedAt||source.quarantineStatus!=='clear')return null;
      let entry:AnalysisCacheEntry|null;
      const articleId=source.metadata.canonicalArticleId,revisionId=source.metadata.canonicalRevisionId;
      if(typeof articleId==='string'&&typeof revisionId==='string'){
        const url=String(source.metadata.normalizedUrl||'');
        const owner=currentReaderOwner(memory,{reference:{articleId,revisionId},url,objectId:ref.id,sourceId:ref.sourceId},'display');
        if(!owner.source)return null;
        entry=memory.readReaderAnalysis({revisionId,sourceId:ref.sourceId,versionId:ref.analysisVersion,exactRevision:true});
        if(!entry||entry.revisionId!==revisionId||entry.servedFor||entry.result.memoryRetention?.objectId!==ref.id)return null;
      }else{
        // The existing legacy owner proves both the selected receipt and the
        // exact linked analysis, including hashes, parents and Reader grants.
        entry=readLegacyReaderAnalysis(memory,object,source);
      }
      if(!entry||entry.result.memoryRetention?.status!=='retained'||
         (entry.result.memoryRetention.analysisVersionId||entry.result.memoryRetention.objectId)!==ref.analysisVersion||
         ref.url&&!sameOwnerUrl(entry.input.url,ref.url))return null;
      const expiresAt=sourcePolicyExpiry(source.metadata.policyEnvelope as WorldMemoryPolicyEnvelope);
      return {id:ref.id,sourceId:ref.sourceId,analysisVersion:ref.analysisVersion,expiresAt,text:entry.input.content,analysis:entry.result,title:entry.input.title,publisher:entry.input.publisher,url:entry.input.url};
    });
  }
  /** memoryDelivery mirrors the owner's Global Feed "automatic delivery" setting: when on,
   * an article that is not yet canonical is admitted and projected so its analysis and
   * entities attach to the canonical article (F-048) instead of a text-only record. */
  async analyze(raw: unknown, signal: AbortSignal, refresh = false, memoryDelivery = false) {
    const input = readerSummarySource(readerSummaryInput.parse(raw));
    signal.throwIfAborted();
    this.ownerFor(input);
    // Unbound historical URLs never acquire a withdrawn record's processing access.
    const cached = refresh ? null : this.lookup(input); if (cached) return (!input.readerOwner&&memoryDelivery && this.attachCached(input)) || cached;
    const shared=this.active;
    if(shared && this.matchesPending(input)) {
      await waitForSharedAnalysis(shared.promise,signal);
      signal.throwIfAborted();
      const completed=refresh?null:this.lookup(input,true);if(completed)return completed;
    }
    await this.yieldToForeground();
    // Runs beside a report or a search (owner, 16 Dec 2026); one article analysis at a time, within the shared limit.
    if (this.active) throw Error('Another article analysis is running. Wait for it or stop it first.');
    const release = this.deps.service.reserveSlot();
    if (!release) throw Error('Three research runs are already working. Stop one or wait for one to finish.');
    try {
      const source = this.canonicalSource(input, memoryDelivery);
      const check=input.readerOwner?readerOwnerCheck(this.deps.memory,input.readerOwner,'model'):undefined;
      const entry = await this.run(input, signal, source, memoryDelivery,check);
      check?.();
      return { ...entry.result, cache: { hit: false, policy: READER_ANALYSIS_POLICY } };
    } finally { release(); }
  }
  /** Existing projected article, or (with delivery on) admit + project it through the
   * same server policy Global Feed's automatic delivery uses. No model call. */
  private canonicalSource(input: ReaderSummaryInput, memoryDelivery: boolean) {
    const existing = this.sourceFor(input);
    if (existing || !memoryDelivery) return existing;
    if(input.readerOwner){
      const {current}=this.ownerFor(input)!;
      if(!current.projectionId)return undefined;
      // Existing current candidate only; do not re-ingest publisher body by URL
      // and manufacture a different edition to enable analysis.
      const detail=this.deps.memory.getCanonicalNewsProjectionDetail(current.projectionId);
      if(!detail||detail.item.articleId!==input.readerOwner.reference.articleId||detail.item.revision.id!==input.readerOwner.reference.revisionId||
        detail.item.projection.reviewStatus==='rejected'||detail.item.projection.status==='skipped')throw new ReaderOwnerChanged();
      try{
        this.deps.memory.reviewCanonicalNewsProjection(current.projectionId,{decision:detail.item.projection.status==='failed'?'retry':'approve',operatorLabel:'Automatic Global Feed delivery',reason:'Automatic Memory Review bypass is enabled.',deliveryMode:'automatic_policy'});
        this.deps.memory.promoteCanonicalNewsProjection(current.projectionId,{operatorLabel:'Automatic Global Feed delivery',reason:'Promote the selected public News edition into Unified Memory.'});
      }catch{ /* A failed delivery remains explicit text-only, if the original edition is still permitted. */ }
      return this.ownerFor(input)?.analysisSource;
    }
    const url = normalizeCanonicalNewsUrl(input.url);
    if (!url) return undefined;
    try {
      automaticallyProjectUnifiedNewsArticles([readerUnifiedArticle(input, url)], { topic: 'WORLD', limit: 1, writer: this.deps.memory as never });
    } catch { return undefined; }
    return this.sourceFor(input);
  }
  /** A cached analysis saved before its article was canonical is attached on the next
   * explicit Analyze, without another model call. */
  /** Analyses produced by the Reader's other providers (no server model call here).
   * The server re-checks every quote against the supplied publisher text before any
   * entity can be projected, then attaches the result to the canonical article. */
  retainClientAnalysis(raw: unknown, analysis: unknown, memoryDelivery: boolean) {
    const input = readerSummarySource(readerSummaryInput.parse(raw));
    this.ownerFor(input);
    const parsed = readerSummaryOutput.safeParse(analysis);
    const knowledge = (analysis as { knowledge?: ReaderSummary['knowledge'] })?.knowledge;
    if (!parsed.success || !knowledge || !Array.isArray(knowledge.entities) || !Array.isArray(knowledge.evidence) || !Array.isArray(knowledge.events) || !Array.isArray(knowledge.connections))
      throw Object.assign(Error('The analysis is not a complete Reader analysis.'), { statusCode: 400 });
    const route='reader-client:'+input.model;
    const result:ReaderSummary = { ...parsed.data,
      knowledge:revalidateReaderKnowledge(knowledge,{kind:'article',title:input.title,content:input.content,url:input.url,publisher:input.publisher,publishedAt:input.publishedAt,modelRoute:route}),
      execution:{route,effort:input.effort,createdAt:new Date().toISOString(),inputCharacters:input.content.length,outputCharacters:JSON.stringify(parsed.data).length,elapsedMs:0},
    };
    const source = this.canonicalSource(input, memoryDelivery);
    if (!source) {
      // Not a canonical article: kept as one text record by the research owner and cached for this selection, as the
      // Codex path does (run()), with the publisher text as its evidence. Until 18 Dec 2026 nothing was kept here and
      // the Reader wrote its own parallel 'wm_reader_' source instead.
      result.entityProjectionError = memoryDelivery
        ? 'This page could not be admitted as a canonical article, so its analysis was saved to Memory as text only (no linked people, places or events).'
        : 'Automatic Memory delivery is paused in Global Feed, so this analysis was saved as text only. Turn delivery on and analyze again to link its people, places and events.';
      result.memoryRetention = this.retainTextOnly(input, result, route);
      // Cached for this selection so the Reader finds it again when Memory changes (it rechecks a kept analysis). Kept
      // without the note so the entry is not "projection pending": it can be evicted (128 entries / 20 MB) and never
      // blocks later analysis. The record in Memory is the durable copy; a cache failure does not undo it.
      const { entityProjectionError: _note, ...cached } = result;
      try { this.deps.cache.put(readerAnalysisKey(input), { input, result: cached }); } catch { /* lookup only */ }
      return { status: memoryDelivery ? 'not-canonical' as const : 'delivery-paused' as const, memoryRetention: result.memoryRetention };
    }
    result.memoryRetention = this.deps.memory.retainReaderAnalysis(source, input, result);
    result.entityProjection = this.deps.memory.projectReaderEntities(source, input, result);
    this.deps.memory.retainReaderAnalysis(source, input, result);
    this.deps.cache.put(readerAnalysisKey(input), { input, result, projectionId: source.projectionId, revisionId: source.revisionId });
    return { status: 'retained' as const, memoryRetention: result.memoryRetention, entityProjection: result.entityProjection };
  }
  /** An analysis of a page that is not a canonical article, kept as one unreviewed research answer (no linked entities). */
  private retainTextOnly(input: ReaderSummaryInput, result: ReaderSummary, engine: string) {
    return this.deps.service.retainCompletedResearch({ surface: 'article-reader', engine, model: input.model, effort: input.effort,
      question: 'Article analysis · ' + input.title, answer: JSON.stringify(result),
      evidence: [{ citation: { id: 'article', provider: 'news', remoteId: input.readerOwner?.reference.articleId||input.url, title: input.title, url: input.url, author: input.publisher, date: input.publishedAt,...(input.readerOwner?{newsReference:input.readerOwner.reference}:{}) }, excerpt: input.content, coverage: 'reader_supplied_publisher_text' }],
    });
  }
  private attachCached(input: ReaderSummaryInput) {
    const key = readerAnalysisKey(input);
    const entry = this.readAnalysis({ key });
    if (!entry || entry.projectionId) return null;
    const source = this.canonicalSource(entry.input, true);
    if (!source) return null;
    const result = entry.result;
    try {
      result.memoryRetention = this.deps.memory.retainReaderAnalysis(source, entry.input, result);
      result.entityProjection = this.deps.memory.projectReaderEntities(source, entry.input, result);
      delete result.entityProjectionError;
      this.deps.memory.retainReaderAnalysis(source, entry.input, result);
    } catch { return null; }
    this.deps.cache.put(key, { ...entry, result, projectionId: source.projectionId, revisionId: source.revisionId });
    return { ...result, cache: { hit: true, policy: READER_ANALYSIS_POLICY } };
  }
  private run(input: ReaderSummaryInput, caller: AbortSignal, source?: ReaderAnalysisSource, memoryDelivery = false,check?:()=>unknown) {
    const controller = new AbortController(), key = readerAnalysisKey(input);
    const abort = () => controller.abort(caller.reason); caller.addEventListener('abort', abort, { once: true }); if (caller.aborted) abort();
    const promise = (async (): Promise<AnalysisCacheEntry> => {
      const status = await this.deps.service.status(controller.signal, 'codex');
      const engine = status.engines.find(item => item.id === 'codex');
      if (!engine) throw Error('Connect Codex before analyzing articles.');
      if (source && this.deps.memory.readerAnalysisSources({ projectionId: source.projectionId })[0]?.revisionId !== source.revisionId) throw Error('The source was removed or revised.');
      this.deps.cache.assertPendingCapacity();
      check?.();
      const result: ReaderSummary = await summarizeReader(input, this.deps.service.engine('codex'), engine, controller.signal, { background:false });
      controller.signal.throwIfAborted();
      check?.();
      const entry = { input, result, ...(source ? { projectionId: source.projectionId, revisionId: source.revisionId } : {}) };
      if(source){
        result.entityProjectionError='Canonical retention/projection pending.';
        this.deps.cache.put(key,entry);
        try{
          result.memoryRetention=this.deps.memory.retainReaderAnalysis(source,input,result);
          result.entityProjection=this.deps.memory.projectReaderEntities(source,input,result);
          delete result.entityProjectionError;
          this.deps.memory.retainReaderAnalysis(source,input,result);
        }catch{result.entityProjectionError='Analysis retained locally; Memory projection is pending. Retry without another inference from background analysis settings.';}
      }else{
        // Honest status: the analysis is kept as one text record, not linked entities.
        result.entityProjectionError = memoryDelivery
          ? 'This page could not be admitted as a canonical article, so its analysis was saved to Memory as text only (no linked people, places or events).'
          : 'Automatic Memory delivery is paused in Global Feed, so this analysis was saved as text only. Turn delivery on and analyze again to link its people, places and events.';
        result.memoryRetention = this.retainTextOnly(input, result, 'codex');
      }
      this.deps.cache.put(key, entry);
      return entry;
    })().finally(() => { caller.removeEventListener('abort', abort); if (this.active?.controller === controller) { this.active = undefined; this.pendingInputs=[]; } });
    this.active = { controller, promise, background:false, key };
    this.pendingInputs = [input];
    return promise;
  }
  async tick() {
    if(this.ticking||this.disposed)return;
    this.ticking=true;
    try{
      const settings=this.deps.cache.settings();
      const explicitLimit=Math.min(32,(settings.batchSize||8)*4),explicitWaiting=this.explicitJobs(explicitLimit);
      if(!settings.enabled&&!explicitWaiting.length)return;
      if(this.active||this.deps.service.isBusy||this.preparing()){this.phase='waiting';this.note='Waiting for interactive research.';return;}
      if(Date.now()<this.blockedUntil)return;
      const today=this.deps.cache.usage();
      if(today.calls>=settings.dailyCalls || (today.articles||0)>=(settings.dailyArticles||400)){this.phase='budget';this.note='Daily batch/article budget reached; resets at midnight UTC.';return;}
      const window=this.deps.cache.allowanceWindow();
      if(window&&(window.calls>=(settings.windowCalls||50)||window.lastUsed-window.baseline>=2)){this.phase='budget';this.note='Five-hour batch/usage guard reached. Cached results remain available.';return;}
      const started=performance.now();await new Promise<void>(resolve=>setTimeout(resolve,25));
      const resources=this.deps.resourceAvailable?await this.deps.resourceAvailable():await statfs(godsEyeDataDirectory()).then(s=>s.bavail*s.bsize>768*1024*1024);
      if(!resources||performance.now()-started>100){this.phase='waiting';this.note='Waiting for disk and interaction headroom.';return;}
      if(this.disposed||this.active||this.deps.service.isBusy||this.preparing()||(!this.deps.cache.settings().enabled&&!explicitWaiting.length))return;
      // A scan reads a week of News and its policies. It runs when it can add work: at the start, and then only when less
      // than one batch waits and News joined Memory since the last scan (22 Dec 2026; it ran every five minutes).
      const news=settings.enabled&&Date.now()>=this.nextScan?this.deps.memory.newestNewsDelivery('projected'):undefined;
      if(news!==undefined&&(this.scannedNews===undefined||news!==this.scannedNews&&this.deps.cache.queued(explicitLimit).length<(settings.batchSize||8))){
        // Set first: a scan that fails waits for the next window instead of repeating each tick.
        this.nextScan=Date.now()+300000;this.scannedNews=news;
        const candidates=await this.discover(settings);
        if(this.disposed)return;
        this.discovered=candidates.length;this.selectedPublishers=[...new Set(candidates.map(item=>item.publisher))].slice(0,40);
        for(const source of candidates)this.deps.cache.enqueue(readerAnalysisHashForJob(source,settings.model,settings.effort),source.revisionId,source.title);
        // The scan ran on the reader thread; interactive work may have started meanwhile.
        if(this.active||this.deps.service.isBusy||this.preparing()||(!this.deps.cache.settings().enabled&&!explicitWaiting.length))return;
      }
      // Explicit sends go first. With background analysis off, only they run.
      const jobs=settings.enabled?[...explicitWaiting,...this.deps.cache.queued(explicitLimit).filter(job=>!this.explicit.has(job.id))].slice(0,explicitLimit):explicitWaiting;
      if(!jobs.length){this.phase='idle';this.note='The current discovery window is covered. Broaden age/scope for more articles.';return;}
      const controller=new AbortController(),pending:Array<{job:typeof jobs[number];source:ReaderAnalysisSource;input:ReaderSummaryInput}>=[];
      const deadline=setTimeout(()=>controller.abort(Error('Background batch deadline exceeded.')),300000);
      const work=(async()=>{
        const collecting=Date.now();
        for(const job of jobs){
          controller.signal.throwIfAborted();
          if(pending.length>=Math.min(settings.batchSize||8,(settings.dailyArticles||400)-(today.articles||0)))break;
          // Leave most of the 5-minute batch deadline for the model: stop gathering text after 2 minutes and send what is ready.
          if(pending.length&&Date.now()-collecting>120000)break;
          const source=this.deps.memory.readerAnalysisSources({revisionId:job.revisionId})[0];
          if(!source||job.id!==readerAnalysisHashForJob(source,settings.model,settings.effort)){this.deps.cache.finish(job.id,'excluded','Source or extraction selection changed.');continue;}
          const existing=this.articleAnalysis(source);
          if(existing&&this.eligible(existing)){this.deps.cache.finish(job.id,existing.result.entityProjectionError?'projection-pending':'cached',existing.result.entityProjectionError);continue;}
          const articleId=this.deps.memory.getWorldMemorySourceById(source.sourceId)?.metadata.canonicalArticleId;
          const savedSource=typeof articleId==='string'?this.deps.memory.readReaderSourceSnapshot({articleId,revisionId:source.revisionId}):null;
          // One slow or failing publisher must not fail the batch: that article is skipped (no model call) and the rest
          // continue. Before 16 Nov a single 45 s publisher timeout interrupted every prepared article and blocked all
          // background analysis for 30 minutes (observed on the operator profile).
          let content:string|undefined;
          try{content=savedSource?.payload.text||await this.deps.publisherText(source,controller.signal);}
          catch(error){controller.signal.throwIfAborted();this.deps.cache.finish(job.id,'unavailable',`Publisher text could not be read (${error instanceof Error?error.message:'unknown error'}); no model call.`);continue;}
          controller.signal.throwIfAborted();
          if(!usable(content)){this.deps.cache.finish(job.id,'unavailable','Publisher body blocked or too short; no model call.');continue;}
          const input=readerSummarySource({model:settings.model,effort:settings.effort,title:source.title,url:source.url,publisher:source.publisher,publishedAt:source.publishedAt,content:content.replace(/\s+/g,' ').trim().slice(0,BATCH_ARTICLE_CHARACTERS)});
          pending.push({job,source,input});
        }
        if(!pending.length)return;
        if(this.deps.service.isBusy||this.preparing()||(!this.deps.cache.settings().enabled&&!pending.some(item=>this.explicit.has(item.job.id))))throw cancelled();
        this.deps.cache.assertPendingCapacity(pending.length);
        const snapshot=await this.deps.service.status(controller.signal,'codex');
        const engine=snapshot.engines.find(item=>item.id==='codex');
        if(!engine||!readerBatchModelAvailable(engine,settings)){
          this.phase='blocked';
          this.note='The selected Codex model or reasoning level is unavailable. Articles stay queued.';
          this.blockedUntil=Date.now()+60_000;
          return;
        }
        for(const item of pending)if(this.deps.memory.readerAnalysisSources({projectionId:item.source.projectionId})[0]?.revisionId!==item.source.revisionId)throw Error('A source changed before batch dispatch.');
        if(!this.deps.cache.reserve(settings.dailyCalls,pending.reduce((n,item)=>n+item.input.content.length,0),pending.length,settings.dailyArticles||400)){this.phase='budget';return;}
        for(const item of pending)this.deps.cache.finish(item.job.id,'running');
        this.pendingInputs=pending.map(item=>item.input);this.phase='running';this.note='Extracting '+pending.length+' independent articles in one batch.';
        let reserved=false;
        const batch=await extractReaderBatch(this.pendingInputs,this.deps.service.engine('codex'),engine,controller.signal,snapshot=>{const allowed=this.deps.cache.allowance(snapshot,!reserved);reserved=true;return allowed;});
        this.deps.cache.recordBatch(batch.execution.outputCharacters,batch.execution.elapsedMs,batch.execution.usage);
        for(const [index,item]of pending.entries()){
          const result=batch.results[index];
          if(!result){this.deps.cache.finish(item.job.id,'failed',`The reply for this article was not usable (${batch.rejections?.[index]||'no reason given'}). Other results were retained; explicit retry only.`);continue;}
          const entry={input:item.input,result,projectionId:item.source.projectionId,revisionId:item.source.revisionId};
          // Save paid output before projection. A retention/projection retry is
          // local work, not another inference. Reads still recheck admission.
          result.entityProjectionError='Canonical retention/projection pending.';
          this.deps.cache.put(readerAnalysisKey(item.input,'extraction'),entry);
          try{
            // Revalidate and retain independently: one withdrawn source must not
            // discard valid paid output for the other articles in the batch.
            this.deps.memory.retainReaderAnalysis(item.source,item.input,result);
            try{result.entityProjection=this.deps.memory.projectReaderEntities(item.source,item.input,result);delete result.entityProjectionError;}
            catch{result.entityProjectionError='Extraction retained; canonical projection is pending. Retry without another inference.';}
            this.deps.memory.retainReaderAnalysis(item.source,item.input,result);
            this.deps.cache.put(readerAnalysisKey(item.input,'extraction'),{input:item.input,result,projectionId:item.source.projectionId,revisionId:item.source.revisionId});
            this.deps.cache.finish(item.job.id,result.entityProjectionError?'projection-pending':'completed',result.entityProjectionError);
          }catch(error){this.deps.cache.finish(item.job.id,'projection-pending',error instanceof Error?error.message:'Result retention failed; local retry only.');}
          await new Promise<void>(resolve=>setImmediate(resolve));
        }
        this.phase='idle';this.note='Batch retained; article results share the canonical Memory stream.';
      })().catch(error=>{
        const message=error instanceof Error?error.message:'Background batch failed.';
        for(const item of pending)this.deps.cache.finish(item.job.id,/cancel|abort|stopped/i.test(message)?'interrupted':'failed',message);
        this.phase='blocked';this.note=message;this.blockedUntil=Date.now()+1800000;
        throw error;
      }).finally(()=>{clearTimeout(deadline);if(this.active?.controller===controller)this.active=undefined;this.pendingInputs=[];});
      this.active={controller,promise:work,background:true,key:'batch'};
      await work.catch(()=>{});
    }finally{this.ticking=false;}
  }
  private discover(settings: BackgroundReaderSettings) {
    if (this.deps.discover) return this.deps.discover(settings);
    return memoryReadsFor(this.deps.memory).readerCandidates(settings);
  }
  async dispose() {
    if(this.disposed)return;
    this.disposed = true; clearTimeout(this.timer);
    const task = this.active; task?.controller.abort(cancelled()); await task?.promise.catch(() => {});
    this.deps.cache.close();
  }
}
function waitForSharedAnalysis(task: Promise<unknown>, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve,reject)=>{
    const abort=()=>{signal.removeEventListener('abort',abort);reject(signal.reason||cancelled());};
    signal.addEventListener('abort',abort,{once:true});
    task.then(()=>{signal.removeEventListener('abort',abort);resolve();},error=>{signal.removeEventListener('abort',abort);reject(error);});
    if(signal.aborted)abort();
  });
}
function readerAnalysisHashForJob(source: Pick<ReaderAnalysisSource,'revisionId'>, model: string, effort: string) { return readerAnalysisHash([BATCH_EXTRACTION_POLICY, source.revisionId, model, effort]); }
