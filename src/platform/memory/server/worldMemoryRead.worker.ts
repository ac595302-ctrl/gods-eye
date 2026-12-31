import {createDeskWitnessReader,type DeskWitnessJob} from './deskOwnerWitness';
import {decryptLocalBytes} from '../../workspace/server/workspaceStore';
import type {StockTraceRequest} from '../../../shared/deskTrace';
import {resolveSportsGraphSelection} from './sportsGraphRead';
import type {SportsGraphSelection} from '../../../shared/sportsGraphSelection';
import {resolveGraphTransferRead,type GraphTransferRead} from './graphTransferRead';
import {resolveGraphHandoff} from './graphHandoff';
import {type GraphHandoffRequest} from '../../../shared/graphHandoff';
import { reviewEvidenceSnapshot, type ReviewEvidenceQuery } from './reviewEvidenceSnapshot';
import type {MemoryRecordQuery} from './recordDetail';
import {availableFeedEditions,readLiveCanonicalFeedReferences,searchCanonicalFeedReferences,type FeedReferenceInput,type FeedReferenceSearch} from './canonicalFeedReferences';
import { parentPort, workerData } from 'node:worker_threads';
import Database from 'better-sqlite3';
import { IntelRuntimeStore } from './intelRuntimeStore';
import { registerWorldMemoryChunkText } from './worldMemoryChunkText';
import { createWorldMemoryGraphV2Page, createWorldMemoryGraphEdgePage, type WorldMemoryGraphEdgeQuery } from './worldMemoryGraphV2';
import type { WorldMemoryGraphQueryV2 } from '../../../types/worldMemory';
import { auditWorldViewMemory, queryWorldViewSources, worldViewSourceConnections, type WorldViewSourceQuery } from '../../../features/world-map/server/memory';
import { ensureVocabulary } from './search/lexicalRecordSearch';
import { currentObjectComparisons } from './identity/objectIdentityCandidates';
import { readLibraryReview, type LibraryReviewQuery } from './identity/readLibraryReview';
import type { EmbeddingSpaceContract } from './embedding/embeddingSpace';
import type { LexicalQuery, NearestVectorsQuery, RecordCheckStep, WorldMemoryCatalogQuery, WorldMemoryIdsQuery } from './worldMemoryReadService';
import { EmbeddingIndexStore } from './embedding/embeddingIndexStore';
import { databaseLoaded } from '../../process/server/databaseWorker';
import { readMarketIssuer } from '../../../features/stock-desk/server/market/issuerRoute';
import { registerColdText } from './storage/coldJson';
import type { ReviewBoardInput } from './attention/reviewBoard';
import { readRecordCheckChanges, readRecordCheckPass, readRecordCheckTotals } from './attention/recordChecks';
import { readGrowth, type GrowthStep } from './attention/recentGrowth';
import { readRelatedRecords, type RelatedRecordsQuery } from './relatedRecords';
import { feedIndexConnection, type FeedIndexRead } from './feedIndexReads';
import { readIssuerNews } from '../../../features/stock-desk/server/market/issuerNews';
import { readIssuerTimeline, type IssuerTimelineQuery } from '../../../features/stock-desk/server/market/issuerTimeline';
import { readIssuerRelationships } from '../../../features/stock-desk/server/market/issuerRelationships';
import type { BackgroundReaderSettings } from '../../../shared/backgroundReader';
import { feedIndexIfThere, readFlowPreview, type FlowPreviewRead } from '../../../features/automation/server/flowPreviewRead';

// Never call the runtime constructor here: it owns migrations, seeds, keys,
// reconciliation and writes. This thread borrows ONLY policy-aware read methods
// against a separate, physically read-only SQLite connection.
databaseLoaded();
const store = Object.create(IntelRuntimeStore.prototype) as IntelRuntimeStore;
const db = new Database(workerData.databasePath, { readonly: true, fileMustExist: true });
// The spelling list is a temporary view of the word index, which query_only would refuse to create later.
ensureVocabulary(db);
db.pragma('query_only = ON');
registerColdText(db);
db.pragma('busy_timeout = 5000');
// Read through the file cache the writer already fills, instead of copying each page again. The library maps at most the
// first 2 GB of the file; for the rest this connection keeps 8 MB of pages (it was 32 MB for each of up to five readers:
// with 8 MB a session of screens took the same processor time within the spread of the runs, and 35 MB less; 22 Dec 2026).
db.pragma('cache_size = -8192');
db.pragma('mmap_size = 2147483648');
const feedIndex=feedIndexConnection(Database);
const graphCache=new Map<string,{result:unknown;bytes:number}>();
let graphCacheVersion:number|undefined;
let graphCacheBytes=0;
function readGraph(query:WorldMemoryGraphQueryV2){
  return store.withWorldMemoryReadSnapshot(()=>{
    const version=Number(db.pragma('data_version',{simple:true}));
    if(version!==graphCacheVersion){graphCache.clear();graphCacheBytes=0;graphCacheVersion=version;}
    const key=JSON.stringify(query||{}),cached=graphCache.get(key);
    if(cached){graphCache.delete(key);graphCache.set(key,cached);return cached.result;}
    const result=createWorldMemoryGraphV2Page(store,query);
    const bytes=Buffer.byteLength(JSON.stringify(result));
    if(bytes<=8*1024*1024){
      while(graphCache.size&&(graphCache.size>=4||graphCacheBytes+bytes>8*1024*1024)){const oldest=graphCache.keys().next().value!;graphCacheBytes-=graphCache.get(oldest)!.bytes;graphCache.delete(oldest);}
      graphCache.set(key,{result,bytes});graphCacheBytes+=bytes;
    }
    return result;
  });
}
Object.assign(store, { db });
const witnessOwner=createDeskWitnessReader(db,store,(row,context)=>decryptLocalBytes(row,context,'existing-only'));
/** One recent suggestion page on the existing scan worker. Any commit, even
 * a Keep separate decision without a graph change, invalidates it. Always
 * recheck live records and expiring policy before returning its suggestions.
 * No writes or migration. Lost on trim, expiry or restart and rebuilt on demand. */
let comparisons:{version:number;limit:number;at:number;rows:ReturnType<typeof store.readWorldMemoryObjectIdentityCandidates>}|undefined;
function identitySuggestions(limit:number){
  return store.withWorldMemoryReadSnapshot(()=>{
    const version=Number(db.pragma('data_version',{simple:true}));
    if(comparisons && comparisons.version===version && comparisons.limit===limit && Date.now()-comparisons.at<30_000)
      return currentObjectComparisons(db,comparisons.rows);
    comparisons=undefined;
    const rows=store.readWorldMemoryObjectIdentityCandidates(limit);
    if(Buffer.byteLength(JSON.stringify(rows))<=512*1024)comparisons={version,limit,at:Date.now(),rows};
    return rows;
  });
}
/** One step of a count over every record: at most about 0.1 s, so the next read waits no longer (attention/recordChecks.ts). */
const recordCheckStep = (step: RecordCheckStep) => step.step === 'pass' ? readRecordCheckPass(db, step) : step.step === 'changes' ? readRecordCheckChanges(db, step) : readRecordCheckTotals(db);
let vectorIndex: EmbeddingIndexStore | undefined;
const nearestVectors = ({ contract, vector, options }: NearestVectorsQuery) => (vectorIndex ??= EmbeddingIndexStore.reader(db, contract)).search(vector, options);
// F-085: passage and provenance text predicates read encrypted chunks in process.
registerWorldMemoryChunkText(db, () => (store as unknown as { worldMemoryKey: Buffer | null }).worldMemoryKey ?? null);
parentPort!.on('message', (message: { id: number; operation: 'deskOwnerWitness' | 'stockGraphSelection' | 'sportsGraphSelection' | 'graphSelection' | 'graphTransfer' | 'libraryReview' | 'embeddingStatus' | 'relatedRecords' | 'recentGrowth' | 'reviewBoard' | 'nearestVectors' | 'flowPreview' | 'graph' | 'status' | 'edges' | 'originPage' | 'flowSummary' | 'articleRecordsPending' | 'newsReconcilePlan' | 'libraryReconcilePlan' | 'coverage' | 'sources' | 'connections' | 'catalog' | 'byIds' | 'entityEvidence' | 'record' | 'reviewEvidence' | 'feedReferences' | 'liveFeed' | 'feedSearch' | 'issuerNews' | 'issuerTimeline' | 'issuerRelationships' | 'readerCandidates' | 'attentionRules' | 'identityCandidates' | 'recentPages' | 'lexical' | 'spellings' | 'feedIndex' | 'articlePlaces' | 'feedEditions' | 'operationalCounts'; query?: DeskWitnessJob | StockTraceRequest | SportsGraphSelection | GraphHandoffRequest | GraphTransferRead | ReviewEvidenceQuery | LibraryReviewQuery | EmbeddingSpaceContract | GrowthStep | ReviewBoardInput | RecordCheckStep | { limit: number } | NearestVectorsQuery | LexicalQuery | MemoryRecordQuery | WorldMemoryGraphQueryV2 | WorldMemoryGraphEdgeQuery | WorldViewSourceQuery | WorldMemoryCatalogQuery | WorldMemoryIdsQuery | FeedReferenceInput[] | FeedReferenceSearch; recallContext?: ReturnType<IntelRuntimeStore['worldMemoryRecallReaderContext']>; textKey?: Uint8Array | null }) => {
  try {
    if (!['deskOwnerWitness','stockGraphSelection','sportsGraphSelection','graphSelection','graphTransfer','libraryReview', 'embeddingStatus', 'relatedRecords','graph', 'status', 'edges','originPage','flowSummary','articleRecordsPending','newsReconcilePlan','libraryReconcilePlan','coverage','sources','connections','catalog','byIds','entityEvidence','record','nearestVectors','reviewEvidence','feedReferences','liveFeed','feedSearch','issuerNews','issuerTimeline','issuerRelationships','readerCandidates','attentionRules','identityCandidates','recentPages','recentGrowth','reviewBoard','lexical','spellings','feedIndex','flowPreview','articlePlaces','feedEditions','operationalCounts'].includes(message.operation)) throw new Error('Unsupported read operation.');
    store.configureWorldMemoryTextReader(message.textKey ? Buffer.from(message.textKey) : null);
    if (message.operation === 'record' || message.operation === 'reviewEvidence') {
      if (!message.recallContext) throw new Error('Missing internal recall context.');
      store.configureWorldMemoryRecallReader(message.recallContext);
    }
    const result = message.operation === 'deskOwnerWitness' ? witnessOwner(message.query as DeskWitnessJob)
      : message.operation === 'stockGraphSelection' ? store.inspectStockTrace(message.query)
      : message.operation === 'sportsGraphSelection' ? resolveSportsGraphSelection(store,message.query)
      : message.operation === 'graphSelection' ? resolveGraphHandoff(store,message.query)
      : message.operation === 'graphTransfer' ? resolveGraphTransferRead(store,message.query as GraphTransferRead)
      : message.operation === 'libraryReview' ? readLibraryReview(store, message.query as LibraryReviewQuery)
      : message.operation === 'embeddingStatus' ? db.transaction(() => (vectorIndex ??= EmbeddingIndexStore.reader(db, message.query as EmbeddingSpaceContract)).status())()
      : message.operation === 'nearestVectors' ? nearestVectors(message.query as NearestVectorsQuery)
      : message.operation === 'issuerTimeline' ? readIssuerTimeline(db, readMarketIssuer(db, (message.query as IssuerTimelineQuery).symbol), message.query as IssuerTimelineQuery)
      : message.operation === 'issuerRelationships' ? readIssuerRelationships(db, readMarketIssuer(db, (message.query as { symbol: string }).symbol))
      : message.operation === 'issuerNews' ? readIssuerNews(db, readMarketIssuer(db, (message.query as { symbol: string }).symbol), (message.query as { name?: string }).name || '', 30, { includeSubsidiaries: (message.query as { includeSubsidiaries?: boolean }).includeSubsidiaries === true })
      : message.operation === 'operationalCounts' ? recordCheckStep(message.query as RecordCheckStep)
      : message.operation === 'lexical' ? store.lexicalRecordSearch((message.query as LexicalQuery).text, (message.query as LexicalQuery).options!)
      : message.operation === 'spellings' ? store.spellingVariants((message.query as LexicalQuery).text)
      : message.operation === 'feedIndex' ? feedIndex.read(message.query as FeedIndexRead)
      : message.operation === 'flowPreview' ? readFlowPreview(store, db, () => feedIndexIfThere((message.query as { path: string }).path, feedIndex.open), (message.query as { ask: FlowPreviewRead }).ask)
      : message.operation === 'articlePlaces' ? store.readCanonicalNewsRevisionPlaces((message.query as {revisionIds:string[]}).revisionIds)
      : message.operation === 'reviewEvidence' ? reviewEvidenceSnapshot(store, message.query as ReviewEvidenceQuery)
      : message.operation === 'feedEditions' ? availableFeedEditions(db,(message.query as {revisionIds:string[]}).revisionIds)
      : message.operation === 'liveFeed' ? readLiveCanonicalFeedReferences(db)
      : message.operation === 'feedSearch' ? searchCanonicalFeedReferences(db,message.query as FeedReferenceSearch)
      : message.operation === 'feedReferences' ? store.resolveCanonicalFeedReferences(message.query as FeedReferenceInput[])
      : message.operation === 'relatedRecords' ? readRelatedRecords(db, message.query as RelatedRecordsQuery)
      : message.operation === 'record' ? store.readMemoryRecord(message.query as MemoryRecordQuery)
      : message.operation === 'graph' ? readGraph(message.query as WorldMemoryGraphQueryV2)
      : message.operation === 'edges' ? createWorldMemoryGraphEdgePage(store, message.query as WorldMemoryGraphEdgeQuery)
      : message.operation === 'originPage' ? store.readMemoryOrigins((message.query as {query?:string})?.query||'')
      : message.operation === 'flowSummary' ? store.readMemoryFlowSummary()
      : message.operation === 'articleRecordsPending' ? store.hasArticleRecordsToConsolidate((message.query as {after:number}).after)
      : message.operation === 'readerCandidates' ? store.readerAnalysisCandidates(message.query as BackgroundReaderSettings)
      : message.operation === 'newsReconcilePlan' ? store.readCanonicalNewsReconcilePlan((message.query as {limit:number}).limit, (message.query as {count:boolean}).count)
      : message.operation === 'attentionRules' ? store.readMemoryAttentionRules()
      : message.operation === 'identityCandidates' ? identitySuggestions((message.query as { limit: number }).limit)
      : message.operation === 'recentPages' ? store.readRecentRecordPages()
      : message.operation === 'recentGrowth' ? readGrowth(db, message.query as GrowthStep)
      : message.operation === 'reviewBoard' ? store.readReviewBoard(message.query as ReviewBoardInput)
      : message.operation === 'libraryReconcilePlan' ? store.planLibraryReconcile(20, false)
      : message.operation==='coverage'?db.transaction(()=>auditWorldViewMemory(db))()
      : message.operation==='sources'?queryWorldViewSources(db,message.query as WorldViewSourceQuery)
      : message.operation==='connections'?worldViewSourceConnections(db,(message.query as WorldViewSourceQuery)?.sourceId||'')
      : message.operation==='catalog'?store.listWorldMemoryObjects(message.query as WorldMemoryCatalogQuery)
      : message.operation==='byIds'?store.withWorldMemoryReadSnapshot(()=>({objects:store.listWorldMemoryObjectsByIds((message.query as WorldMemoryIdsQuery).objectIds),graphRevision:store.getWorldMemoryGraphRevision()}))
      : message.operation==='entityEvidence'?store.readWorldMemoryEntityEvidence((message.query as WorldMemoryIdsQuery).objectIds)
      : store.getWorldMemoryStatus();
    parentPort!.postMessage({ id: message.id, result });
  } catch (error) {
    const failure = error as Error & { statusCode?: number; detail?: unknown };
    parentPort!.postMessage({ id: message.id, error: { message: failure.message, statusCode: failure.statusCode, detail: failure.detail } });
  } finally {
    if(message.operation==='sportsGraphSelection'||message.operation==='deskOwnerWitness'){
      store.configureWorldMemoryTextReader(null);
      message.textKey?.fill(0);
    }
  }
});
parentPort!.on('close', () => { feedIndex.close(); db.close(); });
