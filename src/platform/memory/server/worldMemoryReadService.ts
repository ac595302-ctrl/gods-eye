import type {DeskWitnessJob} from './deskOwnerWitness';
import {stockTraceRequest,type StockTraceRequest,type StockTraceResult} from '../../../shared/deskTrace';
import {resolveSportsGraphSelection} from './sportsGraphRead';
import {sportsGraphSelectionSchema,type SportsGraphSelection,type SportsGraphDisplay} from '../../../shared/sportsGraphSelection';
import {resolveGraphTransferRead,graphTarget,type GraphTransferRead,type GraphTransferResult} from './graphTransferRead';
import {resolveGraphHandoff} from './graphHandoff';
import {graphHandoffRequestSchema,type GraphHandoffRequest} from '../../../shared/graphHandoff';
import { reviewEvidenceSnapshot, type ReviewEvidenceQuery, type ReviewEvidenceSnapshot } from './reviewEvidenceSnapshot';
import { readLibraryReview, type LibraryReviewQuery } from './identity/readLibraryReview';
import { rememberRead, warmReads } from './readWarmup';
import { readRelatedRecords, type RelatedRecordHit, type RelatedRecordsQuery } from './relatedRecords';
import type { BackgroundReaderSettings } from '../../../shared/backgroundReader';
import { readMarketIssuer } from '../../../features/stock-desk/server/market/issuerRoute';
import { readIssuerNews, type IssuerNewsItem } from '../../../features/stock-desk/server/market/issuerNews';
import { readIssuerTimeline, type IssuerTimelineQuery, type TimelineMarker } from '../../../features/stock-desk/server/market/issuerTimeline';
import { readIssuerRelationships, type IssuerRelationships } from '../../../features/stock-desk/server/market/issuerRelationships';
export type IssuerNewsQuery = { symbol: string; name?: string; includeSubsidiaries?: boolean };
import type {MemoryRecordQuery,MemoryRecord} from './recordDetail';
import {availableFeedEditions,readLiveCanonicalFeedReferences,searchCanonicalFeedReferences,type FeedReferenceSearch,type FeedReferenceInput,type CanonicalFeedReference} from './canonicalFeedReferences';
import {logWorldMemoryReadTiming} from './worldMemoryReadTimings';
import type {FeedIndexRead,FeedIndexRow} from './feedIndexReads';
import type {ReviewBoardInput} from './attention/reviewBoard';
import { attentionReadStillGood, type AttentionRuleItems } from './attention/memoryAttention';
import type {ReviewBoard} from '../../../shared/reviewDecisions';
import { readFlowPreview, type FlowPreviewNames, type FlowPreviewRead, type FlowPreviewRows } from '../../../features/automation/server/flowPreviewRead';
import type {EmbeddingSpaceContract} from './embedding/embeddingSpace';
import type {EmbeddingHit,EmbeddingSearchOptions,EmbeddingIndexStore} from './embedding/embeddingIndexStore';
import type { Worker } from 'node:worker_threads';
import { startDatabaseWorker, stopDatabaseWorker } from '../../process/server/databaseWorker';
import { lastForegroundActivityAt } from '../../../server/foregroundPriority';
import path from 'node:path';
import type { IntelRuntimeStore } from './intelRuntimeStore';
import type { RecordCheckMarks } from './attention/recordChecks';
import type { InvestigationEntityEvidence } from '../../../shared/investigationLens';
import type { WorldMemoryCatalogResult, WorldMemoryGraphPageV2, WorldMemoryGraphQueryV2, WorldMemoryObject, WorldMemoryStatus } from '../../../types/worldMemory';
import { readGrowth, type GrowthState, type GrowthStep, type RecentGrowth } from './attention/recentGrowth';
import { windowVisible } from '../../../server/power/backgroundEnergy';
import { createOperatorPresence, followShellPresence } from '../../../server/power/operatorPresence';
import { yieldToForeground } from '../../../server/foregroundPriority';
import { createWorldMemoryGraphV2Page, createWorldMemoryGraphEdgePage, type WorldMemoryGraphEdgeQuery } from './worldMemoryGraphV2';
import { auditWorldViewMemory, queryWorldViewSources, worldViewSourceConnections, type WorldViewSourceQuery } from '../../../features/world-map/server/memory';

export type WorldMemoryCatalogQuery = NonNullable<Parameters<IntelRuntimeStore['listWorldMemoryObjects']>[0]>;
export type WorldMemoryIdsQuery = { objectIds: string[] };
/** One nearest-vectors search of the meaning index (embedding/embeddingIndexStore.ts). */
export type NearestVectorsQuery = { contract: EmbeddingSpaceContract; vector: Float32Array; options: EmbeddingSearchOptions };
/** Ranked word search, or the other spellings of its names (search/lexicalRecordSearch.ts). */
export type LexicalQuery = { text: string; options?: { limit: number; kinds?: string[] } };
/** One step of a count over every record (attention/recordChecks.ts). */
export type RecordCheckStep = { step: 'pass'; after: number } | { step: 'changes'; marks: RecordCheckMarks; after: number } | { step: 'totals' };
type Job = { id: number; operation: 'deskOwnerWitness' | 'stockGraphSelection' | 'sportsGraphSelection' | 'graphSelection' | 'graphTransfer' | 'libraryReview' | 'embeddingStatus' | 'recentGrowth' | 'reviewBoard' | 'flowPreview' | 'graph' | 'status' | 'edges' | 'originPage' | 'flowSummary' | 'articleRecordsPending' | 'libraryReconcilePlan' | 'coverage' | 'sources' | 'connections' | 'catalog' | 'byIds' | 'entityEvidence' | 'record' | 'reviewEvidence' | 'feedReferences' | 'liveFeed' | 'feedSearch' | 'issuerNews' | 'issuerTimeline' | 'issuerRelationships' | 'newsReconcilePlan' | 'readerCandidates' | 'attentionRules' | 'identityCandidates' | 'recentPages' | 'lexical' | 'spellings' | 'feedIndex' | 'articlePlaces' | 'feedEditions' | 'operationalCounts' | 'nearestVectors' | 'relatedRecords'; query?: DeskWitnessJob | StockTraceRequest | SportsGraphSelection | GraphHandoffRequest | GraphTransferRead | ReviewEvidenceQuery | LibraryReviewQuery | EmbeddingSpaceContract | GrowthStep | ReviewBoardInput | RelatedRecordsQuery | RecordCheckStep | { limit: number } | { path: string; ask: FlowPreviewRead } | NearestVectorsQuery | LexicalQuery | FeedIndexRead | { revisionIds: string[] } | MemoryRecordQuery | WorldMemoryGraphQueryV2 | WorldMemoryGraphEdgeQuery | WorldViewSourceQuery | WorldMemoryCatalogQuery | WorldMemoryIdsQuery | FeedReferenceInput[] | FeedReferenceSearch | IssuerNewsQuery | IssuerTimelineQuery | { limit: number; count: boolean } | { after: number } | BackgroundReaderSettings; resolve: (value: any) => void; reject: (error: Error) => void; dispose: () => void; queuedAt:number;dispatchedAt?:number };
/** Where the hourly counts of what grew are kept (attention/recentGrowth.ts). */
const GROWTH_MARKER = 'recent-growth';
/** Whole-corpus scans. On a large profile a cold coverage scan takes seconds (14 s measured on a copy of the operator's
 * 10,796-source profile), and the reader runs one job at a time, so a short read queued behind one used to wait out its
 * own deadline (F-022: World Map's evidence list timed out while coverage ran). */
export const LONG_WORLD_MEMORY_READS:ReadonlySet<Job['operation']>=new Set(['coverage','flowSummary','libraryReconcilePlan','issuerNews','issuerTimeline','issuerRelationships','articleRecordsPending','newsReconcilePlan','status','readerCandidates','recentGrowth','attentionRules','identityCandidates'])
/** Neural Map pages: many reads of seconds each while a map loads, so they have their own connection too. */
const GRAPH_MEMORY_READS:ReadonlySet<Job['operation']>=new Set(['graph','edges','graphSelection','graphTransfer','sportsGraphSelection','stockGraphSelection','deskOwnerWitness']);
/** The Feed's own index file and the articles found in it: a person types there, so a list of Memory never holds it up. */
const FEED_READS:ReadonlySet<Job['operation']>=new Set(['feedIndex','feedReferences','liveFeed','feedSearch']);
/** The next job to run: the oldest short read, or the oldest long scan when no short read waits. A running scan is
 * never interrupted; short reads only stop waiting behind scans that have not started. */
export function nextWorldMemoryJob(jobs:ReadonlyArray<Pick<Job,'operation'>>):number{const short=jobs.findIndex(job=>!LONG_WORLD_MEMORY_READS.has(job.operation));return short>=0?short:0;}
/** A reader without work ends after this; the reader of the screens after the longer time while somebody uses the app. */
const ENDS_AFTER_MS = 60_000, IN_USE_MS = 15 * 60_000;
const services = new Set<WorldMemoryReadService>();
export const warmWorldMemoryReads = () => { for (const service of services) void service.warm(); };
export const trimWorldMemoryReads = () => { for (const service of services) service.trim(); };
/** Lazy read connections, one service per store (sharedMemoryReads.ts; 30 Nov 2026): short reads have their own, so neither a long scan nor
 * a loading Neural Map delays a screen. Each has a bounded queue and cache; neither is a second writer.
 *
 * Memory (22 Dec 2026: "be mindful of ram usage"): each reader is a JavaScript engine of its own. One ends after a minute
 * without a read; the short one stays while the person uses the app (a closed one starts cold, and its first read took
 * seconds), and all end when the person has left (server/power/idleMemory.ts). At most five live at once. */
export class WorldMemoryReadService {
  private readonly short: MemoryReadLane;
  private readonly long: MemoryReadLane;
  private readonly graphs: MemoryReadLane;
  /** A search by meaning reads the whole vector table: seconds from a cold disk, so it holds up no other read. */
  private readonly vectors: MemoryReadLane;
  private readonly feed: MemoryReadLane;
  private closed = false;
  constructor(private readonly store: IntelRuntimeStore) {
    this.feed = new MemoryReadLane(store);
    this.short = new MemoryReadLane(store, () => Date.now() - lastForegroundActivityAt() < IN_USE_MS ? IN_USE_MS : ENDS_AFTER_MS);
    this.long = new MemoryReadLane(store);
    this.graphs = new MemoryReadLane(store);
    this.vectors = new MemoryReadLane(store, undefined, 90_000);
    // Counts over every record (attention/operationalScan.ts): short steps on the readers that are open already. The first
    // comparison of every record goes to the reader of the long scans; what changed since goes where the screens read.
    if (store.path !== ':memory:') store.countInBackground({ pass: input => this.count(this.long, { step: 'pass', ...input }), changes: input => this.count(this.short, { step: 'changes', ...input }), totals: () => this.count(this.short, { step: 'totals' }) });
    services.add(this);
  }
  private count(lane: MemoryReadLane, step: RecordCheckStep): Promise<any> {
    return this.closed ? Promise.reject(new Error('World Memory read service is closed.')) : lane.submit('operationalCounts', step);
  }
  private warming = false;
  /** Reads the screens opened lately again, while nothing else waits (readWarmup.ts). */
  async warm() {
    if (this.closed || this.warming || this.store.path === ':memory:') return 0;
    this.warming = true;
    try {
      return await warmReads({
        // Cold catalog scans can take seconds. Warm pages on the existing scan
        // worker so interactive catalogs and source checks can still start.
        read: item => item.operation === 'catalog'
          ? this.long.submit('catalog', item.query as Job['query'])
          : this.submit(item.operation as Job['operation'], item.query as Job['query']),
        busy: () => this.closed || this.short.waiting || this.long.waiting || this.graphs.waiting || this.feed.waiting,
      });
    }
    finally { this.warming = false; }
  }
  /** The person has left: readers without work end, with their engines and page caches (server/power/idleMemory.ts). */
  trim() { this.short.trim(); this.long.trim(); this.graphs.trim(); this.vectors.trim(); this.feed.trim(); }
  reviewEvidence(query: ReviewEvidenceQuery, signal?: AbortSignal): Promise<ReviewEvidenceSnapshot> {
    if (this.closed || signal?.aborted) return Promise.reject(signal?.reason || Error('World Memory read service is closed.'));
    if (this.store.path === ':memory:') return Promise.resolve(reviewEvidenceSnapshot(this.store, query));
    return this.submit('reviewEvidence', query, signal);
  }
  feedReferences(query:FeedReferenceInput[],signal?:AbortSignal):Promise<CanonicalFeedReference[]>{
    if(this.closed||signal?.aborted)return Promise.reject(signal?.reason||Error('World Memory read service is closed.'));
    if(this.store.path===':memory:')return Promise.resolve(this.store.resolveCanonicalFeedReferences(query));
    return this.submit('feedReferences',query,signal);
  }
  liveFeed(signal?: AbortSignal): Promise<ReturnType<typeof readLiveCanonicalFeedReferences>> {
    if (this.closed || signal?.aborted) return Promise.reject(signal?.reason || Error('World Memory read service is closed.'));
    if (this.store.path === ':memory:') return Promise.resolve(this.store.readLiveCanonicalFeedReferences());
    return this.submit('liveFeed', undefined, signal);
  }
  feedEditions(revisionIds:string[],signal?:AbortSignal):Promise<{revisionId:string;articleId:string}[]> {
    if(this.closed||signal?.aborted)return Promise.reject(signal?.reason||Error('World Memory read service is closed.'));
    if(this.store.path===':memory:')return Promise.resolve(availableFeedEditions((this.store as any).db,revisionIds));
    return this.submit('feedEditions',{revisionIds},signal);
  }
  feedSearch(query:FeedReferenceSearch,signal?:AbortSignal):Promise<CanonicalFeedReference[]>{
    if(this.closed||signal?.aborted)return Promise.reject(signal?.reason||Error('World Memory read service is closed.'));
    if(this.store.path===':memory:')return Promise.resolve(searchCanonicalFeedReferences((this.store as any).db,query));
    return this.submit('feedSearch',query,signal);
  }
  /** True when reads run in the reader: a store in memory belongs to this thread only. */
  get separate(){return this.store.path!==':memory:';}
  /** The Feed's own search index (feedIndexReads.ts), on the reader's connection to it. */
  feedIndex(query:FeedIndexRead,signal?:AbortSignal):Promise<FeedIndexRow[]>{
    if(this.closed||signal?.aborted)return Promise.reject(signal?.reason||Error('World Memory read service is closed.'));
    return this.submit('feedIndex',query,signal);
  }
  /** What a workflow step would find on this computer (automation/server/flowPreviewRead.ts). A read that already runs is
   * let to its end when the person types on: it takes milliseconds, and a new reader would start cold. */
  flowPreview(path: string, ask: FlowPreviewRead, signal?: AbortSignal): Promise<FlowPreviewRows | FlowPreviewNames> {
    if (this.closed || signal?.aborted) return Promise.reject(signal?.reason || Error('World Memory read service is closed.'));
    if (this.store.path === ':memory:') return Promise.resolve(readFlowPreview(this.store, (this.store as any).db, () => null, ask));
    return this.submit('flowPreview', { path, ask }, signal);
  }
  /** Retained places of article revisions: up to 250 rows spread over the store, read for each World Map page. */
  articlePlaces(revisionIds:string[],signal?:AbortSignal):Promise<Map<string,unknown>>{
    if(this.closed||signal?.aborted)return Promise.reject(signal?.reason||Error('World Memory read service is closed.'));
    if(this.store.path===':memory:')return Promise.resolve(this.store.readCanonicalNewsRevisionPlaces(revisionIds));
    return this.submit('articlePlaces',{revisionIds},signal);
  }
  record(query: MemoryRecordQuery, signal?: AbortSignal, priority?: 'restored-view'): Promise<MemoryRecord | null> {
    if(this.closed||signal?.aborted)return Promise.reject(signal?.reason||Error('World Memory read service is closed.'));
    if(this.store.path===':memory:')return Promise.resolve(this.store.readMemoryRecord(query));
    return this.submit('record', query, signal, priority);
  }
  catalog(query: WorldMemoryCatalogQuery, signal?: AbortSignal, priority?: 'restored-view'): Promise<WorldMemoryCatalogResult> {
    if (this.closed || signal?.aborted) return Promise.reject(signal?.reason || new Error('World Memory read service is closed.'));
    if (this.store.path === ':memory:') return Promise.resolve(this.store.listWorldMemoryObjects(query));
    return this.submit('catalog', query, signal, priority);
  }
  /** The word lane of Memory search: ranking a common word takes a while on a large store, so not on the server's thread. */
  lexical(text: string, options: { limit: number; kinds?: string[] }): Promise<ReturnType<IntelRuntimeStore['lexicalRecordSearch']>> {
    if (this.store.path === ':memory:') return Promise.resolve(this.store.lexicalRecordSearch(text, options));
    return this.submit('lexical', { text, options });
  }
  spellingVariants(text: string): Promise<ReturnType<IntelRuntimeStore['spellingVariants']>> {
    if (this.store.path === ':memory:') return Promise.resolve(this.store.spellingVariants(text));
    return this.submit('spellings', { text });
  }
  /** Stock Desk: canonical reporting about one instrument's issuer (recorded links and labelled name matches). */
  issuerNews(query: IssuerNewsQuery, signal?: AbortSignal): Promise<IssuerNewsItem[]> {
    if (this.closed || signal?.aborted) return Promise.reject(signal?.reason || new Error('World Memory read service is closed.'));
    if (this.store.path === ':memory:') { const db = (this.store as any).db; return Promise.resolve(readIssuerNews(db, readMarketIssuer(db, query.symbol), query.name || '', 30, { includeSubsidiaries: query.includeSubsidiaries === true })); }
    return this.submit('issuerNews', query, signal);
  }
  /** Stock Desk: dated Memory records about one instrument's issuer, for chart markers. */
  issuerTimeline(query: IssuerTimelineQuery, signal?: AbortSignal): Promise<TimelineMarker[]> {
    if (this.closed || signal?.aborted) return Promise.reject(signal?.reason || new Error('World Memory read service is closed.'));
    if (this.store.path === ':memory:') { const db = (this.store as any).db; return Promise.resolve(readIssuerTimeline(db, readMarketIssuer(db, query.symbol), query)); }
    return this.submit('issuerTimeline', query, signal);
  }
  /** Stock Desk: the issuer's stored business relationships and same-name company records awaiting a decision (F-331). */
  issuerRelationships(query: { symbol: string }, signal?: AbortSignal): Promise<IssuerRelationships> {
    if (this.closed || signal?.aborted) return Promise.reject(signal?.reason || new Error('World Memory read service is closed.'));
    if (this.store.path === ':memory:') { const db = (this.store as any).db; return Promise.resolve(readIssuerRelationships(db, readMarketIssuer(db, query.symbol))); }
    return this.submit('issuerRelationships', query, signal);
  }
  objectsByIds(objectIds: string[], signal?: AbortSignal): Promise<{ objects: WorldMemoryObject[]; graphRevision: number }> {
    if (this.closed || signal?.aborted) return Promise.reject(signal?.reason || new Error('World Memory read service is closed.'));
    if (this.store.path === ':memory:') return Promise.resolve(this.store.withWorldMemoryReadSnapshot(() => ({
      objects: this.store.listWorldMemoryObjectsByIds(objectIds), graphRevision: this.store.getWorldMemoryGraphRevision(),
    })));
    return this.submit('byIds', { objectIds }, signal);
  }
  /** Other records linked to the same people, places, organizations, events or topics as an article (relatedRecords.ts). */
  relatedRecords(query: RelatedRecordsQuery, signal?: AbortSignal): Promise<RelatedRecordHit[]> {
    if (this.closed || signal?.aborted) return Promise.reject(signal?.reason || new Error('World Memory read service is closed.'));
    if (this.store.path === ':memory:') return Promise.resolve(readRelatedRecords((this.store as any).db, query));
    return this.submit('relatedRecords', query, signal);
  }
  entityEvidence(objectIds: string[], signal?: AbortSignal): Promise<InvestigationEntityEvidence> {
    if (this.closed || signal?.aborted) return Promise.reject(signal?.reason || new Error('World Memory read service is closed.'));
    if (this.store.path === ':memory:') return Promise.resolve(this.store.readWorldMemoryEntityEvidence(objectIds));
    return this.submit('entityEvidence', { objectIds }, signal);
  }
  worldView(operation:'coverage'|'sources'|'connections',query:WorldViewSourceQuery={},signal?:AbortSignal):Promise<any> {
    if(this.closed||signal?.aborted)return Promise.reject(signal?.reason||new Error('World Memory read service is closed.'));
    if(this.store.path===':memory:') {
      const db=(this.store as any).db;
      return Promise.resolve(operation==='coverage'?auditWorldViewMemory(db):operation==='sources'?queryWorldViewSources(db,query):worldViewSourceConnections(db,query.sourceId||''));
    }
    return this.submit(operation,query,signal);
  }
  /** Both operations have exact caller-specific authority. Never reuse a graph
   * page cache or record these requests in the startup warmup list. */
  async stockGraphSelection(input:unknown,signal?:AbortSignal):Promise<StockTraceResult>{
    if(this.closed||signal?.aborted)throw signal?.reason||Error('World Memory read service is closed.');
    const query=stockTraceRequest.parse(input);
    if(this.store.path===':memory:')return this.store.inspectStockTrace(query);
    return this.submit('stockGraphSelection',query,signal);
  }
  async deskOwnerWitness(query:DeskWitnessJob,signal?:AbortSignal):Promise<string>{
    // Internal owner proof only. Never decompress, read a key or run a
    // fallback inspection on the writer. In-memory tests inject a reader.
    if(this.closed||signal?.aborted||this.store.path===':memory:')throw Error('Owner worker unavailable.');
    return this.submit('deskOwnerWitness',query,signal);
  }
  async sportsGraphSelection(input:unknown,signal?:AbortSignal):Promise<SportsGraphDisplay>{
    if(this.closed||signal?.aborted)throw signal?.reason||Error('World Memory read service is closed.');
    const query=sportsGraphSelectionSchema.parse(input);
    if(this.store.path===':memory:')return resolveSportsGraphSelection(this.store,query);
    return this.submit('sportsGraphSelection',query,signal);
  }
  async graphSelection(input:unknown,signal?:AbortSignal):Promise<ReturnType<typeof resolveGraphHandoff>>{
    if(this.closed||signal?.aborted)throw signal?.reason||Error('World Memory read service is closed.');
    const checked=graphHandoffRequestSchema.safeParse(input);
    if(!checked.success)return {ok:false,status:400,error:'Invalid or incomplete graph selection.'};
    const query=checked.data;
    if(Buffer.byteLength(JSON.stringify(query))>2*1024*1024)return {ok:false,status:422,error:'Narrow the selection.'};
    if(this.store.path===':memory:')return resolveGraphHandoff(this.store,query);
    return this.submit('graphSelection',query,signal);
  }
  async graphTransfer(input:GraphTransferRead,signal?:AbortSignal):Promise<GraphTransferResult>{
    if(this.closed||signal?.aborted)throw signal?.reason||Error('World Memory read service is closed.');
    const selection=graphHandoffRequestSchema.safeParse(input.selection),target=graphTarget.safeParse(input.target);
    if(!selection.success||!target.success)return {ok:false,status:400,error:'Invalid graph transfer.'};
    const query={selection:selection.data,target:target.data};
    if(Buffer.byteLength(JSON.stringify(query))>2*1024*1024)return {ok:false,status:422,error:'Narrow the selection.'};
    if(this.store.path===':memory:')return resolveGraphTransferRead(this.store,query);
    return this.submit('graphTransfer',query,signal);
  }
  graph(query: WorldMemoryGraphQueryV2, signal?: AbortSignal): Promise<WorldMemoryGraphPageV2> {
    if (this.closed || signal?.aborted) return Promise.reject(signal?.reason || new Error('World Memory read service is closed.'));
    if (this.store.path === ':memory:') return Promise.resolve(createWorldMemoryGraphV2Page(this.store, query));
    return this.submit('graph', query, signal);
  }
  async status(signal?: AbortSignal): Promise<WorldMemoryStatus> {
    if (this.closed || signal?.aborted) throw signal?.reason || new Error('World Memory read service is closed.');
    if (this.store.path === ':memory:') return this.store.getWorldMemoryStatus();
    return { ...await this.submit('status', undefined, signal), ...this.store.getWorldMemoryStorageInfo() };
  }
  edges(query: WorldMemoryGraphEdgeQuery, signal?: AbortSignal): Promise<ReturnType<typeof createWorldMemoryGraphEdgePage>> {
    if (this.closed || signal?.aborted) return Promise.reject(signal?.reason || new Error('World Memory read service is closed.'));
    if (this.store.path === ':memory:') return Promise.resolve(createWorldMemoryGraphEdgePage(this.store, query));
    return this.submit('edges', query, signal);
  }
  originPage(after='',signal?:AbortSignal):Promise<ReturnType<IntelRuntimeStore['readMemoryOrigins']>> {
    if(this.closed||signal?.aborted)return Promise.reject(signal?.reason||Error('World Memory read service is closed.'));
    // Even the one-row tally check waited 18.4 s for cold storage during the first desktop checkpoint.
    // The reader can wait for disk without preventing other API requests from being handled.
    if(this.store.path===':memory:')return Promise.resolve(this.store.readMemoryOrigins(after));
    return this.submit('originPage',{query:after},signal);
  }
  /** The scan reads every evidence record, so it stays off the main thread. */
  flowSummary(signal?: AbortSignal): Promise<ReturnType<IntelRuntimeStore['readMemoryFlowSummary']>> {
    if (this.store.path === ':memory:') return Promise.resolve(this.store.readMemoryFlowSummary());
    return this.submit('flowSummary', undefined, signal);
  }
  articleRecordsPending(after = 0, signal?: AbortSignal): Promise<boolean> {
    if (this.store.path === ':memory:') return Promise.resolve(this.store.hasArticleRecordsToConsolidate(after));
    return this.submit('articleRecordsPending', { after }, signal);
  }
  /** The attention list's fixed rules, on the reader of the long scans (24 Dec 2026: the server's own thread waited 1.8 to
   * 4.3 s for the disk there). Undefined when the kept list still serves; the caller then reads that. A decision of the
   * operator during the read makes it old, so it is read once more. Callers at the same time share one read. */
  attentionRules(): Promise<AttentionRuleItems | undefined> {
    if (this.closed || this.store.path === ':memory:') return Promise.resolve(undefined);
    return this.reading ??= this.readAttentionRules().finally(() => { this.reading = null; });
  }
  private reading: Promise<AttentionRuleItems | undefined> | null = null;
  private async readAttentionRules(): Promise<AttentionRuleItems | undefined> {
    let rules: AttentionRuleItems | undefined;
    for (let time = 0; time < 2; time++) {
      const needed = this.store.attentionReadNeeded();
      if (!needed) return undefined;
      rules = { ...needed, items: await this.submit('attentionRules') };
      if (attentionReadStillGood(rules)) break;
    }
    return rules;
  }
  /** Resolving even a short page of names can involve hundreds of source bindings. */
  libraryReview(query: LibraryReviewQuery, signal?: AbortSignal) {
    if (this.closed || signal?.aborted) return Promise.reject(signal?.reason || Error('World Memory read service is closed.'));
    if (this.separate) return this.submit('libraryReview', query, signal);
    return Promise.resolve(readLibraryReview(this.store, query));
  }
  /** Counts for explicit Search settings use the same read-only connection as vector search. */
  embeddingStatus(contract: EmbeddingSpaceContract, signal?: AbortSignal): Promise<ReturnType<EmbeddingIndexStore['status']> | null> {
    if (!this.separate) return Promise.resolve(null);
    return this.vectors.submit('embeddingStatus', contract, signal);
  }
  /** Possible duplicates: over every person, organization and article, so never on the server's own thread. */
  async identityCandidates(limit = 100, signal?: AbortSignal): Promise<ReturnType<IntelRuntimeStore['readWorldMemoryObjectIdentityCandidates']>> {
    if (this.store.path === ':memory:') return this.store.getWorldMemoryObjectIdentityCandidates(limit);
    const revision = this.store.getWorldMemoryGraphRevision();
    return this.store.keepIdentitySuggestions(await this.submit('identityCandidates', { limit }, signal), revision);
  }
  /** After a quiet period the first read of the Command Center's list of new records stopped the server for 1.4 s
   * (23 Dec 2026): this reader collects its pages first. Quiet means that nobody read it for ten minutes. */
  recentPages(now = Date.now()) { return this.collectPages('recentPages', now, 4_000); }
  private readonly collectedAt = new Map<string, number>();
  private async collectPages(pages: 'recentPages', now: number, longest: number) {
    const quiet = now - (this.collectedAt.get(pages) || 0) >= 600_000;
    this.collectedAt.set(pages, now);
    if (this.closed || this.store.path === ':memory:' || !quiet) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = this.submit(pages).catch(() => 0);
    await Promise.race([read, new Promise<void>(resolve => { timer = setTimeout(resolve, longest); timer.unref?.(); })]);
    clearTimeout(timer);
  }
  /** Memory Review's board (attention/reviewBoard.ts), on the background reader: it reads whole records and links. */
  reviewBoard(input: ReviewBoardInput = {}, signal?: AbortSignal): Promise<ReviewBoard> {
    if (this.store.path === ':memory:') return Promise.resolve(this.store.readReviewBoard(input));
    this.store.prepareReview();
    return this.submit('reviewBoard', input, signal);
  }
  private growth: { at: number; value: RecentGrowth } | null = null;
  private growing: Promise<RecentGrowth> | null = null;
  private counted: GrowthState | null | undefined;
  private countedKeptAt = 0;
  private readonly presence = createOperatorPresence();
  private readonly stopPresence = followShellPresence(this.presence, process as NodeJS.EventEmitter);
  /** What grew most in Memory (attention/recentGrowth.ts). One answer serves for five minutes, and for as long as no
   * window can be seen or the person is away. A new one reads the links that came since; what is counted is kept on disk
   * once an hour, so a restart goes on from there. Callers at the same time share one read. */
  recentGrowth(now = Date.now(), seen = windowVisible() && !this.presence.isAway(), refresh = false): Promise<RecentGrowth> {
    if (!refresh && this.growth && ((now - this.growth.at < 5 * 60_000 && now >= this.growth.at) || !seen)) return Promise.resolve(this.growth.value);
    return this.growing ??= this.countGrowth(now).then(value => { this.growth = { at: now, value }; return value; }).finally(() => { this.growing = null; });
  }
  private async countGrowth(now: number): Promise<RecentGrowth> {
    const memory = this.store.path === ':memory:', started = Date.now();
    if (this.counted === undefined) { try { this.counted = JSON.parse(this.store.maintenanceMarker(GROWTH_MARKER) || 'null') as GrowthState | null; } catch { this.counted = null; } }
    for (;;) {
      const step: GrowthStep = { state: this.counted, now }, part = memory ? this.store.readGrowthStep(step) : await this.submit('recentGrowth', step) as ReturnType<typeof readGrowth>;
      this.counted = part.state;
      if (part.growth) {
        if (part.read && started - this.countedKeptAt > 3_600_000) { this.countedKeptAt = started; try { this.store.setMaintenanceMarker(GROWTH_MARKER, JSON.stringify(part.state)); } catch { /* counted again after a restart */ } }
        return part.growth;
      }
      await yieldToForeground();
    }
  }
  /** Without the counts of sources that have no record: no screen shows them, and they read every live source. */
  libraryReconcilePlan(signal?: AbortSignal): Promise<ReturnType<IntelRuntimeStore['planLibraryReconcile']>> {
    if (this.store.path === ':memory:') return Promise.resolve(this.store.planLibraryReconcile(20, false));
    return this.submit('libraryReconcilePlan', undefined, signal);
  }
  /** Current articles that still wait for Memory, oldest waiting first, and (with `count`) how many wait in all. */
  newsReconcilePlan(limit: number, count = true, signal?: AbortSignal): Promise<ReturnType<IntelRuntimeStore['readCanonicalNewsReconcilePlan']>> {
    if (this.store.path === ':memory:') return Promise.resolve(this.store.readCanonicalNewsReconcilePlan(limit, count));
    return this.submit('newsReconcilePlan', { limit, count }, signal);
  }
  /** Background Reader discovery: a week of current News revisions checked against each source's policy. A cold scan
   * stalled the server thread 12 to 20 s once a day when the daily budget reset (installed build, 4 to 7 Dec 2026), so it
   * runs on the long-scan reader. */
  readerCandidates(selection: BackgroundReaderSettings, signal?: AbortSignal): Promise<ReturnType<IntelRuntimeStore['readerAnalysisCandidates']>> {
    if (this.store.path === ':memory:') return Promise.resolve(this.store.readerAnalysisCandidates(selection));
    return this.submit('readerCandidates', selection, signal);
  }
  /** The nearest stored vectors, or null for an in-memory store (the caller then searches on its own connection). */
  nearestVectors(query: NearestVectorsQuery, signal?: AbortSignal): Promise<EmbeddingHit[] | null> {
    if (this.closed || this.store.path === ':memory:') return Promise.resolve(null);
    return this.vectors.submit('nearestVectors', query, signal);
  }
  private submit(operation: Job['operation'], query?: Job['query'], signal?: AbortSignal, priority?: 'restored-view'): Promise<any> {
    if (this.closed) return Promise.reject(new Error('World Memory read service is closed.'));
    if (!this.warming && operation!=='deskOwnerWitness' && operation!=='graphTransfer' && operation!=='graphSelection' && operation!=='sportsGraphSelection' && operation!=='stockGraphSelection') rememberRead(operation, query);
    // An interactive exact record or bounded Library keyword page can reuse an
    // idle warm reader if the screen lane is already busy. This also avoids
    // waiting on the brief drain of a cancelled keyword read while typing.
    // It never launches another worker, preempts a job or expands read scope.
    const catalog = operation === 'catalog' ? query as WorldMemoryCatalogQuery : undefined;
    const interactive = operation === 'record' || Boolean(catalog?.wordStarts && catalog.query?.trim() && catalog.collection && catalog.includeTotal === false && (catalog.limit || 250) <= 50);
    if ((priority === 'restored-view' || interactive) && !this.short.available) {
      const spare = [this.feed, this.long, this.graphs].find(lane => lane.ready);
      if (spare) return spare.submit(operation, query, signal);
      // Only restored maps may start the cold Feed connection, which they
      // already need for their incoming source requests.
      if (priority === 'restored-view' && this.feed.available) return this.feed.submit(operation, query, signal);
    }
    return (LONG_WORLD_MEMORY_READS.has(operation) ? this.long : GRAPH_MEMORY_READS.has(operation) ? this.graphs : FEED_READS.has(operation) ? this.feed : this.short).submit(operation, query, signal);
  }
  close() { services.delete(this); this.stopPresence(); this.closed = true; this.short.close(); this.long.close(); this.graphs.close(); this.vectors.close(); this.feed.close(); }
}

/** One worker thread with a physically read-only connection: one job at a time, a bounded queue, its own deadline. */
class MemoryReadLane {
  private worker?: Worker;
  private jobs: Job[] = [];
  private active?: Job;
  private sequence = 0;
  private idle?: ReturnType<typeof setTimeout>;
  private closed = false;
  private retiring = false;
  constructor(private readonly store: IntelRuntimeStore, private readonly keepAliveMs: () => number = () => ENDS_AFTER_MS, private readonly deadlineMs = 45_000) {}
  submit(operation: Job['operation'], query?: Job['query'], signal?: AbortSignal): Promise<any> {
    if (this.closed) return Promise.reject(new Error('World Memory read service is closed.'));
    if (this.jobs.length >= 32) return Promise.reject(Object.assign(new Error('World Memory read queue is busy. Retry shortly.'), { statusCode: 503 }));
    clearTimeout(this.idle);
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      const cancel = (reason: Error) => {
        const index = this.jobs.findIndex((job) => job.id === id);
        const job = this.active?.id === id ? this.active : index >= 0 ? this.jobs.splice(index, 1)[0] : undefined;
        if (!job) return;
        if (this.active === job) {
          // SQLite is synchronous inside the reader. Abandon its connection,
          // not the main writer or unrelated queued reads; stale messages can
          // never resolve a replacement job.
          this.active = undefined;
          const instance = this.worker; this.worker = undefined;
          if (instance) {
            this.retiring = true;
            void stopDatabaseWorker(instance).finally(() => { this.retiring = false; this.dispatch(); });
          }
        }
        job.dispose(); job.reject(reason); this.dispatch();
      };
      let drain: ReturnType<typeof setTimeout> | undefined;
      const abort = () => {
        const reason = signal?.reason || new DOMException('Read cancelled.', 'AbortError');
        if (operation === 'flowPreview' && this.active?.id === id) { reject(reason); return; }
        // Moving between Files tabs usually cancels a single page or its inspector.
        // Reject immediately, but allow a short read to finish on its warm connection.
        // The map's bounded edition checks also change while source pages arrive.
        // Queued jobs still leave immediately. A genuinely stuck active read is retired.
        if (this.active?.id === id && ['catalog','byIds','record','libraryReview','embeddingStatus','identityCandidates','feedEditions'].includes(operation)) {
          reject(reason);
          drain = setTimeout(() => cancel(reason), 900);
          drain.unref();
          return;
        }
        cancel(reason);
      };
      // A read that never started was waiting, not slow: say so (503, waiting) rather than "timed out" (504).
      const deadline = setTimeout(() => cancel(this.active?.id === id
        ? Object.assign(new Error('World Memory read timed out. Retry the read.'), { statusCode: 504 })
        : Object.assign(new Error('World Memory read is waiting for another read. Retry shortly.'), { statusCode: 503, waiting: true })), this.deadlineMs);
      deadline.unref();
      const dispose = () => { clearTimeout(drain); clearTimeout(deadline); signal?.removeEventListener('abort', abort); };
      this.jobs.push({ id, operation, query, resolve, reject, dispose,queuedAt:performance.now() });
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort(); else this.dispatch();
    });
  }
  private dispatch() {
    if (this.active || this.closed || this.retiring) return;
    if (!this.jobs.length) {
      // An idle reader does not keep the process alive: the readers belong to the store, and a script may never close it.
      this.worker?.unref();
      this.idle = setTimeout(() => { const instance = this.worker; this.worker = undefined; void stopDatabaseWorker(instance); }, this.keepAliveMs());
      this.idle.unref();
      return;
    }
    if (!this.worker) {
      const compiled = /\.cjs$/.test(process.argv[1] || '');
      const entry = compiled ? path.join(path.dirname(process.argv[1]), 'worldMemoryRead.worker.cjs')
        : new URL('./worldMemoryRead.worker.ts', import.meta.url);
      let instance: Worker;
      const desktopBootstrap = compiled && process.env.GODS_EYE_NODE_MODULES_DIR
        ? { execArgv: ['--require', path.join(path.dirname(process.argv[1]), 'workerBoot.cjs')] } : {};
      try { instance = startDatabaseWorker(entry, { workerData: { databasePath: this.store.path }, resourceLimits: { maxOldGenerationSizeMb: 512 }, ...(compiled ? desktopBootstrap : { execArgv: ['--import', 'tsx'] }) }); }
      catch (error) {
        this.jobs.splice(0).forEach((job) => { job.dispose(); job.reject(error instanceof Error ? error : new Error(String(error))); });
        return;
      }
      this.worker = instance;
      instance.on('message', (message) => {
        if (this.worker !== instance || this.active?.id !== message.id) return;
        const job = this.active; this.active = undefined; job.dispose();
        const finished=performance.now();
        logWorldMemoryReadTiming('world_memory_worker_read',{operation:job.operation,queueMs:Number(((job.dispatchedAt||finished)-job.queuedAt).toFixed(3)),workerMs:Number((finished-(job.dispatchedAt||finished)).toFixed(3)),totalMs:Number((finished-job.queuedAt).toFixed(3)),failed:Boolean(message.error)});
        if (message.error) job.reject(Object.assign(new Error(message.error.message), message.error)); else job.resolve(message.result);
        this.dispatch();
      });
      instance.on('error', (error) => this.fail(instance, error));
      instance.on('exit', (code) => { if (this.worker === instance) this.fail(instance, new Error(`World Memory reader exited (${code}). Retry the read.`)); });
    }
    this.active = this.jobs.splice(nextWorldMemoryJob(this.jobs), 1)[0];
    this.active!.dispatchedAt=performance.now();
    this.worker.ref();
    this.worker.postMessage({ id: this.active!.id, operation: this.active!.operation, query: this.active!.query,
      // Desk sections require the ordinary encrypted Memory reader. A
      // topology-only handoff still has no access to retained text.
      textKey: ['graphSelection','graphTransfer'].includes(this.active!.operation)?null:this.store.worldMemoryRecallReaderContext().key,
      ...(this.active!.operation === 'record' || this.active!.operation === 'reviewEvidence' ? { recallContext: this.store.worldMemoryRecallReaderContext() } : {}),
    });
  }
  private fail(instance: Worker, error: Error) {
    if (this.worker !== instance) return;
    this.worker = undefined;
    this.active?.dispose(); this.active?.reject(error); this.active = undefined;
    this.jobs.splice(0).forEach((job) => { job.dispose(); job.reject(error); });
    void stopDatabaseWorker(instance);
  }
  get waiting() { return Boolean(this.active || this.jobs.length); }
  get available() { return !this.closed && !this.retiring && !this.waiting; }
  get ready() { return this.available && Boolean(this.worker); }
  /** Ends a reader that has no work; the next read starts one. */
  trim() { if (this.waiting || !this.worker) return; clearTimeout(this.idle); const instance = this.worker; this.worker = undefined; void stopDatabaseWorker(instance); }
  close() {
    this.closed = true; clearTimeout(this.idle);
    const instance = this.worker; this.worker = undefined;
    const error = new Error('World Memory reader closed.');
    this.active?.dispose(); this.active?.reject(error); this.active = undefined;
    this.jobs.splice(0).forEach((job) => { job.dispose(); job.reject(error); });
    void stopDatabaseWorker(instance);
  }
}
