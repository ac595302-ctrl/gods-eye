import {echoMemoReason,echoMemoId} from '../../../../shared/echoMemoLifecycle';
import {serverContributionRefusal,serverReceiveRefusal,researchModelsMayReadOnServer} from '../../../../platform/memory/server/adapter/memoryAdapterRoutes';
import {isLegacyDossierSource,isLegacyDossierNamespace} from '../../../../shared/legacyDossierArchive';
import {echoMemoReadRefSchema} from '../../../../shared/echoMemoRead';
import {NOTEPAD_ID,NOTEPAD_SNAPSHOT_LIMIT,notepadReadRefSchema,notepadSaveSchema} from '../../../../shared/notepadRetention';
import {originalWork} from '../../../../platform/workspace/server/originalWorker';
import type {RetainedOriginal} from '../../../../platform/workspace/shared/originals';
import {exportSelectedSource} from '../../../../platform/memory/server/sourceDataExport';
import { fromCanonicalReference } from '../../../ask-ai/server/research/feedSources';
import { retainedFeedArticle } from '../../../global-feed/server/retainedFeedArticle';
import { registerMarketIssuerNewsRoute, registerMarketIssuerRelationshipsRoute, registerMarketIssuerTimelineRoute } from '../../../stock-desk/server/market/issuerRoute';
import { createNewsCollector } from '../../../global-feed/server/ingestion/newsCollector';
import { createNewsAllowance, isNewsVolume } from '../../../global-feed/server/ingestion/newsAllowance';
import { lastForegroundActivityAt, yieldToForeground } from '../../../../server/foregroundPriority';
import { namedBackgroundWork } from '../../../../platform/process/server/backgroundWork';
import { backgroundEnergy } from '../../../../server/power/backgroundEnergy';
import { retryStorageFailedProjections } from '../../../global-feed/server/canonical/storageFailureRetry';
import { UNIFIED_NEWS_SOURCES, discoverGlobalFeedWebContent, fetchUnifiedRssFeed } from '../../../global-feed/server/ingestion/unifiedNewsService';
import { gdeltArticles } from '../../../global-feed/server/ingestion/gdeltDiscovery';
import { createNewsSitemapRegistry } from '../../../global-feed/server/ingestion/newsSitemaps';
import { getWorkspaceDb } from '../../../../platform/workspace/server/workspaceStore';
import {studioRefusal,studioSourcePattern} from '../../../../platform/memory/server/sources/studioRead';
import {completeSourceBody} from '../../../../platform/memory/server/sources/completeSourceBody';
import { mayReadPersonalMarket, personalLists } from '../../../../platform/memory/server/sources/personalMarketSources';
import { PRIVATE_RESEARCH_ATTACHMENT_NAMESPACE } from '../../../../shared/researchMemory';
import { listPrivateResearchOriginals, readPrivateResearchOriginal } from '../../../ask-ai/server/research/privateOriginal';
import { recomputeCanonicalNewsRevisionPlaces } from '../../../../platform/memory/server/articlePlaceMaintenance';
import { timelineDatesFor } from '../../../../shared/memoryTimelineDates';
import { prepareSavedPlaces } from '../../../../platform/memory/server/savedNeuralLayer';
import { MAX_RECORD_PLACE_IDS, recordPlaceFrom } from '../../../../shared/memoryRecordPlaces';
import {registerMemoryArchiveRoutes} from '../../../../platform/memory/server/memoryArchiveRoutes';
import {registerWorldMemoryHierarchyRoutes} from '../../../../platform/memory/server/hierarchy/hierarchyRoutes';
import {registerUnifiedMemorySearchRoute,type UnifiedMemorySearchDeps} from '../../../../platform/memory/server/search/unifiedMemorySearch';
import {registerNewsActorRoutes} from '../../../global-feed/server/canonical/newsActorRoutes';
import {normalizeMemoryProvenance} from '../../../../shared/memoryProvenance';
import {normalizeMemoryGraphSelections} from '../../../../shared/memoryGraphSelection';
import {registerNeuralDiscoveryRoutes} from '../../../neural-map/server/neuralDiscoveryRoutes';
import type { Express, NextFunction, Request, RequestHandler, Response } from 'express';
import express from 'express';
import crypto from 'node:crypto';
import type {
  AgentMemory,
  AgentPlanProposal,
  InvestigationPlanTask,
  IntelRun,
  IntelRunEvent,
  IntelRunMode,
  IntelStageId,
  ModelBenchmarkRecord,
  UserFeedbackEvent,
} from '../../../../types/intelRuntime';
import { isCanonicalNewsProjectionDecision, type CanonicalNewsAdmissionResult, type CanonicalNewsProjectionDecision } from '../../../../types/canonicalNews';
import { admitUnifiedNewsArticle, admitUnifiedNewsArticles, automaticallyProjectUnifiedNewsArticles, automaticallyProjectUnifiedNewsArticlesInSlices } from '../../../global-feed/server/canonical/canonicalNewsBridge';
import { feedPhotoFor, type UnifiedNewsArticle } from '../../../global-feed/server/ingestion/unifiedNewsService';
import { createNewsPhotoKeeper } from '../../../global-feed/server/canonical/newsPhotoKeeper';
import { NEWS_PHOTO_COLD, NewsPhotoStore, newsPhotoColdKind, tierRank } from '../../../../platform/memory/server/newsPhotos';
import { coldLocation, currentColdStorageTransport, memoryColdTierContext, readColdBytes, registerColdKind } from '../../../../platform/memory/server/coldTier/coldTier';
import { readStorageSettings } from '../../../../platform/memory/server/storage/storageSettings';
import { ResearchInlineImages } from '../../../ask-ai/server/research/inlineImages';
import { godsEyeDataDirectory } from '../../../../server/dataDirectory';
import type { ArticleTopicResult } from '../../../global-feed/runtime/canonical-news/canonicalArticleTopics';
import type { WorldMemoryIngestRequest, WorldMemoryIngressEnvelopeV2, WorldMemoryPromotionBatchRequest } from '../../../../types/worldMemory';
import { createWorldMemoryIngressEnvelope } from '../../../unified-memory/runtime/worldMemoryIngressIdentity';
import type { SwarmManifest } from '../../../../types/swarm';
import { isExtendedModelEligible, parseBenchmarkImport } from '../../runtime/settings/modelBenchmarkRegistry';
import { compileInvestigationIR } from '../../compat/runtime/alcoV4Compiler';
import { lintFinalAnswer } from '../../runtime/execution/intelClaimCompiler';
import { ENTITY_EVIDENCE_ID_LIMIT } from '../../../../platform/memory/server/identity/readEntityEvidence';
import { BrowserAccountBroker } from '../../../../platform/browser/server/browserAccountBroker';
import { getIntelRuntimeStore, type IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import {reservedFile, typedFile} from '../../../../platform/memory/server/fileCapture';
import { createBlindTechnicalAudit } from '../../compat/runtime/alcoV4Learning';
import { createHttpRequestLifetime } from '../../../../server/httpRequestLifetime';
import { requireReviewAnswers, requireReviewReceipts, type ReviewOutcome } from '../../../../shared/reviewDecisions';
import { memoryReadsFor } from '../../../../platform/memory/server/sharedMemoryReads';
import {registerGraphReferenceRoute} from '../../../../platform/memory/server/graphReference';
import {registerNewsHandoffRoute} from '../../../global-feed/server/canonical/newsHandoff';
import {repairMarketRecordPresentation} from '../../../stock-desk/server/market/workspaceMemory';
import { SmallPictures } from '../../../../platform/media/server/smallPicture';
import {restoreWithdrawnAppData} from '../../../../platform/memory/server/sources/appDataRestore';
import {
  WORLD_MEMORY_READ_POLICY_PROFILES,
  type WorldMemoryReadPolicyProfile,
} from '../../../unified-memory/runtime/worldMemoryReadPolicy';

const WORLD_MEMORY_OBJECTS_BY_IDS_LIMIT = 200;

function parseIncludeTotalQuery(value: unknown): boolean {
  if (value === '0' || value === 'false') return false;
  return true;
}

function sendTimedWorldMemoryJson(
  req: Request,
  res: Response,
  payload: unknown,
  extra: Record<string, unknown> = {},
  runtimeStore?: IntelRuntimeStore,
) {
  const startedAt = Number((req as Request & { worldMemoryStartedAt?: number }).worldMemoryStartedAt || Date.now());
  const durationMs = Date.now() - startedAt;
  const openTimings = runtimeStore?.consumeOpenTimings();
  res.setHeader('X-World-Memory-Timing', JSON.stringify({
    requestId: res.getHeader('X-Request-Id') || null,
    path: req.path,
    durationMs,
    ...extra,
    ...(openTimings ? {
      constructorMs: openTimings.totalMs,
      pragmaMs: openTimings.pragmaMs,
      vecMs: openTimings.vecMs,
      schemaMs: openTimings.schemaMs,
      migrateMs: openTimings.migrateMs,
      seedMs: openTimings.seedMs,
      mirrorMs: openTimings.mirrorMs,
      reconcileMs: openTimings.reconcileMs,
      leasesMs: openTimings.leasesMs,
    } : {}),
  }));
  res.json(payload);
}

type IntelRuntimeRouteDeps = {
  requireLocalMutation: RequestHandler;
  requireSensitiveRead: RequestHandler;
  store?: IntelRuntimeStore;
  browserBroker?: BrowserAccountBroker;
  /** Canonical search's meaning lane and identity-redirect resolver (optional). */
  memorySearch?: Pick<UnifiedMemorySearchDeps,'semantic'|'resolveRedirects'|'rerank'>;
};

function asyncRoute(handler: (req: Request, res: Response) => Promise<unknown> | unknown): RequestHandler {
  return (req, res, next) => Promise.resolve(handler(req, res)).catch(next);
}

function routeError(error: unknown, res: Response) {
  const rawStatus = Number((error as { statusCode?: unknown })?.statusCode);
  const statusCode = Number.isFinite(rawStatus) && rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
  res.status(statusCode).json({ error: error instanceof Error ? error.message : 'Intel runtime request failed.', detail: (error as { detail?: unknown })?.detail });
}

function runId(req: Request) {
  return String(req.params.id || '').trim();
}

function requireText(value: unknown, label: string) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw Object.assign(new Error(`${label} is required.`), { statusCode: 400 });
  return text;
}

function objectRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw Object.assign(new Error('Canonical News admission requires an article object.'), { statusCode: 400 });
  }
  return value as Record<string, unknown>;
}

function admissionText(record: Record<string, unknown>, key: string, limit: number, fallback = '') {
  const value = record[key];
  return typeof value === 'string' ? value.trim().slice(0, limit) : fallback;
}

function admissionList(record: Record<string, unknown>, key: string, limit = 24) {
  const value = record[key];
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean).slice(0, limit)
    : [];
}

function admissionEnum<T extends string>(record: Record<string, unknown>, key: string, values: readonly T[]): T | undefined {
  const value = record[key];
  return typeof value === 'string' && (values as readonly string[]).includes(value) ? value as T : undefined;
}

function normalizeAdmissionArticle(value: unknown): UnifiedNewsArticle {
  const record = objectRecord(value);
  const title = admissionText(record, 'title', 600);
  if (!title) throw Object.assign(new Error('Canonical News admission requires an article title.'), { statusCode: 400 });
  const link = admissionText(record, 'link', 2_048) || admissionText(record, 'url', 2_048);
  const source = admissionText(record, 'source', 240, 'Unknown publisher');
  const provider = admissionEnum(record, 'provider', ['rss', 'google-news', 'yahoo-finance', 'espn', 'web-discovery', 'custom'] as const) || 'custom';
  const biasRating = admissionEnum(record, 'biasRating', ['far-left', 'left', 'lean-left', 'center', 'lean-right', 'right', 'far-right', 'unknown'] as const);
  const factualityRating = admissionEnum(record, 'factualityRating', ['very-high', 'high', 'mostly-factual', 'mixed', 'low', 'unknown'] as const);
  const sourceRatingBasis = admissionEnum(record, 'sourceRatingBasis', ['registered-source', 'resolved-publisher', 'unavailable'] as const);
  const articleTopics = record.articleTopics && typeof record.articleTopics === 'object' && !Array.isArray(record.articleTopics)
    ? record.articleTopics as ArticleTopicResult
    : undefined;
  return {
    id: admissionText(record, 'id', 240, `${provider}:${link || title}`),
    title,
    link,
    url: admissionText(record, 'url', 2_048, link),
    pubDate: admissionText(record, 'pubDate', 80),
    source,
    sourceId: admissionText(record, 'sourceId', 160, source),
    contentSnippet: admissionText(record, 'contentSnippet', 4_000, title),
    image: admissionText(record, 'image', 2_048),
    category: admissionText(record, 'category', 120, 'world'),
    tags: admissionList(record, 'tags'),
    articleTopics,
    articleTopicCandidates: Array.isArray(record.articleTopicCandidates)
      ? record.articleTopicCandidates.slice(0, 48) as UnifiedNewsArticle['articleTopicCandidates']
      : undefined,
    feedScopeTags: admissionList(record, 'feedScopeTags'),
    publisherDisplayName: admissionText(record, 'publisherDisplayName', 240) || undefined,
    publisherResolution: record.publisherResolution && typeof record.publisherResolution === 'object' && !Array.isArray(record.publisherResolution)
      ? record.publisherResolution as unknown as UnifiedNewsArticle['publisherResolution']
      : undefined,
    rawSourceLabel: admissionText(record, 'rawSourceLabel', 240) || undefined,
    provider,
    sourceUrl: admissionText(record, 'sourceUrl', 2_048) || undefined,
    biasRating,
    factualityRating,
    sourceRatingBasis,
    sourceRatingStatus: admissionEnum(record, 'sourceRatingStatus', ['rated', 'unrated'] as const),
    sourceRatingScope: admissionEnum(record, 'sourceRatingScope', ['source'] as const),
    sourceRatingConfidence: typeof record.sourceRatingConfidence === 'number' && Number.isFinite(record.sourceRatingConfidence)
      ? record.sourceRatingConfidence
      : undefined,
    ownership: admissionText(record, 'ownership', 500) || undefined,
    owner: admissionText(record, 'owner', 240) || undefined,
    coverageClusterId: admissionText(record, 'coverageClusterId', 240) || undefined,
    language: admissionText(record, 'language', 32) || undefined,
  };
}

function requireProjectionDecision(value: unknown): CanonicalNewsProjectionDecision {
  const decision = requireText(value, 'decision');
  if (!isCanonicalNewsProjectionDecision(decision)) {
    throw Object.assign(new Error('Canonical News projection decision must be approve, reject, retry, or revoke.'), { statusCode: 400 });
  }
  return decision;
}

function normalizeScope(value: unknown): IntelRun['scope'] {
  return ['general', 'tactical', 'alco', 'feature', 'news-reader'].includes(String(value))
    ? value as IntelRun['scope']
    : 'general';
}

function normalizeMode(value: unknown): IntelRunMode {
  return ['standard', 'deep_think', 'deep_think_extended', 'v4_preview', 'compare_shadow_gates'].includes(String(value))
    ? value as IntelRunMode
    : 'standard';
}

function normalizeWorldMemoryReadPolicy(value: unknown): WorldMemoryReadPolicyProfile {
  const candidate = typeof value === 'string' ? value.trim() : '';
  return candidate in WORLD_MEMORY_READ_POLICY_PROFILES
    ? candidate as WorldMemoryReadPolicyProfile
    : 'investigative';
}

function defaultProposal(agentName: string, objective: string, index: number): AgentPlanProposal {
  return {
    id: `proposal_${index + 1}`,
    agentName,
    objective,
    evidenceGaps: [`Evidence gap assigned to ${agentName}: ${objective}`],
    proposedQueries: [],
    proposedTools: ['search_web_batch', 'scrape_url', 'read_shared_state'],
    expectedArtifacts: [`${agentName} evidence handoff`],
    dependencies: [],
    risks: ['Source access or provider limits may reduce coverage.', 'Unverified claims must remain explicitly qualified.'],
    stopConditions: ['Expected artifact produced', 'Assigned budget exhausted', 'No material information gain after two query variants'],
    budget: { tokenBudget: 8_000, searchBudget: 6, dollarBudgetUsd: 1.5, wallClockSec: 600, browserSec: 180 },
  };
}

function proposalToTask(proposal: AgentPlanProposal, index: number): InvestigationPlanTask {
  return {
    id: `plan_task_${index + 1}`,
    agentName: proposal.agentName,
    stageId: 'specialist_swarm',
    objective: proposal.objective,
    evidenceGap: proposal.evidenceGaps.join(' '),
    expectedArtifact: proposal.expectedArtifacts[0] || `${proposal.agentName} evidence handoff`,
    proposedQueries: proposal.proposedQueries,
    allowedTools: proposal.proposedTools,
    dependencies: proposal.dependencies,
    parallelSafe: proposal.dependencies.length === 0,
    budget: proposal.budget,
    stopConditions: proposal.stopConditions,
  };
}

export function registerIntelRuntimeRoutes(app: Express, deps: IntelRuntimeRouteDeps) {
  const store = deps.store || getIntelRuntimeStore();
  const memoryReads = memoryReadsFor(store);
  store.articleRecordsReader = (after) => memoryReads.articleRecordsPending(after);
  store.newsReconcilePlan = (limit, count) => memoryReads.newsReconcilePlan(limit, count);
  const broker = deps.browserBroker || new BrowserAccountBroker(store);
  const read = deps.requireSensitiveRead;
  registerMarketIssuerNewsRoute(app, read, memoryReads);
  registerMarketIssuerTimelineRoute(app, read, memoryReads);
  registerMarketIssuerRelationshipsRoute(app, read, memoryReads);
  registerNewsHandoffRoute(app,read,store,memoryReads);
  registerUnifiedMemorySearchRoute(app, read, {
    catalog: (query, signal) => memoryReads.catalog(query as any, signal),
    lexical: (query, options) => memoryReads.lexical(query, options),
    spellings: (query) => memoryReads.spellingVariants(query),
    rerank: deps.memorySearch?.rerank,
    semantic: deps.memorySearch?.semantic,
    resolveRedirects: deps.memorySearch?.resolveRedirects || ((ids) => new Map(ids.map((id) => [id, id]))),
  });
  const mutate = deps.requireLocalMutation;
  registerGraphReferenceRoute(app,read,mutate,store,memoryReads);
  registerMemoryArchiveRoutes(app,store,read,mutate);
  registerWorldMemoryHierarchyRoutes(app,store,read,mutate);
  for(const operation of ['coverage','sources','connections'] as const)app.get(`/api/world-view/${operation}`,read,async(req,res)=>{
    const lifetime=createHttpRequestLifetime(req,res);
    res.setHeader('Cache-Control','no-store');
    try {
      const q=typeof req.query.q==='string'?req.query.q:'';
      const after=typeof req.query.after==='string'?req.query.after:'';
      const sourceId=typeof req.query.sourceId==='string'?req.query.sourceId:'';
      if(q.length>200||after.length>300||sourceId.length>300)return res.status(400).json({error:'World view query is too large.'});
      const value=await memoryReads.worldView(operation,{q,after,sourceId,provenance:req.query.provenance?normalizeMemoryProvenance(JSON.parse(String(req.query.provenance))):undefined},lifetime.signal);
      if(!lifetime.signal.aborted&&!res.destroyed)res.json(value);
    } catch(error:any){if(!lifetime.signal.aborted&&!res.destroyed)res.status(error.statusCode||503).json(error.waiting?{error:'Waiting for another Unified Memory read. Retry shortly.',waiting:true}:{error:error.statusCode===504?'World view read timed out. Retry the read.':'World view read unavailable. Retry the read.'});}
    finally{lifetime.dispose();}
  });

  app.get('/api/intel/runtime/status', read, (_req, res) => {
    res.json({
      ok: true,
      mode: 'embedded-durable',
      databasePath: store.path,
      capabilities: {
        runs: true,
        tasks: true,
        leases: true,
        heartbeats: true,
        checkpoints: true,
        replay: true,
        planApproval: true,
        browserProfiles: true,
        benchmarkRegistry: true,
        v4ReasoningCompiler: true,
        claimLinting: true,
        budgetReservations: true,
        sourceAtlas: true,
        evidenceCache: true,
        shadowEvaluation: true,
        v4CognitiveSupervisor: true,
        v4ComparisonBenchmarks: true,
        v4StandaloneRuntime: true,
        v4DurableMemory: true,
        v4FeedbackAudits: true,
        v4LearningPatches: true,
        v4PromptLab: true,
        immutableSwarmManifests: true,
        frozenRunSwarmSnapshots: true,
        browserAdapterHealth: true,
        distributedBackend: false,
      },
    });
  });

  app.get('/api/intel/swarms', read, (req, res) => {
    res.json({ manifests: store.listSwarmManifests(Number(req.query.limit || 100)) });
  });

  app.post('/api/intel/swarms', mutate, (req, res) => {
    try {
      const manifest = req.body?.manifest as SwarmManifest | undefined;
      const version = store.saveSwarmManifestVersion({
        manifest: manifest as SwarmManifest,
        createdBy: typeof req.body?.createdBy === 'string' ? req.body.createdBy : undefined,
        expectedLatestVersionId: req.body?.expectedLatestVersionId === null || typeof req.body?.expectedLatestVersionId === 'string'
          ? req.body.expectedLatestVersionId
          : undefined,
      });
      res.status(201).json({ version, manifest: store.getSwarmManifest(version.manifestId) });
    } catch (error) { routeError(error, res); }
  });

  app.delete('/api/intel/swarms/:manifestId', mutate, (req, res) => {
    try {
      res.json(store.archiveSwarmManifest(String(req.params.manifestId || '')));
    } catch (error) { routeError(error, res); }
  });

  app.get('/api/intel/swarms/versions/:versionId', read, (req, res) => {
    const version = store.getSwarmManifestVersion(String(req.params.versionId || ''));
    if (!version) return res.status(404).json({ error: 'Swarm manifest version not found.' });
    res.json({ version });
  });

  app.get('/api/intel/swarms/:manifestId', read, (req, res) => {
    const manifest = store.getSwarmManifest(String(req.params.manifestId || ''));
    if (!manifest) return res.status(404).json({ error: 'Swarm manifest not found.' });
    const latestVersion = manifest.latestVersionId ? store.getSwarmManifestVersion(manifest.latestVersionId) : null;
    res.json({ manifest, latestVersion });
  });

  app.get('/api/intel/swarms/:manifestId/versions', read, (req, res) => {
    const manifestId = String(req.params.manifestId || '');
    if (!store.getSwarmManifest(manifestId)) return res.status(404).json({ error: 'Swarm manifest not found.' });
    res.json({ versions: store.listSwarmManifestVersions(manifestId, Number(req.query.limit || 100)) });
  });

  app.get('/api/intel/swarms/selections/:selectionKey', read, (req, res) => {
    const selection = store.getActiveSwarmSelection(String(req.params.selectionKey || ''));
    if (!selection) return res.status(404).json({ error: 'Active Swarm selection not found.' });
    res.json({ selection, version: store.getSwarmManifestVersion(selection.versionId) });
  });

  app.post('/api/intel/swarms/selections/:selectionKey', mutate, (req, res) => {
    try {
      const selection = store.setActiveSwarmSelection(
        String(req.params.selectionKey || ''),
        requireText(req.body?.versionId, 'versionId'),
      );
      res.json({ selection, version: store.getSwarmManifestVersion(selection.versionId) });
    } catch (error) { routeError(error, res); }
  });

  app.get('/api/intel/runs', read, (req, res) => {
    res.json({ runs: store.listRuns({
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      sessionId: typeof req.query.sessionId === 'string' ? req.query.sessionId : undefined,
      limit: Number(req.query.limit || 100),
    }) });
  });

  app.post('/api/intel/runs', mutate, (req, res) => {
    try {
      const modelRoute = requireText(req.body?.modelRoute, 'modelRoute');
      const mode = normalizeMode(req.body?.mode);
      const benchmark = store.getBenchmark(modelRoute);
      if (mode === 'deep_think_extended' && !isExtendedModelEligible(benchmark)) {
        return res.status(409).json({
          error: 'Deep Think–Extended requires a verified Artificial Analysis Intelligence Index score greater than 50.',
          benchmark,
        });
      }
      const run = store.createRun({
        sessionId: typeof req.body?.sessionId === 'string' ? req.body.sessionId : null,
        scope: normalizeScope(req.body?.scope),
        title: requireText(req.body?.title || req.body?.objective, 'title'),
        objective: requireText(req.body?.objective, 'objective'),
        mode,
        modelRoute,
        modelSnapshot: benchmark,
        selectedAgents: Array.isArray(req.body?.selectedAgents) ? req.body.selectedAgents.map(String) : [],
        selectedSkillVersions: Array.isArray(req.body?.selectedSkillVersions) ? req.body.selectedSkillVersions.map(String) : [],
        budget: req.body?.budget && typeof req.body.budget === 'object' ? req.body.budget : undefined,
        metadata: req.body?.metadata && typeof req.body.metadata === 'object' ? req.body.metadata : {},
        swarmManifestVersionId: typeof req.body?.swarmManifestVersionId === 'string' ? req.body.swarmManifestVersionId : null,
        swarmSelectionKey: typeof req.body?.swarmSelectionKey === 'string' ? req.body.swarmSelectionKey : null,
        swarmRunOverrides: req.body?.swarmRunOverrides && typeof req.body.swarmRunOverrides === 'object'
          ? req.body.swarmRunOverrides
          : undefined,
        swarmBudgetOverrides: req.body?.swarmBudgetOverrides && typeof req.body.swarmBudgetOverrides === 'object'
          ? req.body.swarmBudgetOverrides
          : undefined,
        swarmQuantityContext: req.body?.swarmQuantityContext && typeof req.body.swarmQuantityContext === 'object'
          ? req.body.swarmQuantityContext
          : undefined,
      });
      res.status(201).json({ run, swarm: store.getRunSwarmManifest(run.id) });
    } catch (error) {
      routeError(error, res);
    }
  });

  app.get('/api/intel/runs/:id', read, (req, res) => {
    const snapshot = store.getSnapshot(runId(req));
    if (!snapshot) return res.status(404).json({ error: 'Intel run not found.' });
    res.json(snapshot);
  });

  app.get('/api/intel/runs/:id/swarm', read, (req, res) => {
    const run = store.getRun(runId(req));
    if (!run) return res.status(404).json({ error: 'Intel run not found.' });
    res.json({ swarm: store.getRunSwarmManifest(run.id) });
  });

  app.get('/api/intel/runs/:id/swarm/nodes', read, (req, res) => {
    const run = store.getRun(runId(req));
    if (!run) return res.status(404).json({ error: 'Intel run not found.' });
    res.json({ nodes: store.listRunSwarmNodeExecutions(run.id) });
  });

  app.post('/api/intel/runs/:id/swarm/approvals/:nodeId', mutate, (req, res) => {
    try {
      const run = store.getRun(runId(req));
      if (!run) return res.status(404).json({ error: 'Intel run not found.' });
      const decision = req.body?.decision;
      if (decision !== 'approved' && decision !== 'rejected') {
        return res.status(400).json({ error: 'decision must be approved or rejected.' });
      }
      res.json(store.decideRunSwarmApproval({
        runId: run.id,
        nodeId: requireText(req.params.nodeId, 'nodeId'),
        decision,
        actor: typeof req.body?.actor === 'string' && req.body.actor.trim() ? req.body.actor.trim() : 'workspace-operator',
        reason: typeof req.body?.reason === 'string' ? req.body.reason : undefined,
      }));
    } catch (error) {
      routeError(error, res);
    }
  });

  app.post('/api/intel/runs/:id/swarm/nodes/:nodeId/transition', mutate, (req, res) => {
    try {
      const run = store.getRun(runId(req));
      if (!run) return res.status(404).json({ error: 'Intel run not found.' });
      const status = req.body?.status;
      if (!['running', 'completed', 'failed'].includes(status)) {
        return res.status(400).json({ error: 'status must be running, completed, or failed.' });
      }
      res.json({ node: store.transitionRunSwarmNode({
        runId: run.id,
        nodeId: requireText(req.params.nodeId, 'nodeId'),
        status,
        output: req.body?.output,
        error: req.body?.error,
        source: typeof req.body?.source === 'string' ? req.body.source : undefined,
      }) });
    } catch (error) {
      routeError(error, res);
    }
  });

  app.get('/api/intel/runs/:id/reasoning', read, (req, res) => {
    const run = store.getRun(runId(req));
    if (!run) return res.status(404).json({ error: 'Intel run not found.' });
    res.json({ reasoning: store.getLatestReasoningSnapshot(run.id), validation: store.getLatestValidationReport(run.id), blockers: store.getFinalizationBlockers(run.id) });
  });

  app.get('/api/intel/runs/:id/budget', read, (req, res) => {
    const run = store.getRun(runId(req));
    if (!run) return res.status(404).json({ error: 'Intel run not found.' });
    res.json({ budget: run.budget, reservations: store.listBudgetReservations(run.id) });
  });

  app.post('/api/intel/runs/:id/reasoning', mutate, (req, res) => {
    try {
      const run = store.getRun(runId(req));
      if (!run) return res.status(404).json({ error: 'Intel run not found.' });
      res.status(201).json({ reasoning: store.saveReasoningSnapshot({ ...req.body, runId: run.id, budgetProjection: req.body?.budgetProjection || run.budget }) });
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/intel/runs/:id/validation', mutate, (req, res) => {
    try {
      const run = store.getRun(runId(req));
      if (!run) return res.status(404).json({ error: 'Intel run not found.' });
      res.status(201).json({ validation: store.saveClaimValidationReport({ ...req.body, runId: run.id }) });
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/intel/runs/:id/reasoning/compile', mutate, (req, res) => {
    try {
      const snapshot = store.getSnapshot(runId(req));
      if (!snapshot) return res.status(404).json({ error: 'Intel run not found.' });
      const prior = store.getLatestReasoningSnapshot(snapshot.run.id);
      const reasoning = compileInvestigationIR({
        run: snapshot.run,
        meaningState: req.body?.meaningState || snapshot.checkpoint?.meaningState,
        artifacts: snapshot.artifacts,
        answerContract: typeof req.body?.answerContract === 'string' ? req.body.answerContract : undefined,
        revision: (prior?.revision || 0) + 1,
      });
      const saved = store.saveReasoningSnapshot(reasoning);
      const validation = lintFinalAnswer({
        runId: snapshot.run.id,
        revision: saved.revision,
        claims: saved.claims,
        finalAnswer: typeof req.body?.finalAnswer === 'string' ? req.body.finalAnswer : undefined,
        artifacts: snapshot.artifacts,
        objective: snapshot.run.objective,
      });
      store.saveClaimValidationReport(validation);
      saved.selectedSpecialists.forEach((decision) => store.saveRoutingDecision(decision));
      res.status(201).json({ reasoning: saved, validation });
    } catch (error) { routeError(error, res); }
  });

  app.get('/api/intel/runs/:id/events', read, (req, res) => {
    const id = runId(req);
    if (!store.getRun(id)) return res.status(404).json({ error: 'Intel run not found.' });
    const after = Math.max(0, Number(req.query.after || req.headers['last-event-id'] || 0));
    if (!req.headers.accept?.includes('text/event-stream')) return res.json({ events: store.listEvents(id, after) });
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const seenSequences = new Set<number>();
    const writeEvent = (event: IntelRunEvent) => {
      if (seenSequences.has(event.sequence)) return;
      seenSequences.add(event.sequence);
      res.write(`id: ${event.sequence}\n`);
      res.write(`event: ${event.type}\n`);
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    const unsubscribe = store.subscribe(id, writeEvent);
    store.listEvents(id, after).forEach(writeEvent);
    const keepAlive = setInterval(() => res.write(': keep-alive\n\n'), 15_000);
    const detach = () => { clearInterval(keepAlive); unsubscribe(); };
    req.on('close', detach);
    req.socket?.on('close', detach);
  });

  app.post('/api/intel/runs/:id/messages', mutate, (req, res) => {
    try {
      const id = runId(req);
      if (!store.getRun(id)) return res.status(404).json({ error: 'Intel run not found.' });
      const event = store.appendEvent(id, 'run.message', typeof req.body?.role === 'string' ? req.body.role : 'User', requireText(req.body?.content, 'content'), req.body?.metadata);
      res.status(201).json({ event });
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/intel/runs/:id/pause', mutate, (req, res) => {
    try { res.json({ run: store.updateRunStatus(runId(req), 'paused', 'Operator paused the investigation at a safe boundary.') }); }
    catch (error) { routeError(error, res); }
  });
  app.post('/api/intel/runs/:id/resume', mutate, (req, res) => {
    try {
      const id = runId(req);
      const snapshot = store.getSnapshot(id);
      if (!snapshot) return res.status(404).json({ error: 'Intel run not found.' });
      // Resume is a status transition only — it does not hydrate checkpoint state into the
      // V4 executive. Only claim "checkpoint" when one actually exists (INTEL-010 / Fix E).
      const detail = snapshot.checkpoint
        ? 'Operator resumed the investigation from its latest checkpoint.'
        : 'Operator started the investigation run.';
      res.json({ run: store.updateRunStatus(id, 'running', detail) });
    } catch (error) { routeError(error, res); }
  });
  app.post('/api/intel/runs/:id/cancel', mutate, (req, res) => {
    try { res.json({ run: store.updateRunStatus(runId(req), 'cancelled', 'Operator cancelled the investigation; collected artifacts were retained.') }); }
    catch (error) { routeError(error, res); }
  });
  app.post('/api/intel/runs/:id/fail', mutate, (req, res) => {
    try {
      const run = store.updateRunStatus(runId(req), 'failed', typeof req.body?.detail === 'string' ? req.body.detail : 'Intel investigation failed.');
      if (!run) return res.status(404).json({ error: 'Intel run not found.' });
      res.json({ run });
    } catch (error) { routeError(error, res); }
  });
  app.post('/api/intel/runs/:id/finalize', mutate, (req, res) => {
    try {
      const run = store.completeRun(runId(req), typeof req.body?.detail === 'string' ? req.body.detail : 'Intel investigation completed.');
      if (!run) return res.status(404).json({ error: 'Intel run not found.' });
      res.json({ run });
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/intel/runs/:id/plan', mutate, (req, res) => {
    try {
      const run = store.getRun(runId(req));
      if (!run) return res.status(404).json({ error: 'Intel run not found.' });
      if (run.mode !== 'deep_think_extended') return res.status(409).json({ error: 'Plan approval is reserved for Deep Think–Extended runs.' });
      const rawProposals = Array.isArray(req.body?.proposals) ? req.body.proposals : [];
      const proposals: AgentPlanProposal[] = rawProposals.length
        ? rawProposals
        : run.selectedAgents.filter((agent) => !['ALCO', 'The Nexus', 'Vanguard', 'Red Team', 'Dialectical Synthesizer'].includes(agent)).map((agent, index) => defaultProposal(agent, `Investigate the evidence gap assigned to ${agent} for: ${run.objective}`, index));
      const tasks: InvestigationPlanTask[] = Array.isArray(req.body?.tasks) && req.body.tasks.length
        ? req.body.tasks
        : proposals.map(proposalToTask);
      const plan = store.savePlan({
        runId: run.id,
        summary: requireText(req.body?.summary || `Evidence-grounded plan for ${run.title}`, 'summary'),
        vanguardFindings: typeof req.body?.vanguardFindings === 'string' ? req.body.vanguardFindings : 'Vanguard findings were not attached.',
        proposals,
        tasks,
        risks: Array.isArray(req.body?.risks) ? req.body.risks.map(String) : Array.from(new Set(proposals.flatMap((proposal) => proposal.risks))),
        budget: req.body?.budget || {
          tokenBudget: tasks.reduce((sum, task) => sum + task.budget.tokenBudget, 20_000),
          searchBudget: tasks.reduce((sum, task) => sum + task.budget.searchBudget, 5),
          dollarBudgetUsd: tasks.reduce((sum, task) => sum + task.budget.dollarBudgetUsd, 3),
          wallClockSec: Math.max(300, ...tasks.map((task) => task.budget.wallClockSec)),
          browserSec: tasks.reduce((sum, task) => sum + Number(task.budget.browserSec || 0), 0),
        },
      });
      res.status(201).json({ plan, run: store.getRun(run.id) });
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/intel/runs/:id/plan/approve', mutate, (req, res) => {
    try { res.json({ plan: store.approvePlan(runId(req), typeof req.body?.approvedBy === 'string' ? req.body.approvedBy : 'local-operator'), run: store.getRun(runId(req)) }); }
    catch (error) { routeError(error, res); }
  });

  app.post('/api/intel/runs/:id/plan/revise', mutate, (req, res) => {
    try {
      const snapshot = store.getSnapshot(runId(req));
      if (!snapshot?.plan) return res.status(404).json({ error: 'Intel plan not found.' });
      const plan = store.savePlan({
        ...snapshot.plan,
        summary: typeof req.body?.summary === 'string' ? req.body.summary : snapshot.plan.summary,
        tasks: Array.isArray(req.body?.tasks) ? req.body.tasks : snapshot.plan.tasks,
        risks: Array.isArray(req.body?.risks) ? req.body.risks.map(String) : snapshot.plan.risks,
        budget: req.body?.budget || snapshot.plan.budget,
        proposals: snapshot.plan.proposals,
        vanguardFindings: snapshot.plan.vanguardFindings,
        runId: snapshot.run.id,
      });
      res.json({ plan, run: store.getRun(snapshot.run.id) });
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/intel/runs/:id/plan/reject', mutate, (req, res) => {
    try { res.json({ plan: store.rejectPlan(runId(req), typeof req.body?.reason === 'string' ? req.body.reason : ''), run: store.getRun(runId(req)) }); }
    catch (error) { routeError(error, res); }
  });

  app.post('/api/intel/runs/:id/checkpoints', mutate, (req, res) => {
    try {
      const run = store.getRun(runId(req));
      if (!run) return res.status(404).json({ error: 'Intel run not found.' });
      const checkpoint = store.createCheckpoint({
        runId: run.id,
        stageId: (req.body?.stageId || run.activeStage) as IntelStageId,
        blackboard: req.body?.blackboard,
        meaningState: req.body?.meaningState,
        jepaState: req.body?.jepaState,
        budget: req.body?.budget || run.budget,
        browserState: req.body?.browserState,
        providerState: req.body?.providerState,
      });
      res.status(201).json({ checkpoint });
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/intel/runs/:id/artifacts', mutate, (req, res) => {
    try {
      const id = runId(req);
      if (!store.getRun(id)) return res.status(404).json({ error: 'Intel run not found.' });
      const artifact = store.createArtifact({
        runId: id,
        taskId: typeof req.body?.taskId === 'string' ? req.body.taskId : null,
        kind: req.body?.kind || 'evidence',
        title: requireText(req.body?.title, 'title'),
        summary: typeof req.body?.summary === 'string' ? req.body.summary : '',
        payload: req.body?.payload ?? null,
        citations: Array.isArray(req.body?.citations) ? req.body.citations : [],
        sourceRefs: Array.isArray(req.body?.sourceRefs) ? req.body.sourceRefs : [],
        sensitivity: req.body?.sensitivity || 'internal',
      });
      res.status(201).json({ artifact });
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/intel/runtime/tasks/claim', mutate, (req, res) => {
    try {
      const task = store.claimTask(requireText(req.body?.workerId, 'workerId'), Array.isArray(req.body?.allowedStages) ? req.body.allowedStages : [], Number(req.body?.leaseTtlSec || 30));
      res.json({ task });
    } catch (error) { routeError(error, res); }
  });
  app.post('/api/intel/runtime/tasks/:taskId/heartbeat', mutate, (req, res) => {
    const heartbeat = store.heartbeatTask(String(req.params.taskId || ''), requireText(req.body?.leaseToken, 'leaseToken'), Number(req.body?.leaseTtlSec || 30));
    if (!heartbeat) return res.status(409).json({ error: 'Task lease is invalid or expired.' });
    res.json({ task: heartbeat.task, directive: heartbeat.directive });
  });
  app.post('/api/intel/runtime/tasks/:taskId/pause', mutate, (req, res) => {
    const task = store.pauseTask(String(req.params.taskId || ''), requireText(req.body?.leaseToken, 'leaseToken'), req.body?.continuation && typeof req.body.continuation === 'object' ? req.body.continuation : {});
    if (!task) return res.status(409).json({ error: 'Task lease is invalid or expired.' });
    res.json({ task });
  });
  app.post('/api/intel/runtime/tasks/:taskId/complete', mutate, (req, res) => {
    const task = store.completeTask(String(req.params.taskId || ''), requireText(req.body?.leaseToken, 'leaseToken'), Array.isArray(req.body?.artifactIds) ? req.body.artifactIds.map(String) : []);
    if (!task) return res.status(409).json({ error: 'Task lease is invalid or expired.' });
    res.json({ task });
  });
  app.post('/api/intel/runtime/tasks/:taskId/fail', mutate, (req, res) => {
    const task = store.failTask(String(req.params.taskId || ''), requireText(req.body?.leaseToken, 'leaseToken'), req.body?.failure || { type: 'unknown', message: 'Worker failed.', retryable: false });
    if (!task) return res.status(409).json({ error: 'Task lease is invalid or expired.' });
    res.json({ task });
  });

  app.post('/api/intel/runtime/budget/reserve', mutate, (req, res) => {
    try {
      const reservation = store.reserveBudget({ runId: requireText(req.body?.runId, 'runId'), taskId: typeof req.body?.taskId === 'string' ? req.body.taskId : null, idempotencyKey: requireText(req.body?.idempotencyKey, 'idempotencyKey'), amount: req.body?.amount || {} });
      res.status(201).json({ reservation });
    } catch (error) { routeError(error, res); }
  });
  app.post('/api/intel/runtime/budget/:reservationId/settle', mutate, (req, res) => {
    try {
      const reservation = store.settleBudget(String(req.params.reservationId || ''), req.body?.actual || undefined);
      if (!reservation) return res.status(404).json({ error: 'Budget reservation not found or already terminal.' });
      res.json({ reservation });
    } catch (error) { routeError(error, res); }
  });
  app.post('/api/intel/runtime/budget/:reservationId/release', mutate, (req, res) => {
    try {
      const reservation = store.releaseBudget(String(req.params.reservationId || ''), typeof req.body?.reason === 'string' ? req.body.reason : 'released');
      if (!reservation) return res.status(404).json({ error: 'Budget reservation not found or already terminal.' });
      res.json({ reservation });
    } catch (error) { routeError(error, res); }
  });

  app.get('/api/intel/models/benchmarks', read, (_req, res) => res.json({ records: store.listBenchmarks(), extendedThreshold: 50 }));
  app.post('/api/intel/models/benchmarks/import', mutate, (req, res) => {
    try {
      const records = typeof req.body?.content === 'string'
        ? parseBenchmarkImport(req.body.content)
        : Array.isArray(req.body?.records) ? parseBenchmarkImport(JSON.stringify(req.body.records)) : [];
      if (!records.length) return res.status(400).json({ error: 'No benchmark records were supplied.' });
      res.json({ records: store.upsertBenchmarks(records) });
    } catch (error) { routeError(error, res); }
  });

  app.get('/api/intel/source-atlas', read, (req, res) => res.json({ profiles: store.listSourceAuthorityProfiles({
    claimType: typeof req.query.claimType === 'string' ? req.query.claimType : undefined,
    domain: typeof req.query.domain === 'string' ? req.query.domain : undefined,
    status: typeof req.query.status === 'string' ? req.query.status : undefined,
  }) }));
  app.post('/api/intel/source-atlas', mutate, (req, res) => {
    try { res.status(201).json({ profile: store.upsertSourceAuthorityProfile(req.body) }); }
    catch (error) { routeError(error, res); }
  });

  app.get('/api/intel/evidence-cache/:entityKey', read, (req, res) => res.json({ entries: store.listEvidenceCache(String(req.params.entityKey || '')) }));
  app.post('/api/intel/evidence-cache', mutate, (req, res) => {
    try { res.status(201).json({ entry: store.upsertEvidenceCache(req.body) }); }
    catch (error) { routeError(error, res); }
  });
  app.post('/api/intel/evidence-cache/:cacheId/invalidate', mutate, (req, res) => {
    try { res.json({ entry: store.invalidateEvidenceCache(String(req.params.cacheId || ''), typeof req.body?.reason === 'string' ? req.body.reason : 'operator invalidated') }); }
    catch (error) { routeError(error, res); }
  });

  app.post('/api/intel/routing/decisions', mutate, (req, res) => {
    try { res.status(201).json({ decision: store.saveRoutingDecision(req.body) }); }
    catch (error) { routeError(error, res); }
  });
  app.post('/api/intel/models/performance', mutate, (req, res) => {
    try { res.status(201).json({ profile: store.recordModelPerformance(req.body) }); }
    catch (error) { routeError(error, res); }
  });

  app.post('/api/intel/evals/cases', mutate, (req, res) => {
    try { res.status(201).json({ case: store.saveEvaluationCase(req.body) }); }
    catch (error) { routeError(error, res); }
  });
  app.post('/api/intel/evals/runs', mutate, (req, res) => {
    try { res.status(201).json({ run: store.saveEvaluationRun(req.body) }); }
    catch (error) { routeError(error, res); }
  });

  app.post('/api/intel/feedback', mutate, (req, res) => {
    try {
      const runIdValue = requireText(req.body?.runId, 'runId');
      const snapshot = store.getSnapshot(runIdValue);
      if (!snapshot) return res.status(404).json({ error: 'Intel run not found.' });
      const feedback = store.saveFeedbackEvent({
        runId: runIdValue,
        answerId: requireText(req.body?.answerId, 'answerId'),
        runtimeSystem: req.body?.runtimeSystem === 'alco_v5' ? 'alco_v5' : req.body?.runtimeSystem === 'v3' ? 'v3' : 'v4',
        rating: req.body?.rating === 'thumbs_down' || req.body?.rating === 'neutral' ? req.body.rating : 'thumbs_up',
        chips: Array.isArray(req.body?.chips) ? req.body.chips.map(String).slice(0, 20) : [],
        freeText: typeof req.body?.freeText === 'string' ? req.body.freeText.slice(0, 4_000) : null,
        pairVerdict: ['v3', 'v4', 'tie', 'neither'].includes(String(req.body?.pairVerdict)) ? req.body.pairVerdict : null,
        context: {
          taskKind: String(req.body?.context?.taskKind || 'unknown'),
          route: Array.isArray(req.body?.context?.route) ? req.body.context.route.map(String) : snapshot.run.selectedAgents,
          modelRoute: String(req.body?.context?.modelRoute || snapshot.run.modelRoute),
          answerLength: Number(req.body?.context?.answerLength || String(req.body?.answer || '').length),
          latencyMs: Number(req.body?.context?.latencyMs || 0),
          costUsd: Number(req.body?.context?.costUsd || snapshot.run.budget.dollarsUsedUsd || 0),
        },
      });
      const answer = typeof req.body?.answer === 'string'
        ? req.body.answer
        : snapshot.events.find((event) => event.id === feedback.answerId)?.content || '';
      const { audit, patches } = createBlindTechnicalAudit({
        feedback,
        answer,
        validation: snapshot.validation,
        route: feedback.context.route,
        searchCount: snapshot.run.budget.searchesUsed,
        sourceCount: snapshot.artifacts.filter((artifact) => artifact.kind === 'evidence').length,
        contradictionCount: snapshot.reasoning?.contradictions.length || 0,
        latencyMs: feedback.context.latencyMs,
      });
      store.saveTechnicalAudit(audit);
      // Learning patches are returned for operator review — deploy via /api/intel/learning/patches only.
      res.status(201).json({ feedback: store.getFeedbackEvent(feedback.id), audit, patches });
    } catch (error) { routeError(error, res); }
  });

  app.get('/api/intel/feedback', read, (req, res) => {
    res.json({ feedback: store.listFeedbackEvents({
      runId: typeof req.query.runId === 'string' ? req.query.runId : undefined,
      limit: Number(req.query.limit || 100),
    }) });
  });

  app.get('/api/intel/feedback/:id/audit', read, (req, res) => {
    const feedback = store.getFeedbackEvent(String(req.params.id || ''));
    if (!feedback) return res.status(404).json({ error: 'Feedback event not found.' });
    res.json({ feedback, audit: store.getTechnicalAuditByFeedback(feedback.id) });
  });

  app.get('/api/intel/memory', read, (req, res) => {
    res.json({ memories: store.listAgentMemories({
      layer: typeof req.query.layer === 'string' ? req.query.layer as AgentMemory['layer'] : undefined,
      scopeKey: typeof req.query.scopeKey === 'string' ? req.query.scopeKey : undefined,
      projectId: typeof req.query.projectId === 'string' ? req.query.projectId : undefined,
      includeArchived: req.query.includeArchived === '1' || req.query.includeArchived === 'true',
      limit: Number(req.query.limit || 200),
    }) });
  });

  app.post('/api/intel/memory/retrieve', mutate, (req, res) => {
    try {
      res.json(store.retrieveAgentMemoriesWithAudit({
        query: requireText(req.body?.query, 'query'),
        projectId: typeof req.body?.projectId === 'string' ? req.body.projectId : undefined,
        excludedIds: Array.isArray(req.body?.excludedIds) ? req.body.excludedIds.map(String) : [],
        limit: Number(req.body?.limit || 8),
      }));
    } catch (error) { routeError(error, res); }
  });

  app.get('/api/intel/memory/retrieval-events', read, (req, res) => {
    try {
      res.json({ events: store.listMemoryRetrievalEvents(Number(req.query.limit || 20)) });
    } catch (error) { routeError(error, res); }
  });

  app.get('/api/intel/memory/graph', read, (req, res) => {
    try {
      res.json({ graph: store.getAgentMemoryGraph({
        memoryId: typeof req.query.memoryId === 'string' ? req.query.memoryId : undefined,
        query: typeof req.query.query === 'string' ? req.query.query : undefined,
        projectId: typeof req.query.projectId === 'string' ? req.query.projectId : undefined,
        limit: Number(req.query.limit || 12),
      }) });
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/intel/memory', mutate, (req, res) => {
    try {
      const at = new Date().toISOString();
      const memory = store.saveAgentMemory({
        id: typeof req.body?.id === 'string' ? req.body.id : undefined,
        layer: req.body?.layer || 'global_lesson',
        scopeKey: String(req.body?.scopeKey || 'global'),
        title: requireText(req.body?.title, 'title'),
        content: requireText(req.body?.content, 'content'),
        tags: Array.isArray(req.body?.tags) ? req.body.tags.map(String) : [],
        domain: typeof req.body?.domain === 'string' ? req.body.domain : null,
        claimType: typeof req.body?.claimType === 'string' ? req.body.claimType : null,
        projectId: typeof req.body?.projectId === 'string' ? req.body.projectId : null,
        sourceRunIds: Array.isArray(req.body?.sourceRunIds) ? req.body.sourceRunIds.map(String) : [],
        sourceAuditIds: Array.isArray(req.body?.sourceAuditIds) ? req.body.sourceAuditIds.map(String) : [],
        confidence: Math.max(0, Math.min(1, Number(req.body?.confidence ?? 0.6))),
        useCount: Number(req.body?.useCount || 0),
        successCount: Number(req.body?.successCount || 0),
        failureCount: Number(req.body?.failureCount || 0),
        pinned: req.body?.pinned === true,
        archived: req.body?.archived === true,
        containsAuthenticatedContent: req.body?.containsAuthenticatedContent === true,
        expiresAt: typeof req.body?.expiresAt === 'string' ? req.body.expiresAt : null,
        createdAt: typeof req.body?.createdAt === 'string' ? req.body.createdAt : at,
        updatedAt: at,
      });
      res.status(201).json({ memory });
    } catch (error) { routeError(error, res); }
  });

  app.delete('/api/intel/memory/:id', mutate, (req, res) => {
    res.json({ ok: store.deleteAgentMemory(String(req.params.id || ''), String(req.body?.reason || 'operator_deleted')) });
  });

  app.post('/api/intel/memory/reset', mutate, (req, res) => {
    try {
      const deleted = store.resetAgentMemories({
        layer: typeof req.body?.layer === 'string' ? req.body.layer : undefined,
        scopeKey: typeof req.body?.scopeKey === 'string' ? req.body.scopeKey : undefined,
        projectId: typeof req.body?.projectId === 'string' ? req.body.projectId : undefined,
        preservePinned: req.body?.preservePinned !== false,
        reason: typeof req.body?.reason === 'string' ? req.body.reason : 'operator_reset',
      });
      res.json({ deleted });
    } catch (error) { routeError(error, res); }
  });

  app.get('/api/intel/memory/export', read, (_req, res) => {
    const bundle = store.exportAgentMemoryBundle();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="alco-v4-memory-${Date.now()}.json"`);
    res.send(JSON.stringify(bundle, null, 2));
  });

  app.post('/api/intel/memory/import', mutate, (req, res) => {
    try {
      const bundle = req.body?.bundle || req.body;
      const serialized = JSON.stringify(bundle ?? {});
      if (serialized.length > 2_000_000) {
        throw Object.assign(new Error('Import bundle too large'), { statusCode: 413 });
      }
      res.json({ imported: store.importAgentMemoryBundle(bundle, req.body?.replace === true) });
    }
    catch (error) { routeError(error, res); }
  });

  app.post('/api/news/canonical/observations', mutate, (req, res) => {
    try {
      const result = store.ingestCanonicalNewsObservation(req.body);
      res.status(result.created.observation ? 201 : 200).json(result);
    } catch (error) { routeError(error, res); }
  });

  // Canonical admission is an explicit command. Feed/search/read routes do
  // not call this endpoint; Global Feed Save/Review actions do.
  app.post('/api/news/canonical/admit', mutate, (req, res) => {
    try {
      const body = objectRecord(req.body);
      const article = normalizeAdmissionArticle(body.article);
      const topic = requireText(body.topic, 'topic');
      const result: CanonicalNewsAdmissionResult = admitUnifiedNewsArticle(article, { topic, writer: store });
      res.status(result.reused ? 200 : 201).json(result);
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/news/canonical/admit-batch', mutate, (req, res) => {
    try {
      const body = objectRecord(req.body);
      const rawArticles = Array.isArray(body.articles) ? body.articles : [];
      if (!rawArticles.length) {
        throw Object.assign(new Error('Canonical News batch admission requires at least one article.'), { statusCode: 400 });
      }
      if (rawArticles.length > 60) {
        throw Object.assign(new Error('Canonical News batch admission is limited to 60 articles.'), { statusCode: 413 });
      }
      const topic = requireText(body.topic, 'topic');
      const articles = rawArticles.map(normalizeAdmissionArticle);
      const result = admitUnifiedNewsArticles(articles, { topic, limit: 60, writer: store });
      res.status(result.diagnostics.created > 0 ? 201 : 200).json(result);
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/news/canonical/auto-project-batch', mutate, async (req, res) => {
    try {
      const body = objectRecord(req.body);
      const rawArticles = Array.isArray(body.articles) ? body.articles : [];
      if (!rawArticles.length) {
        throw Object.assign(new Error('Canonical News automatic projection requires at least one article.'), { statusCode: 400 });
      }
      if (rawArticles.length > 60) {
        throw Object.assign(new Error('Canonical News automatic projection is limited to 60 articles per request.'), { statusCode: 413 });
      }
      const topic = admissionText(body, 'topic', 120, 'WORLD');
      const articles = rawArticles.map(normalizeAdmissionArticle);
      // One article per event-loop turn, so a 60-article batch no longer holds every other request (23 Nov: 39.6 s).
      const result = await automaticallyProjectUnifiedNewsArticlesInSlices(articles, { topic, limit: 60, writer: store, protect: body.saveForResearch===true, asked: true, onWorked: (ms) => { res.locals.workMs = ms; } });
      res.status(result.diagnostics.promoted > 0 || result.diagnostics.admissionCreated > 0 ? 201 : 200).json(result);
    } catch (error) { routeError(error, res); }
  });

  // Background news collector (Global Feed owner; see newsCollector.ts). Starts only for the app's own store, never
  // for an injected test store, and can be turned off from Global Feed or with GODS_EYE_NEWS_COLLECTOR=off.
  const collectorEnabled = !deps.store && process.env.GODS_EYE_NEWS_COLLECTOR !== 'off';
  // An app whose environment turns it off says so, or a person would only see that no news is kept.
  if (!deps.store && !collectorEnabled) console.warn('Background news collection is off: GODS_EYE_NEWS_COLLECTOR=off is set in the environment of this app.');
  const newsSitemaps = collectorEnabled ? createNewsSitemapRegistry(getWorkspaceDb()) : null;
  const newsAllowance = collectorEnabled ? createNewsAllowance(getWorkspaceDb(), { background: () => backgroundEnergy() === 'normal' }) : undefined;
  const newsCollector = collectorEnabled && newsSitemaps && newsAllowance ? createNewsCollector({
    db: getWorkspaceDb(),
    energy: backgroundEnergy, lastActivityAt: lastForegroundActivityAt, allowance: newsAllowance,
    sources: () => [...UNIFIED_NEWS_SOURCES, ...newsSitemaps.sources(UNIFIED_NEWS_SOURCES)],
    storagePaused: () => store.feedRetention.pressure().paused,
    fetch: (source, signal) => source.id.startsWith('sitemap:') ? newsSitemaps.fetch(source, signal) : fetchUnifiedRssFeed(source, signal),
    upkeep: async (signal, deliver, waiting) => {
      if (store.feedRetention.pressure().paused) return;
      await newsSitemaps.discover(UNIFIED_NEWS_SOURCES, 3, signal);
      // Deliveries the automatic policy approved that stopped on a storage error (disk full, file not openable) go in
      // again once storage is back: bounded, guarded, and only while automatic delivery is on (storageFailureRetry.ts).
      if (deliver && waiting && !signal.aborted) { try { retryStorageFailedProjections(store); } catch (error) { console.warn('Storage-failed deliveries were not retried:', error instanceof Error ? error.message.slice(0, 200) : 'unknown error'); } }
      // Articles still waiting (or failed) join a few at a time while the app runs, not only while Global Feed is open
      // (30 Nov 2026: 3,300 waited). One article per turn; views go first.
      const room = Math.min(waiting, newsAllowance.joinLeft());
      if (deliver && room > 0 && !signal.aborted) { await yieldToForeground(); await store.reconcileCurrentCanonicalNewsAutomaticProjectionInSlices({ limit: room, pause: yieldToForeground }).then((result) => newsAllowance.note(0, result.promoted)).catch(() => undefined); }
    },
    // The collector reads the publishers' own feeds on its schedule, so a watched topic asks the web only. The operator's
    // search reads every feed again and the pictures of sixty articles: 9 s of processor time, 0.7 s this way (1 Dec 2026).
    search: (query, topic, signal) => discoverGlobalFeedWebContent(query, topic, 60, { rapid: true, signal }).then((result) => result.articles),
    discover: (query, topic, signal) => gdeltArticles(query, topic, signal),
    // Delivery one article per turn, views first between them (24 Nov 2026: the unsliced call froze the server).
    // What the day's allowance leaves joins Memory; the rest is kept in the feed, in one commit (newsAllowance.ts).
    admit: (articles, topic, deliver) => namedBackgroundWork('news-collection', async () => {
      if (store.feedRetention.pressure().paused) return 0;
      const joining = deliver ? Math.min(articles.length, newsAllowance.joinLeft()) : 0;
      let created = 0;
      if (joining) {
        const { diagnostics } = await automaticallyProjectUnifiedNewsArticlesInSlices(articles.slice(0, joining), { topic, limit: 60, writer: store, together: true });
        newsAllowance.note(0, diagnostics.promoted);
        created += diagnostics.admissionCreated;
      }
      if (joining < articles.length && !store.feedRetention.pressure().paused) created += store.inOneCommit(() => admitUnifiedNewsArticles(articles.slice(joining), { automatic:true, topic, limit: 60, writer: store })).diagnostics.created;
      return created;
    }),
  }) : null;
  newsCollector?.start();
  // Each newly admitted article's own feed photo, kept compressed in Memory (owner, 12 Dec 2026; newsPhotoKeeper.ts).
  // The app's own store only; GODS_EYE_NEWS_PHOTOS=off turns it off. Older records are not given a photo here.
  const photosEnabled = !deps.store && process.env.GODS_EYE_NEWS_PHOTOS !== 'off';
  const newsPhotos = photosEnabled ? new NewsPhotoStore(getWorkspaceDb()) : null;
  const photoImages = new ResearchInlineImages();
  const newsPhotoKeeper = newsPhotos ? createNewsPhotoKeeper({
    store: newsPhotos,
    feedPhoto: (revision, signal) => feedPhotoFor({ image: revision.imageUrl, link: revision.articleUrl }, signal),
    fetchImage: (url, signal) => photoImages.read(url, signal),
    allowed: () => backgroundEnergy() === 'normal' && !store.feedRetention.pressure().low,
    savingPaused: () => store.feedRetention.pressure().paused,
    dataDirectory: godsEyeDataDirectory(),
    // With the owner's `coldPhotos` switch on and Google Drive connected, a photo goes below card size only once its Drive
    // copy is verified; otherwise the publisher's address is the way back (coldTier.ts, newsPhotos.ts).
    mayShrink: (sha256) => {
      const db = getWorkspaceDb(), settings = readStorageSettings(db);
      return settings.coldPhotos !== 'on' || !currentColdStorageTransport() || Boolean(coldLocation(db, NEWS_PHOTO_COLD.table, NEWS_PHOTO_COLD.column, sha256));
    },
    coldCopy: async (sha256, signal) => {
      const db = getWorkspaceDb();
      if (!coldLocation(db, NEWS_PHOTO_COLD.table, NEWS_PHOTO_COLD.column, sha256)) return null;
      const context = memoryColdTierContext(store);
      try { return (await readColdBytes(db, context, NEWS_PHOTO_COLD.table, NEWS_PHOTO_COLD.column, sha256, signal)) ?? null; } finally { context.memoryKey?.fill(0); }
    },
  }) : null;
  if (newsPhotos) registerColdKind(newsPhotoColdKind());
  newsPhotoKeeper?.start();
  const smallPhotos = new SmallPictures();
  app.get('/api/news/canonical/revisions/:id/photo', read, async (req, res) => {
    const id = String(req.params.id || '').slice(0, 200);
    let photo = newsPhotos?.photo(id);
    if (!photo) return void res.status(404).json({ error: 'This article has no kept photo.' });
    // Kept photos shrink with age (newsPhotos.ts). A view gets the kept copy at once and a better copy is made from the
    // publisher's (else Google Drive's) photo for the next look. Only a 32 px preview, too small to show, waits for it (up to
    // 2 s); a detail view whose copy loaded smaller than its box asks again with sharp=1, which waits up to 3 s.
    const small = req.query.size === 'small', want = small ? 'thumb' as const : 'full' as const;
    const upgrade = newsPhotoKeeper?.ensure(id, want).catch(() => null);
    const waitMs = req.query.sharp === '1' ? 3_000 : photo.tier === 'preview' ? (small ? 1_500 : 2_000) : 0;
    if (upgrade && waitMs && tierRank(photo.tier) < tierRank(want)) {
      const better = await Promise.race([upgrade, new Promise<null>((done) => setTimeout(() => done(null), waitMs).unref?.())]);
      if (better) photo = better;
    }
    const kept = photo, tag = `"${kept.sha256}-${kept.tier}${small ? '-small' : ''}"`;
    if (req.headers['if-none-match'] === tag) return void res.status(304).end();
    const shown = small ? await smallPhotos.read(`${kept.sha256}-${kept.tier}`, async () => ({ bytes: kept.data, mime: kept.mime })) : { bytes: kept.data, mime: kept.mime };
    res.setHeader('Content-Type', shown.mime); res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox"); res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    // Asked again each time (a 304 when the same): the kept size changes with use and age.
    res.setHeader('Cache-Control', 'private, no-cache'); res.setHeader('ETag', tag);
    res.send(shown.bytes);
  });
  app.get('/api/news/photos', read, (_req, res) => {
    if (!newsPhotoKeeper) return void res.status(404).json({ error: 'Article photos are not kept in this process.' });
    res.json(newsPhotoKeeper.status());
  });
  app.get('/api/news/collector', read, (_req, res) => {
    if (!newsCollector) return void res.status(404).json({ error: 'The background news collector is not running in this process.' });
    res.json(newsCollector.status());
  });
  app.put('/api/news/collector', mutate, (req, res) => {
    if (!newsCollector) return void res.status(404).json({ error: 'The background news collector is not running in this process.' });
    newsCollector.settings({ enabled: typeof req.body?.enabled === 'boolean' ? req.body.enabled : undefined, deliver: typeof req.body?.deliver === 'boolean' ? req.body.deliver : undefined, volume: isNewsVolume(req.body?.volume) ? req.body.volume : undefined });
    res.json(newsCollector.status());
  });
  app.post('/api/news/collector/run', mutate, async (_req, res) => {
    if (!newsCollector) return void res.status(404).json({ error: 'The background news collector is not running in this process.' });
    try { await newsCollector.runOnce(); res.json(newsCollector.status()); } catch (error) { routeError(error, res); }
  });

  app.post('/api/news/canonical/auto-project-current', mutate, async (req, res) => {
    try {
      // Same reconcile, one projection per event-loop turn; concurrent calls share the running one. Views go first
      // between projections; this route is background work itself (foregroundPriority.ts), so it never waits for itself.
      const result = await store.reconcileCurrentCanonicalNewsAutomaticProjectionInSlices({
        limit: Number(req.body?.limit || 20),
        pause: () => yieldToForeground({ maxWaitMs: 1_000 }),
      });
      res.json(result);
    } catch (error) { routeError(error, res); }
  });

  // Live Wire and map share one bounded, policy-checked projection of the
  // canonical collector. No publisher request, model call or retained write.
  app.get('/api/news/canonical/live', read, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const references = await memoryReads.liveFeed(lifetime.signal);
      lifetime.signal.throwIfAborted();
      const articles = references.map(ref => retainedFeedArticle(fromCanonicalReference(ref)));
      res.setHeader('Cache-Control', 'no-store');
      res.json({ version: 1, articles, checkedAt: Date.now() });
    } catch (error) { if (!lifetime.signal.aborted) routeError(error, res); }
    finally { lifetime.dispose(); }
  });

  app.get('/api/news/canonical/articles', read, (req, res) => {
    try {
      res.json(store.listCanonicalNewsArticles({
        query: typeof req.query.query === 'string' ? req.query.query : undefined,
        topic: typeof req.query.topic === 'string' ? req.query.topic : undefined,
        limit: Number(req.query.limit || 100),
        offset: Number(req.query.offset || 0),
      }));
    } catch (error) { routeError(error, res); }
  });

  app.get('/api/news/canonical/projections', read, (req, res) => {
    try {
      res.json(store.getCanonicalNewsProjectionQueue({
        status: typeof req.query.status === 'string' ? req.query.status : 'pending',
        reviewStatus: typeof req.query.reviewStatus === 'string' ? req.query.reviewStatus : undefined,
        query: typeof req.query.query === 'string' ? req.query.query : undefined,
        sort: typeof req.query.sort === 'string' ? req.query.sort : undefined,
        cursor: typeof req.query.cursor === 'string' ? req.query.cursor : undefined,
        includeId: typeof req.query.includeId === 'string' ? req.query.includeId : undefined,
        limit: Number(req.query.limit || 50),
      }));
    } catch (error) { routeError(error, res); }
  });

  app.get('/api/news/canonical/projections/summary', read, (_req, res) => {
    try {
      res.json(store.getCanonicalNewsProjectionQueueSummary());
    } catch (error) { routeError(error, res); }
  });

  registerNewsActorRoutes(app,store,read,mutate,memoryReads);

  app.post('/api/news/canonical/revisions/places/recompute', mutate, async (req, res) => {
    try {
      res.json(await recomputeCanonicalNewsRevisionPlaces(store, {
        dryRun: req.body?.dryRun !== false,
        limit: Number(req.body?.limit || 200),
        cursor: typeof req.body?.cursor === 'string' ? req.body.cursor : undefined,
      }));
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/news/canonical/revisions/topics/recompute', mutate, (req, res) => {
    try {
      res.json(store.recomputeCanonicalNewsRevisionTopics({
        dryRun: req.body?.dryRun !== false,
        limit: Number(req.body?.limit || 500),
        cursor: typeof req.body?.cursor === 'string' ? req.body.cursor : undefined,
      }));
    } catch (error) { routeError(error, res); }
  });

  app.get('/api/news/canonical/projections/:id', read, (req, res) => {
    try {
      const detail = store.getCanonicalNewsProjectionDetail(requireText(req.params.id, 'projection id'));
      if (!detail) throw Object.assign(new Error('Canonical News projection was not found.'), { statusCode: 404 });
      res.json(detail);
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/news/canonical/projections/:id/review', mutate, (req, res) => {
    try {
      const result = store.reviewCanonicalNewsProjection(
        requireText(req.params.id, 'projection id'),
        {
          decision: requireProjectionDecision(req.body?.decision),
          actor: typeof req.body?.actor === 'string' ? req.body.actor : '',
          operatorLabel: typeof req.body?.operatorLabel === 'string' ? req.body.operatorLabel : '',
          reason: typeof req.body?.reason === 'string' ? req.body.reason : '',
          expectedRecovery: req.body?.expectedRecovery,
        },
      );
      res.status(result.replayed ? 200 : 201).json(result);
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/news/canonical/projections/:id/promote', mutate, (req, res) => {
    try {
      const result = store.promoteCanonicalNewsProjection(
        requireText(req.params.id, 'projection id'),
        {
          actor: typeof req.body?.actor === 'string' ? req.body.actor : '',
          operatorLabel: typeof req.body?.operatorLabel === 'string' ? req.body.operatorLabel : '',
          reason: typeof req.body?.reason === 'string' ? req.body.reason : '',
        },
      );
      res.status(result.replayed ? 200 : 201).json(result);
    } catch (error) { routeError(error, res); }
  });

  app.get('/api/world-memory/status', read, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try { const status = await memoryReads.status(lifetime.signal); if (!lifetime.signal.aborted) res.json({ status }); }
    catch (error) { if (!lifetime.signal.aborted) routeError(error, res); }
    finally { lifetime.dispose(); }
  });

  app.get('/api/world-memory/revision', read, (_req, res) => {
    try { res.json({ graphRevision: store.getWorldMemoryGraphRevision() }); }
    catch (error) { routeError(error, res); }
  });

  app.get('/api/world-memory/sources/:id/intelligence', read, (req, res) => {
    try {
      const sourceId = requireText(req.params?.id, 'source id');
      const intelligence = store.getWorldMemorySourceIntelligence(sourceId);
      if (!intelligence) throw Object.assign(new Error('World memory source not found.'), { statusCode: 404 });
      res.json({ sourceId, ...intelligence });
    } catch (error) { routeError(error, res); }
  });

  app.get('/api/world-memory/identity-candidates', read, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const page = await memoryReads.libraryReview({ view: 'mentions', input: {
        status: typeof req.query.status === 'string' ? req.query.status : 'review',
        limit: Number(req.query.limit || 100),
        cursor: typeof req.query.cursor === 'string' ? req.query.cursor : undefined,
      } }, lifetime.signal);
      if (!lifetime.signal.aborted) res.json(page);
    } catch (error) { if (!lifetime.signal.aborted) routeError(error, res); }
    finally { lifetime.dispose(); }
  });

  app.get('/api/world-memory/identity-candidates/objects', read, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try { operatorOnly(req, 'Reviewing identity candidates'); const candidates = await memoryReads.identityCandidates(Number(req.query.limit || 100), lifetime.signal); if (!lifetime.signal.aborted) res.json({ candidates }); }
    catch (error) { if (!lifetime.signal.aborted) routeError(error, res); }
    finally { lifetime.dispose(); }
  });

  app.post('/api/world-memory/identity-candidates/:id/merge', mutate, (req, res) => {
    try {
      const candidateId = requireText(req.params?.id, 'identity candidate id');
      const result = store.mergeWorldMemoryIdentityCandidate(candidateId, {
        actor: typeof req.body?.actor === 'string' ? req.body.actor : 'operator',
        reason: typeof req.body?.reason === 'string' ? req.body.reason : 'identity_candidate_approval',
      });
      res.json(result);
    } catch (error) { routeError(error, res); }
  });

  app.patch('/api/world-memory/identity-candidates/:id', mutate, (req, res) => {
    try {
      const candidateId = requireText(req.params?.id, 'identity candidate id');
      const status = String(req.body?.status || '');
      if (!['review', 'rejected', 'merged'].includes(status)) throw Object.assign(new Error('Unsupported identity candidate status.'), { statusCode: 400 });
      const candidate = store.reviewWorldMemoryIdentityCandidate(candidateId, status as 'review' | 'rejected' | 'merged');
      res.json({ candidate });
    } catch (error) { routeError(error, res); }
  });

  app.get('/api/world-memory/confidence/:targetType/:targetId', read, (req, res) => {
    try {
      const targetType = requireText(req.params.targetType, 'target type');
      if (targetType !== 'object' && targetType !== 'relation') {
        throw Object.assign(new Error('Confidence target type must be object or relation.'), { statusCode: 400 });
      }
      res.json(store.getWorldMemoryConfidenceScorecard(
        targetType,
        requireText(req.params.targetId, 'target id'),
      ));
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/world-memory/confidence/contributions', mutate, (req, res) => {
    try {
      const result = store.upsertWorldMemoryConfidenceContribution({
        ...req.body,
        targetType: requireText(req.body?.targetType, 'targetType') as any,
        targetId: requireText(req.body?.targetId, 'targetId'),
        contributionType: requireText(req.body?.contributionType, 'contributionType') as any,
      });
      res.status(201).json(result);
    } catch (error) { routeError(error, res); }
  });

  app.delete('/api/world-memory/confidence/contributions/:id', mutate, (req, res) => {
    try {
      if (!store.deleteWorldMemoryConfidenceContribution(requireText(req.params.id, 'contribution id'))) {
        throw Object.assign(new Error('Confidence contribution was not found.'), { statusCode: 404 });
      }
      res.json({ ok: true });
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/world-memory/legacy-dossier/archive',mutate,(req,res)=>{
    try{
      if(/^Bearer\s+gek_v1\./i.test(req.get('authorization')||''))throw Object.assign(Error('A dossier archive requires the local operator.'),{statusCode:403});
      const refusal=serverContributionRefusal('report-studio')||serverReceiveRefusal('report-studio');
      if(refusal)throw Object.assign(Error(refusal),{statusCode:403});
      const receipt=store.retainLegacyDossierArchive(req.body);
      res.setHeader('Cache-Control','no-store');
      res.json(receipt);
    }catch(error){routeError(error,res);}
  });

  app.post('/api/world-memory/ingest-v2', mutate, (req, res) => {
    try {
      const envelope = req.body as Partial<WorldMemoryIngressEnvelopeV2>;
      if (!envelope || typeof envelope !== 'object' || !envelope.packet || typeof envelope.packet !== 'object') {
        throw Object.assign(new Error('World Memory V2 ingress envelope is required.'), { statusCode: 400 });
      }
      if(envelope.packet.sourceApp==='lens-findings'||String(envelope.packet.id||'').trim().startsWith('wm_app_data_lens-findings_')||
         envelope.packet.metadata?.recordType==='image_finding')throw Object.assign(Error('Save this picture in Lens.'),{statusCode:409});
      if(envelope.packet.sourceApp==='notepad-notes'&&envelope.packet.metadata?.notepadOwnerVersion!==undefined)throw Object.assign(Error('Use the Notepad snapshot owner.'),{statusCode:403});
      if(reservedFile(envelope.packet) && /^Bearer gek_v1\./i.test(req.get('authorization')||''))
        throw Object.assign(Error('Saving Files requires the local operator.'),{statusCode:403});
      const result = envelope.producerId==='legacy-client-bridge'&&(envelope.packet.sourceApp==='files'||envelope.packet.sourceKind==='app_data'&&envelope.packet.metadata?.adapterContract==='unified-memory-adapter/v1')
        ? store.retainLibraryCapture(envelope as WorldMemoryIngressEnvelopeV2)
        : store.retainSourceCapture(envelope as WorldMemoryIngressEnvelopeV2);
      if ('skipped' in result) {
        throw Object.assign(new Error('This saved-file revision is stale or withdrawn; its existing record was preserved.'), { statusCode: 409 });
      }
      res.status(result.replayed ? 200 : 201).json(result);
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/world-memory/library/captures',mutate,(req,res)=>{
    try{
      if(/^Bearer gek_v1\./i.test(req.get('authorization')||''))throw Object.assign(Error('File migration requires the local operator.'),{statusCode:403});
      const envelope=req.body as WorldMemoryIngressEnvelopeV2,packet=envelope?.packet;
      if(envelope?.producerId!=='legacy-client-bridge'||packet?.sourceApp!=='files'||packet?.sourceKind!=='app_data'||
        (!typedFile(packet)&&!/^wm_app_data_files_[a-zA-Z0-9-]{1,180}$/.test(packet.id||''))||
        typeof packet.text!=='string'||Buffer.byteLength(packet.text)>(typedFile(packet)?1024*1024:250000))
        throw Object.assign(Error('Invalid saved-file migration.'),{statusCode:400});
      const saved=store.retainLibraryCapture(envelope);
      if(!('skipped' in saved)&&!saved.result)
        throw Object.assign(Error('This saved file is not current. Its browser copy was preserved.'),{statusCode:saved.receipt.status==='processing'?503:409});
      res.json(saved);
    }catch(error){routeError(error,res);}
  });

  app.get('/api/news/canonical/articles/:id/revisions',read,(req,res)=>{
    try{res.setHeader('Cache-Control','no-store');res.json({revisions:store.readArticleRevisions(String(req.params.id).slice(0,200))});}catch(error){routeError(error,res);}
  });

  app.get('/api/world-memory/flow-summary',read,async(req,res)=>{
    const lifetime=new AbortController(),abort=()=>lifetime.abort();
    req.once('aborted',abort);
    try{res.setHeader('Cache-Control','no-store');const summary=await memoryReads.flowSummary(lifetime.signal);if(!lifetime.signal.aborted)res.json(summary);}
    catch(error){if(!lifetime.signal.aborted)routeError(error,res);}
    finally{req.off('aborted',abort);}
  });

  app.get('/api/world-memory/library/origins',read,async(req,res)=>{
    const lifetime=new AbortController(),abort=()=>lifetime.abort();req.once('aborted',abort);
    try{
      const after=req.query.after??'';
      if(typeof after!=='string'||after.length>200)throw Object.assign(Error('Invalid origin page.'),{statusCode:400});
      res.setHeader('Cache-Control','no-store');
      if(req.query.exists==='1')return void res.json({exists:store.hasLiveMemorySource()});
      const page=await memoryReads.originPage(after,lifetime.signal);
      if(!lifetime.signal.aborted)res.json(req.query.counts==='1'?page:{origins:page.origins,next:page.next});
    }catch(error){if(!lifetime.signal.aborted)routeError(error,res);}
    finally{req.off('aborted',abort);}
  });

  app.post('/api/world-memory/library/reconcile',mutate,async(req,res)=>{
    try{if(/^Bearer gek_v1\./i.test(req.get('authorization')||''))throw Object.assign(Error('Library migration requires the local operator.'),{statusCode:403});const plan=await memoryReads.libraryReconcilePlan();const result=store.reconcileLibrarySources(20,plan);
      // Bounded presentation repair of older Stock Desk records (readable text, provider names).
      let marketRepair={snapshots:0,instruments:0,more:false};try{marketRepair=repairMarketRecordPresentation(store,60);}catch(error){console.warn('[library] Stock Desk presentation repair skipped.',error);}
      // Bounded typing of older News article records (subtype news_article).
      let typedArticles=0;try{typedArticles=store.typeNewsArticleRecords(2000);}catch(error){console.warn('[library] Article typing skipped.',error);}
      res.json({...result,marketRepair,typedArticles,hasMore:Boolean((result as any).hasMore||marketRepair.more||typedArticles>=2000)});}catch(error){routeError(error,res);}
  });

  app.get('/api/world-memory/ingress-receipts/:idempotencyKey', read, (req, res) => {
    try {
      const receipt = store.getWorldMemoryIngressReceipt(requireText(req.params.idempotencyKey, 'idempotency key'));
      if (!receipt) throw Object.assign(new Error('World Memory ingress receipt not found.'), { statusCode: 404 });
      res.json({ receipt });
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/world-memory/promotion-batches', mutate, (req, res) => {
    try {
      const result = store.commitWorldMemoryPromotionBatch(req.body as WorldMemoryPromotionBatchRequest);
      res.status(result.replayed ? 200 : 201).json(result);
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/world-memory/ingest', mutate, (req, res) => {
    try {
      if(req.body?.legacyDossierArchive!==undefined)throw Object.assign(Error('Use the private Report Studio archive owner.'),{statusCode:403});
      const packet = (req.body?.packet || req.body) as Partial<WorldMemoryIngestRequest>;
      if (!packet || typeof packet !== 'object') throw Object.assign(new Error('World memory packet is required.'), { statusCode: 400 });
      const normalizedPacket: WorldMemoryIngestRequest = {
        ...packet,
        title: requireText(packet.title || `${packet.sourceApp || 'manual'} memory packet`, 'title'),
        sourceApp: String(packet.sourceApp || 'manual'),
        sourceKind: (packet.sourceKind || 'manual_packet') as WorldMemoryIngestRequest['sourceKind'],
        text: typeof packet.text === 'string' ? packet.text : undefined,
        chunks: Array.isArray(packet.chunks) ? packet.chunks : undefined,
        tags: Array.isArray(packet.tags) ? packet.tags.map(String) : [],
        labels: Array.isArray(packet.labels) ? packet.labels.map(String) : [],
        entities: Array.isArray(packet.entities) ? packet.entities.map(String) : [],
        metadata: packet.metadata && typeof packet.metadata === 'object' ? packet.metadata : {},
      };
      const ingress = store.ingestWorldMemoryEnvelopeV2(createWorldMemoryIngressEnvelope(normalizedPacket), { clientSubmission: true });
      if (!ingress.result) throw Object.assign(new Error('World Memory ingress is still processing; retry the request.'), { statusCode: 503 });
      res.status(ingress.replayed ? 200 : 201).json(ingress.result);
    } catch (error) { routeError(error, res); }
  });

  const notepadAuthority=(req:Request,writing=false)=>{
    if(/^Bearer gek_v1\./i.test(req.get('authorization')||''))throw Object.assign(Error('Notepad retention requires the local operator.'),{statusCode:403});
    const refusal=writing?serverContributionRefusal('notepad-notes'):serverReceiveRefusal('notepad');
    if(refusal)throw Object.assign(Error(refusal),{statusCode:403});
  };
  app.get('/api/world-memory/notepad/scope',read,(req,res)=>{
    try{
      notepadAuthority(req);
      const id=requireText(req.query.noteId,'note ID');
      if(!NOTEPAD_ID.test(id))throw Object.assign(Error('Invalid note identity.'),{statusCode:400});
      res.setHeader('Cache-Control','no-store');res.json(store.resolveNotepadScope(id));
    }catch(error){routeError(error,res);}
  });
  app.post('/api/world-memory/notepad/open',read,(req,res)=>{
    try{
      notepadAuthority(req);
      const parsed=notepadReadRefSchema.safeParse(req.body);
      if(!parsed.success)throw Object.assign(Error('Invalid saved note reference.'),{statusCode:400});
      const result=store.openNotepadSnapshot(parsed.data);
      notepadAuthority(req);res.setHeader('Cache-Control','no-store');res.json(result);
    }catch(error){routeError(error,res);}
  });
  app.post('/api/world-memory/notepad/save',mutate,express.raw({type:'application/octet-stream',limit:NOTEPAD_SNAPSHOT_LIMIT}), (req,res)=>{
    try{
      notepadAuthority(req,true);
      if(!Buffer.isBuffer(req.body)||req.body.length>NOTEPAD_SNAPSHOT_LIMIT)throw Object.assign(Error('Invalid complete snapshot.'),{statusCode:400});
      let input:unknown;try{input=JSON.parse(req.body.toString('utf8'));}catch{throw Object.assign(Error('Invalid complete snapshot.'),{statusCode:400});}
      const parsed=notepadSaveSchema.safeParse(input);
      if(!parsed.success)throw Object.assign(Error('Invalid or oversized note. Its existing copy is preserved.'),{statusCode:400});
      res.setHeader('Cache-Control','no-store');res.status(201).json(store.saveNotepadSnapshot(parsed.data,researchModelsMayReadOnServer('notepad')));
    }catch(error){routeError(error,res);}
  });

  const echoReadAuthority=(req:Request)=>{
    if(/^Bearer gek_v1\./i.test(req.get('authorization')||''))throw Object.assign(Error('Saved memos require the local operator.'),{statusCode:403});
    const refusal=serverReceiveRefusal('echo');
    if(refusal)throw Object.assign(Error(refusal),{statusCode:403});
  };
  app.post('/api/world-memory/echo-memos/list',read,async(req,res)=>{
    const lifetime=createHttpRequestLifetime(req,res);
    try{
      echoReadAuthority(req);
      const offset=Number(req.body?.offset??0);
      if(!Number.isSafeInteger(offset)||offset<0||offset>3000)throw Object.assign(Error('Invalid memo page.'),{statusCode:400});
      const page=await memoryReads.catalog({collection:'all',subtypes:['memo'],provenance:{apps:['files']},limit:30,offset,includeTotal:false,includeRelations:false,policyProfile:'operator-catalog'},lifetime.signal);
      if(lifetime.signal.aborted)return;
      echoReadAuthority(req);
      const rows=page.objects.flatMap(object=>{
        const parsed=echoMemoReadRefSchema.safeParse({recordId:object.id,sourceId:object.metadata.originSourceId,namespace:object.metadata.payloadNamespace});
        const row=parsed.success?store.readEchoMemoHeader(parsed.data):null;
        return row?[row]:[];
      });
      res.setHeader('Cache-Control','no-store');
      res.json({items:rows,next:page.hasMore&&offset<3000?offset+30:null,inaccessible:page.objects.length-rows.length});
    }catch(error){if(!lifetime.signal.aborted)routeError(error,res);}finally{lifetime.dispose();}
  });
  app.post('/api/world-memory/echo-memos/open',read,(req,res)=>{
    try{
      echoReadAuthority(req);
      const parsed=echoMemoReadRefSchema.safeParse(req.body);
      if(!parsed.success)throw Object.assign(Error('Invalid memo reference.'),{statusCode:400});
      const display=store.readEchoMemo(parsed.data);
      echoReadAuthority(req);res.setHeader('Cache-Control','no-store');res.json(display);
    }catch(error){routeError(error,res);}
  });
  app.post('/api/world-memory/echo-memos/check',read,(req,res)=>{
    try{
      echoReadAuthority(req);
      const parsed=echoMemoReadRefSchema.safeParse(req.body?.ref);
      if(!parsed.success||!parsed.data.pin)throw Object.assign(Error('Invalid memo edition.'),{statusCode:400});
      const display=store.checkEchoMemo(parsed.data,req.body?.original);
      echoReadAuthority(req);res.setHeader('Cache-Control','no-store');res.json(display);
    }catch(error){routeError(error,res);}
  });
  app.get('/api/world-memory/echo-memos/audio',read,async(req,res)=>{
    const lifetime=createHttpRequestLifetime(req,res);
    try{
      echoReadAuthority(req);
      const parsed=echoMemoReadRefSchema.safeParse(req.query);
      if(!parsed.success||!parsed.data.pin)throw Object.assign(Error('Invalid recording edition.'),{statusCode:400});
      const before=store.readEchoMemo(parsed.data);
      if(before.audio.state!=='available'||before.audio.grant!==req.get('X-Echo-Edition'))throw Object.assign(Error('The recording is unavailable.'),{statusCode:409});
      // Reuse the exact original owner, with its decryption and byte digest check.
      const {original,bytes}=await originalWork<{original:RetainedOriginal;bytes:Uint8Array}>({operation:'content',id:before.audio.id},lifetime.signal);
      if(lifetime.signal.aborted)return;
      echoReadAuthority(req);
      const after=store.readEchoMemo(parsed.data);
      if(after.audio.state!=='available'||after.audio.grant!==before.audio.grant||after.audio.id!==original.id||after.audio.sha256!==original.sha256||
        original.trashedAt||original.role||!original.mimeType.startsWith('audio/')||bytes.byteLength!==original.bytes)
        throw Object.assign(Error('Recording access changed.'),{statusCode:409});
      res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");res.setHeader('Content-Disposition','inline');
      res.type(original.mimeType).send(Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength));
    }catch(error){if(!lifetime.signal.aborted)routeError(error,res);}finally{lifetime.dispose();}
  });
  app.post('/api/world-memory/echo-memo-lifecycle',read,(req,res)=>{
    try{
      if(/^Bearer gek_v1\./i.test(req.get('authorization')||''))throw Object.assign(Error('Reading memo status requires the local operator.'),{statusCode:403});
      const ids=req.body?.ids;
      if(!Array.isArray(ids)||ids.length<1||ids.length>80||!ids.every(echoMemoId))throw Object.assign(Error('Name up to 80 memo IDs.'),{statusCode:400});
      res.setHeader('Cache-Control','no-store');
      const localOnly=['files','echo-memos'].some(app=>serverContributionRefusal(app)?.startsWith('Saving to Memory is off'));
      res.json({items:[...new Set<string>(ids)].map(id=>({...store.echoMemoLifecycle(id),localOnly}))});
    }catch(error){routeError(error,res);}
  });

  const deleteWorldMemorySource = (req: Request, res: Response) => {
    try {
      const sourceId = requireText(req.params?.id, 'source id');
      const reason=typeof req.body?.reason==='string'?req.body.reason:'client_source_removed';
      const hard=req.query?.hard==='1'||req.query?.hard==='true'||req.body?.hard===true;
      if(echoMemoReason(reason)&&/^Bearer gek_v1\./i.test(req.get('authorization')||''))throw Object.assign(Error('Changing a memo requires the local operator.'),{statusCode:403});
      const deleted=echoMemoReason(reason)?store.withdrawEchoMemo(sourceId,reason,hard):store.deleteWorldMemorySource(sourceId,{reason,hard});
      if (!deleted) throw Object.assign(new Error('World memory source not found.'), { statusCode: 404 });
      res.json({ ok: true, sourceId });
    } catch (error) { routeError(error, res); }
  };

  app.delete('/api/world-memory/sources/:id', mutate, deleteWorldMemorySource);
  app.delete('/api/world-memory/entries/:id', mutate, deleteWorldMemorySource);
  // A large private body kept in parts under its record's own source (Gate C). The body
  // is the exact JSON text; its SHA-256 must match the namespace the record names.
  app.post('/api/world-memory/sources/:id/large-payload', mutate, express.raw({ type: 'application/octet-stream', limit: 33 * 1024 * 1024 }), (req, res) => {
    try {
      if (/^Bearer gek_v1\./i.test(req.get('authorization') || '')) throw Object.assign(Error('Large payloads require the local operator.'), { statusCode: 403 });
      const namespace = String(req.query.namespace || '');
      if (!/^large-[a-f0-9]{32}$/.test(namespace) || !Buffer.isBuffer(req.body)) throw Object.assign(Error('Send the exact JSON bytes with a large-<hash> namespace.'), { statusCode: 400 });
      const text = req.body.toString('utf8');
      if (crypto.createHash('sha256').update(text).digest('hex').slice(0, 32) !== namespace.slice(6)) throw Object.assign(Error('The body does not match its content hash.'), { statusCode: 400 });
      const payload = JSON.parse(text);
      if (JSON.stringify(payload) !== text) throw Object.assign(Error('Send canonical JSON text.'), { statusCode: 400 });
      const sourceId=requireText(req.params?.id,'source id');
      let studioPin:string|undefined;
      if(studioSourcePattern.test(sourceId)){
        if(serverContributionRefusal('files')||serverReceiveRefusal('report-studio'))throw studioRefusal();
        const match=req.get('if-match');
        if(match!==undefined){
          if(!/^"[a-f0-9]{64}"$/.test(match))throw studioRefusal();
          studioPin=match.slice(1,-1);
        }
      }
      res.status(201).json({ ...store.retainLargeMemoryPayload(sourceId,namespace,payload,studioPin), namespace });
    } catch (error) { routeError(error, res); }
  });
  // As-of evidence packs (Gate C). Freezing makes no model call; members are references.
  app.post('/api/world-memory/evidence-packs', mutate, (req, res) => {
    try {
      if (/^Bearer gek_v1\./i.test(req.get('authorization') || '')) throw Object.assign(Error('Freezing an evidence pack requires the local operator.'), { statusCode: 403 });
      const body = req.body || {};
      if (!Array.isArray(body.subjectIds) || body.subjectIds.some((id: unknown) => typeof id !== 'string')) throw Object.assign(Error('subjectIds must be a list of record IDs.'), { statusCode: 400 });
      const result = store.freezeEvidencePack({ subjectIds: body.subjectIds, cutoff: requireText(body.cutoff, 'cutoff'), question: typeof body.question === 'string' ? body.question : undefined, maxMembers: typeof body.maxMembers === 'number' ? body.maxMembers : undefined, knownSince: typeof body.knownSince === 'string' ? body.knownSince : undefined });
      res.status(result.created ? 201 : 200).json(result);
    } catch (error) { routeError(error, res); }
  });
  app.get('/api/world-memory/evidence-packs/:id', read, (req, res) => {
    try {
      if (/^Bearer gek_v1\./i.test(req.get('authorization') || '')) throw Object.assign(Error('Reading an evidence pack requires the local operator.'), { statusCode: 403 });
      const result = store.readEvidencePack(requireText(req.params?.id, 'pack id'));
      res.setHeader('Cache-Control', 'no-store');
      if (!result) res.status(404).json({ error: 'Evidence pack not found.' });
      else if (result.status === 'withdrawn') res.status(410).json({ error: 'This evidence pack was withdrawn.', ...result });
      else res.json(result);
    } catch (error) { routeError(error, res); }
  });
  // Connected analysis: event chains over canonical relationships, and frozen chains whose
  // reads name exactly the steps a later source revision touched. No model call.
  const operatorOnly = (req: Request, what: string) => { if (/^Bearer gek_v1\./i.test(req.get('authorization') || '')) throw Object.assign(Error(`${what} requires the local operator.`), { statusCode: 403 }); };
  // Names, notes and evidence selections never belong in URLs or shared caches.
  for (const method of ['lookup','open','check','profile'] as const) {
    app.post('/api/world-memory/entity-editor/'+method, read, (req,res)=>{
      try{
        operatorOnly(req, 'Reading entity details');
        res.setHeader('Cache-Control','no-store');
        res.json(store.entityEditor()[method](req.body));
      }catch(error){ routeError(error,res); }
    });
  }
  app.post('/api/world-memory/entity-editor/commit', mutate, async (req,res)=>{
    const controller=new AbortController();
    const cancel=()=>controller.abort();
    res.once('close', cancel);
    try{
      operatorOnly(req, 'Editing an entity');
      res.setHeader('Cache-Control','no-store');
      const saved=await store.entityEditor().commit(req.body,controller.signal);
      res.json(saved);
    }catch(error){if(!controller.signal.aborted)routeError(error,res);}
    finally{res.off('close',cancel);}
  });
  const chainDirection = (value: unknown) => value === 'upstream' || value === 'downstream' ? value : 'both';
  app.get('/api/world-memory/analysis/chain', read, (req, res) => {
    try {
      operatorOnly(req, 'Reading an event chain');
      res.setHeader('Cache-Control', 'no-store');
      const chain = store.readEventChain({ subjectId: requireText(req.query.subjectId, 'subjectId'), direction: chainDirection(req.query.direction), depth: Number(req.query.depth) || undefined });
      res.json({ ...chain, groups: store.readEventChainGroups(chain) });
    } catch (error) { routeError(error, res); }
  });
  app.post('/api/world-memory/analysis/chains', mutate, (req, res) => {
    try {
      operatorOnly(req, 'Freezing an event chain');
      const body = req.body || {};
      const result = store.freezeAnalysisChain({ subjectId: requireText(body.subjectId, 'subjectId'), direction: chainDirection(body.direction), depth: typeof body.depth === 'number' ? body.depth : undefined, question: typeof body.question === 'string' ? body.question : undefined });
      res.status(result.created ? 201 : 200).json(result);
    } catch (error) { routeError(error, res); }
  });
  app.get('/api/world-memory/analysis/chains/:id', read, (req, res) => {
    try {
      operatorOnly(req, 'Reading a frozen event chain');
      const result = store.readAnalysisChain(requireText(req.params?.id, 'chain id'));
      res.setHeader('Cache-Control', 'no-store');
      if (!result) res.status(404).json({ error: 'Event chain not found.' });
      else if (result.status === 'withdrawn') res.status(410).json({ error: 'This event chain was withdrawn with a record or source it depends on.', ...result });
      else res.json(result);
    } catch (error) { routeError(error, res); }
  });
  // Saved app data the operator withdrew returns under its original ID and policy.
  // Other owners' withdrawals, expired retention and withdrawn parents are refused.
  app.get('/api/world-memory/health', read, (req, res) => {
    try {
      if (/^Bearer gek_v1\./i.test(req.get('authorization') || '')) throw Object.assign(Error('Memory health requires the local operator.'), { statusCode: 403 });
      res.setHeader('Cache-Control', 'no-store');
      // From the background pass (a slice at a time), never a whole-table read on the request (13 s cold, 25 Nov 2026).
      const read = store.readOperationalCounts(req.query.open === '1'), health = read.counts?.health;
      res.json(health ? { ...health, checkedAt: read.counts!.countedAt, counting: read.counting, addedSince: read.addedSince } : { checking: true, counting: read.counting, ...(read.error ? { error: read.error } : {}) });
    } catch (error) { routeError(error, res); }
  });
  // New records per day for the last 30 days (18 Dec 2026: the overview's Memory panel). From the background pass, like
  // health: a request never counts the table. `checking` is true until the first pass has ended.
  app.get('/api/world-memory/recent', read, async (req, res) => {
    try {
      operatorOnly(req, 'Reading recent Memory activity'); res.setHeader('Cache-Control', 'no-store');
      await memoryReads.recentPages();
      res.json(store.readRecentRecords());
    } catch (error) { routeError(error, res); }
  });
  // What grew most in the last day (22 Dec 2026: the same panel): from the background reader, kept for five minutes.
  app.get('/api/world-memory/growth', read, async (req, res) => {
    try {
      operatorOnly(req, 'Reading recent Memory growth'); res.setHeader('Cache-Control', 'no-store');
      res.json(await memoryReads.recentGrowth(undefined, undefined, req.query.refresh === '1'));
    } catch (error) { routeError(error, res); }
  });
  // Record types, coverage, the attention list and record dossiers (22 Nov 2026). Operator-only: these name every
  // record that needs attention, across features.
  app.get('/api/world-memory/record-types', read, (req, res) => {
    try {
      operatorOnly(req, 'Reading record types'); res.setHeader('Cache-Control', 'no-store');
      const read = store.readOperationalCounts(req.query.open === '1');
      res.json({ types: store.describeRecordTypes(), coverage: read.counts?.coverage || null, countedAt: read.counts?.countedAt || null, counting: read.counting, ...(read.error ? { error: read.error } : {}) });
    }
    catch (error) { routeError(error, res); }
  });
  // The operator's judgment of what a type needs (23 Nov): only the need level; presence rules are not editable.
  app.put('/api/world-memory/record-types/:type/requirements/:key', mutate, (req, res) => {
    try {
      operatorOnly(req, 'Changing a record type');
      const need = req.body?.need;
      if (need !== null && need !== 'required' && need !== 'expected' && need !== 'optional') throw Object.assign(Error('Choose required, expected or optional, or null to reset.'), { statusCode: 400 });
      res.json(store.setRequirementNeed({ type: requireText(req.params?.type, 'record type'), key: requireText(req.params?.key, 'requirement'), need }));
    } catch (error) { routeError(error, res); }
  });
  app.post('/api/world-memory/record-types/recount', mutate, (req, res) => {
    try { operatorOnly(req, 'Counting record types'); const read = store.recountOperationalCounts(); res.json({ counting: read.counting, countedAt: read.counts?.countedAt || null }); }
    catch (error) { routeError(error, res); }
  });
  app.get('/api/world-memory/record-types/:type/gaps/:key', read, (req, res) => {
    try {
      operatorOnly(req, 'Reading coverage gaps');
      const page = store.readCoverageGap(requireText(req.params?.type, 'type'), requireText(req.params?.key, 'requirement'), Math.max(0, Number(req.query.offset) || 0));
      if (!page) res.status(404).json({ error: 'Unknown type or requirement.' }); else { res.setHeader('Cache-Control', 'no-store'); res.json(page); }
    } catch (error) { routeError(error, res); }
  });
  app.get('/api/world-memory/attention', read, async (req, res) => {
    try {
      operatorOnly(req, 'Reading the attention list');
      const rules = await memoryReads.attentionRules();
      const group = ['review', 'changed', 'gaps', 'tasks'].includes(String(req.query.group)) ? String(req.query.group) as 'review' : undefined;
      res.setHeader('Cache-Control', 'no-store');
      res.json(store.readMemoryAttention({ group, limit: Number(req.query.limit) || 50, offset: Number(req.query.offset) || 0 }, rules));
    } catch (error) { routeError(error, res); }
  });
  app.post('/api/world-memory/attention/actions', mutate, async (req, res) => {
    try {
      operatorOnly(req, 'Acting on the attention list');
      const body = req.body || {};
      const action = ['done', 'deferred', 'dismissed', 'reopened', 'comment'].includes(body.action) ? body.action : null;
      if (!action) throw Object.assign(Error('Unknown action.'), { statusCode: 400 });
      const key = requireText(body.key, 'item key');
      res.json(store.actOnAttention({ key, action, comment: typeof body.comment === 'string' ? body.comment : undefined, until: typeof body.until === 'string' ? body.until : undefined }, await memoryReads.attentionRules()));
    } catch (error) { routeError(error, res); }
  });
  app.get('/api/world-memory/records/:id/dossier', read, (req, res) => {
    try {
      operatorOnly(req, 'Reading a record dossier');
      const dossier = store.readRecordDossier(requireText(req.params?.id, 'record id'));
      res.setHeader('Cache-Control', 'no-store');
      if (!dossier) res.status(404).json({ error: 'Record not found.' }); else res.json(dossier);
    } catch (error) { routeError(error, res); }
  });
  // Following a record (4 Dec 2026): the operator's follow list and what is new since their last look. Local operator only.
  app.get('/api/world-memory/follows', read, (req, res) => {
    try { operatorOnly(req, 'Reading followed records'); res.setHeader('Cache-Control', 'no-store'); res.json({ follows: store.listFollows() }); } catch (error) { routeError(error, res); }
  });
  app.get('/api/world-memory/records/:id/follow', read, (req, res) => {
    try { operatorOnly(req, 'Reading a follow'); res.setHeader('Cache-Control', 'no-store'); res.json(store.readFollowState(requireText(req.params?.id, 'record id'))); } catch (error) { routeError(error, res); }
  });
  app.post('/api/world-memory/records/:id/follow', mutate, (req, res) => {
    try {
      operatorOnly(req, 'Following a record');
      const follow = req.body?.follow;
      if (typeof follow !== 'boolean') throw Object.assign(Error('Say follow: true or false.'), { statusCode: 400 });
      res.json(store.setFollow(requireText(req.params?.id, 'record id'), follow));
    } catch (error) { routeError(error, res); }
  });
  app.post('/api/world-memory/records/:id/follow/seen', mutate, (req, res) => {
    try { operatorOnly(req, 'Marking a followed record as seen'); res.json(store.markFollowSeen(requireText(req.params?.id, 'record id'))); } catch (error) { routeError(error, res); }
  });
  // Memory Review (22 Dec 2026): what waits for the person, grouped into decisions; answers in steps; Undo by receipt.
  app.get('/api/world-memory/review', read, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      operatorOnly(req, 'Reading Memory Review');
      const board = await memoryReads.reviewBoard({ focus: typeof req.query.focus === 'string' ? req.query.focus.slice(0, 300) : undefined, later: req.query.later === '1' }, lifetime.signal);
      if (!lifetime.signal.aborted) { res.setHeader('Cache-Control', 'no-store'); res.json(board); }
    } catch (error) { if (!lifetime.signal.aborted) routeError(error, res); }
    finally { lifetime.dispose(); }
  });
  app.post('/api/world-memory/review/decisions', mutate, async (req, res) => {
    try {
      operatorOnly(req, 'Deciding in Memory Review');
      const answers = requireReviewAnswers(req.body?.answers), outcomes: ReviewOutcome[] = [];
      for (const answer of answers) { if (outcomes.length) await new Promise<void>(resolve => setImmediate(resolve)); outcomes.push(store.decideReview(answer)); }
      store.finishReview();
      res.json({ outcomes });
    } catch (error) { routeError(error, res); }
  });
  app.post('/api/world-memory/review/undo', mutate, async (req, res) => {
    try {
      operatorOnly(req, 'Undoing in Memory Review');
      const receipts = requireReviewReceipts(req.body?.receipts), outcomes: ReviewOutcome[] = [];
      for (const receipt of receipts) { if (outcomes.length) await new Promise<void>(resolve => setImmediate(resolve)); outcomes.push(store.undoReview(receipt)); }
      store.finishReview();
      res.json({ outcomes });
    } catch (error) { routeError(error, res); }
  });
  app.post('/api/news/canonical/projections/:id/reopen', mutate, (req, res) => {
    try {
      operatorOnly(req, 'Putting an article back');
      const projectionId = requireText(req.params.id, 'projection id');
      store.reopenCanonicalNewsProjection(projectionId); store.finishReview();
      res.json(store.getCanonicalNewsProjectionDetail(projectionId));
    } catch (error) { routeError(error, res); }
  });
  // Suggested links held by validation (23 Nov): the operator accepts (written as reviewed) or rejects each one.
  app.post('/api/world-memory/suggested-links/:id/decision', mutate, (req, res) => {
    try {
      operatorOnly(req, 'Deciding a suggested link');
      const body = req.body || {};
      const decision = body.decision === 'accept' || body.decision === 'reject' ? body.decision : null;
      if (!decision) throw Object.assign(Error('Choose accept or reject.'), { statusCode: 400 });
      res.json(store.decideSuggestedLink({ id: requireText(req.params?.id, 'suggested link id'), decision, comment: typeof body.comment === 'string' ? body.comment : undefined }));
    } catch (error) { routeError(error, res); }
  });
  app.post('/api/world-memory/records/:id/actions', mutate, (req, res) => {
    try {
      operatorOnly(req, 'Acting on a record');
      const body = req.body || {};
      const action = ['confirmed', 'rejected', 'milestone', 'unmilestone', 'comment'].includes(body.action) ? body.action : null;
      if (!action) throw Object.assign(Error('Unknown action.'), { statusCode: 400 });
      res.json(store.actOnRecord({ id: requireText(req.params?.id, 'record id'), action, relatedId: typeof body.relatedId === 'string' ? body.relatedId : undefined, comment: typeof body.comment === 'string' ? body.comment : undefined }));
    } catch (error) { routeError(error, res); }
  });
  app.get('/api/world-memory/restorable-records', read, (req, res) => {
    try {
      if (/^Bearer gek_v1\./i.test(req.get('authorization') || '')) throw Object.assign(Error('Listing withdrawn records requires the local operator.'), { statusCode: 403 });
      res.setHeader('Cache-Control', 'no-store');
      if([req.query.app,req.query.cursor].some(value=>value!==undefined&&typeof value!=='string'))
        throw Object.assign(Error('Choose one Trash view.'),{statusCode:400});
      const page = store.readTrashedAppData({ sourceApp: typeof req.query.app === 'string' ? req.query.app : undefined, cursor: typeof req.query.cursor === 'string' ? req.query.cursor : null, limit: 50 });
      res.json({ ...page, ...(req.query.counts === '1' ? { counts: store.trashedAppDataCounts() } : {}) });
    } catch (error) { routeError(error, res); }
  });
  // Unified Memory Trash (3 Dec 2026): one short batch per request; the client repeats while more is true.
  const trashSelection = (body: any) => {
    if(!body||typeof body!=='object'||[body.ids!==undefined,body.sourceApp!==undefined,body.all===true].filter(Boolean).length!==1)return null;
    if(body.ids!==undefined)return Array.isArray(body.ids)&&body.cursor===undefined?{ids:body.ids,expectedVersion:body.expectedVersion}:null;
    if(body.expectedVersion!==undefined||body.cursor!==undefined&&typeof body.cursor!=='string')return null;
    if(body.all===true)return {cursor:body.cursor};
    return typeof body.sourceApp==='string'&&body.sourceApp.trim()?{sourceApp:body.sourceApp,cursor:body.cursor}:null;
  };
  const localOperator = (req: Request, action: string) => { if (/^Bearer gek_v1\./i.test(req.get('authorization') || '')) throw Object.assign(Error(`${action} requires the local operator.`), { statusCode: 403 }); };
  app.get('/api/world-memory/restorable-records/preview', read, (req, res) => {
    try {
      localOperator(req, 'Reading a record in Trash');
      res.setHeader('Cache-Control', 'no-store');
      res.json(store.previewTrashedRecord(requireText(req.query.id, 'record id'),req.query.expectedVersion as string|undefined));
    } catch (error) { routeError(error, res); }
  });
  app.post('/api/world-memory/restorable-records/restore', mutate, (req, res) => {
    try {
      localOperator(req, 'Restoring records from Trash');
      const selection = trashSelection(req.body);
      if (!selection) throw Object.assign(Error('Name the records, an app, or all.'), { statusCode: 400 });
      res.json(store.restoreTrashedAppData(selection));
    } catch (error) { routeError(error, res); }
  });
  app.post('/api/world-memory/restorable-records/delete', mutate, (req, res) => {
    try {
      localOperator(req, 'Deleting records from Trash');
      const selection = trashSelection(req.body);
      if (req.body?.confirm !== true || !selection) throw Object.assign(Error('Confirm, and name the records, an app, or all.'), { statusCode: 400 });
      res.json(store.deleteTrashedAppData(selection));
    } catch (error) { routeError(error, res); }
  });
  app.get('/api/world-memory/saved-records/by-app', read, (req, res) => {
    try {
      localOperator(req, 'Counting saved records');
      res.setHeader('Cache-Control', 'no-store');
      res.json({ apps: store.liveAppDataByApp(), files: store.keptFiles() });
    } catch (error) { routeError(error, res); }
  });
  app.post('/api/world-memory/saved-records/trash', mutate, (req, res) => {
    try {
      localOperator(req, 'Moving saved records to Trash');
      const chosen = Array.isArray(req.body?.objectIds), files = req.body?.files === true;
      // A preview of chosen records moves nothing, so it needs no confirmation.
      if (chosen && req.body.preview === true) return void res.json(store.moveRecordsToTrash(req.body.objectIds, true));
      if (req.body?.confirm !== true || (!chosen && !files && typeof req.body?.sourceApp !== 'string')) throw Object.assign(Error('Confirm, and name the records, the files or an app.'), { statusCode: 400 });
      res.json(chosen ? store.moveRecordsToTrash(req.body.objectIds) : files ? store.moveFilesToTrash() : store.moveAppDataToTrash(req.body.sourceApp));
    } catch (error) { routeError(error, res); }
  });
  app.post('/api/world-memory/sources/:id/restore', mutate, (req, res) => {
    try {
      if (/^Bearer gek_v1\./i.test(req.get('authorization') || '')) throw Object.assign(Error('Restoring a withdrawn record requires the local operator.'), { statusCode: 403 });
      const sourceId=requireText(req.params?.id,'source id');
      const memoPin=req.body?.expectedMemoPin;
      if(memoPin!==undefined&&(typeof memoPin!=='string'||!/^[a-f0-9]{64}$/.test(memoPin)))throw Object.assign(Error('Invalid memo restore receipt.'),{statusCode:400});
      const result=memoPin!==undefined?store.restoreEchoMemo(sourceId,memoPin):restoreWithdrawnAppData(store,sourceId);
      if (result.status === 'refused') res.status(result.reason === 'not_found' ? 404 : 409).json({ error: result.message, ...result });
      else res.json(result);
    } catch (error) { routeError(error, res); }
  });

  registerNeuralDiscoveryRoutes(app,read,memoryReads);

  // Timeline dates for loaded catalog records (Unified Files Timeline). Read only, bounded to 200 IDs.
  app.post('/api/world-memory/timeline-dates', read, (req, res) => {
    const ids = Array.isArray(req.body?.objectIds) ? req.body.objectIds.filter((value: unknown) => typeof value === 'string' && value.length <= 120).slice(0, 200) : null;
    if (!ids) return void res.status(400).json({ error: 'objectIds must be a list.' });
    const dates = ids.flatMap((objectId: string) => {
      const object = store.getWorldMemoryObject(objectId) as any;
      if (!object) return [];
      const sourceId = typeof object.metadata?.originSourceId === 'string' ? object.metadata.originSourceId : '';
      const source = sourceId ? store.getWorldMemorySourceById(sourceId) as any : null;
      const row = timelineDatesFor(object, source && !source.deletedAt ? source : null);
      return row ? [row] : [];
    });
    res.setHeader('Cache-Control', 'no-store'); res.json({ dates });
  });
  // Map places a record already holds (a news article's retained place for its current revision, or a video's or
  // social post's own place).
  // Read only, bounded; used by Neural Map "To World Map". Nothing is geocoded here.
  app.post('/api/world-memory/record-places', read, async (req, res) => {
    if (req.body?.savedLayer !== undefined) {
      res.setHeader('Cache-Control', 'no-store');
      try { return void res.json(await prepareSavedPlaces(store, memoryReads, req.body.savedLayer)); }
      catch (error) {
        const large = (error as {status?:number})?.status === 422;
        return void res.status(large ? 422 : 409).json({error: 'The saved locations or their permissions could not be confirmed.'});
      }
    }
    const ids = Array.isArray(req.body?.objectIds) ? req.body.objectIds.filter((value: unknown) => typeof value === 'string' && value.length <= 120).slice(0, MAX_RECORD_PLACE_IDS) : null;
    if (!ids) return void res.status(400).json({ error: 'objectIds must be a list.' });
    try {
    // Two batched reads (objects, then their current revisions), not one query pair per record; both in the background reader.
    const objects = (await memoryReads.objectsByIds(ids)).objects as any[];
    const revisionOf = (object: any) => typeof object?.metadata?.canonicalRevisionId === 'string' ? object.metadata.canonicalRevisionId : '';
    const revisions = [...new Set(objects.map(revisionOf).filter(Boolean))] as string[];
    const revisionPlaces = revisions.length ? await memoryReads.articlePlaces(revisions) : new Map<string, unknown>();
    const places = objects.flatMap((object: any) => {
      const revisionId = revisionOf(object);
      // A video or post keeps the place its words name on the record itself (the universal geolocator, 17 Dec 2026).
      const place = revisionId ? recordPlaceFrom(object, revisionPlaces.get(revisionId) ?? null) : recordPlaceFrom(object, object?.metadata?.articlePlace ?? null);
      return place ? [place] : [];
    });
    res.setHeader('Cache-Control', 'no-store'); res.json({ places });
    } catch (error) { routeError(error, res); }
  });
  app.get('/api/world-memory/objects', read, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const relationLimit = req.query.relationLimit === undefined ? undefined : Number(req.query.relationLimit);
      if (relationLimit !== undefined && (!Number.isInteger(relationLimit) || relationLimit < 1 || relationLimit > 5000)) {
        throw Object.assign(new Error('relationLimit must be an integer between 1 and 5000.'), { statusCode: 400 });
      }
      (req as Request & { worldMemoryStartedAt?: number }).worldMemoryStartedAt = Date.now();
      const result = await memoryReads.catalog({
        provenance:req.query.provenance?normalizeMemoryProvenance(JSON.parse(String(req.query.provenance))):undefined,
        includeExactLabelMatches: req.query.exactLabelMatches === '1',
        wordStarts: req.query.wordStarts === '1',
        collection: typeof req.query.collection==='string'?req.query.collection as import('../../../../shared/memoryRecordPresentation').MemoryLibraryCollection:undefined,
        query: typeof req.query.query === 'string' ? req.query.query : undefined,
        kinds: typeof req.query.kinds === 'string' ? req.query.kinds.split(',').map((value) => value.trim()).filter(Boolean) as any : undefined,
        projectId: typeof req.query.projectId === 'string' ? req.query.projectId : null,
        datasetId: typeof req.query.datasetId === 'string' ? req.query.datasetId : null,
        includeDeleted: req.query.includeDeleted === '1' || req.query.includeDeleted === 'true',
        includeRelations: req.query.includeRelations === '1' || req.query.includeRelations === 'true',
        relationLimit,
        includeTotal: parseIncludeTotalQuery(req.query.includeTotal),
        limit: Number(req.query.limit || 250),
        offset: Number(req.query.offset || 0),
        policyProfile: typeof req.query.policyProfile === 'string' ? req.query.policyProfile as any : 'legacy-compatible',
      }, lifetime.signal);
      if (lifetime.signal.aborted) return;
      sendTimedWorldMemoryJson(req, res, result, {
        rowCount: result.objects.length,
        graphRevision: result.graphRevision,
        policyProfile: result.policyProfile,
        limit: Number(req.query.limit || 250),
        offset: Number(req.query.offset || 0),
        hasMore: result.hasMore,
      }, store);
    } catch (error) { if (!lifetime.signal.aborted) routeError(error, res); }
    finally { lifetime.dispose(); }
  });

  // Related objects reached through a relation are otherwise unreachable from
  // the client: the catalog route returns relations for a page but not the
  // objects on the far side of them.
  app.get('/api/world-memory/objects/by-ids', read, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const ids = String(req.query.ids || '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)
        .slice(0, WORLD_MEMORY_OBJECTS_BY_IDS_LIMIT);
      const result = await memoryReads.objectsByIds(ids, lifetime.signal);
      if (!lifetime.signal.aborted) res.json(result);
    } catch (error) { if (!lifetime.signal.aborted) routeError(error, res); }
    finally { lifetime.dispose(); }
  });

  app.post('/api/world-memory/studio/list',read,async(req,res)=>{
    const lifetime=createHttpRequestLifetime(req,res);
    try{
      operatorOnly(req,'Listing saved reports');
      if(serverReceiveRefusal('report-studio'))throw studioRefusal();
      const offset=req.body?.offset??0;
      if(!Number.isSafeInteger(offset)||offset<0||offset>3000)throw studioRefusal();
      const page=await memoryReads.catalog({collection:'all',subtypes:['report'],provenance:{apps:['files'],topic:'Report Studio'},
        offset,limit:12,includeTotal:false,includeRelations:false,policyProfile:'operator-catalog'},lifetime.signal);
      if(lifetime.signal.aborted)return;
      if(serverReceiveRefusal('report-studio'))throw studioRefusal();
      let expiry=Infinity;
      const budget={remaining:200};
      const items=page.objects.flatMap(object=>{
        const {originSourceId,payloadNamespace}=object.metadata;
        if(typeof originSourceId!=='string'||typeof payloadNamespace!=='string')return [];
        try{
          const row=store.studioReadPin(object.id,originSourceId,payloadNamespace,budget);
          expiry=Math.min(expiry,row.expiresAt??Infinity);
          return [{id:row.reportId,title:row.title}];
        }catch{return [];}
      });
      if(expiry<=Date.now())throw studioRefusal();
      res.setHeader('Cache-Control','no-store');
      res.json({items,next:page.hasMore&&offset<3000?offset+12:null,limited:page.hasMore&&offset>=3000,
        blocked:items.length<page.objects.length,expiresAt:Number.isFinite(expiry)?expiry:null});
    }catch(error){if(!lifetime.signal.aborted)routeError(error,res);}finally{lifetime.dispose();}
  });
  app.post('/api/world-memory/studio/status',read,(req,res)=>{
    try{
      operatorOnly(req,'Checking a saved Studio report');
      const {reportId,purpose='display',expectedPin}=req.body??{};
      if(typeof reportId!=='string'||!['display','local','outbound','model'].includes(purpose)||
        expectedPin!==undefined&&expectedPin!==null&&(typeof expectedPin!=='string'||!/^[a-f0-9]{64}$/.test(expectedPin)))throw studioRefusal();
      const status=store.studioReportStatus(reportId,purpose);
      if(status.state==='available'&&serverReceiveRefusal('report-studio'))throw studioRefusal();
      if(expectedPin!==undefined&&(status.state==='absent'?expectedPin!==null:expectedPin!==status.pin))throw studioRefusal();
      res.setHeader('Cache-Control','no-store');res.json(status);
    }catch(error){routeError(error,res);}
  });
  app.post('/api/world-memory/studio/open',read,async(req,res)=>{
    const lifetime=createHttpRequestLifetime(req,res);
    try{
      const {recordId,sourceId,namespace,pin}=req.body??{};
      if(typeof recordId!=='string'||typeof sourceId!=='string'||typeof namespace!=='string')throw studioRefusal();
      const check=()=>{
        operatorOnly(req,'Reading a saved Studio report');
        if(serverReceiveRefusal('report-studio'))throw studioRefusal();
        return store.studioReadPin(recordId,sourceId,namespace);
      };
      const access=check();
      res.setHeader('Cache-Control','no-store');
      if(pin!==undefined){
        if(pin!==access.pin)throw studioRefusal();
        res.json({pin});return;
      }
      const readPart=async(payloadNamespace:string)=>{
        const record=await memoryReads.record({id:recordId,sourceId,payloadNamespace},lifetime.signal);
        if(!record?.sourceDataAvailable||record.object.id!==recordId||record.selectedSource!==sourceId)throw studioRefusal();
        return record.sourceData;
      };
      const header=await readPart(namespace) as any;
      const part=header?.content?.data?.largePayload;
      // Signal only an absent manifest. Corrupt, unreadable, changed or
      // unauthorized records must never be mistaken for interrupted uploads.
      if(part&&typeof part.sha256==='string'&&/^[a-f0-9]{64}$/.test(part.sha256)&&
         part.namespace==='large-'+part.sha256.slice(0,32)&&Number.isSafeInteger(part.bytes)&&part.bytes>0&&part.bytes<=32*1024*1024&&
         !store.hasPayloadManifest(sourceId,part.namespace)){
        if(lifetime.signal.aborted)return;
        if(check().pin!==access.pin)throw studioRefusal();
        res.status(409).json({code:'studio_body_pending',pin:access.pin,sha256:part.sha256,bytes:part.bytes});return;
      }
      const body=await completeSourceBody(header,readPart) as any;
      if(lifetime.signal.aborted)return;
      const data=body?.content?.data;
      if(check().pin!==access.pin||body?.feature!=='files'||body?.id!=='report-studio-'+access.reportId||
         body?.scope!=='report-studio-report:'+access.reportId||body?.content?.type!=='report-studio-report'||
         data?.schema!=='gods-eye.report-studio.v1'||data.id!==access.reportId||
         data.originalId!==access.original?.id||data.originalSha256!==access.original?.sha256||data.originalBytes!==access.original?.bytes)
        throw studioRefusal();
      if(access.original){
        // Only this exact typed report receipt admits its original bytes.
        // The generic workspace content URL cannot confer this permission.
        const wanted=access.original;
        const {original,bytes}=await originalWork<{original:RetainedOriginal;bytes:Uint8Array}>({operation:'content',id:wanted.id},lifetime.signal);
        if(lifetime.signal.aborted)return;
        if(original.id!==wanted.id||original.sha256!==wanted.sha256||original.bytes!==wanted.bytes||
           original.trashedAt||original.mapParent||original.role&&original.role!=='record-body'||
           bytes.byteLength!==wanted.bytes||crypto.createHash('sha256').update(bytes).digest('hex')!==wanted.sha256||check().pin!==access.pin)
          throw studioRefusal();
        let restored:unknown;
        try{restored=JSON.parse(Buffer.from(bytes).toString('utf8'));}catch{throw studioRefusal();}
        const typed=restored as {schema?:unknown;id?:unknown}|null;
        if(!typed||typed.schema!=='gods-eye.report-studio.v1'||typed.id!==access.reportId||check().pin!==access.pin)throw studioRefusal();
        body.content={...body.content,data:restored};
      }
      res.setHeader('X-Content-Type-Options','nosniff');
      res.json({pin:access.pin,expiresAt:access.expiresAt,parents:access.parents,witnessSources:access.witnessSources,body});
    }catch(error){if(!lifetime.signal.aborted)routeError(error,res);}finally{lifetime.dispose();}
  });
  app.post('/api/world-memory/records/:id/source-export',mutate,async(req,res)=>{
    const lifetime=createHttpRequestLifetime(req,res);
    try{
      operatorOnly(req,'Downloading a selected source');
      res.setHeader('Cache-Control','no-store');
      const file=await exportSelectedSource(store,memoryReads,requireText(req.params.id,'record ID'),req.body,lifetime.signal);
      if(lifetime.signal.aborted)return;
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('Content-Disposition','attachment; filename="'+file.filename+'"');
      res.type('application/json').send(file.text);
    }catch(error){
      if(!lifetime.signal.aborted){
        const status=Number((error as {statusCode?:unknown})?.statusCode);
        res.status([400,403,404,409,422].includes(status)?status:409).json({error:'Selected source unavailable for export.'});
      }
    }finally{lifetime.dispose();}
  });

  // Source-data downloads and the opening watch lookup use the same record
  // gate. The latter discovers the current namespace through the exact catalog
  // first, removing a second browser admission without trusting a local revision.
  const boundSourceData = async (req:Request,id:string,sourceId:string,namespace:string,signal:AbortSignal,priority?:'restored-view') => {
    if(sourceId.length>256||!/^[-a-z0-9]{1,80}$/.test(namespace))throw Object.assign(Error('Invalid source-data reference.'),{statusCode:400});
    if(isLegacyDossierSource({id:sourceId})||isLegacyDossierNamespace(namespace))throw Object.assign(Error('This private archive is available only through Report Studio.'),{statusCode:403});
    if(namespace.startsWith(PRIVATE_RESEARCH_ATTACHMENT_NAMESPACE))throw Object.assign(Error('This private original does not allow export.'),{statusCode:403});
    const checkPersonalSource=()=>{
      if(!personalLists.has(sourceId))return;
      const source=store.getWorldMemorySourceById(sourceId);
      if(req.query.receiver==='stock-desk-lists'){
        if(mayReadPersonalMarket(source) && namespace==='saved-file-'+source!.contentHash)return;
      } else if(source && (source.metadata.policyEnvelope as any)?.exportPolicy!=='prohibited')return;
      throw Object.assign(Error('Access to this Stock Desk list has changed. Check its permissions in Unified Memory.'),{statusCode:403});
    };
    checkPersonalSource();
    const readRecord = (payloadNamespace:string) => {
      const query={id,sourceId,payloadNamespace};
      return priority ? memoryReads.record(query,signal,priority) : memoryReads.record(query,signal);
    };
    const record=await readRecord(namespace);
    signal.throwIfAborted();
    if(!record?.sourceDataAvailable)throw Object.assign(Error('Source data is not bound to this record or is unavailable.'),{statusCode:404});
    if(record.object.metadata.privateTurn===true)throw Object.assign(Error('This private turn does not allow export.'),{statusCode:403});
    const body=await completeSourceBody(record.sourceData,async payloadNamespace=>{const full=await readRecord(payloadNamespace);if(!full?.sourceDataAvailable)throw Object.assign(Error('Complete source body is unavailable.'),{statusCode:404});return full.sourceData;});
    signal.throwIfAborted();
    checkPersonalSource();
    return {body,object:record.object};
  };
  app.get('/api/world-memory/records/:id/source-data',read,async(req,res)=>{
    const lifetime=createHttpRequestLifetime(req,res);
    try{
      if(/^Bearer gek_v1\./i.test(req.get('authorization')||''))throw Object.assign(Error('Source-data downloads require the local operator.'),{statusCode:403});
      // This read reopens retained work inside the app. Only the checked POST authorizes a file.
      if(req.get('Sec-Fetch-Mode')==='navigate'||(req.get('Sec-Fetch-Dest')||'empty')!=='empty'||req.query.download!=null)
        throw Object.assign(Error('Use the selected source download control.'),{statusCode:403});
      const sourceId=requireText(req.query.sourceId,'source ID'),id=requireText(req.params.id,'record ID');
      if(req.query.currentView!==undefined){
        if(req.query.currentView!=='1'||req.query.namespace!==undefined||req.query.receiver!==undefined||
          !sourceId.startsWith('wm_app_data_world-map-views_')||!/^wm_app_data_world-map-views_[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(sourceId)||
          !/^[-a-zA-Z0-9_:.]{1,128}$/.test(id))
          throw Object.assign(Error('Invalid current World Map view reference.'),{statusCode:400});
        (req as Request & { worldMemoryStartedAt?: number }).worldMemoryStartedAt = Date.now();
        const catalogStarted=performance.now();
        const catalog=await memoryReads.catalog({provenance:{sourceId},limit:1,includeRelations:false,includeTotal:false,policyProfile:'operator-catalog'},lifetime.signal,'restored-view');
        lifetime.signal.throwIfAborted();
        const catalogMs=Math.round(performance.now()-catalogStarted);
        const selected=catalog.objects[0],originSourceId=selected?.metadata.originSourceId,namespace=selected?.metadata.payloadNamespace;
        res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
        // The same absent-reference outcome as findRetainedAppRecord.
        if(!selected||typeof originSourceId!=='string'||!originSourceId||typeof namespace!=='string'||!namespace)
          return void sendTimedWorldMemoryJson(req,res,{record:null},{catalogMs});
        if(selected.id!==id||originSourceId!==sourceId)throw Object.assign(Error('The saved World Map view changed.'),{statusCode:409});
        const bodyStarted=performance.now();
        const result=await boundSourceData(req,id,sourceId,namespace,lifetime.signal,'restored-view');
        lifetime.signal.throwIfAborted();
        // The ref and the body must still name the same current record even if
        // another window changed it between the catalog and the payload read.
        if(result.object.id!==id||result.object.metadata.originSourceId!==sourceId||result.object.metadata.payloadNamespace!==namespace)
          throw Object.assign(Error('The saved World Map view changed.'),{statusCode:409});
        sendTimedWorldMemoryJson(req,res,{record:{recordId:id,sourceId,namespace,title:selected.displayLabel},body:result.body},
          {catalogMs,sourceDataMs:Math.round(performance.now()-bodyStarted)});
        return;
      }
      const namespace=requireText(req.query.namespace,'payload namespace');
      const {body}=await boundSourceData(req,id,sourceId,namespace,lifetime.signal);
      if(lifetime.signal.aborted)return;
      res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.json(body);
    }catch(error){if(!lifetime.signal.aborted)routeError(error,res);}finally{lifetime.dispose();}
  });

  app.get('/api/world-memory/records/:id/private-originals',read,(req,res)=>{
    try {
      if(/^Bearer gek_v1\./i.test(req.get('authorization')||''))throw Object.assign(Error('Private originals require the local operator.'),{statusCode:403});
      res.setHeader('Cache-Control','no-store');
      res.json({ originals: listPrivateResearchOriginals(store,requireText(req.params.id,'record ID')) });
    } catch(error) { routeError(error,res); }
  });

  app.get('/api/world-memory/records/:id/private-original',read,(req,res)=>{
    try {
      if(/^Bearer gek_v1\./i.test(req.get('authorization')||''))throw Object.assign(Error('Private originals require the local operator.'),{statusCode:403});
      const imageTypes=['image/png','image/jpeg','image/webp'];
      const original=readPrivateResearchOriginal(store,requireText(req.params.id,'record ID'));
      if(!imageTypes.includes(original.mime)&&original.mime!=='text/plain'){
        return res.status(415).type('text/plain').send('The exact original is retained. Inline inspection is unavailable for this format.');
      }
      res.setHeader('Cache-Control','no-store');
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");
      res.setHeader('Content-Disposition','inline');
      res.type(original.mime).send(original.bytes);
    } catch(error) { routeError(error,res); }
  });

  app.get('/api/world-memory/records/:id',read,async(req,res)=>{
    const lifetime=createHttpRequestLifetime(req,res);
    try{
      if(/^Bearer gek_v1\./i.test(req.headers.authorization||''))throw Object.assign(Error('Full Memory inspection requires the local operator.'),{statusCode:403});
      const page=(value:unknown)=>{const n=Number(value||0);if(!Number.isSafeInteger(n)||n<0||n>1000000)throw Object.assign(Error('Invalid page offset.'),{statusCode:400});return n;};
      const result=await memoryReads.record({id:requireText(req.params.id,'record ID'),sourceOffset:page(req.query.sourceOffset),relationOffset:page(req.query.relationOffset),chunkOffset:page(req.query.chunkOffset),payloadOffset:page(req.query.payloadOffset),sourceId:typeof req.query.sourceId==='string'?req.query.sourceId:undefined},lifetime.signal);
      if(!lifetime.signal.aborted){res.setHeader('Cache-Control','no-store');if(!result)res.status(404).json({error:'Canonical record not found or unavailable.'});else res.json(result);}
    }catch(error){if(!lifetime.signal.aborted)routeError(error,res);}finally{lifetime.dispose();}
  });

  app.get('/api/world-memory/entity-evidence', read, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const ids = String(req.query.ids || '').split(',').map((value) => value.trim()).filter(Boolean);
      if (!ids.length || ids.length > ENTITY_EVIDENCE_ID_LIMIT) throw Object.assign(new Error(`Choose 1–${ENTITY_EVIDENCE_ID_LIMIT} Memory records.`), { statusCode: 400 });
      const result = await memoryReads.entityEvidence(ids, lifetime.signal);
      if (!lifetime.signal.aborted) res.json(result);
    } catch (error) { if (!lifetime.signal.aborted) routeError(error, res); }
    finally { lifetime.dispose(); }
  });

  app.post('/api/world-memory/objects', mutate, (req, res) => {
    try {
      const object = store.upsertWorldMemoryObject({
        ...req.body,
        kind: requireText(req.body?.kind, 'kind') as any,
        displayLabel: requireText(req.body?.displayLabel, 'displayLabel'),
      });
      res.status(201).json({ object });
    } catch (error) { routeError(error, res); }
  });

  app.put('/api/world-memory/objects/:id', mutate, (req, res) => {
    try {
      const object = store.upsertWorldMemoryObject({
        ...req.body,
        id: requireText(req.params.id, 'object id'),
        kind: requireText(req.body?.kind, 'kind') as any,
        displayLabel: requireText(req.body?.displayLabel, 'displayLabel'),
      });
      res.json({ object });
    } catch (error) { routeError(error, res); }
  });

  app.patch('/api/world-memory/objects/:id', mutate, (req, res) => {
    try {
      const current = store.getWorldMemoryObject(requireText(req.params.id, 'object id'), true);
      if (!current) throw Object.assign(new Error('Unified Memory object not found.'), { statusCode: 404 });
      if (current.metadata.linkedSituationAlert === true && req.body && ['metadata','canonicalKey','subtype'].some(key => Object.prototype.hasOwnProperty.call(req.body,key)))
        throw Object.assign(Error('A linked alert keeps its source dependencies. Change it in Alerts.'),{statusCode:409});
      // A generic edit must not turn old source identifiers echoed by a
      // form into an independent, permanent operator assertion.
      const identifiers=Object.fromEntries(Object.entries(req.body?.identifiers||{}).filter(([key,value])=>
        typeof value==='string'&&value!==current.identifiers?.[key]));
      res.json({ object: store.upsertWorldMemoryObject({ ...current, ...req.body, identifiers, id: current.id }) });
    } catch (error) { routeError(error, res); }
  });

  app.delete('/api/world-memory/objects/:id', mutate, (req, res) => {
    try {
      const deleted = store.deleteWorldMemoryObject(requireText(req.params.id, 'object id'), {
        reason: typeof req.body?.reason === 'string' ? req.body.reason : 'operator_archived',
        hard: req.query.hard === '1' || req.query.hard === 'true' || req.body?.hard === true,
      });
      if (!deleted) throw Object.assign(new Error('Unified Memory object not found.'), { statusCode: 404 });
      res.json({ ok: true });
    } catch (error) { routeError(error, res); }
  });

  app.get('/api/world-memory/relations', read, (req, res) => {
    try {
      (req as Request & { worldMemoryStartedAt?: number }).worldMemoryStartedAt = Date.now();
      const result = store.listWorldMemoryRelations({
        provenance:req.query.provenance?normalizeMemoryProvenance(JSON.parse(String(req.query.provenance))):undefined,
        query: typeof req.query.query === 'string' ? req.query.query : undefined,
        limit: Number(req.query.limit || 500),
        offset: Number(req.query.offset || 0),
        includeTotal: parseIncludeTotalQuery(req.query.includeTotal),
        policyProfile: typeof req.query.policyProfile === 'string' ? req.query.policyProfile as any : 'legacy-compatible',
      });
      sendTimedWorldMemoryJson(req, res, result, {
        rowCount: result.relations.length,
        graphRevision: result.graphRevision,
        policyProfile: result.policyProfile,
        limit: Number(req.query.limit || 500),
        offset: Number(req.query.offset || 0),
        hasMore: result.hasMore,
      }, store);
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/world-memory/relations', mutate, (req, res) => {
    try {
      res.status(201).json({ relation: store.upsertWorldMemoryRelation({
        ...req.body,
        sourceObjectId: requireText(req.body?.sourceObjectId, 'sourceObjectId'),
        targetObjectId: requireText(req.body?.targetObjectId, 'targetObjectId'),
        relationType: requireText(req.body?.relationType, 'relationType'),
      }) });
    } catch (error) { routeError(error, res); }
  });

  app.patch('/api/world-memory/relations/:id', mutate, (req, res) => {
    try {
      const relationId = requireText(req.params.id, 'relation id');
      const current = store.getWorldMemoryRelation(relationId);
      if (!current) throw Object.assign(new Error('Unified Memory relation not found.'), { statusCode: 404 });
      // A hierarchy edge's review state and window change only through the hierarchy writer, which re-checks the
      // single-parent rule and cycles (POST /api/world-memory/hierarchy/links/:id/review or /close).
      if (current.hierarchy && ['status', 'epistemicStatus', 'quarantineStatus', 'validFrom', 'validTo', 'hierarchy'].some(key => req.body && key in req.body)) {
        throw Object.assign(new Error('Review or close a hierarchy link through the hierarchy routes.'), { statusCode: 409 });
      }
      res.json({ relation: store.upsertWorldMemoryRelation({
        ...current,
        ...req.body,
        id: relationId,
        sourceObjectId: current.sourceObjectId,
        targetObjectId: current.targetObjectId,
        relationType: current.relationType,
      }) });
    } catch (error) { routeError(error, res); }
  });

  app.delete('/api/world-memory/relations/:id', mutate, (req, res) => {
    try {
      if (!store.deleteWorldMemoryRelation(requireText(req.params.id, 'relation id'), String(req.body?.reason || 'operator_archived'))) {
        throw Object.assign(new Error('Unified Memory relation not found.'), { statusCode: 404 });
      }
      res.json({ ok: true });
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/world-memory/objects/:id/merge', mutate, (req, res) => {
    try {
      res.json(store.mergeWorldMemoryObjects({
        primaryObjectId: requireText(req.params.id, 'primary object id'),
        secondaryObjectId: requireText(req.body?.secondaryObjectId, 'secondaryObjectId'),
        actor: typeof req.body?.actor === 'string' ? req.body.actor : 'operator',
        reason: typeof req.body?.reason === 'string' ? req.body.reason : 'duplicate_resolution',
      }));
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/world-memory/objects/:id/identity-alias',mutate,(req,res)=>{
    try{res.json({object:store.approveWorldMemoryEntityAlias(requireText(req.params.id,'object id'),requireText(req.body?.alias,'alias'))});}
    catch(error){routeError(error,res);}
  });
  app.put('/api/world-memory/objects/:id/identity-aliases',mutate,(req,res)=>{
    try{if(!Array.isArray(req.body?.aliases))throw Object.assign(new Error('Aliases must be a list.'),{statusCode:400});res.json({object:store.replaceWorldMemoryEntityAliases(requireText(req.params.id,'object id'),req.body.aliases)});}
    catch(error){routeError(error,res);}
  });
  app.get('/api/world-memory/identity/merge-corrections',read,(_req,res)=>{
    try{res.json({merges:store.listWorldMemoryMergeCorrections()});}catch(error){routeError(error,res);}
  });
  app.post('/api/world-memory/identity/keep-separate',mutate,(req,res)=>{
    try{store.keepWorldMemoryEntitiesSeparate(requireText(req.body?.leftId,'leftId'),requireText(req.body?.rightId,'rightId'),requireText(req.body?.reason,'reason'));res.json({ok:true});}
    catch(error){routeError(error,res);}
  });
  app.get('/api/world-memory/merges/:id/split',read,(req,res)=>{try{res.json(store.previewWorldMemorySplit(requireText(req.params.id,'merge id')));}catch(error){routeError(error,res);}});
  app.post('/api/world-memory/merges/:id/split',mutate,(req,res)=>{try{res.json(store.applyWorldMemorySplit(requireText(req.params.id,'merge id'),req.body||{}));}catch(error){routeError(error,res);}});

  app.post('/api/world-memory/merges/:id/reverse',mutate,(req,res)=>{
    try{res.json(store.reverseWorldMemoryMerge(requireText(req.params.id,'merge id'),{reason:requireText(req.body?.reason,'reason')}));}
    catch(error){routeError(error,res);}
  });

  app.post('/api/world-memory/migrations/legacy-entity-store-v1', mutate, (req, res) => {
    try { res.json({ report: store.migrateLegacyEntityStore(req.body || {}) }); }
    catch (error) { routeError(error, res); }
  });

  app.get('/api/world-memory/analyses', read, (req, res) => {
    try {
      res.json({ analyses: store.listWorldMemoryAnalyses({
        workspaceId: requireText(req.query.workspaceId, 'workspaceId'),
        scope: requireText(req.query.scope, 'scope'),
        view: requireText(req.query.view, 'view'),
        limit: Number(req.query.limit || 25),
      }), graphRevision: store.getWorldMemoryGraphRevision() });
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/world-memory/analyses', mutate, (req, res) => {
    try {
      res.status(201).json({ analysis: store.saveWorldMemoryAnalysis({
        ...req.body,
        workspaceId: requireText(req.body?.workspaceId, 'workspaceId'),
        scope: requireText(req.body?.scope, 'scope'),
        view: requireText(req.body?.view, 'view'),
        graphFingerprint: requireText(req.body?.graphFingerprint, 'graphFingerprint'),
        status: ['running', 'succeeded', 'failed'].includes(String(req.body?.status)) ? req.body.status : 'running',
      }) });
    } catch (error) { routeError(error, res); }
  });

  const graphV2ReadHandler: RequestHandler = async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const input = req.method === 'POST' ? req.body || {} : req.query;
      const sourceIds = Array.isArray(input.sourceIds) ? input.sourceIds : typeof input.sourceIds === 'string' ? input.sourceIds.split(',').map((value: string) => value.trim()).filter(Boolean) : undefined;
      if (sourceIds && (sourceIds.length > 800 || sourceIds.some((id: unknown) => typeof id !== 'string' || !id || id.length > 256))) throw Object.assign(new Error('Invalid graph source scope.'), { statusCode: 400 });
      const objectIds=Array.isArray(input.objectIds)?input.objectIds:typeof input.objectIds==='string'?input.objectIds.split(','):undefined;
      if((input.objectIds!==undefined&&!objectIds)||objectIds&&(!objectIds.length||objectIds.length>64||objectIds.some((id:unknown)=>typeof id!=='string'||!id.trim()||id.length>256)))throw Object.assign(new Error('Invalid canonical entity scope.'),{statusCode:400});
      (req as Request & { worldMemoryStartedAt?: number }).worldMemoryStartedAt = Date.now();
      const graph = await memoryReads.graph({
        provenance:normalizeMemoryProvenance(input.provenance),
        selections:normalizeMemoryGraphSelections(input.selections),
        objectIds:objectIds?.map((id:string)=>id.trim()),
        query: typeof input.query === 'string' ? input.query : undefined,
        sourceIds,
        projectId: typeof input.projectId === 'string' ? input.projectId : undefined,
        sourceApp: typeof input.sourceApp === 'string' ? input.sourceApp : undefined,
        limit: Number(input.limit || 250),
        cursor: typeof input.cursor === 'string' ? input.cursor : undefined,
        includeInfrastructure: input.includeInfrastructure === true || input.includeInfrastructure === '1' || input.includeInfrastructure === 'true',
        policyProfile: normalizeWorldMemoryReadPolicy(input.policyProfile),
      }, lifetime.signal);
      if (lifetime.signal.aborted) return;
      sendTimedWorldMemoryJson(req, res, { graph }, {
        nodeCount: graph.counts.returnedNodes,
        linkCount: graph.counts.returnedEdges,
        graphRevision: graph.graphRevision,
        policyProfile: graph.policyFingerprint,
        limit: Number(req.query.limit || 250),
        cursor: typeof req.query.cursor === 'string' ? req.query.cursor : undefined,
      }, store);
    } catch (error) { if (!lifetime.signal.aborted) routeError(error, res); }
    finally { lifetime.dispose(); }
  };
  app.get('/api/world-memory/graph-v2', read, graphV2ReadHandler);
  app.post('/api/world-memory/graph-v2', read, graphV2ReadHandler);

  app.post('/api/world-memory/graph-edges', read, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const input = req.body || {};
      if (!Array.isArray(input.objectIds) || input.objectIds.length > 200 || input.objectIds.some((id: unknown) => typeof id !== 'string' || !id || id.length > 256)
        || (input.sourceIds != null && (!Array.isArray(input.sourceIds) || input.sourceIds.length > 800 || input.sourceIds.some((id: unknown) => typeof id !== 'string' || !id || id.length > 256)))
        || (input.within != null && (!['from', 'to'].includes(input.within.side) || !Array.isArray(input.within.ids) || input.within.ids.length > 5_000 || input.within.ids.some((id: unknown) => typeof id !== 'string' || !id || id.length > 256)))
        || !Number.isSafeInteger(input.graphRevision) || input.graphRevision < 0
        || (input.offset != null && (!Number.isSafeInteger(input.offset) || input.offset < 0))
        || (input.after != null && (typeof input.after.updatedAt !== 'string' || typeof input.after.id !== 'string' || !input.after.updatedAt || !input.after.id || input.after.updatedAt.length > 64 || input.after.id.length > 256))) throw Object.assign(new Error('Invalid graph connection query.'), { statusCode: 400 });
      const page = await memoryReads.edges({ provenance:normalizeMemoryProvenance(input.provenance), objectIds: input.objectIds, ...(input.within ? { within: { side: input.within.side, ids: input.within.ids } } : {}), sourceIds: input.sourceIds, offset: input.offset, ...(input.after ? { after: { updatedAt: input.after.updatedAt, id: input.after.id } } : {}), graphRevision: input.graphRevision }, lifetime.signal);
      if (!lifetime.signal.aborted) res.json(page);
    } catch (error) { if (!lifetime.signal.aborted) routeError(error, res); }
    finally { lifetime.dispose(); }
  });

  app.get('/api/world-memory/graph', read, (req, res) => {
    try {
      res.json({ graph: store.getWorldMemoryGraph({
        query: typeof req.query.query === 'string' ? req.query.query : undefined,
        sourceIds: typeof req.query.sourceIds === 'string' ? req.query.sourceIds.split(',').map((item) => item.trim()).filter(Boolean) : [],
        projectId: typeof req.query.projectId === 'string' ? req.query.projectId : null,
        sourceApp: typeof req.query.sourceApp === 'string' ? req.query.sourceApp : null,
        limit: Number(req.query.limit || 250),
        offset: Number(req.query.offset || 0),
        includeInfrastructure: req.query.includeInfrastructure === '1' || req.query.includeInfrastructure === 'true',
        policyProfile: typeof req.query.policyProfile === 'string' ? req.query.policyProfile as any : 'legacy-compatible',
      }) });
    } catch (error) { routeError(error, res); }
  });

  app.get('/api/world-memory/export', read, (req, res) => {
    try {
      const bundle = store.exportWorldMemoryBundle({
        includeText: req.query.includeText === '1' || req.query.includeText === 'true',
        projectId: typeof req.query.projectId === 'string' ? req.query.projectId : null,
        sourceApp: typeof req.query.sourceApp === 'string' ? req.query.sourceApp : null,
        since: typeof req.query.since === 'string' ? req.query.since : null,
      });
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="gods-eye-world-memory-${Date.now()}.json"`);
      res.send(JSON.stringify(bundle, null, 2));
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/world-memory/import', mutate, (req, res) => {
    try {
      const bundle = req.body?.bundle || req.body;
      if (!bundle || typeof bundle !== 'object') {
        throw Object.assign(new Error('World memory bundle is required.'), { statusCode: 400 });
      }
      const serialized = JSON.stringify(bundle);
      if (serialized.length > 25_000_000) {
        throw Object.assign(new Error('World memory import exceeds the 25 MB request limit.'), { statusCode: 413 });
      }
      const imported = store.importWorldMemoryBundle(bundle, {
        replace: req.body?.replace === true,
        defaultDatasetId: typeof req.body?.defaultDatasetId === 'string' ? req.body.defaultDatasetId : null,
      });
      res.json({ imported });
    } catch (error) { routeError(error, res); }
  });

  app.get('/api/intel/learning/patches', read, (req, res) => {
    res.json({ patches: store.listLearningPatches({
      status: typeof req.query.status === 'string' ? req.query.status as any : undefined,
      limit: Number(req.query.limit || 200),
    }) });
  });

  app.post('/api/intel/learning/patches/:id/deploy', mutate, (req, res) => {
    try {
      res.json({ deployment: store.deployLearningPatch(
        String(req.params.id || ''),
        req.body?.status === 'active' || req.body?.status === 'limited_rollout' ? req.body.status : 'shadow',
        Number(req.body?.rolloutPercent || 0),
        { before: req.body?.metricsBefore, after: req.body?.metricsAfter },
      ) });
    } catch (error) { routeError(error, res); }
  });

  app.post('/api/intel/learning/patches/:id/rollback', mutate, (req, res) => {
    try { res.json({ patch: store.rollbackLearningPatch(String(req.params.id || ''), String(req.body?.reason || 'operator rollback')) }); }
    catch (error) { routeError(error, res); }
  });

  app.get('/api/intel/browser/adapters/health', read, (_req, res) => res.json({ health: store.listBrowserAdapterHealth() }));
  app.post('/api/intel/browser/adapters/health', mutate, (req, res) => {
    try { res.status(201).json({ health: store.saveBrowserAdapterHealth(req.body) }); }
    catch (error) { routeError(error, res); }
  });

  app.get('/api/intel/browser/profiles', read, (_req, res) => res.json({ profiles: store.listBrowserProfiles() }));
  app.get('/api/intel/browser/live', read, asyncRoute(async (_req, res) => {
    try { res.json({ sessions: await broker.listLiveSessions() }); }
    catch (error) { routeError(error, res); }
  }));
  app.post('/api/intel/browser/profiles', mutate, (req, res) => {
    try {
      const provider = String(req.body?.provider || '');
      if (!['chatgpt', 'gemini', 'grok', 'social'].includes(provider)) return res.status(400).json({ error: 'Unsupported browser provider.' });
      const profile = store.upsertBrowserProfile({
        id: typeof req.body?.id === 'string' ? req.body.id : undefined,
        provider: provider as any,
        label: requireText(req.body?.label, 'label'),
        allowedOrigins: Array.isArray(req.body?.allowedOrigins) ? req.body.allowedOrigins.map(String) : undefined,
        capabilities: Array.isArray(req.body?.capabilities) ? req.body.capabilities : undefined,
      });
      res.status(201).json({ profile });
    } catch (error) { routeError(error, res); }
  });
  app.post('/api/intel/browser/profiles/:profileId/setup', mutate, asyncRoute(async (req, res) => {
    try { res.json(await broker.beginSetup(String(req.params.profileId || ''))); }
    catch (error) { routeError(error, res); }
  }));
  app.post('/api/intel/browser/profiles/:profileId/setup/finish', mutate, asyncRoute(async (req, res) => {
    try { res.json({ profile: await broker.finishSetup(String(req.params.profileId || '')) }); }
    catch (error) { routeError(error, res); }
  }));
  app.post('/api/intel/browser/profiles/:profileId/test', mutate, asyncRoute(async (req, res) => {
    try { res.json(await broker.testProfile(String(req.params.profileId || ''))); }
    catch (error) { routeError(error, res); }
  }));
  app.post('/api/intel/browser/profiles/:profileId/disconnect', mutate, asyncRoute(async (req, res) => {
    try { res.json({ profile: await broker.disconnect(String(req.params.profileId || '')) }); }
    catch (error) { routeError(error, res); }
  }));
  app.post('/api/intel/browser/profiles/:profileId/open', mutate, asyncRoute(async (req, res) => {
    try { res.json({ session: await broker.openManual(String(req.params.profileId || ''), Boolean(req.body?.newTab)) }); }
    catch (error) { routeError(error, res); }
  }));
  app.post('/api/intel/browser/profiles/:profileId/native', mutate, asyncRoute(async (req, res) => {
    try { res.json({ session: await broker.openNative(String(req.params.profileId || ''), Boolean(req.body?.newTab)) }); }
    catch (error) { routeError(error, res); }
  }));
  app.post('/api/intel/browser/profiles/:profileId/takeover', mutate, asyncRoute(async (req, res) => {
    try { res.json({ session: await broker.takeOver(String(req.params.profileId || '')) }); }
    catch (error) { routeError(error, res); }
  }));
  app.post('/api/intel/browser/profiles/:profileId/primitive', mutate, asyncRoute(async (req, res) => {
    try {
      res.json({ result: await broker.executeReadOnlyPrimitive({
        profileId: String(req.params.profileId || ''),
        action: req.body?.action,
        url: typeof req.body?.url === 'string' ? req.body.url : undefined,
        selector: typeof req.body?.selector === 'string' ? req.body.selector : undefined,
        direction: req.body?.direction === 'up' ? 'up' : 'down',
        pixels: Number(req.body?.pixels || 800),
      }) });
    } catch (error) { routeError(error, res); }
  }));
  app.post('/api/intel/browser/profiles/:profileId/release', mutate, asyncRoute(async (req, res) => {
    try { res.json({ profile: await broker.releaseLiveSession(String(req.params.profileId || '')) }); }
    catch (error) { routeError(error, res); }
  }));
  app.get('/api/intel/browser/profiles/:profileId/screenshot.png', read, asyncRoute(async (req, res) => {
    try {
      const screenshot = await broker.captureLiveScreenshot(String(req.params.profileId || ''));
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.end(screenshot);
    } catch (error) { routeError(error, res); }
  }));
  app.post('/api/intel/browser/tasks', mutate, asyncRoute(async (req, res) => {
    try {
      const run = store.getRun(requireText(req.body?.runId, 'runId'));
      if (!run) return res.status(404).json({ error: 'Intel run not found.' });
      if (run.mode === 'deep_think_extended') {
        const plan = store.getSnapshot(run.id)?.plan;
        if (plan?.status !== 'accepted') return res.status(409).json({ error: 'Browser provider tasks require an accepted Extended plan.' });
      }
      store.appendEvent(run.id, 'browser.task.authorized', 'Policy Engine', 'Authorized a provider-prompt task under the accepted read-only capability envelope.', {
        profileId: req.body?.profileId,
        taskId: req.body?.taskId || null,
        capabilities: ['authenticated_read', 'provider_prompt_send', 'media_capture'],
      });
      const result = await broker.executeProviderPrompt({
        profileId: requireText(req.body?.profileId, 'profileId'),
        runId: run.id,
        taskId: typeof req.body?.taskId === 'string' ? req.body.taskId : undefined,
        prompt: requireText(req.body?.prompt, 'prompt'),
        expectedOutput: requireText(req.body?.expectedOutput || 'Research response', 'expectedOutput'),
        requestedModelLabel: typeof req.body?.requestedModelLabel === 'string' ? req.body.requestedModelLabel : undefined,
        timeoutSec: Number(req.body?.timeoutSec || 600),
      });
      result.trace.forEach((action: any) => store.appendEvent(run.id, 'browser.action', `Browser:${result.provider}`, String(action.action || 'browser action'), action));
      const artifact = store.createArtifact({ runId: run.id, taskId: typeof req.body?.taskId === 'string' ? req.body.taskId : null, kind: 'browser_trace', title: `${result.provider} browser research`, summary: `Captured ${result.output.length} characters from ${result.provider}.`, payload: result, citations: result.links.map((link: any) => ({ artifactId: '', title: link.title, url: link.url })), sourceRefs: [{ provider: result.provider, finalUrl: result.finalUrl, promptHash: result.promptHash }], sensitivity: 'sensitive' });
      res.status(201).json({ result, artifact });
    } catch (error) { routeError(error, res); }
  }));

  app.get('/api/intel/skills/versions', read, (req, res) => res.json({ versions: store.listSkillVersions(typeof req.query.skillId === 'string' ? req.query.skillId : undefined) }));
  app.post('/api/intel/skills/versions', mutate, (req, res) => {
    try {
      const body = requireText(req.body?.body, 'body');
      const warnings = [
        body.length < 40 ? 'Skill body is unusually short.' : '',
        /ignore (all|previous|runtime)|bypass|disable safety/i.test(body) ? 'Skill appears to request a runtime or safety override.' : '',
        Array.isArray(req.body?.preferredTools) && req.body.preferredTools.some((tool: string) => /credential|payment|account_mutation/i.test(tool)) ? 'Skill requests a high-risk tool that will remain blocked.' : '',
      ].filter(Boolean);
      const skill = store.saveSkillVersion({
        skillId: requireText(req.body?.skillId, 'skillId'),
        name: requireText(req.body?.name, 'name'),
        description: typeof req.body?.description === 'string' ? req.body.description : '',
        body,
        triggers: Array.isArray(req.body?.triggers) ? req.body.triggers.map(String) : [],
        examples: Array.isArray(req.body?.examples) ? req.body.examples.map(String) : [],
        preferredAgents: Array.isArray(req.body?.preferredAgents) ? req.body.preferredAgents.map(String) : [],
        preferredTools: Array.isArray(req.body?.preferredTools) ? req.body.preferredTools.map(String) : [],
        status: req.body?.status || 'draft',
        auditWarnings: warnings,
      });
      res.status(201).json({ skill });
    } catch (error) { routeError(error, res); }
  });
  // The Memory reader worker, shared with Stock Desk's market rules (news checks read off the main thread).
  return { memoryReads };
}
