import type { MapResearchAction } from './mapResearch';
import type { NeuralResearchScope } from './neuralResearch';
import type { IntelWorkflow } from './intelWorkflow';
import type { ResearchView } from './researchView';
import type { ResearchMessageUpdate } from './researchMessages';
import type {ResearchGoal,ResearchGoalCommand} from './researchGoal';
import type {AgentRoomMessage,ActiveCoordinationSteerer} from './agentCoordinationRoom';
export type ResearchEngineId = 'codex' | 'opencode';
export type ResearchProvider = 'gmail' | 'x';
export interface ResearchAttachment { id: string; name: string; size: number; /** SHA-256 of the exact attached bytes; matches a saved original with the same bytes. */ sha256?: string; mime: string; kind: 'text' | 'image' | 'pdf' | 'office' | 'archive' | 'audio' | 'video'; truncated?: boolean; note?: string }
/** Host-resolved content; never accept bytes or paths in the run HTTP body. */
export interface ResearchAttachmentContent extends ResearchAttachment { text?: string; data?: Uint8Array; audio?: Uint8Array; frames?: Array<{ data: Uint8Array; mime: string; label: string }> }
export interface ResearchExtension { id: string; name: string; description: string; kind: 'app' | 'plugin' | 'mcp'; state: 'connected' | 'available' | 'configured' | 'cached'; callable: boolean }
export interface ResearchExtensionCatalog { engine: ResearchEngineId; items: ResearchExtension[]; note: string }
export interface ResearchPluginServer { id: string; name: string; engines: ResearchEngineId[]; enabled: boolean; connected: boolean; transport: 'http' | 'stdio'; endpoint: string; authConfigured: boolean }
export interface ResearchPluginTool { id: string; serverId: string; name: string; description: string; inputSchema: Record<string, unknown>; approval: 'always' }
export interface ResearchPluginApproval { id: string; serverId: string; server: string; tool: string; arguments: Record<string, unknown> }
export interface ResearchPluginCatalog { servers: ResearchPluginServer[]; tools: ResearchPluginTool[] }
export interface ResearchQuestion { id: string; questions: Array<{ id: string; header: string; question: string; options?: Array<{ label: string; description: string }> | null }> }
export type ResearchQuestionAnswers = Record<string, { answers: string[] }>;
export interface ResearchModel { id: string; name: string; provider?: string; efforts: string[]; defaultEffort?: string; /** The provider lists no charge for it. */ free?: boolean; /** Why it is offered last, such as a limit that is reached. */ note?: string;
  /** Dollars for one million tokens and the context size, as the provider's own list gives them. Absent when it gives none. */ price?: { input: number; output: number }; context?: number; /** Runs on this computer. */ local?: boolean }
export interface ResearchEngineStatus {
  id: ResearchEngineId; installed: boolean; authenticated: boolean; accountLabel?: string;
  models: ResearchModel[]; error?: string;
  /** App-local access switch; never implies native/global account logout. */
  disabled?: boolean;
  capabilities?: { nativeWebSearch: boolean; nativeImageGeneration?:boolean; browser: boolean; computerUse: boolean; note: string };
  providers?: Array<{ id: string; name: string; connected: boolean; loginMethods: Array<{ index: number; label: string; type: string }> }>;
}
export interface ResearchLogin { status: 'pending' | 'completed' | 'unsupported'; loginId?: string; url?: string; code?: string; message?: string }
export interface ResearchTool { name: string; description: string; inputSchema: Record<string, unknown> }
// A selection describes a reviewed, bounded read. It grants no access by itself.
export interface GmailSelection {
  mailboxKey: string;
  messageId: string;
  threadId: string;
  revision: string;
  partId?: string;
}
export interface ResearchCitation { newsReference?:import('./newsHandoff').NewsReference; mailboxKey?: string; id: string; provider: ResearchProvider | 'news' | 'map' | 'memory'; remoteId: string; title: string; url?: string; image?: string; author?: string; date?: string }
export interface ResearchTrace { memoryObjectId?: string; id: string; tool: string; summary: string; state: 'running' | 'completed' | 'failed' | 'cancelled'; itemCount?: number; error?: string;
  /** The program of this step and what it said. */ program?: import('./researchProgram').ProgramReceipt }
export interface ResearchAgentActivity { id: string; name: string; task: string; state: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'; summary?: string;
  /** When the app heard that the expert began and ended; chats from before 23 Dec 2026 have none. */ startedAt?: string; endedAt?: string }
export type ResearchUiAction = MapResearchAction
  | {action:'market-symbol';symbol:string}
  | { action: 'panel'; mode: 'expand' | 'dock' | 'close'; width?: number }
  | { action: 'show'; section: 'sources' | 'engine' | 'reasoning' | 'instructions' | 'agents' }
  | { action: 'model'; engine: ResearchEngineId; model: string; effort?: string }
  | { action: 'sources'; providers: ResearchProvider[] };
export interface ResearchRunRequest {
  gmailSelection?: GmailSelection;
  historyMailboxKey?: string;
  sceneMode?: 'reconstruct';
  columnWidth?: number;
  /** The window that asks can run a program for the answer. */ programs?: boolean;
  surface?: 'feed' | 'map' | 'neural' | 'intel';
  /** Explicit report procedure; does not grant additional source/tool access. */
  purpose?: 'report';
  intelWorkflow?: IntelWorkflow;
  /** Goes on with a run of steps of this saved chat: the person decided, or it had stopped. */ flowChoice?: import('./intelFlow').FlowChoice;
  neuralScope?: NeuralResearchScope;
  mediaMode?: 'standard' | 'rich';
  allowGeneratedImages?:boolean;
  workspaceId?: string;
  /** Explicit per-turn consent to narrowly scoped UI controls; never provider permissions. */
  allowUiControl?: boolean;
  /** Interactive operator request only; unattended tasks do not inherit direct Gmail writes. */
  allowGmailActions?: boolean;
  conversationId?: string;
  requestKey: string; engine: ResearchEngineId; model: string; effort?: string; question: string;
  attachedContext?: { label: string; text: string };
  attachmentIds?: string[];
  pluginToolIds?: string[];
  /** Explicit operator choice to keep a plugin or mailbox-action turn in Unified Memory
   * under a strict private policy. Without it such turns stay in the chat only. */
  retainPrivateTurn?: boolean;
  retainAttachmentAnalysis?: boolean;
  mode?: 'default' | 'plan';
  scope: { providers: ResearchProvider[]; gmailLabel?: string; dateFrom: string; dateTo: string; allowExternalProcessing: boolean };
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
}
export type ResearchEvent = ResearchMessageUpdate
  | {type:'progress';progress:import('./researchProgress').ResearchProgress}
  | {type:'goal';goal:ResearchGoal|null}
  | { type: 'view'; view: ResearchView }
  | { type: 'heartbeat'; at: number }
  | { type: 'flow'; run: import('./intelFlow').FlowRun }
  | { type: 'started'; runId: string }
  | { type: 'trace'; trace: ResearchTrace }
  | { type: 'citation'; citation: ResearchCitation }
  | { type: 'delta'; text: string }
  | { type: 'agent'; agent: ResearchAgentActivity }
  | { type: 'room_message'; message: AgentRoomMessage }
  | { type: 'ui'; id: string; change: ResearchUiAction }
  | { type: 'approval'; approval: ResearchPluginApproval }
  | { type: 'question'; question: ResearchQuestion }
  /** The window that asked fetches this program, runs it in the locked frame and sends the result. */ | { type: 'program'; program: { id: string; purpose: string } }
  | { type: 'completed'; runId: string; answer: string; state: 'completed' | 'cancelled' | 'failed'; error?: string };
export interface ResearchEngineRun {
  /** Supplied only by the foreground Intel Search service. Never part of request JSON. */
  intelPluginBinding?: string;
  onIntelPlugin?(notice: { id: string; label: string; state: 'running' | 'completed' | 'failed' }): void;
  /** Local unattended budget owner. Unknown quota fails closed before dispatch. */
  sourceQuota?(snapshot: { resetAt: number; usedPercent: number }): boolean;
  /** Host-owned unattended source jobs fail closed below this account quota. */
  minimumRemainingPercent?: number;
  /** Actual native last-turn counts when available, never estimated billing. */
  onTokenUsage?(usage: { inputTokens: number; cachedInputTokens: number; outputTokens: number; reasoningOutputTokens: number }): void;
  /** Trusted file-intake host operation. Never accepted as a public research request field. */
  capabilityProfile?: 'source-structuring'|'source-transcription'|'scene-building'|'image-lookup'|'studio-assist';
  /** scene-building (proportions, appearance), image-lookup (pages about what a picture shows) and studio-assist
   * (Report Studio AI Assist: facts the instruction needs): native public web search. The host enables it only when
   * no private Memory evidence is in the request. */
  allowNativeWebSearch?: boolean;
  /** Deadline for explicitly bounded engine runs. */
  runTimeoutMs?: number;
  /** Timing for the same-turn synthesis checkpoint. */
  synthesisReserveMs?: number;
  /** Advisory elapsed time before the Codex synthesis checkpoint. */
  synthesisReminderAfterMs?: number;
  synthesisReminderKind?:'report'|'research';
  onSynthesisReminder?(state: 'accepted' | 'unavailable'): void;
  onContextCompaction?(id: string): void;
  /** The goal of the saved chat as it is after this answer (null: none), read while the engine runs for it anyway. */
  onGoal?(goal: ResearchGoal|null): void;
  /** Trusted host-owned session only. Never accepted from an HTTP request body. */
  session?: ResearchNativeSession;
  /** Host-owned Intel DeepThink objective, never a browser-supplied thread ID. */
  goalObjective?: string;
  developerInstructions?: string;
  /** Host-only routing; cannot be supplied as native configuration by a source. */
  publicResearchMode?:'feed_first'|'neural_first'|'map_first';
  /** Host-owned Intel opt-in. Existing research callers retain their behavior. */
  allowNativeExperts?: boolean;
  allowNativeImageGeneration?:boolean;
  onNativeImage?(image:{id:string;bytes:Uint8Array;mime:string}):Promise<void>;
  attachments?: ResearchAttachmentContent[];
  mode?: 'default' | 'plan';
  onAgent?(agent: ResearchAgentActivity): void;
  onAgentReply?(reply: { id: string; agentId: string; text: string }): void;
  onCoordinationReady?(steerer: ActiveCoordinationSteerer): void;
  onNativeWebSearch?(trace: ResearchTrace): void;
  onNativeWebCitation?(citation: ResearchCitation): void;
  onMessage?(event: ResearchMessageUpdate): void;
  askUser?(questions: ResearchQuestion['questions']): Promise<ResearchQuestionAnswers>;
  model: string; effort?: string; prompt: string; tools: ResearchTool[]; signal: AbortSignal;
  callTool(name: string, input: unknown): Promise<unknown>;
  onText(text: string): void;
  /** The provider did not answer and the engine asks again; `lastTry` is the try at which the turn stops. */
  onRetry?(retry: { attempt: number; lastTry: number }): void;
}
export interface ResearchNativeSession {
  key: string;
  threadId?: string;
  /** Host-only: keep the thread in this folder of another owner (a Neural Map Build job), not with the saved chats. */
  directory?: string;
  onThreadId(id: string): void;
  /** Host-only: a new native thread for the same chat under the same grants, with the chat so far in words. */
  renew?(): ResearchNativeSession & { earlier: string };
}
export interface ResearchEngine {
  intelPlugins?: import('./intelCodexPlugins').IntelPluginControl;
  /** The tools a saved native thread was started with, where they are fixed for its life; null when it cannot tell. */
  threadTools?(session: ResearchNativeSession): Promise<ReadonlySet<string> | null>;
  prepareGoal?(session:ResearchNativeSession,objective:string,selection:{model:string;effort?:string},signal:AbortSignal):Promise<ResearchGoal|null>;
  goal?(session:ResearchNativeSession,command:ResearchGoalCommand,signal:AbortSignal):Promise<ResearchGoal|null>;
  id: ResearchEngineId;
  /** Drop UI metadata only. Never changes native credentials or account access. */
  invalidateMetadata?(): void;
  status(signal?: AbortSignal): Promise<ResearchEngineStatus>;
  login(input?: { provider?: string; method?: number; code?: string; loginId?: string }): Promise<ResearchLogin>;
  cancelLogin?(): Promise<void>;
  setEnabled?(enabled: boolean): Promise<ResearchEngineStatus>;
  extensions?(signal: AbortSignal): Promise<ResearchExtensionCatalog>;
  run(input: ResearchEngineRun): Promise<string>;
  compact?(session: ResearchNativeSession, signal: AbortSignal, selection: { model: string; effort?: string }): Promise<void>;
  /** Deletes one deleted chat's native thread where the engine keeps it outside the chat's own folder (OpenCode's database). */
  forget?(session: { key: string; threadId: string }, signal: AbortSignal): Promise<void>;
  dispose(): Promise<void>;
}
