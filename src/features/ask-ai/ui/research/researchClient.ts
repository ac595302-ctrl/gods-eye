import {rememberDeskAccess} from './deskCitationFrame';
import type { ResearchProgram } from '../../../../shared/researchProgram';
import type { ResearchWire } from './researchWire';
import type {
  ResearchCitation,
  ResearchAttachment,
  ResearchExtensionCatalog,
  ResearchExtension,
  ResearchPluginCatalog,
  ResearchEngineId,
  ResearchEvent,
  ResearchLogin,
  ResearchProvider,
  ResearchRunRequest,
  ResearchTrace,
} from '../../../../shared/externalResearch';
import { mergeResearchMessage, researchMessage, researchTurnFull, RESEARCH_MESSAGE_CHARS, type ResearchMessage } from '../../../../shared/researchMessages';
import type { ResearchDiscoveryStatus } from '../../../../shared/researchDiscovery';
import { createCatalogCache, type CatalogStorage } from './researchDiscoveryCache';
import { ResearchReadError, retryAfterMs, retryResearchRead, waitForConsumer, isTransientReadError } from './researchReadRecovery';
import { RESEARCH_STREAM_IDLE_MS, ResearchStreamInterruptedError, readResearchStreamChunk } from './researchStreamIdle';

export interface ResearchScopeStatus {
  gmail: { granted: boolean; labelIds: string[] };
  x: { granted: boolean };
}

export interface ResearchEnginesResponse {
  engines: ResearchDiscoveryStatus[];
  engineIds?: ResearchEngineId[];
  scope: ResearchScopeStatus;
  /** False for persisted display snapshots and failed refreshes; never grant authority. */
  scopeFresh?: boolean;
}

export interface ResearchLoginInput {
  provider?: string;
  method?: number;
  code?: string;
  loginId?: string;
}

export interface ResearchClient {
  peekEngines?(): ResearchEnginesResponse | null;
  subscribeEngines?(listener: (snapshot: ResearchEnginesResponse, engine: ResearchEngineId) => void): () => void;
  getEngines(signal?: AbortSignal, refresh?: boolean, engine?: ResearchEngineId): Promise<ResearchEnginesResponse>;
  recoverEngines?(signal?: AbortSignal, engine?: ResearchEngineId): Promise<ResearchEnginesResponse>;
  invalidateEngines?(engine?: ResearchEngineId): void;
  needsEngineRecovery?(engine: ResearchEngineId): boolean;
  login(engine: ResearchEngineId, input?: ResearchLoginInput, signal?: AbortSignal): Promise<ResearchLogin>;
  cancelLogin(engine: ResearchEngineId, signal?: AbortSignal): Promise<void>;
  setEnabled?(engine: ResearchEngineId, enabled: boolean, signal?: AbortSignal): Promise<void>;
  uploadAttachment?(file: File, signal?: AbortSignal): Promise<ResearchAttachment>;
  removeAttachment?(id: string): Promise<void>;
  getExtensions?(engine: ResearchEngineId, signal?: AbortSignal): Promise<ResearchExtensionCatalog>;
  getPlugins?(signal?: AbortSignal): Promise<ResearchPluginCatalog>;
  addPlugin?(input: { name: string; url: string; bearerEnv?: string; engines: ResearchEngineId[] }): Promise<ResearchPluginCatalog>;
  connectPlugin?(id: string, signal?: AbortSignal): Promise<ResearchPluginCatalog>;
  disconnectPlugin?(id: string, remove?: boolean): Promise<ResearchPluginCatalog>;
  decidePlugin?(id: string, allow: boolean): Promise<void>;
  answerQuestion?(id: string, answers: Record<string, { answers: string[] }>): Promise<void>;
  run(request: ResearchRunRequest, signal: AbortSignal, onEvent: (event: ResearchEvent) => void): Promise<void>;
  runFeed?(request: { timeZone?:string; asOf?:string; purpose?: 'report'; contextKey?:string; sceneMode?: 'reconstruct'; columnWidth?: number; surface?: 'feed' | 'map' | 'neural' | 'intel'; deskContext?:import('../../../../shared/researchMarket').ResearchDeskContext; attachedContext?: { label: string; text: string }; intelWorkflow?: import('../../../../shared/intelWorkflow').IntelWorkflow; flowChoice?: import('../../../../shared/intelFlow').FlowChoice; neuralScope?: import('../../../../shared/neuralResearch').NeuralResearchScope; mapContextId?: string; mediaMode?: 'standard' | 'rich'; allowGeneratedImages?:boolean; requestKey: string; engine: ResearchEngineId; model: string; effort?: string; question: string; selectedIds: string[]; memorySelection?: import('../../../../shared/canonicalParentPins').CanonicalSelection; attachmentIds?: string[]; retainAttachmentAnalysis?: boolean; retainPrivateTurn?: boolean; conversationId?: string; workspaceId?: string; mode?: 'default' | 'plan'; pluginToolIds?: string[]; allowUiControl?: boolean; history?: Array<{ role: 'user' | 'assistant'; text: string }> }, signal: AbortSignal, onEvent: (event: ResearchEvent) => void): Promise<void>;
}

// Native catalogs can contain hundreds of models; do not silently cut off the picker at 100.
const MAX_JSON_BYTES = 4 * 1024 * 1024;
const MAX_ERROR_BYTES = 8 * 1024;
/** What the stream may carry beside the text of the answer, which has no limit of its own (researchMessages.ts). */
const MAX_STREAM_BYTES = 4 * 1024 * 1024;
const MAX_STREAM_EVENTS = 512;
/** A run may take an hour (a plan with experts), and its clock and phase arrive every few seconds. Both limits therefore grow
 * with the time the run really took: they stop a storm, never a long run. */
const STREAM_EVENTS_PER_SECOND = 1;
const STREAM_BYTES_PER_SECOND = 8 * 1024;
const MAX_TRACE_CHARS = 2_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function shortString(value: unknown, max = 2_000): string | undefined {
  return typeof value === 'string' ? value.slice(0, max) : undefined;
}

function stringList(value: unknown, maxItems = 100, maxLength = 256): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === 'string' && item.length > 0)
    .slice(0, maxItems).map((item) => item.slice(0, maxLength)))];
}

async function readBoundedText(response: Response, limit: number, signal?: AbortSignal): Promise<string> {
  if (!response.body) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > limit) throw new Error('The research response exceeded its size limit.');
    return text;
  }

  const reader = response.body.getReader();
  const abort = () => { void reader.cancel().catch(() => undefined); };
  signal?.addEventListener('abort', abort, { once: true });
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  try {
    while (true) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        throw new Error('The research response exceeded its size limit.');
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    signal?.removeEventListener('abort', abort);
    reader.releaseLock();
  }
}

async function responseError(response: Response, fallback: string, signal?: AbortSignal): Promise<Error> {
  let message = '';
  let code: string | undefined;
  let requestId = shortString(response.headers.get('x-request-id'), 100);
  try {
    const text = await readBoundedText(response, MAX_ERROR_BYTES, signal);
    const body: unknown = JSON.parse(text);
    if (isRecord(body)) {
      message = shortString(body.error, 1_000) || shortString(body.message, 1_000) || '';
      code = shortString(body.code, 80); requestId ||= shortString(body.requestId, 100);
      requestId ||= message.match(/Reference: ([a-f0-9-]{36})$/)?.[1];
    }
  } catch {
    // Keep a bounded, non-HTML fallback when a proxy or server returns a non-JSON error page.
  }
  return new ResearchReadError(message || `${fallback} (HTTP ${response.status}).`, response.status,
    retryAfterMs(response.headers.get('retry-after')), code, requestId);
}

async function jsonResponse(response: Response, fallback: string, signal?: AbortSignal): Promise<unknown> {
  if (!response.ok) throw await responseError(response, fallback, signal);
  const text = await readBoundedText(response, MAX_JSON_BYTES, signal);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(`${fallback}: the server returned invalid JSON.`);
  }
}

function parseEngine(value: unknown): ResearchDiscoveryStatus | null {
  if (!isRecord(value) || (value.id !== 'codex' && value.id !== 'opencode')) return null;
  const models = Array.isArray(value.models) ? value.models.slice(0, 1000).flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !entry.id || typeof entry.name !== 'string') return [];
    const efforts = stringList(entry.efforts, 32, 80);
    const defaultEffort = typeof entry.defaultEffort === 'string' && efforts.includes(entry.defaultEffort)
      ? entry.defaultEffort
      : undefined;
    return [{
      id: entry.id.slice(0, 300),
      name: entry.name.slice(0, 300),
      provider: shortString(entry.provider, 200),
      efforts,
      defaultEffort,
      ...(entry.free === true ? { free: true } : {}),
      ...(shortString(entry.note, 80) ? { note: shortString(entry.note, 80) } : {}),
    }];
  }) : [];
  const providers = Array.isArray(value.providers) ? value.providers.slice(0, 100).flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.name !== 'string') return [];
    const loginMethods = Array.isArray(entry.loginMethods) ? entry.loginMethods.slice(0, 32).flatMap((method) => {
      if (!isRecord(method) || !Number.isInteger(method.index) || typeof method.label !== 'string' || typeof method.type !== 'string') return [];
      return [{ index: Number(method.index), label: method.label.slice(0, 200), type: method.type.slice(0, 80) }];
    }) : [];
    return [{ id: entry.id.slice(0, 200), name: entry.name.slice(0, 200), connected: entry.connected === true, loginMethods }];
  }) : undefined;

  return {
    id: value.id,
    installed: value.installed === true,
    authenticated: value.authenticated === true,
    disabled: value.disabled === true,
    accountLabel: shortString(value.accountLabel, 300),
    models,
    error: shortString(value.error, 1_000),
    ...(isRecord(value.capabilities)?{capabilities:{nativeWebSearch:value.capabilities.nativeWebSearch===true,nativeImageGeneration:value.capabilities.nativeImageGeneration===true,browser:false,computerUse:false,note:shortString(value.capabilities.note,1000)||''}}:{}),
    providers,
    catalogIdentity: typeof value.catalogIdentity === 'string' && /^[a-f0-9]{64}$/.test(value.catalogIdentity) ? value.catalogIdentity : undefined,
    health: value.health === 'unavailable' || value.health === 'stale' ? value.health : 'healthy',
    displayOnly: value.displayOnly === true,
    validatedAt: Date.now(),
    requestId: shortString(value.requestId, 100), errorCode: shortString(value.errorCode, 80),
  };
}

function parseEnginesResponse(value: unknown): ResearchEnginesResponse {
  if (!isRecord(value) || !Array.isArray(value.engines) || !isRecord(value.scope)) {
    throw new Error('Research engine status was not in the expected format.');
  }
  const scope = value.scope;
  const gmail = isRecord(scope.gmail) ? scope.gmail : {};
  const x = isRecord(scope.x) ? scope.x : {};
  return {
    engines: value.engines.map(parseEngine).filter((engine): engine is ResearchDiscoveryStatus => engine !== null),
    engineIds: Array.isArray(value.engineIds) ? [...new Set(value.engineIds.filter((id): id is ResearchEngineId => id === 'codex' || id === 'opencode'))] : undefined,
    scope: {
      gmail: { granted: gmail.granted === true, labelIds: stringList(gmail.labelIds, 250, 256) },
      x: { granted: x.granted === true },
    },
    scopeFresh: true,
  };
}

function parseLogin(value: unknown): ResearchLogin {
  if (!isRecord(value) || (value.status !== 'pending' && value.status !== 'completed' && value.status !== 'unsupported')) {
    throw new Error('The login response was not in the expected format.');
  }
  return {
    status: value.status,
    loginId: shortString(value.loginId, 500),
    url: shortString(value.url, 4_000),
    code: shortString(value.code, 500),
    message: shortString(value.message, 1_000),
  };
}

function parseTrace(value: unknown): ResearchTrace | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.tool !== 'string' || typeof value.summary !== 'string') return null;
  if (value.state !== 'running' && value.state !== 'completed' && value.state !== 'failed' && value.state !== 'cancelled') return null;
  return {
    id: value.id.slice(0, 300),
    tool: value.tool.slice(0, 200),
    summary: value.summary.slice(0, MAX_TRACE_CHARS),
    state: value.state,
    ...(typeof value.memoryObjectId === 'string' && value.memoryObjectId.length <= 180 && /^[^,\s]+$/.test(value.memoryObjectId) ? { memoryObjectId: value.memoryObjectId } : {}),
    itemCount: Number.isFinite(value.itemCount) ? Math.max(0, Math.min(100_000, Number(value.itemCount))) : undefined,
    error: shortString(value.error, MAX_TRACE_CHARS),
    ...(isRecord(value.program) && typeof value.program.code === 'string' && typeof value.program.output === 'string' ? { program: { code: value.program.code, output: value.program.output, ms: Number(value.program.ms) || 0 } } : {}),
  };
}

function parseCitation(value: unknown): ResearchCitation | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.remoteId !== 'string' || typeof value.title !== 'string') return null;
  if (value.provider !== 'gmail' && value.provider !== 'x' && value.provider !== 'news' && value.provider !== 'map' && value.provider !== 'memory') return null;
  const ref=isRecord(value.newsReference)?value.newsReference:null;
  const validRef=value.provider==='news'&&ref&&typeof ref.articleId==='string'&&typeof ref.revisionId==='string'&&
    /^[A-Za-z0-9._:-]{1,180}$/.test(ref.articleId)&&/^[A-Za-z0-9._:-]{1,180}$/.test(ref.revisionId)?
    {articleId:ref.articleId,revisionId:ref.revisionId}:undefined;
  return {
    id: value.id.slice(0, 300),
    provider: value.provider as ResearchCitation['provider'],...(validRef?{newsReference:validRef}:{}),
    ...(value.provider === 'gmail' && typeof value.mailboxKey === 'string' && /^[0-9a-f]{64}$/.test(value.mailboxKey) ? { mailboxKey: value.mailboxKey } : {}),
    remoteId: value.remoteId.slice(0, 500),
    title: value.title.slice(0, 1_000),
    url: shortString(value.url, 4_000),
    image: shortString(value.image, 4_000),
    author: shortString(value.author, 300),
    date: shortString(value.date, 100),
  };
}

function parseEvent(value: unknown, wire: ResearchWire): ResearchEvent | null {
  if (!isRecord(value)) throw new Error('The research stream contained an invalid event.');
  if(value.type==='progress')return{type:'progress',progress:wire.progress.parse(value.progress)};
  if (value.type === 'heartbeat') return typeof value.at === 'number' && Number.isFinite(value.at) ? { type: 'heartbeat', at: value.at } : null;
  if (value.type === 'started' && typeof value.runId === 'string') return { type: 'started', runId: value.runId.slice(0, 300) };
  if (value.type === 'flow') return { type: 'flow', run: wire.flow.parse(value.run) };
  if (value.type === 'view') return { type: 'view', view: wire.view.parse(value.view) };
  if(value.type==='goal')return{type:'goal',goal:value.goal===null?null:wire.goal.parse(value.goal)};
  if (value.type === 'approval' && isRecord(value.approval)) {
    const item = value.approval;
    if (typeof item.id !== 'string' || !/^[0-9a-f-]{36}$/.test(item.id) || typeof item.serverId !== 'string' || typeof item.server !== 'string' || typeof item.tool !== 'string' || !isRecord(item.arguments) || JSON.stringify(item.arguments).length > 16_000) throw new Error('Invalid plugin approval request.');
    return { type: 'approval', approval: { id: item.id, serverId: item.serverId, server: item.server.slice(0, 100), tool: item.tool.slice(0, 160), arguments: item.arguments } };
  }
  if (value.type === 'question' && isRecord(value.question) && typeof value.question.id === 'string' && /^[0-9a-f-]{36}$/.test(value.question.id)) return { type: 'question', question: { id: value.question.id, questions: wire.questions.parse(value.question.questions) } };
  if (value.type === 'program' && isRecord(value.program) && typeof value.program.id === 'string' && /^[0-9a-f-]{36}$/.test(value.program.id)) return { type: 'program', program: { id: value.program.id, purpose: String(value.program.purpose || '').slice(0, 160) } };
  if (value.type === 'trace') {
    const trace = parseTrace(value.trace);
    return trace ? { type: 'trace', trace } : null;
  }
  if (value.type === 'citation') {
    const citation = parseCitation(value.citation);
    if(citation)rememberDeskAccess(citation,value.deskAccess);
    return citation ? { type: 'citation', citation } : null;
  }
  if (value.type === 'delta' && typeof value.text === 'string') return { type: 'delta', text: value.text };
  if (value.type === 'message') { const message = researchMessage(value.message); if (!message) throw new Error('Invalid research message.'); return { type: 'message', message }; }
  if (value.type === 'message_delta') {
    if (typeof value.id !== 'string' || !value.id || value.id.length > 160 || !['assistant', 'reasoning', 'plan'].includes(String(value.kind)) || typeof value.text !== 'string' || value.text.length > RESEARCH_MESSAGE_CHARS) throw new Error('Invalid research message delta.');
    return { type: 'message_delta', id: value.id, kind: value.kind as 'assistant' | 'reasoning' | 'plan', text: value.text };
  }
  if (value.type === 'agent' && isRecord(value.agent)) {
    const agent = value.agent;
    if (typeof agent.id !== 'string' || typeof agent.name !== 'string' || typeof agent.task !== 'string' || !['queued', 'running', 'completed', 'failed', 'cancelled'].includes(String(agent.state))) return null;
    return { type: 'agent', agent: { id: agent.id.slice(0, 100), name: agent.name.slice(0, 60), task: agent.task.slice(0, 500), state: agent.state as 'queued' | 'running' | 'completed' | 'failed' | 'cancelled', summary: shortString(agent.summary, 1600), ...(shortString(agent.startedAt, 40) ? { startedAt: shortString(agent.startedAt, 40) } : {}), ...(shortString(agent.endedAt, 40) ? { endedAt: shortString(agent.endedAt, 40) } : {}) } };
  }
  if (value.type === 'ui' && typeof value.id === 'string') {
    const change = wire.uiAction.safeParse(value.change);
    return change.success ? { type: 'ui', id: value.id.slice(0, 100), change: change.data } : null;
  }
  if (value.type === 'completed' && typeof value.runId === 'string'
    && typeof value.answer === 'string'
    && (value.state === 'completed' || value.state === 'cancelled' || value.state === 'failed')) {
    return {
      type: 'completed',
      runId: value.runId.slice(0, 300),
      answer: value.answer,
      state: value.state,
      error: shortString(value.error, 2_000),
    };
  }
  return null;
}

function createResearchClient(fetchImpl: typeof fetch = fetch, options: { storage?: CatalogStorage | null; discoveryTimeoutMs?: number; streamIdleTimeoutMs?: number; /** Tests only: what stops a program that writes without end. */ maxAnswerChars?: number } = {}): ResearchClient {
  const maxAnswerChars = options.maxAnswerChars ?? RESEARCH_MESSAGE_CHARS, maxLineChars = 2 * maxAnswerChars + 65_536;
  const streamIdleMs = options.streamIdleTimeoutMs ?? RESEARCH_STREAM_IDLE_MS;
  if (!Number.isFinite(streamIdleMs) || streamIdleMs <= 0 || streamIdleMs > RESEARCH_STREAM_IDLE_MS) throw new RangeError('Research stream idle deadline must be positive and at most 90 seconds.');
  let storage = options.storage;
  if (storage === undefined) { try { storage = typeof window === 'undefined' ? null : window.localStorage; } catch { storage = null; } }
  const catalogCache = createCatalogCache(storage);
  const persisted = (['codex', 'opencode'] as const).flatMap(id => { const status = catalogCache.read(id); return status ? [status] : []; });
  let lastEngines: ResearchEnginesResponse | null = persisted.length ? { engines: persisted, engineIds: ['codex', 'opencode'],
    scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } }, scopeFresh: false } : null;
  const failedEngines = new Set<ResearchEngineId>(persisted.map(item => item.id));
  const recoveryBlocked = new Set<ResearchEngineId>();
  const revisions = new Map<ResearchEngineId, number>();
  const engineRequests = new Map<ResearchEngineId, { promise: Promise<void>; forced: boolean; controller: AbortController }>();
  const engineListeners = new Set<(snapshot: ResearchEnginesResponse, engine: ResearchEngineId) => void>();
  const jsonFetch = async (url: string, init: RequestInit, fallback: string) => jsonResponse(await fetchImpl(url, init), fallback, init.signal || undefined);
  const publish = (engine: ResearchEngineId) => {
    if (lastEngines) for (const listener of engineListeners) { try { listener(lastEngines, engine); } catch { /* one pane cannot poison discovery */ } }
  };
  const invalidate = (engine?: ResearchEngineId) => {
    for (const id of engine ? [engine] : ['codex', 'opencode'] as const) {
      revisions.set(id, (revisions.get(id) || 0) + 1);
      catalogCache.clear(id); engineRequests.get(id)?.controller.abort(); engineRequests.delete(id);
      failedEngines.add(id); recoveryBlocked.delete(id);
      if (lastEngines) lastEngines = { ...lastEngines, engines: lastEngines.engines.filter(item => item.id !== id), scopeFresh: false };
      publish(id);
    }
  };
  const getEngines = async (signal?: AbortSignal, refresh = false, engine: ResearchEngineId = 'codex',
    deadline = Date.now() + (options.discoveryTimeoutMs ?? 20_000)): Promise<ResearchEnginesResponse> => {
    signal?.throwIfAborted();
    const timedOut = () => new ResearchReadError(`${engine === 'codex' ? 'Codex' : 'OpenCode'} model discovery timed out. Retry discovery; your native sign-in has not been changed.`, 504);
    let owned = engineRequests.get(engine);
    // Explicit refresh after ordinary recovery must not be silently swallowed.
    if (owned && refresh && !owned.forced) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw timedOut();
      const timeout = AbortSignal.timeout(remaining);
      try { await waitForConsumer(owned.promise.catch(() => undefined), signal ? AbortSignal.any([signal, timeout]) : timeout); }
      catch (error) { if (timeout.aborted && !signal?.aborted) throw timedOut(); throw error; }
      return getEngines(signal, true, engine, deadline);
    }
    if (!owned) {
      const controller = new AbortController();
      const budget = deadline - Date.now();
      if (budget <= 0) throw timedOut();
      const timer = setTimeout(() => controller.abort(new DOMException('Discovery timed out', 'TimeoutError')), budget);
      const revision = revisions.get(engine) || 0;
      let attempts = 0;
      let scopeRevalidated = false;
      owned = { controller, forced: refresh, promise: null! };
      const current = owned;
      current.promise = retryResearchRead(async () => {
        scopeRevalidated = false;
        const value = await jsonFetch(`/api/connectors/research/engines?engine=${engine}${refresh && attempts++ === 0 ? '&refresh=1' : ''}`, {
          method: 'GET', credentials: 'same-origin', signal: controller.signal, headers: { Accept: 'application/json' },
        }, 'Could not load research engines');
        controller.signal.throwIfAborted();
        const next = parseEnginesResponse(value);
        scopeRevalidated = true;
        const selected = next.engines.find(item => item.id === engine);
        if (selected && (selected.displayOnly || selected.health !== 'healthy')) {
          catalogCache.write(selected);
          const prior = lastEngines?.engines.find(item => item.id === engine);
          const retained = selected.catalogIdentity && selected.catalogIdentity === prior?.catalogIdentity && !selected.models.length
            ? { ...selected, models: prior.models } : selected;
          lastEngines = { ...next, engines: [...(lastEngines?.engines || []).filter(item => item.id !== engine), retained] };
          publish(engine);
          const codes: Record<string, number> = { discovery_auth: 401, discovery_denied: 403, discovery_invalid: 400, discovery_missing: 404 };
          throw new ResearchReadError(selected.error || 'Model discovery is temporarily unavailable.', codes[selected.errorCode || ''] || 503,
            undefined, selected.errorCode, selected.requestId);
        }
        return value;
      }, controller.signal, { budgetMs: budget }).then(value => {
        if ((revisions.get(engine) || 0) !== revision) throw new DOMException('Discovery invalidated', 'AbortError');
        const next = parseEnginesResponse(value);
        if (!next.engines.some(item => item.id === engine)) throw new Error('The selected engine returned no status. Retry discovery.');
        for (const item of next.engines) {
          catalogCache.write(item);
          if (item.health !== 'healthy' || item.displayOnly) failedEngines.add(item.id);
          else failedEngines.delete(item.id);
          recoveryBlocked.delete(item.id);
        }
        lastEngines = { ...next, engines: [...(lastEngines?.engines || []).filter(item => !next.engines.some(updated => updated.id === item.id)), ...next.engines] };
        publish(engine);
      }).catch(error => {
        if ((revisions.get(engine) || 0) !== revision) throw error;
        failedEngines.add(engine);
        if (!controller.signal.aborted && !isTransientReadError(error)) recoveryBlocked.add(engine);
        if (lastEngines) {
          lastEngines = { ...lastEngines, scopeFresh: scopeRevalidated, engines: lastEngines.engines.map(item => item.id === engine
            ? { ...item, health: 'unavailable', displayOnly: true } : item) };
          publish(engine);
        }
        if (controller.signal.aborted) throw timedOut();
        throw error;
      }).finally(() => { clearTimeout(timer); if (engineRequests.get(engine) === current) engineRequests.delete(engine); });
      engineRequests.set(engine, current);
    }
    await waitForConsumer(owned.promise, signal);
    return lastEngines!;
  };
  return {
    peekEngines: () => lastEngines,
    subscribeEngines(listener) { engineListeners.add(listener); return () => { engineListeners.delete(listener); }; },
    getEngines,
    recoverEngines: (signal, engine = 'codex') => getEngines(signal, false, engine),
    invalidateEngines: invalidate,
    needsEngineRecovery: engine => failedEngines.has(engine) && !recoveryBlocked.has(engine),
    async uploadAttachment(file, signal) {
      const send = (body: Blob, media?: string) => jsonFetch('/api/connectors/research/attachments', {
        method: 'POST', credentials: 'same-origin', signal, body,
        headers: { Accept: 'application/json', 'Content-Type': 'application/octet-stream', 'X-Research-Filename': encodeURIComponent(file.name), ...(media ? { 'X-Research-Media': media } : {}) },
      }, 'Could not attach file');
      const value = await send(file).catch(async error => {
        if (!(error instanceof ResearchReadError) || error.code !== 'speech-decode') throw error;
        // This computer has no tool that opens recordings: the page opens the file and sends its sound and pictures with it.
        const { openMedia } = await import('../../../../platform/speech/client/openMedia');
        const video = /^video\//.test(file.type) || /\.(mp4|m4v|mov|webm|mkv)$/i.test(file.name);
        const { sound, frames, seconds } = await openMedia(file, video, signal);
        return send(new Blob([file, ...(sound ? [sound] : []), ...frames]), JSON.stringify({ sound: sound?.byteLength || 0, frames: frames.map(frame => frame.size), seconds }));
      });
      if (!isRecord(value) || typeof value.id !== 'string' || !/^[0-9a-f-]{36}$/.test(value.id) || typeof value.name !== 'string' || typeof value.mime !== 'string' || typeof value.size !== 'number' || !['text', 'image', 'pdf', 'office', 'archive', 'audio', 'video'].includes(String(value.kind))) throw new Error('Invalid attachment response.');
      return { id: value.id, name: value.name.slice(0, 180), mime: value.mime, size: value.size, kind: value.kind as ResearchAttachment['kind'], truncated: value.truncated === true, note: shortString(value.note, 250) };
    },
    async getExtensions(engine, signal) {
      const value = await jsonFetch(`/api/connectors/research/engines/${engine}/extensions`, { method: 'GET', credentials: 'same-origin', signal }, 'Could not discover extensions');
      if (!isRecord(value) || value.engine !== engine || !Array.isArray(value.items)) throw new Error('Invalid extension catalog.');
      const items: ResearchExtension[] = value.items.slice(0, 400).flatMap(raw => {
        if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.name !== 'string' || !['app', 'plugin', 'mcp'].includes(String(raw.kind)) || !['connected', 'available', 'configured', 'cached'].includes(String(raw.state))) return [];
        return [{ id: raw.id.slice(0, 200), name: raw.name.slice(0, 160), description: shortString(raw.description, 500) || '', kind: raw.kind as ResearchExtension['kind'], state: raw.state as ResearchExtension['state'], callable: raw.callable === true }];
      });
      return { engine, items, note: shortString(value.note, 2000) || '' };
    },
    async getPlugins(signal) { return await jsonFetch('/api/connectors/research/plugins', { credentials: 'same-origin', signal }, 'Could not load plugins') as ResearchPluginCatalog; },
    async addPlugin(input) { return await jsonFetch('/api/connectors/research/plugins', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }, 'Could not add plugin') as ResearchPluginCatalog; },
    async connectPlugin(id, signal) { return await jsonFetch(`/api/connectors/research/plugins/${encodeURIComponent(id)}/connect`, { method: 'POST', credentials: 'same-origin', signal }, 'Could not connect plugin') as ResearchPluginCatalog; },
    async disconnectPlugin(id, remove = false) { return await jsonFetch(`/api/connectors/research/plugins/${encodeURIComponent(id)}${remove ? '' : '/disconnect'}`, { method: remove ? 'DELETE' : 'POST', credentials: 'same-origin' }, 'Could not disconnect plugin') as ResearchPluginCatalog; },
    async decidePlugin(id, allow) { await jsonFetch(`/api/connectors/research/plugin-approvals/${encodeURIComponent(id)}`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ allow }) }, 'Could not decide plugin call'); },
    async answerQuestion(id, answers) { await jsonFetch(`/api/connectors/research/questions/${encodeURIComponent(id)}`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(answers) }, 'Could not answer native question'); },
    async removeAttachment(id) {
      const response = await fetchImpl(`/api/connectors/research/attachments/${encodeURIComponent(id)}`, { method: 'DELETE', credentials: 'same-origin' });
      if (!response.ok) throw await responseError(response, 'Could not remove attachment');
    },

    async login(engine, input, signal) {
      invalidate(engine);
      const response = await jsonFetch(`/api/connectors/research/engines/${engine}/login`, {
        method: 'POST', credentials: 'same-origin', signal,
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(input || {}),
      }, 'Could not start sign-in');
      return parseLogin(response);
    },

    async cancelLogin(engine, signal) {
      const response = await fetchImpl(`/api/connectors/research/engines/${engine}/login/cancel`, {
        method: 'POST', credentials: 'same-origin', signal, headers: { Accept: 'application/json' },
      });
      if (!response.ok) throw await responseError(response, 'Could not cancel sign-in');
    },
    async setEnabled(engine, enabled, signal) {
      invalidate(engine);
      const value = await jsonFetch(`/api/connectors/research/engines/${engine}/connection`, {
        method: 'POST', credentials: 'same-origin', signal,
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
      }, 'Could not update engine access');
      if (!isRecord(value) || value.enabled !== enabled) throw new Error('Engine access was not confirmed by the server.');
    },

    async run(request, signal, onEvent) {
      return streamRun('/api/connectors/research/run', request, signal, onEvent);
    },
    async runFeed(request, signal, onEvent) {
      // This window runs the programs of its own answer; the panel only sees their steps.
      const programs = typeof document !== 'undefined';
      return streamRun('/api/connectors/research/feed/run', programs ? { ...request, programs } : request, signal, event => event.type === 'program' ? void runProgram(event.program.id, signal) : onEvent(event));
    },
  };

  async function runProgram(id: string, signal: AbortSignal) {
    const at = `/api/connectors/research/programs/${encodeURIComponent(id)}`, post = (path: string, body: unknown) => jsonFetch(path, { method: 'POST', credentials: 'same-origin', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, 'The program could not run');
    try {
      const [{ runResearchProgram }, program] = await Promise.all([import('../../runtime/programRun'), post(`${at}/take`, {})]);
      await post(at, await runResearchProgram(program as unknown as ResearchProgram, signal));
    } catch { /* The answer ended, or the server says to the model that nothing ran. */ }
  }

  async function streamRun(url: string, request: unknown, signal: AbortSignal, onEvent: (event: ResearchEvent) => void) {
      signal.throwIfAborted();
      // Asked for with the request, so it is there before the first line of the answer.
      const checks = import('./researchWire'); checks.catch(() => undefined);
      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: 'POST', credentials: 'same-origin', signal,
          headers: { Accept: 'application/x-ndjson', 'Content-Type': 'application/json' },
          body: JSON.stringify(request),
        });
      } catch {
        signal.throwIfAborted();
        throw new ResearchStreamInterruptedError('transport');
      }
      if (!response.ok) throw await responseError(response, 'Research run failed');
      if (!response.body) throw new Error('The research stream is unavailable.');
      const { researchWire: wire } = await checks;

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = '';
      let overheadChars = 0;
      let controlEventCount = 0;
      let answerChars = 0, textChars = 0;
      let messageItems: ResearchMessage[] = [];
      let terminal = false;
      let lastActivity = performance.now();
      const openedAt = performance.now(), allowed = (start: number, perSecond: number) => start + Math.floor((performance.now() - openedAt) / 1000) * perSecond;

      let progressRunId:string|undefined;
      const acceptLine = (line: string) => {
        const normalized = line.endsWith('\r') ? line.slice(0, -1) : line;
        if (!normalized.trim()) return;
        let raw: unknown;
        try {
          raw = JSON.parse(normalized) as unknown;
        } catch {
          throw new Error('The research stream contained malformed JSON.');
        }
        const event = parseEvent(raw, wire);
        // Token fragmentation is transport-dependent, not additional work. Bound
        // answer text and wire bytes separately. Source/trace receipts use wire-byte
        // protections instead of a count cap; still bound control/unknown and
        // empty-delta floods so removing the token cap cannot admit an event storm.
        if (event?.type !== 'heartbeat' && event?.type !== 'citation' && event?.type !== 'trace' && ((event?.type !== 'delta' && event?.type !== 'message_delta') || !event.text.length)) {
          controlEventCount += 1;
          if (controlEventCount > allowed(MAX_STREAM_EVENTS, STREAM_EVENTS_PER_SECOND)) throw new Error('The research stream exceeded its control-event limit.');
        }
        if (!event) return;
        if(event.type==='started')progressRunId=event.runId;
        if(event.type==='progress'&&event.progress.runId!==progressRunId)throw new Error('Activity does not belong to the current research run.');
        if (event.type === 'message' || event.type === 'message_delta') {
          messageItems = mergeResearchMessage(messageItems, event);
          if (researchTurnFull(messageItems)) throw new Error('The research messages exceeded their size limit.');
        }
        if (event.type === 'delta') {
          answerChars += event.text.length;
          if (answerChars > maxAnswerChars) throw new Error('The research answer exceeded its size limit.');
        }
        if (event.type === 'completed' && event.answer.length > maxAnswerChars) {
          throw new Error('The research answer exceeded its size limit.');
        }
        if (event.type === 'delta' || event.type === 'message' || event.type === 'message_delta' || event.type === 'completed') textChars += line.length;
        onEvent(event);
        if (event.type === 'completed') terminal = true;
      };

      let cancelled = false;
      const cancelReader = () => { if (!cancelled) { cancelled = true; void reader.cancel().catch(() => undefined); } };
      signal.addEventListener('abort', cancelReader, { once: true });
      try {
        signal.throwIfAborted();
        while (!terminal) {
          const { done, value } = await readResearchStreamChunk(reader, signal, streamIdleMs - (performance.now() - lastActivity), cancelReader);
          signal.throwIfAborted();
          if (done) break;
          // Empty chunks do not extend the idle deadline. Nonempty transport
          // activity, including fragmented heartbeats, does; existing wire and
          // line/answer bounds still protect against endless byte floods.
          if (value.byteLength) lastActivity = performance.now();
          pending += decoder.decode(value, { stream: true });
          if (pending.length > maxLineChars && !pending.includes('\n')) throw new Error('A research event exceeded its size limit.');
          let newline = pending.indexOf('\n');
          while (newline >= 0) {
            const line = pending.slice(0, newline);
            pending = pending.slice(newline + 1);
            if (line.length > maxLineChars) throw new Error('A research event exceeded its size limit.');
            const before = textChars; acceptLine(line);
            // Only what is not text of the answer counts: an answer may be as long as it needs.
            if (textChars === before && (overheadChars += line.length + 1) > allowed(MAX_STREAM_BYTES, STREAM_BYTES_PER_SECOND)) throw new Error('The research stream exceeded its size limit.');
            if (terminal) break;
            newline = pending.indexOf('\n');
          }
          if (pending.length > maxLineChars) throw new Error('A research event exceeded its size limit.');
        }
        if (!terminal) {
          pending += decoder.decode();
          if (pending.length > maxLineChars) throw new Error('A research event exceeded its size limit.');
          if (pending) acceptLine(pending);
          if (!terminal) throw new ResearchStreamInterruptedError('eof');
        }
      } finally {
        signal.removeEventListener('abort', cancelReader);
        // A source whose cancel() never resolves cannot hold the interruption
        // error (or caller cancellation) hostage.
        cancelReader();
        reader.releaseLock();
      }
  }
}

export const researchClient = createResearchClient();
export { createResearchClient };
