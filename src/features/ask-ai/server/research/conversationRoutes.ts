import { sameDeskHistory } from '../../../../shared/deskHistory';
import { usedSituation } from '../../../../shared/situationUse';
import {investigationContextSchema,type InvestigationContext} from '../../../../shared/investigationContext';
import type {CapturedSourceReference} from '../../../../shared/sourceDependencies';
import type { Express, RequestHandler } from 'express';
import { z } from 'zod';
import crypto from 'node:crypto';
import type { ResearchProject, SavedResearchConversation, SavedResearchTurn } from '../../../../shared/researchConversations';
import type { ResearchEngineId, ResearchEvent, ResearchRunRequest, ResearchNativeSession } from '../../../../shared/externalResearch';
import { mergeResearchMessage, type ResearchMessage } from '../../../../shared/researchMessages';
import { mergeResearchCitation } from '../../../../shared/researchCitationUpdates';
import { defaultIntelWorkflow, type IntelWorkflow } from '../../../../shared/intelWorkflow';
import { continueFlow, flowForScreen, type FlowRun, type SavedFlowRun } from '../../../../shared/intelFlow';
import { intelInvestigationSchema, type IntelInvestigation } from '../../../../shared/intelInvestigation';
import { ResearchError, assertFeedInputBudget, feedRequestSchema, feedSelectionSchema, type ResearchService } from './researchService';
import {researchGoalCommandSchema} from '../../../../shared/researchGoalSchema';
import { timedAgent } from '../../../../shared/agentTimes';
import {createHttpRequestLifetime} from '../../../../server/httpRequestLifetime';
import type {ResearchView} from '../../../../shared/researchView';
import { turnUsedPrivateContext } from './researchMemory';
import type { ChatTrashSelection, ResearchChatStorageRow } from './conversationStore';
import type { NativeTranscript } from './chatFiles';
import { globalAgentCoordinationRoom, mergeAgentRoomMessage, type AgentRoomMessage } from '../../../../shared/agentCoordinationRoom';

export interface ResearchConversationPersistence {
  investigationReferences?(context:InvestigationContext):Array<{id:string;title:string;updatedAt:string;archived:boolean;references:CapturedSourceReference[]}>;
  /** Investigations with annotations and a cheap store revision, for the attention list (23 Nov). */
  investigationStates?():Array<{id:string;title:string;archived:boolean;updatedAt:string;annotations:IntelInvestigation['annotations']}>;
  revision?():string;
  listProjects(): ResearchProject[];
  createProject(name: string, workspace: string): ResearchProject;
  renameProject?(id: string, name: string): ResearchProject;
  /** The project goes, its chats stay: they move to another project. */
  dissolveProject?(id: string, into: string): { project: ResearchProject; moved: string[] };
  fileConversations?(ids: string[], projectId: string): number;
  listConversations(): SavedResearchConversation[];
  createConversation(projectId: string, title: string): SavedResearchConversation;
  getConversation(id: string): SavedResearchConversation;
  /** Brings the words of a chat back from Google Drive, when nobody opened it for long. Await it before getConversation. */
  ready?(id: string, signal?: AbortSignal): Promise<void>;
  hasConversation?(id: string): boolean;
  retireOldFile?(): boolean;
  /** A chat's annotations without its words. */
  notesOf?(id: string): Pick<SavedResearchConversation, 'id' | 'investigation'>;
  updateConversation?(id: string, patch: { title?: string; archived?: boolean; projectId?: string }): SavedResearchConversation;
  forkConversation?(id: string): SavedResearchConversation;
  deleteConversation?(id: string): void;
  /** Client requests to restore or permanently remove a chat must use changeTrash with the reviewed move. */
  trashConversation?(id: string, restore?: boolean): SavedResearchConversation & { trashVersion?: string };
  readTrashedChat?(item: ChatTrashSelection): SavedResearchConversation;
  changeTrash?(selection: ChatTrashSelection[], action: 'restore' | 'delete'): Array<Pick<SavedResearchConversation, 'id' | 'investigation'>>;
  setInvestigation?(id: string, value: IntelInvestigation): SavedResearchConversation;
  beginTurn(id: string, request: ResearchRunRequest & {contextKey?:string}): string;
  releaseTurn(token: string): void;
  /** The run of a plan's steps, written after each step. */ saveFlow?(id: string, turnId: string, run: FlowRun, plan?: IntelWorkflow): void;
  flowRuns?(): SavedFlowRun[];
  appendTurn(id: string, turn: SavedResearchTurn, token: string): void;
  setContext(id: string, summary: string): SavedResearchConversation;
  getContext(id: string, contextKey?:string): Array<{ role: 'user' | 'assistant'; text: string }>;
  nativeSession?(id: string, engine: ResearchEngineId, binding: string, contextKey?:string): ResearchNativeSession;
  existingNativeSession?(id:string,engine:ResearchEngineId):ResearchNativeSession|undefined;
  storageIndex?(): ResearchChatStorageRow[];
  nativeTranscript?(id: string): Promise<NativeTranscript[]>;
}
const id = z.string().uuid();
const active = new Set<string>();
export const isResearchConversationActive=(id:string)=>active.has(id);
export function registerConversationRoutes(app: Express, deps: { store: ResearchConversationPersistence; read: RequestHandler; mutate: RequestHandler; operator: RequestHandler; service: ResearchService }) {
  const base = '/api/connectors/research/conversations';
  /** Runs after the checks of who asks. A chat that lies in Google Drive takes a second or two; offline it says so. */
  const here: RequestHandler = (req, res, next) => {
    const chatId = id.safeParse(req.params.id); if (!chatId.success || !deps.store.ready) { next(); return; }
    deps.store.ready(chatId.data).then(() => next(), error => { if (!res.headersSent) res.status(503).json({ error: error instanceof Error ? error.message : 'This chat could not be read from Google Drive.', retryable: true }); });
  };
  const safely = (work: () => unknown, res: Parameters<RequestHandler>[1]) => {
    try { res.setHeader('Cache-Control', 'no-store'); res.json(work()); }
    catch { if (!res.headersSent) res.status(400).json({ error: 'Saved chat request could not complete.' }); }
  };
  app.post(`${base}/references`,deps.read,deps.operator,(req,res)=>safely(()=>({references:deps.store.investigationReferences?.(investigationContextSchema.parse(req.body))||[]}),res));
  app.get(base, deps.read, deps.operator, (_req, res) => safely(() => ({ projects: deps.store.listProjects(), conversations: deps.store.listConversations().map(chat => ({ ...chat, turns: [] })) }), res));
  app.post(`${base}/projects`, deps.mutate, deps.operator, (req, res) => safely(() => { const body = z.object({ name: z.string().trim().min(1).max(100), workspace: z.string().trim().min(1).max(100), conversationIds: z.array(id).max(1000).optional() }).strict().parse(req.body); const project = deps.store.createProject(body.name, body.workspace); if (body.conversationIds?.length) deps.store.fileConversations?.(body.conversationIds, project.id); return project; }, res));
  app.post(`${base}/projects/:id/update`, deps.mutate, deps.operator, (req, res) => safely(() => deps.store.renameProject!(id.parse(req.params.id), z.object({ name: z.string().trim().min(1).max(100) }).strict().parse(req.body).name), res));
  app.post(`${base}/projects/:id/delete`, deps.mutate, deps.operator, (req, res) => safely(() => deps.store.dissolveProject!(id.parse(req.params.id), z.object({ into: id }).strict().parse(req.body).into), res));
  app.post(base, deps.mutate, deps.operator, (req, res) => safely(() => { const body = z.object({ projectId: id, title: z.string().trim().min(1).max(120) }).strict().parse(req.body); return deps.store.createConversation(body.projectId, body.title); }, res));
  app.post(`${base}/:id/room/messages`, deps.mutate, deps.operator, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const chatId = id.parse(req.params.id);
      const outcome = await globalAgentCoordinationRoom.sendMessage(chatId, req.body, crypto.randomUUID());
      if (outcome.ok === false) {
        const failure = outcome as { ok: false; status: number; error: string };
        res.status(failure.status).json({ error: failure.error });
        return;
      }
      res.json({ message: (outcome as { ok: true; message: AgentRoomMessage }).message });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Coordination message could not be delivered.' });
    }
  });
  app.post(`${base}/:id/goal`,deps.mutate,deps.operator,here,async(req,res)=>{
    const owner=createHttpRequestLifetime(req,res);let chatId:string|undefined,owns=false;
    const deadline=new AbortController(),abort=()=>deadline.abort(owner.signal.reason);
    owner.signal.addEventListener('abort',abort,{once:true});if(owner.signal.aborted)abort();
    const timer=setTimeout(()=>deadline.abort(new DOMException('Native goal request exceeded 30 seconds.','TimeoutError')),30000);timer.unref();
    try{
      res.setHeader('Cache-Control','no-store');chatId=id.parse(req.params.id);const command=researchGoalCommandSchema.parse(req.body),chat=deps.store.getConversation(chatId);
      if(chat.archived||active.has(chatId))throw new ResearchError('busy','Wait for this saved chat to finish or restore it before managing its goal.',409);
      const engine=deps.service.engine('codex'),session=deps.store.existingNativeSession?.(chatId,'codex');
      if(!session?.threadId&&command.action==='get'){res.json({goal:null,note:'No native goal exists before the first Codex turn.'});return;}
      if(!session?.threadId||!engine.goal)throw new ResearchError('goal_thread','Send one Codex research message in this saved chat first; the goal will be bound to that exact native thread.',409);
      active.add(chatId);owns=true;const goal=await engine.goal(session,command,deadline.signal);deadline.signal.throwIfAborted();if(!owner.signal.aborted)res.json({goal,note:'Persistent native objective. This panel does not start unattended background runs.'});
    }catch(error){if(!owner.signal.aborted&&!res.headersSent&&!res.destroyed)res.status(deadline.signal.aborted?504:error instanceof ResearchError?error.status:400).json({error:deadline.signal.aborted?'Native goal timed out. Check its current state before retrying a change.':error instanceof Error?error.message:'Native goal could not be verified.'});}
    finally{clearTimeout(timer);owner.signal.removeEventListener('abort',abort);owner.dispose();if(owns&&chatId)active.delete(chatId);}
  });
  app.post(`${base}/:id/investigation`, deps.mutate, deps.operator, here, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const chatId = id.parse(req.params.id);
      if (active.has(chatId) || !deps.store.setInvestigation) { res.status(409).json({ error: 'Wait for the active turn to finish before saving annotations.' }); return; }
      const previous = deps.store.getConversation(chatId).investigation?.annotations || [];
      const saved = deps.store.setInvestigation(chatId, intelInvestigationSchema.parse(req.body));
      // The chat save is the durable owner of the draft; the Memory records follow it.
      const memory = deps.service.syncInvestigationNotes?.(saved, previous);
      if (memory?.failed.length) console.warn('[research] Investigation notes not fully in Unified Memory.', { chatId, failed: memory.failed.length });
      res.json(saved);
    } catch (error) { res.status(error && typeof error === 'object' && 'status' in error && error.status === 409 ? 409 : 400).json({ error: error instanceof Error ? error.message : 'Investigation could not be saved.' }); }
  });
  app.get(`${base}/:id`, deps.read, deps.operator, here, (req, res) => safely(() => deps.store.getConversation(id.parse(req.params.id)), res));
  app.get(`${base}/runs/steps`, deps.read, deps.operator, (_req, res) => safely(() => { res.setHeader('Cache-Control', 'no-store'); return { runs: deps.store.flowRuns?.() || [] }; }, res));
  app.get(`${base}/:id/summary`, deps.read, deps.operator, here, (req, res) => safely(() => {
    const chat = deps.store.getConversation(id.parse(req.params.id));
    return {id: chat.id, title: chat.title, projectId: chat.projectId, updatedAt: chat.updatedAt, archived: Boolean(chat.archived)};
  }, res));
  app.post(`${base}/:id/update`, deps.mutate, deps.operator, here, (req, res) => safely(() => {
    const chatId = id.parse(req.params.id); if (active.has(chatId) || !deps.store.updateConversation) throw new Error('Chat is running');
    const patch = z.object({ title: z.string().trim().min(1).max(120).optional(), archived: z.boolean().optional(), projectId: id.optional() }).strict().refine(value => Object.keys(value).length > 0).parse(req.body);
    return deps.store.updateConversation(chatId, patch);
  }, res));
  app.post(`${base}/:id/fork`, deps.mutate, deps.operator, here, (req, res) => safely(() => {
    const chatId = id.parse(req.params.id); z.object({}).strict().parse(req.body);
    if (active.has(chatId) || !deps.store.forkConversation) throw new Error('Chat is running');
    return deps.store.forkConversation(chatId);
  }, res));
  app.post(`${base}/:id/delete`, deps.mutate, deps.operator, (req, res) => safely(() => {
    const chatId = id.parse(req.params.id); z.object({ confirm: z.literal(true) }).strict().parse(req.body);
    if (active.has(chatId) || !deps.store.trashConversation) throw new Error('Chat is running');
    const chat = deps.store.notesOf?.(chatId) ?? deps.store.getConversation(chatId);
    // Delete moves the chat to Trash (Recycle Bin): restorable until deleted forever there. Its notes leave Memory now.
    const { trashVersion } = deps.store.trashConversation(chatId);
    deps.service.withdrawInvestigationNotes?.(chat);
    return { status: 'trashed', trashVersion };
  }, res));
  // The chat's questions and answers, and since 3 Dec 2026 its native Codex thread files too.
  app.get(`${base}/:id/export`, deps.read, deps.operator, here, async (req, res) => {
    try {
      const chatId = id.parse(req.params.id); const chat = deps.store.getConversation(chatId);
      const native = await deps.store.nativeTranscript?.(chatId) ?? [];
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Disposition', `attachment; filename="chat-${chatId}.json"`);
      res.json({ schema: 'gods-eye.chat-export.v2', exportedAt: new Date().toISOString(), conversation: chat, native });
    } catch { if (!res.headersSent) res.status(400).json({ error: 'Saved chat request could not complete.' }); }
  });
  app.post(`${base}/:id/context`, deps.mutate, deps.operator, here, (req, res) => safely(() => {
    const conversationId = id.parse(req.params.id);
    if (active.has(conversationId)) throw new Error('Chat is running');
    const body = z.object({ summary: z.string().trim().min(1).max(4000) }).strict().parse(req.body);
    return deps.store.setContext(conversationId, body.summary);
  }, res));
  app.post(`${base}/:id/native-compact`, deps.mutate, deps.operator, here, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const owner = new AbortController();
    const abort = () => { if (!res.writableEnded) owner.abort(); };
    req.once('aborted', abort); res.once('close', abort);
    let conversationId: string | undefined;
    let ownsActive = false;
    let touchedEngine: ResearchEngineId | undefined;
    try {
      conversationId = id.parse(req.params.id);
      if (active.has(conversationId) || !deps.store.nativeSession) throw new ResearchError('busy', 'Native compaction is not available while this chat is running.', 409);
      deps.service.mailboxForHistory(deps.store.getConversation(conversationId).turns);
      const selection = z.object({ engine: z.enum(['codex', 'opencode']), model: z.string().min(1).max(200), effort: z.string().max(30).optional(), scope: z.unknown(), requestKey: z.string().uuid(), question: z.literal('Compact native context') }).strict().parse(req.body);
      active.add(conversationId);
      ownsActive = true;
      await deps.service.compact(selection, binding => { touchedEngine = selection.engine; return deps.store.nativeSession!(conversationId!, selection.engine, binding); }, owner.signal, true, deps.store.getConversation(conversationId!).investigation);
      if (!owner.signal.aborted) res.json({ status: 'completed', conversation: deps.store.getConversation(conversationId) });
    } catch (error) {
      // An interrupted native compaction may have altered engine context even
      // if no receipt arrived. Do not silently resume that uncertain thread.
      if (conversationId && ownsActive && touchedEngine) deps.store.nativeSession?.(conversationId, touchedEngine, `discarded-compact:${crypto.randomUUID()}`);
      if (!res.headersSent && !res.destroyed) res.status(error instanceof ResearchError ? error.status : 400).json({ error: error instanceof ResearchError ? error.message : 'Native compaction did not complete.' });
    }
    finally { if (conversationId && ownsActive) active.delete(conversationId); req.removeListener('aborted', abort); res.removeListener('close', abort); }
  });
  app.post(`${base}/:id/feed/native-compact`, deps.mutate, deps.operator, here, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const owner = new AbortController();
    const abort = () => { if (!res.writableEnded) owner.abort(); };
    req.once('aborted', abort); res.once('close', abort);
    let conversationId: string | undefined;
    let engine: ResearchEngineId | undefined;
    let touched = false;
    let completed = false;
    try {
      conversationId = id.parse(req.params.id);
      if (active.has(conversationId) || !deps.store.nativeSession) throw new ResearchError('busy', 'Native compaction is unavailable while this chat is running.', 409);
      const chat = deps.store.getConversation(conversationId);
      if (chat.archived) throw new ResearchError('archived', 'Restore this chat before compacting.', 409);
      const selection = { ...feedSelectionSchema.parse(req.body), workspaceId: chat.projectId };
      engine = selection.engine;
      active.add(conversationId);
      touched = true;
      await deps.service.compactFeed(selection, binding => deps.store.nativeSession!(conversationId!, selection.engine, binding), owner.signal, chat.investigation);
      completed = !owner.signal.aborted;
      if (completed) res.json({ status: 'completed', conversation: deps.store.getConversation(conversationId) });
    } catch (error) {
      if (!res.headersSent && !res.destroyed) res.status(error instanceof ResearchError ? error.status : 400).json({ error: error instanceof ResearchError ? error.message : 'Feed compaction did not complete.' });
    } finally {
      if (conversationId && engine && touched && !completed) deps.store.nativeSession?.(conversationId, engine, `discarded-feed-compact:${crypto.randomUUID()}`);
      if (conversationId && touched) active.delete(conversationId);
      req.removeListener('aborted', abort); res.removeListener('close', abort);
    }
  });
}

/** The server, not the browser, supplies persisted context and saves only verified final receipts. */
export async function runWithConversation(store: ResearchConversationPersistence | undefined, service: ResearchService, raw: unknown, emit: (event: ResearchEvent) => void, signal: AbortSignal, interactiveOperator = false) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  if (input.conversationId === undefined) return service.run(raw, emit, signal, undefined, interactiveOperator);
  if (!store) throw new ResearchError('persistence_unavailable', 'Saved chats are unavailable on this server.', 503);
  const conversationId = id.safeParse(input.conversationId);
  if (!conversationId.success) throw new ResearchError('invalid_conversation', 'Choose a saved chat.');
  if (active.has(conversationId.data)) throw new ResearchError('busy', 'This saved chat is already running.', 409);
  await store.ready?.(conversationId.data, signal);
  if (active.has(conversationId.data)) throw new ResearchError('busy', 'This saved chat is already running.', 409);
  const chat = store.getConversation(conversationId.data);
  if (chat.archived) throw new ResearchError('archived', 'Restore this chat before sending a message.', 409);
  if (chat.turns.some(turn => turn.id === input.requestKey)) throw new ResearchError('duplicate_run', 'This saved request was already completed.', 409);
  const { conversationId: ignored, ...request } = input;
  void ignored;
  request.historyMailboxKey = service.mailboxForHistory(chat.turns);
  request.history = store.getContext(chat.id);
  request.workspaceId = chat.projectId;
  let messages: ResearchMessage[] = [];
  const traces: SavedResearchTurn['traces'] = [];
  const citations: SavedResearchTurn['citations'] = [];
  active.add(chat.id);
  let leaseToken: string | undefined;
  try {
    const accepted = z.object({ requestKey: z.string().min(16).max(128).regex(/^[A-Za-z0-9:_-]+$/), question: z.string().trim().min(1).max(4000), engine: z.enum(['codex', 'opencode']), model: z.string().min(1).max(200), scope: z.object({ allowExternalProcessing: z.literal(true) }).passthrough() }).passthrough().parse(request);
    leaseToken = store.beginTurn(chat.id, accepted as unknown as ResearchRunRequest);
    await service.run(request, event => {
      if (event.type === 'trace') { const index = traces.findIndex(trace => trace.id === event.trace.id); if (index < 0) traces.push(event.trace); else traces[index] = event.trace; }
      if (event.type === 'citation') { const merged=mergeResearchCitation(citations,event.citation);if(merged!==citations)citations.splice(0,citations.length,...merged); }
      if (event.type === 'message' || event.type === 'message_delta') messages = mergeResearchMessage(messages, event);
      if (event.type === 'completed') {
        const accepted = request as unknown as ResearchRunRequest;
        store.appendTurn(chat.id, { id: accepted.requestKey, engine: accepted.engine, model: accepted.model, question: accepted.question, answer: event.state === 'completed' ? event.answer : '', state: event.state, traces, citations, ...(messages.length ? { messages } : {}), ...(event.error ? { error: event.error } : {}) }, leaseToken!);
        if (event.state !== 'completed') store.nativeSession?.(chat.id, accepted.engine, `discarded:${accepted.requestKey}`);
      }
      emit(event);
    }, signal, store.nativeSession ? binding => store.nativeSession!(chat.id, accepted.engine, binding) : undefined, interactiveOperator, chat.investigation,
      { priorPrivateContext: chat.turns.some(turn => turnUsedPrivateContext(turn.traces || [])) });
  } finally { if (leaseToken) store.releaseTurn(leaseToken); active.delete(chat.id); }
}

/** Source-scoped chats use the same encrypted store and restricted host gateway. */
export async function runFeedWithConversation(store: ResearchConversationPersistence | undefined, service: ResearchService, raw: unknown, emit: (event: ResearchEvent) => void, signal: AbortSignal) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  if (input.conversationId === undefined) return service.runFeed(raw, emit, signal);
  if (!store) throw new ResearchError('persistence_unavailable', 'Saved chats are unavailable on this server.', 503);
  const chatId = id.safeParse(input.conversationId);
  if (!chatId.success) throw new ResearchError('invalid_conversation', 'Choose a saved chat.');
  if (active.has(chatId.data)) throw new ResearchError('busy', 'This chat is already running.', 409);
  await store.ready?.(chatId.data, signal);
  if (active.has(chatId.data)) throw new ResearchError('busy', 'This chat is already running.', 409);
  const chat = store.getConversation(chatId.data);
  if (service.mailboxForHistory(chat.turns)) throw new ResearchError('gmail_scope', 'Continue this private chat in External Apps.', 409);
  if (chat.archived) throw new ResearchError('archived', 'Restore this chat before sending.', 409);
  const { conversationId: _ignored, history: _untrustedHistory, ...submitted } = input;
  void _ignored; void _untrustedHistory;
  // Validate the complete feed request before reserving a persistent turn. Browser
  // history is ignored; only context from the encrypted conversation store is used.
  const accepted = feedRequestSchema.omit({ history: true }).parse(submitted);
  if (chat.turns.some(turn => turn.id === accepted.requestKey)) throw new ResearchError('duplicate_run', 'This request was already completed.', 409);
  // The history used by the host comes from storage, never the browser's
  // filtered copy. Bind private turns to the exact selected positions.
  const desk = accepted.deskContext;
  if (desk?.desk === 'stock' && desk.drawingKey) {
    if (desk.portfolioKey || desk.positionScope || desk.watchlist.length)
      throw new ResearchError('invalid_selection','Review the chart selection again.',400);
    accepted.contextKey = `stock:terminal:${desk.symbol}:drawings:${desk.drawingKey}`;
  } else if (desk?.desk === 'stock' && (desk.positionScope || desk.portfolioKey)) {
    if (!desk.positionScope || !desk.portfolioKey || desk.watchlist.length)
      throw new ResearchError('invalid_selection', 'Review the selected positions again.', 400);
    accepted.contextKey = `stock:portfolio:${desk.symbol}:${desk.positionScope}:${desk.portfolioKey}`;
  } else if (accepted.contextKey?.startsWith('stock:') &&
    (desk?.desk !== 'stock' || /:(holding|portfolio|drawings):[a-f0-9]{16}$/.test(accepted.contextKey))) {
    throw new ResearchError('invalid_selection', 'Select this Stock Desk view again.', 400);
  }
  const request = { ...accepted, workspaceId: chat.projectId, history: store.getContext(chat.id, accepted.contextKey).slice(-6).map(item => ({ role: item.role, text: item.text.slice(0, 4000) })) };
  // A run of steps goes on: the server's own record says which plan, which question and what was found.
  const held = accepted.flowChoice ? chat.turns.find(turn => turn.id === accepted.flowChoice!.turnId && sameDeskHistory(turn.contextKey, accepted.contextKey)) : undefined, choice = accepted.flowChoice;
  if (choice) {
    if (!held?.flow || !held.intelWorkflow?.flow || !['waiting', 'stopped'].includes(held.flow.state) || choice.choice !== 'resume' && held.flow.state !== 'waiting') throw new ResearchError('flow_choice', 'This run of steps does not wait any more. Open the chat again to see where it is.', 409);
    request.intelWorkflow = accepted.intelWorkflow = held.intelWorkflow; request.question = held.flow.question;
  }
  // Preflight the complete host envelope before a persistent question is reserved.
  assertFeedInputBudget(request);
  const appliedWorkflow = accepted.surface === 'intel' ? accepted.intelWorkflow || defaultIntelWorkflow() : undefined;
  let view:ResearchView|undefined;
  const agents: NonNullable<SavedResearchTurn['agents']> = [];
  let roomMessages: AgentRoomMessage[] = [];
  let messages: ResearchMessage[] = [];
  const traces: SavedResearchTurn['traces'] = [];
  const citations: SavedResearchTurn['citations'] = [];
  active.add(chat.id);
  let leaseToken: string | undefined;
  let terminalSaved = false;
  let pendingSteerer: import('../../../../shared/agentCoordinationRoom').ActiveCoordinationSteerer | null = null;
  const roomLease = appliedWorkflow
    ? globalAgentCoordinationRoom.openLease({
        conversationId: chat.id,
        requestKey: accepted.requestKey,
        steerer: {
          steer: async (steerInput) => {
            if (!pendingSteerer) {
              return { ok: false, error: 'The native engine turn has not initialized live steering yet.' };
            }
            return pendingSteerer.steer(steerInput);
          },
        },
        emit: (msg) => {
          roomMessages = mergeAgentRoomMessage(roomMessages, msg);
          emit({ type: 'room_message', message: msg });
        },
      })
    : null;
  try {
    leaseToken = store.beginTurn(chat.id, accepted as unknown as ResearchRunRequest);
    const goesOn = held && choice ? continueFlow(held.flow!, choice, held.intelWorkflow!.nodes, held.intelWorkflow!.flow!) : undefined;
    let planKept = Boolean(goesOn);
    if (held && goesOn) { store.saveFlow?.(chat.id, accepted.requestKey, goesOn, held.intelWorkflow); store.saveFlow?.(chat.id, held.id, { ...flowForScreen(held.flow!), state: 'continued' }); }
    await service.runFeed(request, event => {
      if(event.type==='view')view=event.view;
      if (event.type === 'trace') { const index = traces.findIndex(trace => trace.id === event.trace.id); if (index < 0) traces.push(event.trace); else traces[index] = event.trace; }
      if (event.type === 'citation') { const merged=mergeResearchCitation(citations,event.citation);if(merged!==citations)citations.splice(0,citations.length,...merged); }
      if (event.type === 'message' || event.type === 'message_delta') messages = mergeResearchMessage(messages, event);
      if (appliedWorkflow && event.type === 'agent') {
        roomLease?.admitAgent(event.agent.id);
        const index = agents.findIndex(agent => agent.id === event.agent.id);
        const timed = timedAgent(event.agent, agents[index], new Date().toISOString());
        if (index >= 0) agents[index] = timed; else if (agents.length < 12) agents.push(timed);
        emit({ ...event, agent: timed });
        return;
      }
      if (event.type === 'completed') {
        roomLease?.close();
        store.appendTurn(chat.id, { contextKey:accepted.contextKey,...(accepted.asOf?{asOf:accepted.asOf}:{}),id: accepted.requestKey, engine: accepted.engine, model: accepted.model, question: accepted.question, answer: event.state === 'completed' ? event.answer : '', state: event.state, traces, citations, ...(view?{view}:{}), ...(messages.length ? { messages } : {}), ...(appliedWorkflow ? { intelWorkflow: appliedWorkflow, ...(agents.length ? { agents } : {}), ...(roomMessages.length ? { roomMessages } : {}) } : {}), ...(event.error ? { error: event.error } : {}) }, leaseToken!);
        terminalSaved = true;
        if (event.state !== 'completed') store.nativeSession?.(chat.id, accepted.engine, `discarded-feed:${accepted.requestKey}`);
      }
      emit(event);
    }, signal, store.nativeSession ? binding => store.nativeSession!(chat.id, accepted.engine, binding, accepted.contextKey) : undefined, chat.turns.filter(turn => sameDeskHistory(turn.contextKey, accepted.contextKey) && (turn.state === 'completed' || turn.flow) && !usedSituation(turn)).flatMap(turn => turn.citations), chat.investigation,
      {
        priorPrivateContext: chat.turns.some(turn => sameDeskHistory(turn.contextKey,accepted.contextKey) &&
          (/:drawings:[a-f0-9]{16}$/.test(turn.contextKey||'') || turn.contextKey?.startsWith('stock:portfolio:') && !turn.contextKey.endsWith(':without-positions') || turnUsedPrivateContext(turn.traces || []))),
        ...(store.saveFlow ? { flow: { run: goesOn, save: (run: FlowRun) => { store.saveFlow!(chat.id, accepted.requestKey, run, planKept ? undefined : appliedWorkflow); planKept = true; } } } : {}),
        ...(roomLease
          ? {
              coordination: {
                onReady: (steerer) => { pendingSteerer = steerer; },
                onAgentReply: (reply) => { roomLease.recordNativeReply(reply); },
              },
            }
          : {}),
      });
  } catch (error) {
    roomLease?.close();
    // Preparation errors can happen before the engine emits any terminal event.
    // An accepted saved question must still have an honest terminal receipt.
    if (leaseToken && !terminalSaved) store.appendTurn(chat.id, {
      ...(accepted.asOf ? { asOf: accepted.asOf } : {}), id: accepted.requestKey, engine: accepted.engine, model: accepted.model,
      question: accepted.question, answer: '', state: signal.aborted ? 'cancelled' : 'failed', traces, citations,
      ...(messages.length ? { messages } : {}), ...(appliedWorkflow ? { intelWorkflow: appliedWorkflow, ...(agents.length ? { agents } : {}), ...(roomMessages.length ? { roomMessages } : {}) } : {}),
      error: error instanceof ResearchError ? error.message : 'Research preparation did not complete. No successful answer was recorded.',
    }, leaseToken);
    throw error;
  } finally { roomLease?.close(); if (leaseToken) store.releaseTurn(leaseToken); active.delete(chat.id); }
}
