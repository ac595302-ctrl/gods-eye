import { noJson } from '../../shared/noJson';
import { notifyWorldMemoryRevoked } from '../../features/unified-memory/runtime/worldMemoryInvalidation';
import { logMemoryPerf } from '../../utils/memoryPerfMarks';
import type { WorldMemoryReadPolicyProfile } from '../../features/unified-memory/runtime/worldMemoryReadPolicy';
import type {
  AgentPlanProposal,
  AgentMemory,
  BrowserAdapterHealth,
  BrowserAccountProfile,
  BrowserLiveSession,
  BudgetReservation,
  ClaimValidationReport,
  IntelBudgetAmount,
  IntelBudgetLedger,
  IntelCheckpoint,
  IntelRun,
  IntelRunEvent,
  IntelRunMode,
  IntelRunSnapshot,
  InvestigationIR,
  InvestigationPlan,
  InvestigationPlanTask,
  ModelBenchmarkRecord,
  RunArtifact,
  LearningPatch,
  TechnicalAuditReport,
  UserFeedbackEvent,
  SourceAuthorityProfile,
} from '../../types/intelRuntime';
import type { SwarmCompileOptions } from '../../types/swarm';
import type { CanonicalNewsAdmissionResult, CanonicalNewsAutomaticProjectionResult, CanonicalNewsAutomaticReconciliationResult, CanonicalNewsFanInDiagnostics, CanonicalNewsIngestResult, CanonicalNewsListResult, CanonicalNewsObservationInput, CanonicalNewsProjectionDetail, CanonicalNewsProjectionQueuePage, CanonicalNewsProjectionQueueSummary, CanonicalNewsProjectionReviewInput, CanonicalNewsProjectionReviewResult, CanonicalNewsPromotionResult, CanonicalNewsTopicBackfillResult } from '../../types/canonicalNews';
import type { Article } from '../../store/useNewsStore';
import { createWorldMemoryIngressEnvelope } from '../../features/unified-memory/runtime/worldMemoryIngressIdentity';
import type {
  WorldMemoryBundle,
  WorldMemoryIngestRequest,
  WorldMemoryStatus,
  WorldMemoryObject,
  WorldMemoryObjectKind,
  WorldMemoryRelation,
  WorldMemoryCatalogResult,
  WorldMemoryAnalysisArtifact,
  LegacyEntityMigrationReport,
  WorldMemoryGraphPageV2,
  WorldMemoryEdge,
  WorldMemoryGraphQueryV2,
  WorldMemoryIngressEnvelopeV2,
  WorldMemoryIngressResponseV2,
  WorldMemoryPromotionBatchRequest,
  WorldMemoryPromotionBatchResult,
  WorldMemoryConfidenceContributionInput,
  WorldMemoryConfidenceContribution,
  WorldMemoryConfidenceScorecard,
  WorldMemoryConfidenceTargetType,
  WorldMemoryConfidenceMode,
  WorldMemoryIdentityCandidate,
  WorldMemoryIdentityCandidatePage,
} from '../../types/worldMemory';
import type { SwarmCompilationResult, SwarmManifest, SwarmRunOverrides, SwarmValidationResult } from '../../types/swarm';

export interface StoredSwarmManifestSummary {
  id: string;
  name: string;
  description: string;
  latestVersionId: string | null;
  latestVersion: number;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface StoredSwarmManifestVersion {
  id: string;
  manifestId: string;
  version: number;
  manifestHash: string;
  schemaVersion: string;
  status: string;
  manifest: SwarmManifest;
  validation: SwarmValidationResult;
  createdBy: string;
  createdAt: string;
}

export interface SwarmActiveSelection {
  selectionKey: string;
  manifestId: string;
  versionId: string;
  manifestHash: string;
  updatedAt: string;
}

export interface FrozenRunSwarmManifest {
  runId: string;
  manifestId: string;
  versionId: string;
  version: number;
  manifestHash: string;
  manifest: SwarmManifest;
  validation: SwarmValidationResult;
  runOverrides: FrozenSwarmRunOverrides;
  compilation: SwarmCompilationResult;
  compilationHash: string;
  frozenAt: string;
}

export interface FrozenSwarmRunOverrides extends SwarmRunOverrides {
  budget: Partial<SwarmManifest['budget']>;
}

async function json<T>(response: Response): Promise<T> {
  const body = await response.json().catch(noJson);
  if (!response.ok) throw Object.assign(new Error(body.error || response.statusText || 'Intel runtime request failed.'), {
    detail: body.detail,
    status: response.status,
    route: response.url,
  });
  return body as T;
}

function waitForRetry(milliseconds: number) {
  return new Promise((resolve) => globalThis.setTimeout(resolve, milliseconds));
}

function endpointPath(url: string) {
  const query = url.indexOf('?');
  return query === -1 ? url : url.slice(0, query);
}

async function getJsonWithRetry<T>(url: string, init: RequestInit = {}) {
  let lastError: unknown;
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      // Only read endpoints call this helper. Large explicit scopes use a
      // read-only POST envelope to avoid URL/header limits; writes use post().
      const response = await fetch(url, { ...init, method: init.method || 'GET' });
      const byteSize = Number(response.headers.get('content-length') || 0) || undefined;
      if (response.ok || ![408, 425, 429, 500, 502, 503, 504].includes(response.status) || attempt === 2) {
        const body = await json<T>(response);
        logMemoryPerf('memory:api-end', {
          endpoint: endpointPath(url),
          durationMs: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - started),
          byteSize,
          attempt: attempt + 1,
          retried: attempt > 0,
          aborted: Boolean(init.signal?.aborted),
          errorCode: response.ok ? undefined : String(response.status),
        });
        return body;
      }
      lastError = new Error(`Temporary runtime response (${response.status}).`);
    } catch (error) {
      lastError = error;
      if (init.signal?.aborted) throw error;
      if (attempt === 2) throw error;
    }
    if (init.signal?.aborted) throw lastError instanceof Error ? lastError : new Error('Intel runtime request aborted.');
    await waitForRetry(attempt === 0 ? 180 : 650);
  }
  throw lastError instanceof Error ? lastError : new Error('Intel runtime request failed after retry.');
}

async function post<T>(url: string, body: unknown = {}, signal?: AbortSignal) {
  return json<T>(await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  }));
}

function canonicalNewsAdmissionPayload(article: Article): Partial<Article> {
  return {
    id: article.id,
    title: article.title,
    link: article.link,
    url: article.url || article.link,
    pubDate: article.pubDate,
    source: article.source,
    sourceId: article.sourceId,
    contentSnippet: article.contentSnippet,
    image: article.image,
    category: article.category,
    tags: article.tags,
    articleTopics: article.articleTopics,
    articleTopicCandidates: article.articleTopicCandidates,
    feedScopeTags: article.feedScopeTags,
    publisherDisplayName: article.publisherDisplayName,
    publisherResolution: article.publisherResolution,
    rawSourceLabel: article.rawSourceLabel,
    provider: article.provider,
    sourceUrl: article.sourceUrl,
    biasRating: article.biasRating,
    factualityRating: article.factualityRating,
    sourceRatingBasis: article.sourceRatingBasis,
    sourceRatingStatus: article.sourceRatingStatus,
    sourceRatingScope: article.sourceRatingScope,
    sourceRatingConfidence: article.sourceRatingConfidence,
    ownership: article.ownership,
    owner: article.owner,
    coverageClusterId: article.coverageClusterId,
    language: article.language,
  };
}

async function resolveWorldMemoryIngress(envelope: WorldMemoryIngressEnvelopeV2) {
  let response = await post<WorldMemoryIngressResponseV2>('/api/world-memory/ingest-v2', envelope);
  for (let attempt = 0; !response.result && response.receipt.status === 'processing' && attempt < 5; attempt += 1) {
    await waitForRetry(50);
    response = await post<WorldMemoryIngressResponseV2>('/api/world-memory/ingest-v2', envelope);
  }
  if (!response.result) {
    throw new Error(`World Memory delivery ${response.receipt.outcome} did not return a materialized result.`);
  }
  return response.result;
}

export const intelRuntimeClient = {
  async listSwarmManifests(limit = 100) {
    return (await json<{ manifests: StoredSwarmManifestSummary[] }>(
      await fetch(`/api/intel/swarms?limit=${encodeURIComponent(String(limit))}`, { cache: 'no-store' }),
    )).manifests;
  },

  async archiveSwarmManifest(manifestId: string) {
    return json<{ archived: boolean; manifestId: string }>(await fetch(
      `/api/intel/swarms/${encodeURIComponent(manifestId)}`,
      { method: 'DELETE' },
    ));
  },

  async saveSwarmManifestVersion(input: {
    manifest: SwarmManifest;
    createdBy?: string;
    expectedLatestVersionId?: string | null;
  }) {
    return post<{ version: StoredSwarmManifestVersion; manifest: StoredSwarmManifestSummary }>('/api/intel/swarms', input);
  },

  async getSwarmManifest(manifestId: string) {
    return json<{ manifest: StoredSwarmManifestSummary; latestVersion: StoredSwarmManifestVersion | null }>(
      await fetch(`/api/intel/swarms/${encodeURIComponent(manifestId)}`, { cache: 'no-store' }),
    );
  },

  async getSwarmManifestVersion(versionId: string) {
    return (await json<{ version: StoredSwarmManifestVersion }>(
      await fetch(`/api/intel/swarms/versions/${encodeURIComponent(versionId)}`, { cache: 'no-store' }),
    )).version;
  },

  async listSwarmManifestVersions(manifestId: string, limit = 100) {
    return (await json<{ versions: StoredSwarmManifestVersion[] }>(
      await fetch(`/api/intel/swarms/${encodeURIComponent(manifestId)}/versions?limit=${encodeURIComponent(String(limit))}`, { cache: 'no-store' }),
    )).versions;
  },

  async getActiveSwarmSelection(selectionKey: string) {
    return json<{ selection: SwarmActiveSelection; version: StoredSwarmManifestVersion }>(
      await fetch(`/api/intel/swarms/selections/${encodeURIComponent(selectionKey)}`, { cache: 'no-store' }),
    );
  },

  async setActiveSwarmSelection(selectionKey: string, versionId: string) {
    return post<{ selection: SwarmActiveSelection; version: StoredSwarmManifestVersion }>(
      `/api/intel/swarms/selections/${encodeURIComponent(selectionKey)}`,
      { versionId },
    );
  },

  async createRun(input: {
    sessionId?: string;
    scope: IntelRun['scope'];
    title: string;
    objective: string;
    mode: IntelRunMode;
    modelRoute: string;
    selectedAgents?: string[];
    selectedSkillVersions?: string[];
    budget?: Partial<IntelBudgetLedger>;
    metadata?: Record<string, unknown>;
    swarmManifestVersionId?: string;
    swarmSelectionKey?: string;
    swarmRunOverrides?: SwarmRunOverrides;
    swarmBudgetOverrides?: Partial<SwarmManifest['budget']>;
    swarmQuantityContext?: SwarmCompileOptions['quantityContext'];
  }) {
    return (await post<{ run: IntelRun }>('/api/intel/runs', input)).run;
  },

  async getRun(runId: string) {
    return json<IntelRunSnapshot>(await fetch(`/api/intel/runs/${encodeURIComponent(runId)}`, { cache: 'no-store' }));
  },

  async getRunSwarmManifest(runId: string) {
    const response = await fetch(`/api/intel/runs/${encodeURIComponent(runId)}/swarm`, { cache: 'no-store' });
    // A hydrated session can outlive its legacy durable run. Missing frozen
    // compatibility graphs are normal and should not become red console 404s.
    if (response.status === 404) return null;
    return (await json<{ swarm: FrozenRunSwarmManifest | null }>(response)).swarm;
  },

  async listRunSwarmNodes(runId: string) {
    const response = await fetch(`/api/intel/runs/${encodeURIComponent(runId)}/swarm/nodes`, { cache: 'no-store' });
    if (response.status === 404) return [];
    return (await json<{ nodes: Array<Record<string, unknown>> }>(response)).nodes;
  },

  async decideRunSwarmApproval(runId: string, nodeId: string, decision: 'approved' | 'rejected', reason?: string) {
    return post<{ approval: Record<string, unknown>; nodes: Array<Record<string, unknown>> }>(
      `/api/intel/runs/${encodeURIComponent(runId)}/swarm/approvals/${encodeURIComponent(nodeId)}`,
      { decision, reason, actor: 'workspace-operator' },
    );
  },

  async transitionRunSwarmNode(
    runId: string,
    nodeId: string,
    status: 'running' | 'completed' | 'failed',
    details: { output?: unknown; error?: unknown; source?: string } = {},
  ) {
    return (await post<{ node: Record<string, unknown> }>(
      `/api/intel/runs/${encodeURIComponent(runId)}/swarm/nodes/${encodeURIComponent(nodeId)}/transition`,
      { status, ...details },
    )).node;
  },

  async listRuns(filters: { status?: string; sessionId?: string; limit?: number } = {}) {
    const query = new URLSearchParams();
    if (filters.status) query.set('status', filters.status);
    if (filters.sessionId) query.set('sessionId', filters.sessionId);
    if (filters.limit) query.set('limit', String(filters.limit));
    const suffix = query.size ? `?${query.toString()}` : '';
    return (await json<{ runs: IntelRun[] }>(await fetch(`/api/intel/runs${suffix}`, { cache: 'no-store' }))).runs;
  },

  async appendMessage(runId: string, content: string, role = 'User', metadata?: Record<string, unknown>) {
    return (await post<{ event: IntelRunEvent }>(`/api/intel/runs/${encodeURIComponent(runId)}/messages`, { content, role, metadata })).event;
  },

  async preparePlan(runId: string, input: {
    summary: string;
    vanguardFindings: string;
    proposals: AgentPlanProposal[];
    tasks?: InvestigationPlanTask[];
    risks?: string[];
  }) {
    return post<{ plan: InvestigationPlan; run: IntelRun }>(`/api/intel/runs/${encodeURIComponent(runId)}/plan`, input);
  },

  async approvePlan(runId: string) {
    return post<{ plan: InvestigationPlan; run: IntelRun }>(`/api/intel/runs/${encodeURIComponent(runId)}/plan/approve`);
  },

  async revisePlan(runId: string, input: { summary?: string; tasks?: InvestigationPlanTask[]; risks?: string[]; budget?: InvestigationPlan['budget'] }) {
    return post<{ plan: InvestigationPlan; run: IntelRun }>(`/api/intel/runs/${encodeURIComponent(runId)}/plan/revise`, input);
  },

  async rejectPlan(runId: string, reason = '') {
    return post<{ plan: InvestigationPlan; run: IntelRun }>(`/api/intel/runs/${encodeURIComponent(runId)}/plan/reject`, { reason });
  },

  async pause(runId: string) {
    return (await post<{ run: IntelRun }>(`/api/intel/runs/${encodeURIComponent(runId)}/pause`)).run;
  },

  async resume(runId: string) {
    return (await post<{ run: IntelRun }>(`/api/intel/runs/${encodeURIComponent(runId)}/resume`)).run;
  },

  async cancel(runId: string) {
    return (await post<{ run: IntelRun }>(`/api/intel/runs/${encodeURIComponent(runId)}/cancel`)).run;
  },

  async fail(runId: string, detail: string) {
    return (await post<{ run: IntelRun }>(`/api/intel/runs/${encodeURIComponent(runId)}/fail`, { detail })).run;
  },

  async finalize(runId: string, detail = 'Intel investigation completed.') {
    return (await post<{ run: IntelRun }>(`/api/intel/runs/${encodeURIComponent(runId)}/finalize`, { detail })).run;
  },

  async claimTask(workerId: string, allowedStages: string[] = [], leaseTtlSec = 45) {
    return (await post<{ task: any }>('/api/intel/runtime/tasks/claim', { workerId, allowedStages, leaseTtlSec })).task;
  },

  async heartbeatTask(taskId: string, leaseToken: string, leaseTtlSec = 45) {
    return post<{ task: any; directive: 'run' | 'pause' | 'cancel' }>(`/api/intel/runtime/tasks/${encodeURIComponent(taskId)}/heartbeat`, { leaseToken, leaseTtlSec });
  },

  async pauseTask(taskId: string, leaseToken: string, continuation: Record<string, unknown> = {}) {
    return (await post<{ task: any }>(`/api/intel/runtime/tasks/${encodeURIComponent(taskId)}/pause`, { leaseToken, continuation })).task;
  },

  async completeTask(taskId: string, leaseToken: string, artifactIds: string[] = []) {
    return (await post<{ task: any }>(`/api/intel/runtime/tasks/${encodeURIComponent(taskId)}/complete`, { leaseToken, artifactIds })).task;
  },

  async failTask(taskId: string, leaseToken: string, failure: Record<string, unknown>) {
    return (await post<{ task: any }>(`/api/intel/runtime/tasks/${encodeURIComponent(taskId)}/fail`, { leaseToken, failure })).task;
  },

  async checkpoint(runId: string, input: Omit<IntelCheckpoint, 'id' | 'runId' | 'sequence' | 'createdAt'>) {
    return (await post<{ checkpoint: IntelCheckpoint }>(`/api/intel/runs/${encodeURIComponent(runId)}/checkpoints`, input)).checkpoint;
  },

  async createArtifact(runId: string, input: Partial<RunArtifact> & Pick<RunArtifact, 'kind' | 'title' | 'payload'>) {
    return (await post<{ artifact: RunArtifact }>(`/api/intel/runs/${encodeURIComponent(runId)}/artifacts`, input)).artifact;
  },

  async getReasoning(runId: string) {
    return json<{ reasoning: InvestigationIR | null; validation: ClaimValidationReport | null; blockers: Array<Record<string, unknown>> }>(await fetch(`/api/intel/runs/${encodeURIComponent(runId)}/reasoning`, { cache: 'no-store' }));
  },

  async submitFeedback(input: {
    runId: string;
    answerId: string;
    runtimeSystem: 'v3' | 'v4' | 'alco_v5';
    rating: 'thumbs_up' | 'thumbs_down' | 'neutral';
    answer: string;
    chips?: string[];
    freeText?: string;
    pairVerdict?: 'v3' | 'v4' | 'tie' | 'neither';
    context: UserFeedbackEvent['context'];
  }) {
    return post<{ feedback: UserFeedbackEvent; audit: TechnicalAuditReport; patches: LearningPatch[] }>('/api/intel/feedback', input);
  },

  async listMemories(input: { layer?: AgentMemory['layer']; scopeKey?: string; projectId?: string; includeArchived?: boolean } = {}) {
    const query = new URLSearchParams();
    if (input.layer) query.set('layer', input.layer);
    if (input.scopeKey) query.set('scopeKey', input.scopeKey);
    if (input.projectId) query.set('projectId', input.projectId);
    if (input.includeArchived) query.set('includeArchived', 'true');
    return (await json<{ memories: AgentMemory[] }>(await fetch(`/api/intel/memory?${query}`, { cache: 'no-store' }))).memories;
  },

  async retrieveMemories(input: { query: string; projectId?: string; excludedIds?: string[]; limit?: number }) {
    return (await post<{ memories: AgentMemory[] }>('/api/intel/memory/retrieve', input)).memories;
  },

  async getMemoryGraph(input: string | { memoryId?: string; query?: string; projectId?: string; limit?: number } = {}) {
    const params = new URLSearchParams();
    if (typeof input === 'string') {
      if (input) params.set('memoryId', input);
    } else {
      if (input.memoryId) params.set('memoryId', input.memoryId);
      if (input.query) params.set('query', input.query);
      if (input.projectId) params.set('projectId', input.projectId);
      if (input.limit) params.set('limit', String(input.limit));
    }
    const query = params.size ? `?${params.toString()}` : '';
    return (await json<{ graph: {
      query?: string | null;
      matchedMemoryIds?: string[];
      documents: Array<Record<string, unknown>>;
      nodes: Array<Record<string, unknown>>;
      edges: Array<Record<string, unknown>>;
    } }>(await fetch(`/api/intel/memory/graph${query}`, { cache: 'no-store' }))).graph;
  },

  async saveMemory(input: Partial<AgentMemory> & Pick<AgentMemory, 'layer' | 'scopeKey' | 'title' | 'content'>) {
    return (await post<{ memory: AgentMemory }>('/api/intel/memory', input)).memory;
  },

  async deleteMemory(memoryId: string, reason = 'operator_deleted') {
    return json<{ ok: boolean }>(await fetch(`/api/intel/memory/${encodeURIComponent(memoryId)}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    }));
  },

  async resetMemories(input: { layer?: AgentMemory['layer']; scopeKey?: string; projectId?: string; preservePinned?: boolean; reason?: string } = {}) {
    return post<{ deleted: number }>('/api/intel/memory/reset', input);
  },

  memoryExportUrl() {
    return '/api/intel/memory/export';
  },

  async importMemoryBundle(bundle: unknown, replace = false) {
    return post<{ imported: { memories: number; patches: number; promptModules: number } }>('/api/intel/memory/import', { bundle, replace });
  },

  async ingestCanonicalNewsObservation(input: CanonicalNewsObservationInput) {
    return post<CanonicalNewsIngestResult>('/api/news/canonical/observations', input);
  },

  async admitCanonicalNewsArticle(article: Article, topic: string, signal?: AbortSignal) {
    return post<CanonicalNewsAdmissionResult>(
      '/api/news/canonical/admit',
      { article: canonicalNewsAdmissionPayload(article), topic },
      signal,
    );
  },

  async admitCanonicalNewsArticles(articles: Article[], topic: string, signal?: AbortSignal) {
    if (articles.length > 60) throw new Error('Canonical News batch admission is limited to 60 articles.');
    return post<{ articles: Article[]; diagnostics: CanonicalNewsFanInDiagnostics }>(
      '/api/news/canonical/admit-batch',
      { articles: articles.map(canonicalNewsAdmissionPayload), topic },
      signal,
    );
  },

  async automaticallyProjectCanonicalNewsArticles(articles: Article[], topic: string, signal?: AbortSignal, saveForResearch=false) {
    if (articles.length > 60) throw new Error('Canonical News automatic projection is limited to 60 articles per request.');
    return post<CanonicalNewsAutomaticProjectionResult<Article>>(
      '/api/news/canonical/auto-project-batch',
      { articles: articles.map(canonicalNewsAdmissionPayload), topic, ...(saveForResearch ? {saveForResearch} : {}) },
      signal,
    );
  },

  async reconcileCurrentCanonicalNewsArticles(limit = 20, signal?: AbortSignal) {
    return post<CanonicalNewsAutomaticReconciliationResult>(
      '/api/news/canonical/auto-project-current',
      { limit: Math.max(1, Math.min(60, Math.floor(limit))) },
      signal,
    );
  },

  async listCanonicalNewsArticles(input: { query?: string; topic?: string; limit?: number; offset?: number } = {}) {
    const params = new URLSearchParams();
    if (input.query) params.set('query', input.query);
    if (input.topic) params.set('topic', input.topic);
    if (input.limit) params.set('limit', String(input.limit));
    if (input.offset) params.set('offset', String(input.offset));
    const suffix = params.size ? `?${params.toString()}` : '';
    return getJsonWithRetry<CanonicalNewsListResult>(`/api/news/canonical/articles${suffix}`, { cache: 'no-store' });
  },

  async listCanonicalNewsProjectionQueue(input: {
    status?: string;
    reviewStatus?: string;
    query?: string;
    sort?: string;
    cursor?: string;
    includeId?: string;
    limit?: number;
  } = {}) {
    const params = new URLSearchParams();
    if (input.status) params.set('status', input.status);
    if (input.reviewStatus) params.set('reviewStatus', input.reviewStatus);
    if (input.query) params.set('query', input.query);
    if (input.sort) params.set('sort', input.sort);
    if (input.cursor) params.set('cursor', input.cursor);
    if (input.includeId) params.set('includeId', input.includeId);
    if (input.limit) params.set('limit', String(input.limit));
    const suffix = params.size ? `?${params.toString()}` : '';
    return getJsonWithRetry<CanonicalNewsProjectionQueuePage>(`/api/news/canonical/projections${suffix}`, { cache: 'no-store' });
  },

  async getCanonicalNewsProjectionQueueSummary() {
    return getJsonWithRetry<CanonicalNewsProjectionQueueSummary>(
      '/api/news/canonical/projections/summary',
      { cache: 'no-store' },
    );
  },

  async recomputeCanonicalNewsRevisionPlaces(input: { dryRun?: boolean; limit?: number; cursor?: string } = {}) {
    return post<{ dryRun: boolean; scanned: number; updated: number; unchanged: number; skipped: number; resolved: number; needsReview: number; unresolved: number; hasMore: boolean; nextCursor: string | null; complete: boolean }>('/api/news/canonical/revisions/places/recompute', input);
  },

  async recomputeCanonicalNewsRevisionTopics(input: { dryRun?: boolean; limit?: number; cursor?: string } = {}) {
    return post<CanonicalNewsTopicBackfillResult>('/api/news/canonical/revisions/topics/recompute', input);
  },

  async getCanonicalNewsProjection(projectionId: string) {
    return getJsonWithRetry<CanonicalNewsProjectionDetail>(
      `/api/news/canonical/projections/${encodeURIComponent(projectionId)}`,
      { cache: 'no-store' },
    );
  },

  async reviewCanonicalNewsProjection(projectionId: string, input: CanonicalNewsProjectionReviewInput) {
    const result = await post<CanonicalNewsProjectionReviewResult>(
      `/api/news/canonical/projections/${encodeURIComponent(projectionId)}/review`,
      input,
    );
    if (input.decision === 'reject' || input.decision === 'revoke') notifyWorldMemoryRevoked();
    return result;
  },

  /** A left-out article waits for a decision again. */
  async reopenCanonicalNewsProjection(projectionId: string) {
    const result = await post<CanonicalNewsProjectionDetail>(`/api/news/canonical/projections/${encodeURIComponent(projectionId)}/reopen`, {});
    notifyWorldMemoryRevoked();
    return result;
  },

  async promoteCanonicalNewsProjection(projectionId: string, input: { operatorLabel?: string; actor?: string; reason?: string } = {}) {
    return post<CanonicalNewsPromotionResult>(
      `/api/news/canonical/projections/${encodeURIComponent(projectionId)}/promote`,
      input,
    );
  },

  async getWorldMemoryStatus(signal?: AbortSignal) {
    return (await getJsonWithRetry<{ status: WorldMemoryStatus }>('/api/world-memory/status', { cache: 'no-store', signal })).status;
  },

  async getWorldMemoryRevision(signal?: AbortSignal) {
    return getJsonWithRetry<{ graphRevision: number }>('/api/world-memory/revision', { cache: 'no-store', signal });
  },

  async getWorldMemoryConfidenceScorecard(
    targetType: WorldMemoryConfidenceTargetType,
    targetId: string,
  ) {
    return getJsonWithRetry<{
      scorecard: WorldMemoryConfidenceScorecard;
      contributions: WorldMemoryConfidenceContribution[];
      mode: WorldMemoryConfidenceMode;
      legacyConfidence: number;
      computedConfidence: number | null;
    }>(
      `/api/world-memory/confidence/${encodeURIComponent(targetType)}/${encodeURIComponent(targetId)}`,
      { cache: 'no-store' },
    );
  },

  async upsertWorldMemoryConfidenceContribution(input: WorldMemoryConfidenceContributionInput) {
    return post<{
      contribution: WorldMemoryConfidenceContribution;
      scorecard: WorldMemoryConfidenceScorecard | null;
    }>('/api/world-memory/confidence/contributions', input);
  },

  async deleteWorldMemoryConfidenceContribution(contributionId: string) {
    return json<{ ok: true }>(await fetch(
      `/api/world-memory/confidence/contributions/${encodeURIComponent(contributionId)}`,
      { method: 'DELETE' },
    ));
  },

  async listWorldMemoryIdentityCandidatePage(input: { status?: string; limit?: number; cursor?: string; signal?: AbortSignal } = {}) {
    const params = new URLSearchParams();
    if (input.status) params.set('status', input.status);
    if (input.limit) params.set('limit', String(input.limit));
    if (input.cursor) params.set('cursor', input.cursor);
    const query = params.size ? `?${params.toString()}` : '';
    return getJsonWithRetry<WorldMemoryIdentityCandidatePage>(`/api/world-memory/identity-candidates${query}`, { cache: 'no-store', signal: input.signal });
  },

  async listWorldMemoryIdentityCandidates(input: { status?: string; limit?: number } = {}) {
    return (await this.listWorldMemoryIdentityCandidatePage(input)).candidates;
  },

  /** Review-only candidates over existing person/organization records (names, aliases, identifiers). */
  async listWorldMemoryObjectIdentityCandidates(limit = 100, signal?: AbortSignal) {
    return getJsonWithRetry<{ candidates: WorldMemoryIdentityCandidate[] }>(`/api/world-memory/identity-candidates/objects?limit=${Math.max(1, Math.min(250, limit))}`, { cache: 'no-store', signal });
  },

  async mergeWorldMemoryIdentityCandidate(candidateId: string, reason = 'identity_candidate_approval') {
    return post<{
      object: WorldMemoryObject;
      report: Record<string, unknown>;
      candidate: { id: string; status: string; updatedAt: string };
    }>(`/api/world-memory/identity-candidates/${encodeURIComponent(candidateId)}/merge`, {
      reason,
      actor: 'operator',
    });
  },

  async reviewWorldMemoryIdentityCandidate(candidateId: string, status: 'review' | 'rejected' | 'merged') {
    return json<{ candidate: { id: string; status: string; updatedAt: string } }>(await fetch(`/api/world-memory/identity-candidates/${encodeURIComponent(candidateId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    }));
  },

  async ingestWorldMemory(packet: WorldMemoryIngestRequest) {
    return resolveWorldMemoryIngress(createWorldMemoryIngressEnvelope(packet));
  },

  async ingestWorldMemoryV2(envelope: WorldMemoryIngressEnvelopeV2) {
    return post<WorldMemoryIngressResponseV2>('/api/world-memory/ingest-v2', envelope);
  },

  async getWorldMemoryIngressReceipt(idempotencyKey: string) {
    return (await getJsonWithRetry<{ receipt: WorldMemoryIngressResponseV2['receipt'] }>(
      `/api/world-memory/ingress-receipts/${encodeURIComponent(idempotencyKey)}`,
      { cache: 'no-store' },
    )).receipt;
  },

  async commitWorldMemoryPromotionBatch(input: WorldMemoryPromotionBatchRequest) {
    return post<WorldMemoryPromotionBatchResult>('/api/world-memory/promotion-batches', input);
  },

  async deleteWorldMemorySource(sourceId: string, input: { reason?: string; hard?: boolean } = {}) {
    const params = new URLSearchParams();
    if (input.hard) params.set('hard', '1');
    const query = params.size ? `?${params.toString()}` : '';
    return json<{ ok: true; sourceId: string }>(await fetch(`/api/world-memory/sources/${encodeURIComponent(sourceId)}${query}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reason: input.reason || 'client_source_removed',
        hard: input.hard === true,
      }),
    }));
  },

  /** The one canonical search (keyword + meaning lanes, read policy, identity redirects). */
  async searchUnifiedMemory(input: import('../../platform/memory/server/search/unifiedMemorySearch').UnifiedMemorySearchInput, signal?: AbortSignal) {
    return post<import('../../platform/memory/server/search/unifiedMemorySearch').UnifiedMemorySearchResult>('/api/world-memory/search', input, signal);
  },



  async getWorldMemoryGraph(input: { query?: string; sourceIds?: string[]; projectId?: string; sourceApp?: string; limit?: number; offset?: number; includeInfrastructure?: boolean; policyProfile?: WorldMemoryReadPolicyProfile; signal?: AbortSignal } = {}) {
    const params = new URLSearchParams();
    if (input.query) params.set('query', input.query);
    if (input.sourceIds?.length) params.set('sourceIds', input.sourceIds.join(','));
    if (input.projectId) params.set('projectId', input.projectId);
    if (input.sourceApp) params.set('sourceApp', input.sourceApp);
    if (input.limit) params.set('limit', String(input.limit));
    if (input.offset) params.set('offset', String(input.offset));
    if (input.includeInfrastructure) params.set('includeInfrastructure', '1');
    if (input.policyProfile) params.set('policyProfile', input.policyProfile);
    const query = params.size ? `?${params.toString()}` : '';
    return (await getJsonWithRetry<{ graph: import('../../types/worldMemory').WorldMemoryGraphResult }>(`/api/world-memory/graph${query}`, { cache: 'no-store', signal: input.signal })).graph;
  },

  async getWorldMemoryGraphV2(input: WorldMemoryGraphQueryV2 & { signal?: AbortSignal } = {}) {
    const params = new URLSearchParams();
    if(input.objectIds?.length)params.set('objectIds',input.objectIds.join(','));
    if (input.query) params.set('query', input.query);
    if (input.sourceIds?.length) params.set('sourceIds', input.sourceIds.join(','));
    if (input.projectId) params.set('projectId', input.projectId);
    if (input.sourceApp) params.set('sourceApp', input.sourceApp);
    if (input.limit) params.set('limit', String(input.limit));
    if (input.cursor) params.set('cursor', input.cursor);
    if (input.includeInfrastructure) params.set('includeInfrastructure', '1');
    if (input.policyProfile) params.set('policyProfile', input.policyProfile);
    const query = params.size ? `?${params.toString()}` : '';
    if (input.provenance || input.selections || query.length > 6000 || input.sourceIds?.length === 0 || input.objectIds?.some(id=>id.includes(',')) || input.sourceIds?.some(id=>id.includes(','))) {
      const { signal, ...payload } = input;
      return (await getJsonWithRetry<{ graph: WorldMemoryGraphPageV2 }>('/api/world-memory/graph-v2', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), cache: 'no-store', signal,
      })).graph;
    }
    return (await getJsonWithRetry<{ graph: WorldMemoryGraphPageV2 }>(`/api/world-memory/graph-v2${query}`, { cache: 'no-store', signal: input.signal })).graph;
  },

  async getWorldMemoryGraphEdges(input: { provenance?:import("../../shared/memoryProvenance").MemoryProvenanceFilter; objectIds: string[]; /** Only links whose other end is one of these records. */ within?: { side: 'from' | 'to'; ids: string[] }; sourceIds?: string[]; graphRevision: number; after?: { updatedAt: string; id: string }; signal?: AbortSignal }) {
    const { signal, ...payload } = input;
    return getJsonWithRetry<{ edges: WorldMemoryEdge[]; next?: { updatedAt: string; id: string }; graphRevision: number }>('/api/world-memory/graph-edges', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), cache: 'no-store', signal,
    });
  },

  async listWorldMemoryObjects(input: { collection?: import('../../shared/memoryRecordPresentation').MemoryLibraryCollection; provenance?:import("../../shared/memoryProvenance").MemoryProvenanceFilter; query?: string; wordStarts?: boolean; kinds?: WorldMemoryObjectKind[]; projectId?: string; datasetId?: string; includeDeleted?: boolean; includeRelations?: boolean; relationLimit?: number; limit?: number; offset?: number; includeTotal?: boolean; includeExactLabelMatches?: boolean; policyProfile?: WorldMemoryReadPolicyProfile; signal?: AbortSignal } = {}) {
    const params = new URLSearchParams();
    if(input.provenance)params.set('provenance',JSON.stringify(input.provenance));
    if (input.query) params.set('query', input.query);
    if (input.kinds?.length) params.set('kinds', input.kinds.join(','));
    if(input.collection)params.set('collection',input.collection);
    if(input.wordStarts)params.set('wordStarts','1');
    if (input.projectId) params.set('projectId', input.projectId);
    if (input.datasetId) params.set('datasetId', input.datasetId);
    if (input.includeDeleted) params.set('includeDeleted', '1');
    if (input.includeRelations) params.set('includeRelations', '1');
    if (input.includeExactLabelMatches) params.set('exactLabelMatches', '1');
    if (input.relationLimit !== undefined) params.set('relationLimit', String(input.relationLimit));
    if (input.limit) params.set('limit', String(input.limit));
    if (input.offset) params.set('offset', String(input.offset));
    if (input.includeTotal === false) params.set('includeTotal', '0');
    else if (input.includeTotal) params.set('includeTotal', '1');
    if (input.policyProfile) params.set('policyProfile', input.policyProfile);
    const query = params.size ? `?${params.toString()}` : '';
    return getJsonWithRetry<WorldMemoryCatalogResult>(`/api/world-memory/objects${query}`, { cache: 'no-store', signal: input.signal });
  },

  async upsertWorldMemoryObject(input: Partial<WorldMemoryObject> & Pick<WorldMemoryObject, 'kind' | 'displayLabel'>) {
    const isExisting = Boolean(input.id);
    const url = isExisting ? `/api/world-memory/objects/${encodeURIComponent(input.id!)}` : '/api/world-memory/objects';
    return (await json<{ object: WorldMemoryObject }>(await fetch(url, {
      method: isExisting ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }))).object;
  },

  async listWorldMemoryObjectsByIds(objectIds: string[], signal?: AbortSignal) {
    const ids = [...new Set(objectIds.map((value) => String(value || '').trim()).filter(Boolean))];
    if (!ids.length) return { objects: [] as WorldMemoryObject[], graphRevision: 0 };
    return getJsonWithRetry<{ objects: WorldMemoryObject[]; graphRevision: number }>(
      `/api/world-memory/objects/by-ids?ids=${encodeURIComponent(ids.join(','))}`,
      { cache: 'no-store', signal },
    );
  },

  async listWorldMemoryRelations(input: { provenance?:import("../../shared/memoryProvenance").MemoryProvenanceFilter; query?: string; limit?: number; offset?: number; includeTotal?: boolean; policyProfile?: WorldMemoryReadPolicyProfile; signal?: AbortSignal } = {}) {
    const params = new URLSearchParams();
    if(input.provenance)params.set('provenance',JSON.stringify(input.provenance));
    if (input.query) params.set('query', input.query);
    if (input.limit) params.set('limit', String(input.limit));
    if (input.offset) params.set('offset', String(input.offset));
    if (input.includeTotal === false) params.set('includeTotal', '0');
    else if (input.includeTotal) params.set('includeTotal', '1');
    if (input.policyProfile) params.set('policyProfile', input.policyProfile);
    const query = params.size ? `?${params.toString()}` : '';
    return getJsonWithRetry<{ relations: WorldMemoryRelation[]; total: number; hasMore: boolean; graphRevision: number; policyProfile: WorldMemoryReadPolicyProfile; policyFingerprint: string }>(`/api/world-memory/relations${query}`, { cache: 'no-store', signal: input.signal });
  },

  async deleteWorldMemoryObject(objectId: string, input: { reason?: string; hard?: boolean } = {}) {
    const query = input.hard ? '?hard=1' : '';
    return json<{ ok: true }>(await fetch(`/api/world-memory/objects/${encodeURIComponent(objectId)}${query}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }));
  },

  async upsertWorldMemoryRelation(input: Partial<WorldMemoryRelation> & Pick<WorldMemoryRelation, 'sourceObjectId' | 'targetObjectId' | 'relationType'>) {
    return (await post<{ relation: WorldMemoryRelation }>('/api/world-memory/relations', input)).relation;
  },

  async deleteWorldMemoryRelation(relationId: string, reason = 'operator_archived') {
    return json<{ ok: true }>(await fetch(`/api/world-memory/relations/${encodeURIComponent(relationId)}`, {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }),
    }));
  },

  async mergeWorldMemoryObjects(primaryObjectId: string, secondaryObjectId: string, reason = 'duplicate_resolution') {
    return post<{ object: WorldMemoryObject; report: { mergeId?:string; correctionAvailable?:boolean; primaryObjectId: string; secondaryObjectId: string; rewiredRelations: number; removedSelfRelations: number } }>(
      `/api/world-memory/objects/${encodeURIComponent(primaryObjectId)}/merge`,
      { secondaryObjectId, reason, actor: 'operator' },
    );
  },
  async approveWorldMemoryEntityAlias(objectId:string,alias:string){
    return post<{object:WorldMemoryObject}>(`/api/world-memory/objects/${encodeURIComponent(objectId)}/identity-alias`,{alias});
  },
  async replaceWorldMemoryEntityAliases(objectId:string,aliases:string[]){
    return json<{object:WorldMemoryObject}>(await fetch(`/api/world-memory/objects/${encodeURIComponent(objectId)}/identity-aliases`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({aliases})}));
  },
  async keepWorldMemoryEntitiesSeparate(leftId:string,rightId:string,reason:string){
    return post<{ok:true}>('/api/world-memory/identity/keep-separate',{leftId,rightId,reason});
  },
  async reverseWorldMemoryMerge(mergeId:string,reason:string){
    return post<{reversed:boolean}>(`/api/world-memory/merges/${encodeURIComponent(mergeId)}/reverse`,{reason});
  },

  async migrateLegacyEntityStore(input: { entities: unknown[]; connections: unknown[]; fingerprint: string }) {
    return (await post<{ report: LegacyEntityMigrationReport }>('/api/world-memory/migrations/legacy-entity-store-v1', input)).report;
  },

  async listWorldMemoryAnalyses(input: { workspaceId: string; scope: string; view: string; limit?: number }, signal?:AbortSignal) {
    const params = new URLSearchParams({ workspaceId: input.workspaceId, scope: input.scope, view: input.view });
    if (input.limit) params.set('limit', String(input.limit));
    return json<{ analyses: WorldMemoryAnalysisArtifact[]; graphRevision: number }>(await fetch(`/api/world-memory/analyses?${params.toString()}`, { cache: 'no-store', signal }));
  },

  async saveWorldMemoryAnalysis(input: Partial<WorldMemoryAnalysisArtifact> & Pick<WorldMemoryAnalysisArtifact, 'workspaceId' | 'scope' | 'view' | 'graphFingerprint' | 'status'>) {
    return (await post<{ analysis: WorldMemoryAnalysisArtifact }>('/api/world-memory/analyses', input)).analysis;
  },

  async exportWorldMemoryBundle(input: { includeText?: boolean; projectId?: string; sourceApp?: string } = {}) {
    const params = new URLSearchParams();
    if (input.includeText) params.set('includeText', '1');
    if (input.projectId) params.set('projectId', input.projectId);
    if (input.sourceApp) params.set('sourceApp', input.sourceApp);
    const query = params.size ? `?${params.toString()}` : '';
    return json<WorldMemoryBundle>(await fetch(`/api/world-memory/export${query}`, { cache: 'no-store' }));
  },

  async importWorldMemoryBundle(bundle: WorldMemoryBundle, input: { replace?: boolean; defaultDatasetId?: string } = {}) {
    return post<{ imported: { datasets: number; sources: number } }>('/api/world-memory/import', {
      bundle,
      replace: input.replace === true,
      defaultDatasetId: input.defaultDatasetId,
    });
  },

  async listLearningPatches() {
    return (await json<{ patches: LearningPatch[] }>(await fetch('/api/intel/learning/patches', { cache: 'no-store' }))).patches;
  },

  async deployLearningPatch(patchId: string, status: 'shadow' | 'limited_rollout' | 'active', rolloutPercent = 0) {
    return post(`/api/intel/learning/patches/${encodeURIComponent(patchId)}/deploy`, { status, rolloutPercent });
  },

  async rollbackLearningPatch(patchId: string, reason: string) {
    return post(`/api/intel/learning/patches/${encodeURIComponent(patchId)}/rollback`, { reason });
  },

  async saveReasoning(runId: string, reasoning: Partial<InvestigationIR>) {
    return (await post<{ reasoning: InvestigationIR }>(`/api/intel/runs/${encodeURIComponent(runId)}/reasoning`, reasoning)).reasoning;
  },

  async saveValidation(runId: string, validation: Partial<ClaimValidationReport>) {
    return (await post<{ validation: ClaimValidationReport }>(`/api/intel/runs/${encodeURIComponent(runId)}/validation`, validation)).validation;
  },

  async reserveBudget(runId: string, idempotencyKey: string, amount: IntelBudgetAmount, taskId?: string | null) {
    return (await post<{ reservation: BudgetReservation }>('/api/intel/runtime/budget/reserve', { runId, taskId, idempotencyKey, amount })).reservation;
  },

  async settleBudget(reservationId: string, actual?: IntelBudgetAmount) {
    return (await post<{ reservation: BudgetReservation }>(`/api/intel/runtime/budget/${encodeURIComponent(reservationId)}/settle`, { actual })).reservation;
  },

  async releaseBudget(reservationId: string, reason = 'released') {
    return (await post<{ reservation: BudgetReservation }>(`/api/intel/runtime/budget/${encodeURIComponent(reservationId)}/release`, { reason })).reservation;
  },

  async listSourceAtlas() {
    return (await json<{ profiles: SourceAuthorityProfile[] }>(await fetch('/api/intel/source-atlas', { cache: 'no-store' }))).profiles;
  },

  async saveSourceAtlasProfile(profile: Partial<SourceAuthorityProfile>) {
    return (await post<{ profile: SourceAuthorityProfile }>('/api/intel/source-atlas', profile)).profile;
  },

  async listBenchmarks() {
    return json<{ records: ModelBenchmarkRecord[]; extendedThreshold: number }>(await fetch('/api/intel/models/benchmarks', { cache: 'no-store' }));
  },

  async importBenchmarks(content: string) {
    return (await post<{ records: ModelBenchmarkRecord[] }>('/api/intel/models/benchmarks/import', { content })).records;
  },

  async listBrowserProfiles() {
    return (await json<{ profiles: BrowserAccountProfile[] }>(await fetch('/api/intel/browser/profiles', { cache: 'no-store' }))).profiles;
  },

  async listBrowserAdapterHealth() {
    return (await json<{ health: BrowserAdapterHealth[] }>(await fetch('/api/intel/browser/adapters/health', { cache: 'no-store' }))).health;
  },

  async listLiveBrowserSessions() {
    return (await json<{ sessions: BrowserLiveSession[] }>(await fetch('/api/intel/browser/live', { cache: 'no-store' }))).sessions;
  },

  async saveBrowserProfile(input: Pick<BrowserAccountProfile, 'provider' | 'label'> & Partial<BrowserAccountProfile>) {
    return (await post<{ profile: BrowserAccountProfile }>('/api/intel/browser/profiles', input)).profile;
  },

  async beginBrowserSetup(profileId: string) {
    return post<{ profile: BrowserAccountProfile; active: boolean; url: string }>(`/api/intel/browser/profiles/${encodeURIComponent(profileId)}/setup`);
  },

  async finishBrowserSetup(profileId: string) {
    return (await post<{ profile: BrowserAccountProfile }>(`/api/intel/browser/profiles/${encodeURIComponent(profileId)}/setup/finish`)).profile;
  },

  async testBrowserProfile(profileId: string) {
    return post<{ profile: BrowserAccountProfile; ready: boolean; url: string }>(`/api/intel/browser/profiles/${encodeURIComponent(profileId)}/test`);
  },

  async disconnectBrowserProfile(profileId: string) {
    return (await post<{ profile: BrowserAccountProfile }>(`/api/intel/browser/profiles/${encodeURIComponent(profileId)}/disconnect`)).profile;
  },

  async openBrowserProfile(profileId: string, newTab = false) {
    return (await post<{ session: BrowserLiveSession }>(`/api/intel/browser/profiles/${encodeURIComponent(profileId)}/open`, { newTab })).session;
  },

  async openNativeBrowserProfile(profileId: string, newTab = false) {
    return (await post<{ session: BrowserLiveSession }>(`/api/intel/browser/profiles/${encodeURIComponent(profileId)}/native`, { newTab })).session;
  },

  async takeOverBrowserProfile(profileId: string) {
    return (await post<{ session: BrowserLiveSession }>(`/api/intel/browser/profiles/${encodeURIComponent(profileId)}/takeover`)).session;
  },

  async runBrowserPrimitive(profileId: string, input: {
    action: 'navigate' | 'click' | 'scroll' | 'extract';
    url?: string;
    selector?: string;
    direction?: 'up' | 'down';
    pixels?: number;
  }) {
    return (await post<{ result: {
      session: BrowserLiveSession;
      action: string;
      url: string;
      title: string;
      text: string;
      links: Array<{ title: string; url: string }>;
    } }>(`/api/intel/browser/profiles/${encodeURIComponent(profileId)}/primitive`, input)).result;
  },

  async releaseBrowserProfile(profileId: string) {
    return (await post<{ profile: BrowserAccountProfile }>(`/api/intel/browser/profiles/${encodeURIComponent(profileId)}/release`)).profile;
  },

  browserScreenshotUrl(profileId: string, cacheKey = Date.now()) {
    return `/api/intel/browser/profiles/${encodeURIComponent(profileId)}/screenshot.png?t=${cacheKey}`;
  },

  subscribe(runId: string, onEvent: (event: IntelRunEvent) => void) {
    const source = new EventSource(`/api/intel/runs/${encodeURIComponent(runId)}/events`);
    const parseEvent = (event: MessageEvent, label: string) => {
      try {
        onEvent(JSON.parse(event.data));
      } catch (error) {
        console.warn(`Intel runtime SSE parse failed (${label}):`, error instanceof Error ? error.message : error);
      }
    };
    source.onmessage = (event) => parseEvent(event, 'message');
    ['run.created', 'run.running', 'run.pausing', 'run.paused', 'run.recovering', 'run.succeeded', 'run.failed', 'run.cancelled', 'plan.awaiting_approval', 'plan.accepted', 'plan.rejected', 'task.queued', 'task.running', 'task.paused', 'task.completed', 'task.failed', 'artifact.created', 'checkpoint.created', 'budget.reserved', 'budget.settled', 'budget.released', 'reasoning_ir.saved', 'claim_linter.passed', 'claim_linter.blocked', 'v4.supervisor.saved', 'v4.comparison.saved', 'benchmark.result.saved'].forEach((type) => {
      source.addEventListener(type, (event) => {
        parseEvent(event as MessageEvent, type);
      });
    });
    return () => source.close();
  },
};
