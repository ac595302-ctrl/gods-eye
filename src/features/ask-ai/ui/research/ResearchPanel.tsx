import type { GmailSelection } from '../../../../shared/externalResearch';
import { onConnectorChange } from '../../../../platform/connectorChanges';
import { sameDeskHistory } from '../../../../shared/deskHistory';
import { usedSituation } from '../../../../shared/situationUse';
import { OnOpen, useGrowingRows } from '../../../../shared/ui/growingRows';
import FlowDecision, { decisionWords, stepNow, stoppedFlow, type FlowDecide } from './FlowDecision';
import type { FlowChoice } from '../../../../shared/intelFlow';
import { citedSources } from '../../runtime/citedSources';
import { citationAuthor, citationPublisher } from '../../../../shared/publisherLabel';
import { decodeHtmlText } from '../../../../shared/htmlText';
import { titleWithin } from '../../../../shared/wordLines';
import { citationDate } from './citationDate';
import CatalogModelControl from './CatalogModelControl';
import { requestsNewsVisual } from '../../../../shared/newsResearchIntent';
import {normalizeSourceCitationLinks} from '../../runtime/citationLinks';
import {ANSWER_CHECK_TOOL,answerWarnings} from '../../runtime/answerChecks';
import {announceResearchSelection,onResearchSelection,readResearchSelection,saveResearchSelection,resolveResearchSelection,surfaceModelDefault,effortAfterModelPick} from '../../runtime/researchSelection';
import React, { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { lazy } from '../../../../platform/lazyView';
import { ArrowUp, Check, ChevronDown, CircleAlert, ExternalLink, FileText, LoaderCircle, LockKeyhole, Maximize2, Minimize2, OctagonX, Paperclip, RefreshCw, ShieldCheck, SlidersHorizontal, Square, SquarePen, X } from 'lucide-react';
import ResearchAddMenu from './ResearchAddMenu';
import DictationControl from '../../../../components/ai/DictationControl';
import { appendDictation } from '../../../../shared/dictation';
import {recordStepTime,type RunCardSurface,type RunStepTimes} from './runCardModel';
import ResearchAnswer from './DeferredResearchAnswer';
import type { ResearchQuestion } from '../../../../shared/externalResearch';
import { splitAnswerVisuals, scenePresentationText } from '../../runtime/answerVisuals';
import CopyMessage from './CopyMessage';
import type { CitationFindings } from './CitationCheck';
import ResearchMessageList from './ResearchMessageList';
import TraceList from './ResearchActivity';
import { SourceNumberContext, sourceNumbers } from './sourceNumbers';
import { mergeResearchMessage, RESEARCH_MESSAGE_CHARS, type ResearchMessage } from '../../../../shared/researchMessages';
import { mergeResearchCitation } from '../../../../shared/researchCitationUpdates';
import {generatedImageUrl} from '../../../../shared/generatedImageUrl';
import { conversationClient } from './conversationClient';
import {parseGoalCommand,type ResearchGoal} from '../../../../shared/researchGoal';
import AutomationPanel from './DeferredResearchAutomation';
import { deferredResearchFeature } from './DeferredResearchFeature';
import { createResearchTextBuffer, type ResearchTextBuffer } from './researchTextBuffer';
import { useResearchDiscoveryRecovery } from './useResearchDiscoveryRecovery';
import { isResearchEngineValidated } from '../../../../shared/researchDiscovery';
import {EMPTY_QUESTION_BLOCKER,researchRunBlocker} from './researchRunReadiness';
import { isTransientReadError } from './researchReadRecovery';
import { preferencesClient } from './preferencesClient';
import type { ResearchPreferences } from '../../../../shared/researchControls';
import type { MapResearchAction } from '../../../../shared/mapResearch';
import { homeProject, type SavedResearchConversation } from '../../../../shared/researchConversations';
import type {
  ResearchCitation,
  ResearchAttachment,
  ResearchPluginApproval,
  ResearchEngineId,
  ResearchEngineStatus,
  ResearchEvent,
  ResearchLogin,
  ResearchProvider,
  ResearchRunRequest,
  ResearchTrace,
  ResearchAgentActivity,
  ResearchUiAction,
} from '../../../../shared/externalResearch';
import type { DateFieldProps } from '../../../../components/ui/DateField';
import { researchClient as defaultResearchClient, type ResearchClient, type ResearchEnginesResponse, type ResearchLoginInput } from './researchClient';
// Loaded after the first paint (18 Dec 2026): date fields show only in the Sources picker and the date settings.
const LateDateField = lazy<DateFieldProps>(() => import('../../../../components/ui/DateField'));
/** Its own frame: without one, a slow date field takes the whole panel away while it loads. */
const DateField = (props: DateFieldProps) => <React.Suspense fallback={<input disabled value={props.value} readOnly aria-label={props['aria-label']} />}><LateDateField {...props} /></React.Suspense>;
const SpeechSetup = lazy(() => import('../../../../platform/speech/client/SpeechSetup'));
// Shown only in some runs: a question from the engine, helper agents, and the check of a dated answer.
const NativeQuestion = deferredResearchFeature<React.ComponentProps<typeof import('./NativeQuestion').default>>(() => import('./NativeQuestion'), 'the question');
const AgentActivity = deferredResearchFeature<React.ComponentProps<typeof import('./AgentActivity').default>>(() => import('./AgentActivity'), 'the agent list', undefined, () => null);
const AsOfCheck = deferredResearchFeature<React.ComponentProps<typeof import('./AsOfCheck').default>>(() => import('./AsOfCheck'), 'the date check', undefined, () => null);
// The card of a running question is fetched when the panel opens, so it is there before a question can be sent.
const FigureCheck = lazy(() => import('./FigureCheck'));
const CitationCheck = lazy(() => import('./CitationCheck'));
const ResearchRunCard = lazy<React.ComponentProps<typeof import('./ResearchRunCard').default>>(() => import('./ResearchRunCard'));
import { asOfWords, validAsOfDay, zoneDay } from '../../../../shared/researchAsOf';
import { ResearchReadError } from './researchReadRecovery';
import { useFeatureHost, useRunningWork } from '../../../../platform/sessions/runningWork';
import { isElement, isHTMLElement, isNode } from '../../../../platform/dom/realmSafe';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';

const QUESTION_LIMIT = 4_000;
const HISTORY_MESSAGE_LIMIT = 8;
const HISTORY_TEXT_LIMIT = 8_000;
const UI_AGENT_LIMIT = 12;

const PluginPanel = deferredResearchFeature<React.ComponentProps<typeof import('./PluginPanel').default>>(() => import('./PluginPanel'), 'Plugins');
const ConversationPanel = deferredResearchFeature<React.ComponentProps<typeof import('./ConversationPanel').default>>(() => import('./ConversationPanel'), 'Saved chats');
const InstructionEditor = deferredResearchFeature<React.ComponentProps<typeof import('./InstructionEditor').default>>(() => import('./InstructionEditor'), 'Instructions');
const MemoryCitation = deferredResearchFeature<React.ComponentProps<typeof import('./MemoryCitation').default>>(() => import('./MemoryCitation'), 'Memory citation');

/** About 100 s of automatic retries (2, 4, 8, then every 15 s), longer than a slow post-install start. */
const STARTUP_DISCOVERY_RETRIES = 9;

export type ChatTurn = {
  id: string;
  engine: ResearchEngineId;
  /** The catalog model id that ran this turn. Saved turns keep it; effort is known only for turns run in this view. */
  model?: string;
  effort?: string;
  question: string;
  contextLabel?: string;
  answer: string;
  streamedText: string;
  progress?:import('../../../../shared/researchProgress').ResearchProgress;
  /** Observed by this client while the run was live. Absent on a reopened conversation. */
  startedAt?: number;
  finishedAt?: number;
  stepTimes?: RunStepTimes;
  state: 'running' | 'completed' | 'failed' | 'cancelled';
  traces: ResearchTrace[];
  citations: ResearchCitation[];
  agents?: ResearchAgentActivity[];
  roomMessages?: import('../../../../shared/agentCoordinationRoom').AgentRoomMessage[];
  messages?: ResearchMessage[];
  error?: string;
  /** The plan of this turn, and the run of its steps when the app ran them one at a time. */ intelWorkflow?: import('../../../../shared/intelWorkflow').IntelWorkflow; flow?: import('../../../../shared/intelFlow').FlowRun;
  view?: import('../../../../shared/researchView').ResearchView;
  contextKey?:string;
  /** The day this turn's research stopped at (YYYY-MM-DD), when it ran as of a date. */
  asOf?: string;
  /** UI provenance only; never a new execution or a change to saved receipts. */
  restored?: boolean;
};

/** An additive observer/command seam. Intel embeds the same chat, not a second runtime. */
export type ResearchWorkspaceSnapshot = { turns: ChatTurn[]; conversation: SavedResearchConversation | null; running: boolean; /** The engine in use ('codex' or 'opencode'); empty until it is known. */ engine?: string; model: string; effort: string; mode: 'default' | 'plan'; mediaMode: 'standard' | 'rich'; plugins: number; attachments: number; pendingRequests: number; libraryOpen?: boolean; draftKey?: string; hasDraft?: boolean };
export type ResearchWorkspaceCommand = { sequence: number } & (
  { action: 'model-picker' | 'projects' | 'new-chat' | 'new-project' | 'settings' | 'plugins' | 'instructions' | 'close-projects' | 'attach' } |
  { action: 'draft'; text: string; keepUnsent?: boolean; /** The operator already pressed Send in the feature's own field. */ send?: boolean } | { action: 'attach-context'; files: File[] } | { action: 'media'; mode: 'standard' | 'rich' } | { action: 'metadata'; conversation: SavedResearchConversation } |
  /** The chats stand beside the panel: one was opened there, renamed or archived, or removed. */
  { action: 'open-chat'; conversation: SavedResearchConversation; created?: boolean } | { action: 'chat-details'; conversation: SavedResearchConversation } | { action: 'forget-chat' } |
  /** A run of steps: the person decided on the plan, or stops it. */ { action: 'flow'; turnId: string; choice: import('../../../../shared/intelFlow').FlowChoice['choice']; note?: string } | { action: 'stop' }
);

/** An unsent question, its attached context and its uploaded files. */
export type ResearchDraft = { question: string; context: { label: string; text: string } | null; attachments: ResearchAttachment[] };
/** Kept by the host so that the draft outlives this panel, for example when its feature moves to its own window. The
 * panel starts from it and keeps it up to date; the host then owns the uploaded files and removes them. */
export type ResearchDraftHolder = { current: ResearchDraft | null };

type Props = {
  active: boolean;
  draftHolder?: ResearchDraftHolder;
  /** News changes retrieval, never the shared chat/harness UI. */
  feed?: { purpose?: 'report'; runSurface?: 'stock' | 'sports'; sceneMode?: 'reconstruct'; selectedIds: string[]; memorySelection?: import('../../../../shared/canonicalParentPins').CanonicalSelection; context: React.ReactNode; sources: React.ReactNode; onClear(): void; surface?: 'feed' | 'map' | 'neural' | 'intel'; intelWorkflow?: import('../../../../shared/intelWorkflow').IntelWorkflow; onEnableExperts?(): void; /** Deep Think is on: how many experts will work, and the way to turn it off. */ expertTeam?: { count: number; onOff(): void }; onRestoreWorkflow?(graph: import('../../../../shared/intelWorkflow').IntelWorkflow): void; workspaceKey?: string; neuralScope?: import('../../../../shared/neuralResearch').NeuralResearchScope; prepareContext?(signal: AbortSignal): Promise<string>;
    /** Research stops at the end of this day (Feed, Intel Search, Report Studio). With onAsOfChange the composer can set and clear it. */
    asOf?: string; onAsOfChange?(day: string | undefined): void };
  onMapAction?: (change: MapResearchAction) => (() => void);
  deskContext?: import('../../../../shared/researchMarket').ResearchDeskContext;
  onMarketSymbol?(symbol:string):()=>void;
  contextKey?:string;
  /** A visible, editable operator-prepared excerpt; never automatically submitted. */
  prefill?: { gmailSelection?: GmailSelection; sequence: number; label: string; text: string; question?: string; file?: File; files?: File[]; selection?: import('../../runtime/researchSelection').ResearchSelection } | null;
  onClose: () => void;
  onManageGrants: () => void;
  onOpenCitation: (citation: ResearchCitation) => void;
  client?: ResearchClient;
  workspaceActions?: React.ReactNode;
  expanded?: boolean;
  onToggleExpanded?: () => void;
  connectionRevision?: number;
  onRunningChange?(running: boolean): void;
  onWorkspaceSnapshot?(value: ResearchWorkspaceSnapshot): void;
  workspaceCommand?: ResearchWorkspaceCommand | null;
  /** Where the chats have their own place beside the panel, `/chats` opens that one. */
  onChats?(): void;
  workspaceLayout?: boolean;
  visualPlacement?: 'inline' | 'workspace' | 'document';
  documentFallback?: React.ReactNode;
  /** Expanded visual answers open at the start of the response, not its footnotes. */
  cohesiveAnswer?: boolean;
  onShowAnswerVisuals?(): void;
  initialConversationId?: string;
  /** New document tabs must not restore another tab's remembered chat. */
  restoreLastConversation?: boolean;
  domId?: string;
  /** Presentation/ownership only; retrieval and the Codex host contract stay shared. */
  workspaceLabel?: string;
  emptyState?: { title?: string; description?: string; starters?: string[]; actions?: React.ReactNode; /** The host's own start screen, made from what it shows; it replaces the title and the line. */ body?: React.ReactNode; /** The message bar's hint before the first question. */ placeholder?: string };
  initialMediaMode?: 'standard' | 'rich';
  /** Owning surfaces may clarify code-owned recovery text without changing receipts. */
  formatTurnError?(error: string, restored?: boolean, state?: ChatTurn['state']): string;
  workspaceActivity?: React.ReactNode;
  onPanelAction?: (change: Extract<ResearchUiAction, { action: 'panel' }>) => void;
};

type ProviderSelection = Record<ResearchProvider, boolean>;
type PendingLogin = ResearchLogin & { providerId?: string };

const PROVIDER_AUTH_RULES: Record<string, Array<{ host: string; paths: string[] }>> = {
  openai: [{ host: 'auth.openai.com', paths: ['/oauth/', '/codex/', '/login/'] }, { host: 'platform.openai.com', paths: ['/oauth/'] }, { host: 'chatgpt.com', paths: ['/codex/', '/oauth/'] }],
  anthropic: [{ host: 'console.anthropic.com', paths: ['/oauth/'] }, { host: 'claude.ai', paths: ['/oauth/'] }],
  google: [{ host: 'accounts.google.com', paths: ['/o/oauth2/', '/signin/oauth/'] }],
  github: [{ host: 'github.com', paths: ['/login/'] }],
  microsoft: [{ host: 'login.microsoftonline.com', paths: ['/oauth2/', '/common/oauth2/', '/organizations/oauth2/', '/consumers/oauth2/'] }, { host: 'login.live.com', paths: ['/oauth20_'] }],
  x: [{ host: 'x.com', paths: ['/i/oauth2/'] }, { host: 'api.x.com', paths: ['/2/oauth2/', '/oauth2/'] }],
  gitlab: [{ host: 'gitlab.com', paths: ['/oauth/'] }],
  discord: [{ host: 'discord.com', paths: ['/oauth2/'] }],
};

const PROVIDER_ALIASES: Record<string, string> = {
  openai: 'openai', opencodex: 'openai', codex: 'openai',
  anthropic: 'anthropic', claude: 'anthropic',
  google: 'google', gemini: 'google',
  github: 'github', 'github-copilot': 'github', copilot: 'github',
  microsoft: 'microsoft', azure: 'microsoft',
  x: 'x', twitter: 'x',
  gitlab: 'gitlab', discord: 'discord',
};

function providerKey(value?: string) {
  const normalized = (value || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
  if (PROVIDER_ALIASES[normalized]) return PROVIDER_ALIASES[normalized];
  if (normalized.includes('openai')) return 'openai';
  if (normalized.includes('anthropic') || normalized.includes('claude')) return 'anthropic';
  if (normalized.includes('google') || normalized.includes('gemini')) return 'google';
  if (normalized.includes('github') || normalized.includes('copilot')) return 'github';
  if (normalized.includes('microsoft') || normalized.includes('azure')) return 'microsoft';
  return '';
}

/** Only well-known HTTPS authorization endpoints are rendered as external links. */
export function safeAuthorizationUrl(rawUrl?: string, provider?: string): string | null {
  if (!rawUrl) return null;
  const key = providerKey(provider);
  const rules = PROVIDER_AUTH_RULES[key];
  if (!rules) return null;
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return null;
    const allowed = rules.some((rule) => url.hostname.toLowerCase() === rule.host && rule.paths.some((prefix) => url.pathname.startsWith(prefix)));
    return allowed ? url.href : null;
  } catch {
    return null;
  }
}

function utcDateString(date: Date) {
  return date.toISOString().slice(0, 10);
}

function defaultUtcDateRange() {
  const today = new Date();
  const to = utcDateString(today);
  const fromDate = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - 6));
  return { dateFrom: utcDateString(fromDate), dateTo: to };
}

function secureRequestKey() {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi?.randomUUID) return `research:${cryptoApi.randomUUID()}`;
  if (cryptoApi?.getRandomValues) {
    const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
    return `research:${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
  }
  throw new Error('Secure request IDs are unavailable in this browser.');
}

function engineLabel(engine: ResearchEngineId) {
  return engine === 'codex' ? 'Codex' : 'OpenCode';
}

/** "Codex · GPT-6 Luna · medium": the engine, the model that made the pass and its reasoning level when known. */
export function turnAnswerLabel(turn: Pick<ChatTurn, 'engine' | 'model' | 'effort'>, engines: readonly { id: ResearchEngineId; models: readonly { id: string; name: string }[] }[]) {
  const model = turn.model ? engines.find(engine => engine.id === turn.engine)?.models.find(item => item.id === turn.model)?.name || turn.model : '';
  return [engineLabel(turn.engine), model, turn.effort].filter(Boolean).join(' · ');
}

function hasOAuthMethod(method: { type: string; label: string }) {
  return /oauth/i.test(`${method.type} ${method.label}`);
}

function approvedGmailLabelIds(snapshot: ResearchEnginesResponse | null) {
  return (snapshot?.scope.gmail.labelIds || []).filter((labelId) => /^Label_[A-Za-z0-9_-]+$/.test(labelId));
}

function mergeTrace(traces: ResearchTrace[], next: ResearchTrace) {
  const index = traces.findIndex((trace) => trace.id === next.id);
  const merged = index < 0
    ? [...traces, next]
    : traces.map((trace, currentIndex) => currentIndex === index ? next : trace);
  return merged;
}

function LoginState({ session, providerId, codeValue, onCodeChange, onContinue, onCancel, busy }: {
  session: PendingLogin;
  providerId?: string;
  codeValue: string;
  onCodeChange: (value: string) => void;
  onContinue: () => void;
  onCancel: () => void;
  busy: boolean;
}) {
  const safeUrl = safeAuthorizationUrl(session.url, providerId);
  return (
    <div className="research-login-state" role="status">
      <div className="research-login-state-copy">
        <LoaderCircle size={15} className="research-spin" aria-hidden="true" />
        <div>
          <strong>Sign-in is waiting for authorization</strong>
          <p>{session.message || 'Complete sign-in in the provider window, then check the status here.'}</p>
        </div>
      </div>
      {session.code && <p className="research-device-code"><span>Sign-in code</span><code>{session.code}</code></p>}
      {safeUrl ? <a href={safeUrl} target="_blank" rel="noopener noreferrer" className="research-auth-link">
        <ExternalLink size={14} aria-hidden="true" />Open provider sign-in
      </a> : session.url ? <p className="research-inline-warning">The returned URL is not on the HTTPS sign-in allowlist, so it will not be opened.</p> : null}
      {session.loginId && <details className="research-callback-details">
        <summary>Returned callback code?</summary>
        <label>
          Authorization code
          <input value={codeValue} onChange={(event) => onCodeChange(event.target.value)} maxLength={2_000} autoComplete="off" spellCheck={false} />
        </label>
      </details>}
      <div className="research-login-actions">
        <button type="button" onClick={onContinue} disabled={busy} className="research-button research-button-secondary">{busy ? 'Checking…' : codeValue.trim() ? 'Submit code' : 'Check sign-in'}</button>
        <button type="button" onClick={onCancel} disabled={busy} className="research-text-button">Cancel sign-in</button>
      </div>
    </div>
  );
}

/** `numbered`: the sources the answer cites, 1..N in the order it names them; the answer's markers show the same numbers.
 * Other lists carry no number, since nothing in the answer points to them. */
function CitationList({ citations, pictures, onOpenCitation, heading = 'Sources', numbered = false }: { citations: ResearchCitation[]; pictures?: boolean; onOpenCitation: (citation: ResearchCitation) => void; heading?: string | null; numbered?: boolean }) {
  const { shown, more, end } = useGrowingRows(citations.length);
  if (!citations.length) return null;
  return <section className="research-citations" aria-label="Research sources">
    {heading !== null && <h4>{heading} <span>{citations.length}</span></h4>}
    <ul>{citations.slice(0, shown).map((citation, index) => <li key={`${citation.provider}:${citation.id}:${index}`}>
      <button type="button" onClick={() => onOpenCitation(citation)} title={`Open in ${citation.provider === 'gmail' ? 'Gmail' : citation.provider === 'news' ? 'Global Feed' : citation.provider === 'map' ? 'Map' : citation.provider === 'memory' ? 'Memory' : 'X'}`}>
        {numbered && <span className="research-citation-number" aria-label={`Source ${index + 1}`}>{index + 1}</span>}
        <span className="research-citation-copy"><strong>{decodeHtmlText(citation.title)}</strong><small>{[citationPublisher(citation), citation.provider === 'gmail' ? 'Gmail' : citation.provider === 'news' ? (citation.author ? '' : 'News') : citation.provider === 'map' ? 'Map' : citation.provider === 'memory' ? (citationAuthor(citation.author) === 'Unified Memory' ? '' : 'Memory') : 'X', citation.date ? citationDate(citation.date) : ''].filter(Boolean).join(' · ')}</small></span>
        {pictures && citation.provider === 'news' && citation.image && /^https:\/\//i.test(citation.image) && <img className="research-source-image" decoding="async" src={generatedImageUrl(citation.image)||`/api/connectors/research/image?url=${encodeURIComponent(citation.image)}`} alt="" loading="lazy" referrerPolicy="same-origin" onError={event => { event.currentTarget.hidden = true; }} />}
      </button>
    </li>)}{more && <li key="more" ref={end} style={{ border: 0 }} aria-hidden="true" />}</ul>
  </section>;
}

/** "Stop at a date" in the Sources picker (owner, 7 Dec 2026): the app's own research tools stop at the end of the day. */
function AsOfField({ value, disabled, onChange }: { value?: string; disabled: boolean; onChange(day: string | undefined): void }) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', today = zoneDay(Date.now(), zone);
  return <div className="research-asof-field">
    <label className="research-field"><span>Stop at a date</span><DateField aria-label="Research as of" value={value || ''} max={today} disabled={disabled} onValueChange={next => onChange(validAsOfDay(next, Date.now(), zone))} /></label>
    <p>Feed, Memory, filing and price searches stop at that day. Web search can’t; later or undated sources are named.</p>
    {value && <button type="button" className="research-quick-link" disabled={disabled} onClick={() => onChange(undefined)}>Use today’s sources</button>}
  </div>;
}

const SOURCES_OPEN_KEY = 'gods-eye.research.sources-open';
const readSourcesOpen = () => { try { return globalThis.localStorage?.getItem(SOURCES_OPEN_KEY) === '1'; } catch { return false; } };

/** The sources of an answer (owner, 6 and 22 Dec 2026): one entry with the count and, where a check found one, the fault;
 * closed by default and kept as last chosen. Open, it lists the sources the answer cites, numbered as in the text, then
 * what the checks of links, quotes and figures say. With a run card, the card keeps the steps and retrieved sources. */
function ResearchSources({ answer, cited, retrieved, traces, state, updates, beside = false, onOpenCitation }: { answer: string; cited: ResearchCitation[]; retrieved: ResearchCitation[]; traces: ChatTurn['traces']; state: ChatTurn['state']; /** What the model said while it worked, when no run card keeps it. */ updates?: React.ReactNode; /** The full view shows the list in its own column, always open. */ beside?: boolean; onOpenCitation(citation: ResearchCitation): void }) {
  const [open, setOpen] = useState(readSourcesOpen), [wasOpen, setWasOpen] = useState(open), [found, setFound] = useState<CitationFindings | null>(null);
  const body = useId();
  const completed = state === 'completed';
  const others = completed ? retrieved.filter(citation => !cited.includes(citation)) : retrieved;
  const count = completed ? cited.length : retrieved.length;
  if (!(completed && cited.length) && !others.length && !traces.length && !updates) return null;
  const sources = count > 0 || !traces.length ? `${count} ${count === 1 ? 'source' : 'sources'}` : '';
  // Beside the answer the steps have their own line in the list, so the heading counts the sources only.
  const name = [sources, traces.length && !(beside && sources) ? `${traces.length} ${traces.length === 1 ? 'step' : 'steps'}` : ''].filter(Boolean).join(' · ');
  const fault = found && [found.broken ? `${found.broken} ${found.broken === 1 ? 'link' : 'links'} broken` : '', found.notFound ? `${found.notFound} ${found.notFound === 1 ? 'quote' : 'quotes'} not found` : ''].filter(Boolean).join(' · ');
  const title = <>{name}{fault && <em> · {fault}</em>}</>;
  const shown = beside || open, drawn = shown || wasOpen;
  const list = <div className="research-sources-body" id={body} hidden={!shown}>
    {drawn && completed && <CitationList numbered pictures heading={null} citations={cited} onOpenCitation={onOpenCitation} />}
    {others.length > 0 && <OnOpen className="research-explored-sources" summary={<>{completed ? 'Also retrieved, not cited' : 'Retrieved so far, relevance not confirmed'} · {others.length}</>}><CitationList heading={null} citations={others} onOpenCitation={onOpenCitation} /></OnOpen>}
    {traces.length > 0 && <OnOpen className="research-explored-sources research-sources-trace" summary={<>Steps · {traces.length}</>}><TraceList traces={traces} /></OnOpen>}
    {updates}
    {/* Each part that loads late has a frame of its own: two in one frame take each other away while the second loads. */}
    {completed && cited.length > 0 && <React.Suspense fallback={null}><CitationCheck text={answer} citations={cited} auto onOpenCitation={onOpenCitation} onFindings={setFound} /></React.Suspense>}
    {completed && cited.length > 0 && <React.Suspense fallback={null}><FigureCheck text={answer} citations={cited} /></React.Suspense>}
  </div>;
  if (beside) return <aside className="research-sources-section research-sources-beside" aria-label="Sources of this answer"><h4>{title}</h4>{list}</aside>;
  const toggle = () => { const next = !open; setOpen(next); if (next) setWasOpen(true); try { globalThis.localStorage?.setItem(SOURCES_OPEN_KEY, next ? '1' : '0'); } catch { /* kept for this view */ } };
  return <section className="research-sources-section" aria-label="Sources">
    <button type="button" className="research-end-button" aria-expanded={open} aria-controls={body} onClick={toggle}><span>{title}</span><ChevronDown size={14} aria-hidden="true" /></button>
    {list}
  </section>;
}

export const ResearchTurnView = React.memo(function ResearchTurnView({ runCard, turn, richMedia, onOpenCitation, onEditQuestion, onRetry, onDecide, visualPlacement='inline', onShowAnswerVisuals, activeVisual=false, onActivateVisual, largeDrawing, onEnlargeDrawing, documentFallback, formatTurnError, assistantLabel }: {
  turn: ChatTurn; assistantLabel?: string; richMedia: boolean; visualPlacement?: 'inline' | 'workspace' | 'document'; onShowAnswerVisuals?(): void; /** The code of the drawing here that has the whole view. */ largeDrawing?: string; onEnlargeDrawing?(turnId: string, code: string | null): void; onOpenCitation(citation: ResearchCitation): void; onEditQuestion?(text: string): void; /** The last question failed: ask it once more. */ onRetry?(question: string): void; /** The person decides on a run of steps; absent while something runs. */ onDecide?: FlowDecide;
  runCard?: {surface: RunCardSurface; pendingRequests: number; onStop?(): void; onReview?(): void}; activeVisual?: boolean; onActivateVisual?(id: string): void; documentFallback?: React.ReactNode; formatTurnError?(error: string, restored?: boolean, state?: ChatTurn['state']): string;
}) {
  const cited = useMemo(() => turn.state === 'completed' ? citedSources(turn.answer, turn.citations) : [], [turn.state, turn.answer, turn.citations]);
  const numbers = useMemo(() => cited.length ? sourceNumbers(cited) : null, [cited]);
  const withRunCard = Boolean(runCard && turn.startedAt);
  // A complete answer that did not pass one check stays complete; the check is named under it (F-464).
  const warnings = turn.state === 'completed' ? answerWarnings(turn.traces) : [];
  const steps = useMemo(() => answerWarnings(turn.traces).length ? turn.traces.filter(trace => trace.tool !== ANSWER_CHECK_TOOL) : turn.traces, [turn.traces]);
  const displayMessages=turn.state==='completed'?(turn.messages||[]).filter(item=>!(item.kind==='assistant'&&item.phase==='final_answer'&&normalizeSourceCitationLinks(item.text)===turn.answer)):(turn.messages||[]);
  const finalMessageId=turn.messages?.find(item=>item.kind==='assistant'&&item.phase==='final_answer'&&normalizeSourceCitationLinks(item.text)===turn.answer)?.id||turn.id+':answer';
  const showAnswer = !displayMessages.some(item => item.kind === 'assistant' && item.text === turn.answer);
  const hasScene = (text: string) => splitAnswerVisuals(scenePresentationText(text)).visuals.some(item => item.language === 'godseye-scene');
  const sceneMessageId = showAnswer && hasScene(turn.answer) ? undefined : [...displayMessages].reverse().find(item => item.kind === 'assistant' && item.phase !== 'commentary' && hasScene(item.text))?.id;
  const sceneContext = visualPlacement !== 'workspace' && turn.state === 'completed' ? {turn, active:activeVisual, onActivate:() => onActivateVisual?.(turn.id), largeCode:largeDrawing, onEnlarge:onEnlargeDrawing&&((code:string|null)=>onEnlargeDrawing(turn.id,code)), fallback:documentFallback} : undefined;
  const beside = visualPlacement === 'document' && turn.state === 'completed' && cited.length > 0;
  const answered = turn.state === 'completed';
  // What the model said while it worked belongs to the steps of a finished answer, not above it.
  const said = (message: ResearchMessage) => message.kind === 'assistant' && message.phase === 'commentary' && Boolean(message.text.trim());
  const updates = answered ? displayMessages.filter(said) : [], shownMessages = updates.length ? displayMessages.filter(message => !said(message)) : displayMessages;
  const updatesView = updates.length ? <OnOpen className="research-explored-sources research-commentary-history" summary={<>Research updates · {updates.length}</>}><ResearchMessageList messages={updates} running={false} citations={turn.citations} onOpenCitation={onOpenCitation} richMedia={false} visualPlacement={visualPlacement} assistantLabel={null} /></OnOpen> : null;
  const label = assistantLabel || engineLabel(turn.engine), closing = displayMessages.some(item => item.id === finalMessageId) || showAnswer;
  const run = runCard && turn.startedAt ? <React.Suspense fallback={null}><ResearchRunCard surface={runCard.surface} state={turn.state} traces={steps} stepTimes={turn.stepTimes} startedAt={turn.startedAt} finishedAt={turn.finishedAt} progress={turn.progress} citations={turn.citations} agents={turn.agents} pendingRequests={turn.state==='running'?runCard.pendingRequests:0} onReview={runCard.onReview} warned={warnings.length>0} onOpenCitation={onOpenCitation} citedCount={turn.state==='completed'?cited.length:undefined} details={<>{steps.length>0&&<TraceList traces={steps}/>}{updatesView}{/* A retrieved source is not a confirmed or cited one: the card keeps the two apart. */}{turn.state==='completed'?<CitationList heading="Retrieved · not cited in the answer" citations={turn.citations.filter(citation => !cited.includes(citation))} onOpenCitation={onOpenCitation}/>:<CitationList heading="Retrieved candidates · relevance not confirmed" citations={turn.citations} onOpenCitation={onOpenCitation}/>}</>}/></React.Suspense> : null;
  return <article className="research-turn" data-research-turn={turn.id} data-sources={beside ? 'beside' : undefined}><SourceNumberContext.Provider value={numbers}>
    <div className="research-user-message"><span>You</span><p>{turn.question}</p>{onEditQuestion && <button type="button" className="research-text-button" onClick={() => onEditQuestion(turn.question)}>Edit as new turn</button>}{turn.contextLabel && <small>Attached: {turn.contextLabel}</small>}{turn.asOf && <small>As of {asOfWords(turn.asOf)}</small>}</div>
    {withRunCard ? turn.state !== 'completed' && run : turn.state==='running'&&turn.progress&&<div className="research-live-progress" role="status" aria-label="Research progress"><LoaderCircle size={14} className="research-spin" aria-hidden="true"/><div><strong>{({preparing:'Preparing research',searching:'Searching sources',reading:'Reading sources',responding:'Receiving model output',working:'Research is running'})[turn.progress.phase]}</strong><span>{Math.floor(turn.progress.elapsedMs/60000)}:{String(Math.floor(turn.progress.elapsedMs/1000)%60).padStart(2,'0')} elapsed{turn.progress.limitMs === undefined ? '' : ` · ${Math.round(turn.progress.limitMs/60000)} min maximum`}</span><small>{turn.progress.lastActivity}{turn.progress.quietMs>=20000?' · Waiting for the next observed update':''}</small></div></div>}
    {turn.state === 'running' && turn.flow && turn.intelWorkflow && stepNow(turn.flow, turn.intelWorkflow) && <p className="flow-now" role="status">Works on: {stepNow(turn.flow, turn.intelWorkflow)}</p>}
    {!!turn.agents?.length && <AgentActivity agents={turn.agents.map(agent => turn.state !== 'running' && (agent.state === 'running' || agent.state === 'queued') ? { ...agent, state: turn.state === 'completed' ? 'failed' : turn.state } : agent)} running={turn.state === 'running'} />}
    {!!shownMessages.length && <ResearchMessageList assistantLabel={label} closedBy={answered?finalMessageId:undefined} sourceMedia={turn.state==='completed'?turn.view:undefined} visualPlacement={visualPlacement} richMedia={richMedia} messages={shownMessages} running={turn.state === 'running'} outcome={turn.state} citations={turn.citations} onOpenCitation={onOpenCitation} sceneContext={sceneContext} sceneMessageId={sceneMessageId} />}
    {turn.state === 'completed' && showAnswer && <ResearchMessageList sourceMedia={turn.view} visualPlacement={visualPlacement} richMedia={richMedia} assistantLabel={label} closedBy={finalMessageId} sceneMessageId={finalMessageId} messages={[{id:finalMessageId,kind:'assistant',phase:'final_answer',state:'completed',text:turn.answer}]} running={false} outcome={turn.state} citations={turn.citations} onOpenCitation={onOpenCitation} sceneContext={sceneMessageId ? undefined : sceneContext}/> }
    {visualPlacement === 'document' && activeVisual && turn.state === 'completed' && !hasScene(turn.answer) && !sceneMessageId && documentFallback}
    {/* With a run card, progress is shown there; this one only carries live partial text. */}
    {turn.state === 'running' && !turn.messages?.some(item => item.text.trim()) && !(runCard&&turn.startedAt&&!turn.streamedText) && <div className="research-assistant-message"><div className="research-assistant-label">Working</div>{turn.streamedText ? <><span className="research-partial-label">Live response · not final</span><ResearchAnswer visualPlacement={visualPlacement} automaticVisuals={false} text={turn.streamedText} citations={[]} onOpenCitation={onOpenCitation} /></> : <p className="research-thinking">Retrieving approved sources…</p>}</div>}
    {(turn.state === 'cancelled' || turn.state === 'failed') && turn.streamedText && !turn.messages?.length && <div className="research-assistant-message research-partial-response"><div className="research-assistant-label">Partial response · not final</div><ResearchAnswer visualPlacement={visualPlacement} automaticVisuals={false} text={turn.streamedText} citations={[]} onOpenCitation={onOpenCitation} /></div>}
    {visualPlacement === 'workspace' && onShowAnswerVisuals && [turn.answer, ...(turn.messages || []).filter(message => message.kind === 'assistant').map(message => message.text)].some(text => splitAnswerVisuals(scenePresentationText(text)).visuals.some(visual=>visual.language!=='godseye-scene')) && <button type="button" className="research-button research-button-secondary" onClick={onShowAnswerVisuals}>Show answer visuals →</button>}
    {/* One row closes an answer: its sources, how long it took with every step, who wrote it, Copy. What opens stands below it. */}
    {answered ? <>{beside && <ResearchSources updates={withRunCard ? undefined : updatesView} answer={turn.answer} cited={cited} retrieved={withRunCard ? [] : turn.citations} traces={withRunCard ? [] : steps} state={turn.state} beside={beside} onOpenCitation={onOpenCitation} />}<div className="research-end">{!beside && <ResearchSources updates={withRunCard ? undefined : updatesView} answer={turn.answer} cited={cited} retrieved={withRunCard ? [] : turn.citations} traces={withRunCard ? [] : steps} state={turn.state} beside={beside} onOpenCitation={onOpenCitation} />}{run}
      {closing && <div className="research-end-tools"><span className="research-assistant-label">{label}</span><CopyMessage text={turn.answer} kind="assistant" /></div>}</div></>
      : !withRunCard && <ResearchSources answer={turn.answer} cited={cited} retrieved={withRunCard ? [] : turn.citations} traces={withRunCard ? [] : steps} state={turn.state} beside={beside} onOpenCitation={onOpenCitation} />}
    {turn.state === 'completed' && turn.asOf && <AsOfCheck asOf={turn.asOf} citations={cited} onOpenCitation={onOpenCitation} />}
    {turn.error && <div className={`research-turn-outcome research-outcome-${turn.state}`} role={turn.state === 'failed' ? 'alert' : 'status'}>
      <p>{formatTurnError?.(turn.error,turn.restored,turn.state)??turn.error}</p>
      {onRetry && !(onDecide && turn.flow?.state === 'stopped') && <button type="button" className="ge-btn ge-btn-small" onClick={() => onRetry(turn.question)}>Try again</button>}
    </div>}
    {turn.flow && turn.intelWorkflow && onDecide && <FlowDecision turnId={turn.id} run={turn.flow} plan={turn.intelWorkflow} onDecide={onDecide} />}
    {warnings.map(warning => <p key={warning} className="research-turn-outcome research-outcome-warning" role="status">{warning}</p>)}
    {turn.state === 'completed' && !warnings.length && !(runCard&&turn.startedAt) && <span className="research-outcome-completed sr-only">Completed</span>}
  </SourceNumberContext.Provider></article>;
});

/** Questions to start with fill the composer; nothing runs until Send. A "…" is the part the person finishes. */
type Starter = [label: string, template: string];
const INTEL_STARTERS: Starter[] = [
  ['Plan research on a topic', 'Make a research plan for … using my news and Unified Memory.'],
  ['Compare how outlets cover a story', 'Compare how different outlets report … and show where they disagree.'],
  ['Trace a connection', 'How are … and … connected? Show the evidence for each link.'],
];
const same = (text: string): Starter => [text, text];
const NEURAL_STARTERS = ['What connects the largest groups here?', 'What was added since yesterday?', 'Which links rest on one source only?'].map(same);
const MAP_STARTERS = ['What stands out in this view?', 'What changed here since yesterday?'].map(same);
const FEED_STARTERS = ['What matters most in the news right now?', 'What changed since yesterday?'].map(same);
const MAIL_STARTERS: Starter[] = [same('Which messages still wait for my answer?'), ['Find a message about a subject', 'Find the messages about … and say what was agreed.']];
const X_STARTERS: Starter[] = [['See what people say about a subject', 'What are people saying about … on X today?']];

/** A Stock Desk turn is keyed 'stock:<view>:<symbol>' (FeedWorkbench). A symbol the model moves the desk to opens the
 * desk's asset view for it (stock-desk index.tsx, researchSymbol), so the turn moves with it and its result stays shown.
 * Without a Stock Desk host the key's view is 'overview' and stays so. 3 Dec 2026: 'stock:NVDA' matched no view and
 * hid the result. */
export function stockContextKey(current:string|undefined,symbol:string){
 if (current?.startsWith('stock:portfolio:') || /:drawings:[a-f0-9]{16}$/.test(current||'')) return current;
 const view=current?.startsWith('stock:overview:')?'overview':'asset';
 return `stock:${view}:${symbol}`;
}

const RESEARCH_WORK: Record<string, string> = { 'intel-search': 'Intel Search answer', 'world-map': 'Ask Map answer', 'neural-map': 'Neural Map analysis', 'global-feed': 'Ask Feed answer', 'external-apps': 'External Apps research', 'report-studio': 'Report Studio research', alco: 'Stock Desk research' };
export default function ResearchPanel({ active, feed, prefill, onClose, onManageGrants, onOpenCitation, client = defaultResearchClient, workspaceActions, expanded, onToggleExpanded, onPanelAction, onMapAction, deskContext,onMarketSymbol,contextKey,connectionRevision = 0, onRunningChange, onWorkspaceSnapshot, workspaceCommand, onChats, workspaceLayout, workspaceActivity, visualPlacement, cohesiveAnswer=false, documentFallback, onShowAnswerVisuals, initialConversationId, restoreLastConversation = true, domId, workspaceLabel, emptyState, initialMediaMode, formatTurnError, draftHolder }: Props) {
  /** The drawing that the reader opened over the whole view; else each drawing stands in its answer. */
  const [largeDrawing,setLargeDrawing]=useState<{turnId:string;code:string}|null>(null);
  const [selectedVisualTurn, setSelectedVisualTurn] = useState<string | null>(null);
  const [memoryCitation, setMemoryCitation] = useState<ResearchCitation | null>(null);
  const citationOpenerRef = useRef(onOpenCitation);
  const memoryHandledByFeature = useRef(feed?.surface === 'neural');
  memoryHandledByFeature.current = feed?.surface === 'neural';
  const panelRootRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => { citationOpenerRef.current = onOpenCitation; }, [onOpenCitation]);
  const openTurnCitation = useCallback((citation: ResearchCitation) => {
    if (citation.provider === 'memory' && !memoryHandledByFeature.current) setMemoryCitation(citation);
    else citationOpenerRef.current(citation);
  }, []);
  const intelMode = feed?.surface === 'intel';
  const mapMode = feed?.surface === 'map';
  const neuralMode = feed?.surface === 'neural';
  const workspaceName = workspaceLabel || (intelMode ? 'Intel Search' : neuralMode ? 'Neural Map' : mapMode ? 'World Map' : feed ? 'Global Feed' : 'External Apps');
  const chatStorageKey = intelMode && feed?.workspaceKey ? `intel-research-last-chat:${feed.workspaceKey}` : intelMode ? 'intel-search-last-research-chat' : neuralMode ? `neural-map-last-research-chat:${feed?.workspaceKey || 'default'}` : mapMode ? 'world-map-last-research-chat' : 'global-feed-last-research-chat';
  const rememberedChat = () => { try { if(!feed)return null;const current=window.localStorage.getItem(chatStorageKey);if(current!==null)return current;if(intelMode&&feed.workspaceKey==='intel-search'){const legacy=window.localStorage.getItem('intel-search-last-research-chat');if(legacy){try{window.localStorage.setItem(chatStorageKey,legacy);}catch{/* Legacy identity still restores when persistence is unavailable. */}return legacy;}}return null; } catch { return null; } };
  const [chatRestoration, setChatRestoration] = useState<{ key: string; status: 'loading' | 'ready' | 'failed'; error?: string }>(() => ({ key: chatStorageKey, status: rememberedChat() ? 'loading' : 'ready' }));
  const [chatRestoreVersion, setChatRestoreVersion] = useState(0);
  const chatRestoreController = useRef<AbortController | null>(null);
  const restoringChat = Boolean(feed && (chatRestoration.key !== chatStorageKey || chatRestoration.status === 'loading'));
  const chatRestoreFailed = Boolean(feed && chatRestoration.key === chatStorageKey && chatRestoration.status === 'failed');
  const [richMedia, setRichMedia] = useState(() => { if (initialMediaMode) return initialMediaMode === 'rich'; try { return window.localStorage.getItem('research-rich-media-v1') === 'true'; } catch { return false; } });
  const [generatedImages,setGeneratedImages]=useState(false);
  const updateRichMedia = (value: boolean) => { setRichMedia(value); try { window.localStorage.setItem('research-rich-media-v1', String(value)); } catch { /* optional preference */ } };
  const [snapshot, setSnapshot] = useState<ResearchEnginesResponse | null>(() => client.peekEngines?.() || null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState('');
  const selectionWorkspace=workspaceName+(deskContext?':'+deskContext.desk:'');
  const rememberedSelection=useMemo(()=>{try{return readResearchSelection(window.localStorage,selectionWorkspace);}catch{return null;}},[selectionWorkspace]);
  const [engineId, setEngineId] = useState<ResearchEngineId>(rememberedSelection?.engine||'codex');
  useResearchDiscoveryRecovery(client, engineId, active);
  const [modelId, setModelId] = useState(rememberedSelection?.model||'');
  const [effortId, setEffortId] = useState(rememberedSelection?.effort||'');
  const selectionScope=useRef(selectionWorkspace),skipSelectionSave=useRef(false);
  useEffect(()=>{if(selectionScope.current===selectionWorkspace)return;selectionScope.current=selectionWorkspace;skipSelectionSave.current=true;setEngineId(rememberedSelection?.engine||'codex');setModelId(rememberedSelection?.model||'');setEffortId(rememberedSelection?.effort||'');},[selectionWorkspace,rememberedSelection]);
  const [selectionSaveError,setSelectionSaveError]=useState('');
  useEffect(()=>{if(skipSelectionSave.current){skipSelectionSave.current=false;return;}if(!modelId)return;try{saveResearchSelection(window.localStorage,selectionWorkspace,{version:1,engine:engineId,model:modelId,effort:effortId});setSelectionSaveError('');announceResearchSelection(selectionWorkspace);}catch{setSelectionSaveError('Your model choice is available for this session, but its save could not be confirmed.');}},[selectionWorkspace,engineId,modelId,effortId]);
  useEffect(()=>onResearchSelection(selectionWorkspace,()=>{const next=readResearchSelection(window.localStorage,selectionWorkspace);if(!next)return;setEngineId(next.engine);setModelId(next.model);setEffortId(next.effort);}),[selectionWorkspace]);
  const [providerSelection, setProviderSelection] = useState<ProviderSelection>({ gmail: false, x: false });
  const [selectedGmailLabel, setSelectedGmailLabel] = useState('');
  const [dateRange, setDateRange] = useState(defaultUtcDateRange);
  const [externalProcessingConfirmed, setExternalProcessingConfirmed] = useState(true);
  const [isRunning, setIsRunning] = useState(false);
  const [question, setQuestion] = useState(() => draftHolder?.current?.question ?? '');
  const [dictating, setDictating] = useState(false);
  const [mode, setMode] = useState<'default' | 'plan'>('default');
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const [pluginToolIds, setPluginToolIds] = useState<string[]>([]);
  const [pluginApprovals, setPluginApprovals] = useState<ResearchPluginApproval[]>([]);
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [nativeQuestion, setNativeQuestion] = useState<ResearchQuestion | null>(null);
  useEffect(() => { setPluginToolIds([]); }, [engineId]);
  useEffect(() => { void LateDateField.preload(); void ResearchRunCard.preload(); }, []);
  const questionRef = useRef<HTMLTextAreaElement>(null);
  const [mail, setMail] = useState<{ ref: GmailSelection; label: string } | null>(null);
  const [attachedContext, setAttachedContext] = useState<{ label: string; text: string } | null>(() => draftHolder?.current?.context ?? null);
  const [attachments, setAttachments] = useState<ResearchAttachment[]>(() => draftHolder?.current?.attachments ?? []);
  const keepOpeningDraft = useRef(Boolean(draftHolder?.current));
  useEffect(() => { if (draftHolder) draftHolder.current = question || attachedContext || attachments.length ? { question, context: attachedContext, attachments } : null; }, [draftHolder, question, attachedContext, attachments]);
  const [retainAttachmentAnalysis,setRetainAttachmentAnalysis] = useState(false);
  const [retainPrivateTurn,setRetainPrivateTurn] = useState(false);
  useEffect(()=>setRetainAttachmentAnalysis(false),[attachments]);
  const [uploading, setUploading] = useState(false);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadRef = useRef<AbortController | null>(null);
  const attachmentRef = useRef<ResearchAttachment[]>([]);
  useEffect(() => { attachmentRef.current = attachments; }, [attachments]);
  useEffect(() => () => { uploadRef.current?.abort(); if (!draftHolder) for (const file of attachmentRef.current) void client.removeAttachment?.(file.id).catch(() => undefined); }, [client, draftHolder]);
  const attachFiles = async (files: File[]) => {
    if (isRunning || uploadRef.current || !files.length) return;
    if (!client.uploadAttachment) { setActionError('File attachments are unavailable in this client.'); return; }
    if (files.length + attachments.length > 8 || files.some(file => !file.size || file.size > 8 * 1024 * 1024) || files.reduce((sum, file) => sum + file.size, attachments.reduce((sum, file) => sum + file.size, 0)) > 20 * 1024 * 1024) { setActionError('Attach up to eight nonempty files, 8 MB each and 20 MB combined.'); return; }
    const controller = new AbortController(); uploadRef.current = controller;
    setUploading(true); setActionError(''); setSpeechFiles([]);
    let next = 0;
    try {
      for (const file of files) {
        const result = await client.uploadAttachment(file, controller.signal);
        if (controller.signal.aborted) { void client.removeAttachment?.(result.id).catch(() => undefined); break; }
        setAttachments(current => [...current, result]); next += 1;
      }
    } catch (error) { if (controller.signal.aborted) return; if (error instanceof ResearchReadError && error.code === 'speech-model-needed') setSpeechFiles(files.slice(next)); else setActionError(error instanceof Error ? error.message : 'File upload failed.'); }
    finally { if (uploadRef.current === controller) { uploadRef.current = null; setUploading(false); } }
  };
  // A file that the server could not remove goes back into its place, so the person can try again.
  const removeAttachment = (id: string) => {
    const at = attachments.findIndex(file => file.id === id), gone = attachments[at];
    setAttachments(current => current.filter(file => file.id !== id));
    void client.removeAttachment?.(id).catch(() => {
      if (!gone) return;
      setAttachments(current => current.some(file => file.id === id) ? current : [...current.slice(0, at), gone, ...current.slice(at)]);
      setActionError(`“${gone.name}” could not be removed. It is still attached.`);
    });
  };
  const clearAttachments = () => { uploadRef.current?.abort(); uploadRef.current = null; setUploading(false); for (const file of attachmentRef.current) void client.removeAttachment?.(file.id).catch(() => undefined); setAttachments([]); };
  const importedPrefillSequence = useRef(0);
  useEffect(() => {
    if (!prefill || !active || isRunning || prefill.sequence <= importedPrefillSequence.current) return;
    importedPrefillSequence.current = prefill.sequence;
    // Work sent from another feature starts its own chat; the last one stays in Chats.
    if (intelMode && (prefill.question || prefill.text || prefill.file || prefill.files?.length)) newChat();
    if (!feed && prefill.gmailSelection) {
      scopeInitializedRef.current = true;
      setProviderSelection({ gmail: false, x: false });
      setAttachedContext(null);
      setMail({ ref: prefill.gmailSelection, label: prefill.label });
    } else setMail(null);
    if (prefill.selection) {
      uiRevision.current += 1;
      setEngineId(prefill.selection.engine); setModelId(prefill.selection.model); setEffortId(prefill.selection.effort);
    }
    if (prefill.question) setQuestion(prefill.question.slice(0, QUESTION_LIMIT));
    if (prefill.text) setAttachedContext({ label: prefill.label.slice(0, 180), text: prefill.text.slice(0, 3000) });
    else if (prefill.file || prefill.files?.length) setAttachedContext(null);
    if (prefill.file || prefill.files?.length) {
      void attachFiles(prefill.files || [prefill.file!]);
    }
    if (active) questionRef.current?.focus();
  }, [active, prefill?.sequence, isRunning]);
  // An answer's "Next searches" fills this chat's composer; it never sends.
  useEffect(() => {
    const root = panelRootRef.current;
    if (!root) return;
    const take = (event: Event) => {
      const question = (event as CustomEvent<{ question?: unknown }>).detail?.question;
      if (typeof question !== 'string' || !question.trim() || isRunning) return;
      setQuestion(question.trim().slice(0, QUESTION_LIMIT));
      requestAnimationFrame(() => root.querySelector<HTMLTextAreaElement>('textarea')?.focus({ preventScroll: true }));
    };
    root.addEventListener('godseye:research-draft', take);
    return () => root.removeEventListener('godseye:research-draft', take);
  }, [isRunning]);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [savedConversation, setSavedConversation] = useState<SavedResearchConversation | null>(null);
  // A running answer is shown on the feature's sidebar row, and leaving its screen asks first (owner, 6 Dec 2026).
  const workHost = useFeatureHost();
  useRunningWork(isRunning, { label: RESEARCH_WORK[workHost.feature || ''] || 'Research answer', about: turns.at(-1)?.question, stop: () => abortRunRef.current('Stopped before leaving. No final answer was received.'),
    ended: () => { const turn = turns.at(-1), chat = savedConversation?.id;
      return turn?.state !== 'completed' && turn?.state !== 'failed' ? null : { title: turn.state === 'failed' ? 'An answer did not finish' : 'Your answer is ready', message: turn.question, failed: turn.state === 'failed', ...(chat && workHost.feature === 'intel-search' ? { data: { conversationId: chat } } : {}) }; } });
  useLayoutEffect(() => { setMemoryCitation(null); }, [savedConversation?.id, feed?.surface, active, contextKey, selectionWorkspace]);
  const [goal,setGoal]=useState<ResearchGoal|null>(null),[goalNotice,setGoalNotice]=useState(''),[goalBusy,setGoalBusy]=useState(false);
  const goalOwner=useRef<AbortController|null>(null);
  // A goal comes with an answer, or when the person types /goal: opening a chat starts no engine to read one.
  useEffect(()=>{setGoal(null);setGoalNotice('');setGoalBusy(false);goalOwner.current?.abort();goalOwner.current=null;return()=>{goalOwner.current?.abort();};},[savedConversation?.id]);
  const manageGoal=async(text:string)=>{
    const command=parseGoalCommand(text);if(!command)return;
    if(isRunning||goalOwner.current)throw Error('Wait for the active research or goal request to finish.');
    if(currentEngineId!=='codex'||!savedConversation)throw Error('Choose a saved Codex chat and send one message first. A goal belongs to its chat.');
    const owner=new AbortController();goalOwner.current=owner;setGoalBusy(true);const timer=window.setTimeout(()=>owner.abort(),30000);
    try{const result=await conversationClient.goal(savedConversation.id,command,owner.signal);if(owner.signal.aborted||goalOwner.current!==owner)return false;setGoal(result.goal);setGoalNotice(result.goal?'':'No goal is set.');setActionError('');return true;}
    finally{window.clearTimeout(timer);if(goalOwner.current===owner){goalOwner.current=null;setGoalBusy(false);}}
  };
  const [draftKey, setDraftKey] = useState<string>(() => crypto.randomUUID());
  const [chatsOpen, setChatsOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [instructions, setInstructions] = useState<ResearchPreferences>({ text: '', enabled: false });
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [instructionsBusy, setInstructionsBusy] = useState(false);
  const [instructionsError, setInstructionsError] = useState('');
  const [allowUiControl, setAllowUiControl] = useState(true);
  const [uiNotice, setUiNotice] = useState('');
  const undoUiRef = useRef<(() => void) | null>(null);
  const uiRevision = useRef(0);
  const workspaceId = savedConversation?.projectId || 'default';
  const workspaceRef = useRef(workspaceId);
  workspaceRef.current = workspaceId;
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setInstructions({ text: '', enabled: false }); setInstructionsError('');
    preferencesClient.read(workspaceId, controller.signal).then(value => { if (!controller.signal.aborted) setInstructions(value); }).catch(() => { if (!controller.signal.aborted) setInstructionsError('Workspace instructions could not be loaded.'); });
    return () => controller.abort();
  }, [active, workspaceId]);
  const saveInstructions = async (text: string, enabled: boolean) => {
    if (isRunning) return;
    const owner = workspaceId;
    setInstructionsBusy(true); setInstructionsError('');
    try { const value = await preferencesClient.save(owner, { text, enabled }); if (workspaceRef.current === owner) { setInstructions(value); setInstructionsOpen(false); setUiNotice('Instructions saved · apply on your next turn'); } }
    catch { if (workspaceRef.current === owner) setInstructionsError('Instructions were not saved. Try again.'); }
    finally { setInstructionsBusy(false); }
  };
  const savedConversationId = savedConversation?.id;
  useEffect(() => {
    if (!chatsOpen || !savedConversationId) return;
    const controller = new AbortController();
    conversationClient.read(savedConversationId, controller.signal).then(chat => {
      if (!controller.signal.aborted) setSavedConversation(current => current?.id === chat.id ? chat : current);
    }).catch(() => { /* The drawer reports unavailable history separately. */ });
    return () => controller.abort();
  }, [chatsOpen, savedConversationId]);
  useEffect(() => { onRunningChange?.(isRunning); }, [isRunning, onRunningChange]);
  const [actionError, setActionError] = useState('');
  // Recordings that wait for the speech model: they are attached when it is ready.
  const [speechFiles, setSpeechFiles] = useState<File[]>([]);
  const [pendingLogin, setPendingLogin] = useState<PendingLogin | null>(null);
  const [loginCode, setLoginCode] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginNotice, setLoginNotice] = useState('');
  const [openCodeProvider, setOpenCodeProvider] = useState('');
  const [openCodeMethod, setOpenCodeMethod] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'sources' | 'engine' | 'reasoning'>('sources');
  const [quickPicker, setQuickPicker] = useState<'sources' | null>(null);
  const quickPickerRef = useRef<HTMLDivElement>(null);
  const quickOpenerRef = useRef<HTMLElement | null>(null);
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const settingsCloseRef = useRef<HTMLButtonElement>(null);
  const pickerRef = useRef<HTMLElement>(null);
  const pickerOpenerRef = useRef<HTMLElement | null>(null);

  const ownerWindow = useOwnerWindow();
  const openSettings = (tab: 'sources' | 'engine' | 'reasoning') => {
    uiRevision.current += 1;
    setQuickPicker(null);
    const opener = ownerWindow.document.activeElement;
    pickerOpenerRef.current = isHTMLElement(opener) ? opener : null;
    setSettingsTab(tab);
    setSettingsOpen(true);
  };
  const closeSettings = () => {
    setSettingsOpen(false);
    (pickerOpenerRef.current || settingsButtonRef.current)?.focus();
  };
  const closeQuickPicker = () => {
    setQuickPicker(null);
    quickOpenerRef.current?.focus();
  };
  const toggleQuickPicker = (tab: 'sources') => {
    if (quickPicker === tab) { closeQuickPicker(); return; }
    uiRevision.current += 1;
    const opener = ownerWindow.document.activeElement;
    quickOpenerRef.current = isHTMLElement(opener) ? opener : null;
    setSettingsOpen(false);
    setQuickPicker(tab);
  };
  useEffect(() => {
    if (!active || !quickPicker) return;
    const picker = quickPickerRef.current, panel = panelRootRef.current;
    const anchor = picker?.parentElement;
    if (!picker || !panel || !anchor) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // The floating host can be much shorter than the desktop viewport.
        const available = anchor.getBoundingClientRect().top - panel.getBoundingClientRect().top - 12;
        picker.style.maxHeight = `${Math.max(48, Math.min(460, available))}px`;
      });
    };
    // Window resize still applies where ResizeObserver is unavailable.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(panel);
    observer?.observe(anchor);
    ownerWindow.addEventListener('resize', measure);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      ownerWindow.removeEventListener('resize', measure);
    };
  }, [active, quickPicker, ownerWindow]);
  useEffect(() => {
    if (!quickPicker) return;
    const dismiss = (event: PointerEvent) => {
      const target = event.target;
      if (isNode(target) && !quickPickerRef.current?.contains(target) && !(isElement(target) && target.closest('.research-composer-chip'))) setQuickPicker(null);
    };
    ownerWindow.document.addEventListener('pointerdown', dismiss);
    return () => ownerWindow.document.removeEventListener('pointerdown', dismiss);
  }, [quickPicker, ownerWindow]);
  useEffect(() => {
    if (active && settingsOpen) settingsCloseRef.current?.focus();
  }, [active, settingsOpen]);
  useEffect(() => {
    if (!settingsOpen) return;
    const dismiss = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && !pickerRef.current?.contains(target) && !(isElement(target) && target.closest('.research-composer-chip, .research-settings-toggle'))) setSettingsOpen(false);
    };
    ownerWindow.document.addEventListener('pointerdown', dismiss);
    return () => ownerWindow.document.removeEventListener('pointerdown', dismiss);
  }, [settingsOpen, ownerWindow]);

  const runControlRef = useRef<{ controller: AbortController; turnId: string; generation: number; text: ResearchTextBuffer } | null>(null);
  const preparingRef = useRef<AbortController | null>(null);
  /** `before`: the question that stood here when this chat began to open. What the person wrote since then stays. */
  const selectSavedConversation = (chat: SavedResearchConversation, created = false, keepDraft = false, before?: string) => {
    if (runControlRef.current || preparingRef.current) return;
    chatRestoreController.current?.abort();
    setChatRestoration({ key: chatStorageKey, status: 'ready' });
    if (!keepDraft) { clearAttachments(); setAttachedContext(null); setMail(null); }
    setSavedConversation(chat);
    if (!created || savedConversation) setDraftKey(created ? crypto.randomUUID() : chat.id);
    if (intelMode) { const applied = chat.turns.slice().reverse().find(turn => turn.intelWorkflow)?.intelWorkflow; if (applied) feed?.onRestoreWorkflow?.(applied); }
    setTurns(chat.turns.map(turn => ({ ...turn, streamedText: '', restored: true })));
    if (!keepDraft) setQuestion(current => before !== undefined && current !== before ? current : '');
    setActionError('');
    if (feed) { feed.onClear(); window.localStorage.setItem(chatStorageKey, chat.id); }
  };
  const openedConversation = useRef<string | null>(null);
  const openingConversation = useRef<{ id: string; question: string } | null>(null);
  useEffect(() => {
    if (!active || !initialConversationId || !/^[a-f0-9-]{36}$/i.test(initialConversationId) || isRunning || openedConversation.current === initialConversationId) return;
    if (openingConversation.current?.id !== initialConversationId) openingConversation.current = { id: initialConversationId, question };
    const { question: before } = openingConversation.current;
    chatRestoreController.current?.abort();
    const controller = new AbortController(); chatRestoreController.current = controller;
    setChatRestoration({ key: chatStorageKey, status: 'loading' });
    void conversationClient.read(initialConversationId, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])).then(chat => { if (!controller.signal.aborted) { selectSavedConversation(chat, false, keepOpeningDraft.current, before); keepOpeningDraft.current = false; openedConversation.current = initialConversationId; } }).catch(() => { if (!controller.signal.aborted) { setChatRestoration({ key: chatStorageKey, status: 'ready' }); setActionError('This saved investigation could not be opened. Your existing conversation is unchanged.'); } });
    return () => controller.abort();
  }, [active, initialConversationId, isRunning]);
  const forgetChat=()=>{window.localStorage.removeItem(chatStorageKey);if(intelMode&&feed?.workspaceKey==='intel-search')window.localStorage.removeItem('intel-search-last-research-chat');};
  const discardSavedConversation = () => {chatRestoreController.current?.abort();setChatRestoration({key:chatStorageKey,status:'ready'});clearAttachments();setSavedConversation(null);setDraftKey(crypto.randomUUID());setTurns([]);setAttachedContext(null);setMail(null);if(feed)forgetChat();};
  const [newChatNote, setNewChatNote] = useState({ count: 0, text: '' }), begunChat = turns.length > 0;
  useEffect(() => { if (begunChat) setNewChatNote(note => note.text ? { ...note, text: '' } : note); }, [begunChat]);
  const newChat = () => {
    if (runControlRef.current || preparingRef.current || isRunning) return;
    // The chat that this panel was opened with stays closed: the end of the next answer must not bring it back.
    openedConversation.current = initialConversationId || null;
    // A chat that is new already looks the same after the press: the start page comes in again, says so, and the field has
    // the caret (owner, 23 Dec 2026: "You can't create a new chat").
    setNewChatNote(note => ({ count: note.count + 1, text: savedConversation ? 'New chat. The last one is kept in your chats.' : 'New chat. Write your question below.' }));
    discardSavedConversation();
    setQuestion(''); setActionError(''); setChatsOpen(false); setSettingsOpen(false); setQuickPicker(null);
    feed?.onClear(); questionRef.current?.focus();
  };
  const conversationEndRef = useRef<HTMLDivElement>(null);
  const generationRef = useRef(0);
  const statusControllerRef = useRef<AbortController | null>(null);
  // While the server is starting (for example during the first database checkpoint after an install), discovery can
  // time out or not connect. That is not a permission failure: say so and retry by itself, with a growing delay.
  const [scopeRechecking, setScopeRechecking] = useState(false);
  const startupRetryRef = useRef<{ attempts: number; timer?: ReturnType<typeof setTimeout> }>({ attempts: 0 });
  const loadEnginesRef = useRef<(refresh?: boolean) => Promise<void>>(async () => {});
  const openCodeProviderRef = useRef(openCodeProvider);
  const scopeInitializedRef = useRef(false);

  useEffect(() => { openCodeProviderRef.current = openCodeProvider; }, [openCodeProvider]);

  // Before the first paint: a conversation read earlier is there in the first frame, not after a "Restoring" one.
  useLayoutEffect(() => {
    if (!feed) return;
    if (initialConversationId && /^[a-f0-9-]{36}$/i.test(initialConversationId)) return;
    if (!restoreLastConversation) { setChatRestoration({ key: chatStorageKey, status: 'ready' }); return; }
    const controller = new AbortController();
    chatRestoreController.current = controller;
    const chatId = rememberedChat();
    // The copy read earlier in this app session appears at once; the server read below refreshes it.
    const cached = chatId ? conversationClient.peek(chatId) : undefined;
    if (cached && !cached.archived && !preparingRef.current && !runControlRef.current) {
      setSavedConversation(cached); setDraftKey(cached.id); setTurns(cached.turns.map(turn => ({ ...turn, streamedText: '', restored: true })));
    }
    setChatRestoration({ key: chatStorageKey, status: chatId && !cached ? 'loading' : 'ready' });
    // With the earlier copy already shown, a slow refresh is not a failure: it simply keeps that copy.
    const timeout = chatId && !cached ? window.setTimeout(() => {
      if (!controller.signal.aborted) {
        setChatRestoration({ key: chatStorageKey, status: 'failed', error: 'Restoring this conversation timed out. Your saved conversation has not been removed.' });
        controller.abort();
      }
    }, 12_000) : null;
    if (chatId) conversationClient.read(chatId, controller.signal).then(chat => {
      if (controller.signal.aborted) return;
      if (chat.archived) throw new Error('This saved conversation is archived. Choose another saved chat or start a new conversation.');
      if (!preparingRef.current && !runControlRef.current && rememberedChat() === chatId) {
        if(intelMode&&feed?.workspaceKey==='intel-search'&&window.localStorage.getItem(chatStorageKey)===chat.id&&window.localStorage.getItem('intel-search-last-research-chat')===chat.id)window.localStorage.removeItem('intel-search-last-research-chat');
        setSavedConversation(chat); setDraftKey(chat.id); setTurns(chat.turns.map(turn => ({ ...turn, streamedText: '', restored: true })));
        if (intelMode) { const applied = chat.turns.slice().reverse().find(turn => turn.intelWorkflow)?.intelWorkflow; if (applied) feed?.onRestoreWorkflow?.(applied); }
      }
      setChatRestoration({ key: chatStorageKey, status: 'ready' });
    }).catch(error => {
      if (!controller.signal.aborted && !cached) setChatRestoration({ key: chatStorageKey, status: 'failed', error: error instanceof Error ? error.message : 'The saved conversation could not be restored.' });
    }).finally(() => { if (timeout !== null) window.clearTimeout(timeout); });
    return () => { if (timeout !== null) window.clearTimeout(timeout); controller.abort(); if (chatRestoreController.current === controller) chatRestoreController.current = null; };
  }, [Boolean(feed), chatStorageKey, chatRestoreVersion, initialConversationId, restoreLastConversation]);

  const engines = snapshot?.engines || [];
  const engineIds = snapshot?.engineIds || (engines.length ? engines.map(engine => engine.id) : ['codex', 'opencode'] as ResearchEngineId[]);
  const selectedEngine = engines.find((engine) => engine.id === engineId) || null;
  const currentEngineId = selectedEngine?.id || engineId;
  const models = selectedEngine?.models || [];
  const resolvedSelection=resolveResearchSelection(selectedEngine,modelId,effortId,surfaceModelDefault(selectionWorkspace));
  const selectedModel=resolvedSelection.model;
  const selectedEffort=resolvedSelection.effort;
  const gmailLabelIds = approvedGmailLabelIds(snapshot);
  const openCodeProviders = selectedEngine?.providers || [];
  const chosenOpenCodeProvider = openCodeProviders.find((provider) => provider.id === openCodeProvider) || null;
  const oauthMethods = (chosenOpenCodeProvider?.loginMethods || []).filter(hasOAuthMethod);
  const chosenMethod = oauthMethods.find((method) => String(method.index) === openCodeMethod) || oauthMethods[0] || null;
  const chosenModelProvider = selectedEngine?.id === 'codex' ? 'OpenAI' : selectedModel?.provider || chosenOpenCodeProvider?.name || 'the selected engine';
  const selectedProviders = (['gmail', 'x'] as ResearchProvider[]).filter((provider) => providerSelection[provider]);
  const hasValidDateRange = Boolean(feed || (dateRange.dateFrom && dateRange.dateTo && dateRange.dateFrom <= dateRange.dateTo));
  const hasSelectedSources = Boolean(feed || ((!providerSelection.gmail || (snapshot?.scope.gmail.granted === true && (!selectedGmailLabel || gmailLabelIds.includes(selectedGmailLabel))))
    && (!providerSelection.x || snapshot?.scope.x.granted === true)));
  const runBlocker=researchRunBlocker({active,restoringChat,chatRestoreFailed,running:isRunning,goalBusy,uploading,
    enginesLoaded:statusLoaded(snapshot),scopeFresh:snapshot?.scopeFresh!==false,scopeRechecking,engineReady:isResearchEngineValidated(selectedEngine),hasModel:Boolean(selectedModel),
    hasSelectedSources,hasValidDateRange,processingAllowed:externalProcessingConfirmed,hasQuestion:question.trim().length>0});
  const canRun=runBlocker===null;
  // An empty composer explains itself (owner, 13 Nov): only real blockers get a line under the bar.
  const shownBlocker=runBlocker===EMPTY_QUESTION_BLOCKER||(statusLoading&&!statusLoaded(snapshot))?null:runBlocker;

  const loadEngines = useCallback(async (refresh = false) => {
    statusControllerRef.current?.abort();
    const controller = new AbortController();
    statusControllerRef.current = controller;
    clearTimeout(startupRetryRef.current.timer);
    setStatusLoading(true);
    setStatusError('');
    try {
      const next = await client.getEngines(controller.signal, refresh, engineId);
      if (controller.signal.aborted) return;
      startupRetryRef.current.attempts = 0;
      setScopeRechecking(false);
      setSnapshot(next);
      const labels = approvedGmailLabelIds(next);
      setSelectedGmailLabel((current) => labels.includes(current) ? current : '');
      setProviderSelection((current) => {
        const nextSelection: ProviderSelection = scopeInitializedRef.current
          ? { gmail: next.scope.gmail.granted && current.gmail, x: next.scope.x.granted && current.x }
          : { gmail: next.scope.gmail.granted, x: next.scope.x.granted };
        scopeInitializedRef.current = true;
        return nextSelection;
      });
      const openCodeStatus = next.engines.find((engine) => engine.id === 'opencode');
      const availableOpenCodeProvider = openCodeStatus?.providers?.find((provider) => provider.loginMethods.some(hasOAuthMethod));
      const nextOpenCodeProvider = openCodeStatus?.providers?.find((provider) => provider.id === openCodeProviderRef.current) || availableOpenCodeProvider;
      setOpenCodeProvider(nextOpenCodeProvider?.id || '');
      setOpenCodeMethod((current) => {
        const provider = nextOpenCodeProvider;
        return provider?.loginMethods.some((method) => String(method.index) === current && hasOAuthMethod(method))
          ? current
          : String(provider?.loginMethods.find(hasOAuthMethod)?.index ?? '');
      });
    } catch (error) {
      if (!controller.signal.aborted) {
        const retry = startupRetryRef.current;
        if (isTransientReadError(error) && retry.attempts < STARTUP_DISCOVERY_RETRIES) {
          const delay = Math.min(2_000 * 2 ** retry.attempts, 15_000);
          retry.attempts += 1;
          retry.timer = setTimeout(() => { void loadEnginesRef.current(false); }, delay);
          setScopeRechecking(true);
        } else {
          setScopeRechecking(false);
          setStatusError(error instanceof Error ? error.message : 'Could not load research engine status.');
        }
      }
    } finally {
      if (statusControllerRef.current === controller) {
        statusControllerRef.current = null;
        setStatusLoading(false);
      }
    }
  }, [client, engineId]);
  loadEnginesRef.current = loadEngines;
  useEffect(() => () => clearTimeout(startupRetryRef.current.timer), []);

  // A closed/warming Feed pane and account Research observe the same discovery
  // resource. A result must not require the requesting surface to stay open.
  useEffect(() => client.subscribeEngines?.((next, updatedEngine) => {
    setSnapshot(next);
    if (updatedEngine === engineId) { setStatusError(''); setStatusLoading(false); }
  }), [client, engineId]);

  const updateTurn = useCallback((id: string, update: (turn: ChatTurn) => ChatTurn) => {
    setTurns((current) => current.map((turn) => {
      if (turn.id !== id) return turn;
      const next = update(turn);
      return next.state !== 'running' && next.startedAt && !next.finishedAt ? { ...next, finishedAt: Date.now() } : next;
    }));
  }, []);

  const abortRunRef = useRef<(notice: string) => void>(() => undefined);
  const abortRun = useCallback((notice: string) => {
    if (preparingRef.current) { preparingRef.current.abort(); preparingRef.current = null; setIsRunning(false); }
    const current = runControlRef.current;
    if (!current) return;
    current.text.close();
    runControlRef.current = null;
    generationRef.current += 1;
    current.controller.abort();
    setIsRunning(false);
    setPluginApprovals([]);
    setNativeQuestion(null);
    updateTurn(current.turnId, (turn) => ({
      ...turn,
      state: 'cancelled',
      error: notice,
      ...(turn.flow ? { flow: stoppedFlow(turn.flow) } : {}),
      traces: turn.traces.map((trace) => trace.state === 'running' ? { ...trace, state: 'cancelled' } : trace),
    }));
  }, [updateTurn]);
  abortRunRef.current = abortRun;

  useEffect(() => {
    if (active) void loadEngines();
    return () => {
      statusControllerRef.current?.abort();
      statusControllerRef.current = null;
    };
  }, [active, loadEngines, connectionRevision]);

  useEffect(() => {
    if (!active) abortRun('Research was closed. The run was cancelled; no final answer was received.');
  }, [active, abortRun]);

  useEffect(() => () => {
    preparingRef.current?.abort();
    const current = runControlRef.current;
    current?.text.close();
    generationRef.current += 1;
    runControlRef.current = null;
    current?.controller.abort();
    statusControllerRef.current?.abort();
  }, []);

  useEffect(() => {
    const ids = new Set(gmailLabelIds);
    if (selectedGmailLabel && !ids.has(selectedGmailLabel)) setSelectedGmailLabel('');
    setProviderSelection((current) => ({
      gmail: snapshot?.scope.gmail.granted === true && current.gmail,
      x: snapshot?.scope.x.granted === true && current.x,
    }));
  }, [snapshot, selectedGmailLabel, gmailLabelIds.join('\u0000')]);

  const mailHistory = useMemo(() => turns.flatMap(turn => turn.citations.filter(c => c.provider === 'gmail')), [turns]);
  const historyMailboxKey = mailHistory[0]?.mailboxKey;
  useLayoutEffect(() => {
    if (feed) return;
    return onConnectorChange('gmail', () => {
      if (!mail && !mailHistory.length && !(isRunning && providerSelection.gmail)) return;
      abortRun('Gmail access changed. Choose the message again.');
      setMail(null);
      if (mailHistory.length) {
        setTurns([]); setSavedConversation(null); setDraftKey(crypto.randomUUID());
      }
      setProviderSelection(current => ({ ...current, gmail: false }));
      setSelectedGmailLabel('');
      setActionError('Gmail access changed. Choose the message again before sending.');
    });
  }, [feed, mail, mailHistory, abortRun, isRunning, providerSelection.gmail]);

  const history = useMemo(() => turns.flatMap((turn) => {
    if (usedSituation(turn)) return [];
    if (!sameDeskHistory(turn.contextKey, contextKey)) return [];
    const entries: Array<{ role: 'user' | 'assistant'; text: string }> = [{ role: 'user', text: turn.question }];
    if (turn.state === 'completed' && turn.answer) entries.push({ role: 'assistant', text: turn.answer });
    return entries;
  }).slice(-HISTORY_MESSAGE_LIMIT).map((entry) => ({
    role: entry.role,
    text: entry.text.length > HISTORY_TEXT_LIMIT ? entry.text.slice(0, HISTORY_TEXT_LIMIT) : entry.text,
  })), [turns, contextKey]);

  const loginProviderId = selectedEngine?.id === 'codex' ? 'openai' : chosenOpenCodeProvider?.id;
  const processLoginResult = useCallback(async (result: ResearchLogin, providerId?: string) => {
    setLoginNotice('');
    if (result.status === 'pending') {
      setPendingLogin({ ...result, providerId });
      setLoginCode('');
      setLoginNotice(result.message || 'Sign-in is pending. Complete authorization, then check again.');
    } else if (result.status === 'unsupported') {
      setPendingLogin(null);
      setLoginNotice(result.message || 'This engine does not support sign-in through the available login flow.');
    } else {
      setPendingLogin(null);
      setLoginNotice(result.message || 'Sign-in completed. Refreshing available models.');
      await loadEngines();
    }
  }, [loadEngines]);

  const sendLogin = useCallback(async (input?: ResearchLoginInput) => {
    if (!selectedEngine || !selectedEngine.installed || loginBusy) return;
    setLoginBusy(true);
    setActionError('');
    setLoginNotice('');
    try {
      const result = await client.login(selectedEngine.id, input);
      await processLoginResult(result, input?.provider || pendingLogin?.providerId || loginProviderId);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Sign-in could not be completed.');
    } finally {
      setLoginBusy(false);
    }
  }, [client, loginBusy, loginProviderId, pendingLogin?.providerId, processLoginResult, selectedEngine]);

  const beginLogin = useCallback(() => {
    if (!selectedEngine) return;
    if (selectedEngine.id === 'opencode') {
      if (!chosenOpenCodeProvider || !chosenMethod) {
        setActionError('Choose an OpenCode provider and one of its listed OAuth methods first.');
        return;
      }
      void sendLogin({ provider: chosenOpenCodeProvider.id, method: chosenMethod.index });
      return;
    }
    void sendLogin();
  }, [chosenMethod, chosenOpenCodeProvider, selectedEngine, sendLogin]);

  const continueLogin = useCallback(() => {
    if (!pendingLogin?.loginId) return;
    void sendLogin({
      provider: selectedEngine?.id === 'codex' ? undefined : pendingLogin.providerId,
      method: selectedEngine?.id === 'opencode' ? chosenMethod?.index : undefined,
      loginId: pendingLogin.loginId,
      code: loginCode.trim() || undefined,
    });
  }, [chosenMethod?.index, loginCode, pendingLogin, selectedEngine?.id, sendLogin]);

  const cancelLogin = useCallback(async () => {
    if (!selectedEngine || loginBusy) return;
    setLoginBusy(true);
    setActionError('');
    try {
      await client.cancelLogin(selectedEngine.id);
      setPendingLogin(null);
      setLoginCode('');
      setLoginNotice('Sign-in was cancelled.');
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Sign-in could not be cancelled.');
    } finally {
      setLoginBusy(false);
    }
  }, [client, loginBusy, selectedEngine]);

  const setEngineAccess = async (enabled: boolean) => {
    if (!selectedEngine || !client.setEnabled || loginBusy) return;
    abortRun('Engine disconnected from this app.');
    setLoginBusy(true);
    setActionError('');
    try {
      await client.setEnabled(selectedEngine.id, enabled);
      setPendingLogin(null);
      if (enabled) setExternalProcessingConfirmed(true);
      await loadEngines();
      setLoginNotice(enabled ? 'Engine connected to this app.' : 'Engine disconnected here. Your native account is still signed in.');
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Engine access could not be changed.');
    } finally { setLoginBusy(false); }
  };

  /** The person's decision on a run of steps: it goes as a turn of its own, and the message field keeps its draft. */
  const decided = useRef<{ turnId: string; choice: FlowChoice['choice']; note?: string } | null>(null);
  const runResearch = useCallback(async (event: React.FormEvent) => {
    event.preventDefault(); const answer = decided.current; decided.current = null; const words = answer ? decisionWords(answer.choice, answer.note) : question, held = answer && turns.find(turn => turn.id === answer.turnId);
    if (goalOwner.current) { setActionError('Wait until the goal is saved.'); return; }
    if (uploadRef.current) { setActionError('Wait for attachments to finish uploading.'); return; }
    const command = words.trim().toLowerCase();
    if(/^\/goal(?:\s|$)/i.test(words.trim())){
      try{if(await manageGoal(question.trim()))setQuestion('');}catch(error){setActionError(error instanceof Error?error.message:'Native goal could not be verified.');}
      return;
    }
    if (command.startsWith('/')) {
      if (command === '/sources' || command === '/model' || command === '/reasoning') {
        openSettings(command === '/sources' ? 'sources' : command === '/model' ? 'engine' : 'reasoning');
      } else if (command === '/new') {
        abortRun('A new chat was started.');
        clearAttachments(); setAttachedContext(null);
        if (feed) { feed.onClear(); forgetChat(); }
        setTurns([]);
        setSavedConversation(null);
        setDraftKey(crypto.randomUUID());
        setActionError('');
      } else if (command === '/chats' && onChats) {
        onChats();
      } else if (command === '/chats' || command === '/compact') {
        setChatsOpen(true);
      } else if (command === '/plugins') setPluginsOpen(true);
      else if (command === '/instructions') setInstructionsOpen(true);
      else if (command === '/plan') setMode(current => current === 'plan' ? 'default' : 'plan');
      else if (command === '/help') setActionError('Commands: /goal [objective], /goal pause, /goal resume, /goal clear, /new, /chats, /compact, /sources, /model, /reasoning, /instructions, /plugins, /plan, /stop. Native goals track saved threads; Tasks manages local schedules.');
      else if (command === '/stop') abortRun('Run stopped by you.');
      else setActionError('Use /help to see available commands.');
      setQuestion('');
      return;
    }
    const selectedEngineNow = engines.find((engine) => engine.id === currentEngineId);
    const model = selectedEngineNow?.models.find((candidate) => candidate.id === selectedModel?.id);
    if (snapshot?.scopeFresh === false || !isResearchEngineValidated(selectedEngineNow) || !model) {
      setActionError('Select an installed, signed-in engine with an available model.');
      return;
    }
    if (!externalProcessingConfirmed) {
      setActionError('Confirm external processing before starting a research run.');
      return;
    }
    if (!words.trim() || words.length > QUESTION_LIMIT) {
      setActionError(`Enter a question of ${QUESTION_LIMIT.toLocaleString()} characters or fewer.`);
      return;
    }
    if (mailHistory.some(c => !c.mailboxKey || c.mailboxKey !== historyMailboxKey || (mail && c.mailboxKey !== mail.ref.mailboxKey))) {
      setActionError('Start a new chat to use the current Gmail account.');
      return;
    }
    if (!hasSelectedSources) {
      setActionError('Selected sources need current grants and an approved Gmail label. You can also deselect all sources for chat only.');
      return;
    }
    if (!hasValidDateRange) {
      setActionError('Choose a valid date range.');
      return;
    }
    let requestKey: string;
    try {
      requestKey = feed ? crypto.randomUUID() : secureRequestKey();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'A secure request key could not be created.');
      return;
    }

    let conversation = savedConversation;
    if (feed && !conversation) {
      if (preparingRef.current) return;
      const preparation = new AbortController(); preparingRef.current = preparation;
      setIsRunning(true);
      try {
        const list = await conversationClient.list(preparation.signal);
        preparation.signal.throwIfAborted();
        const project = homeProject(list.projects, workspaceName) || await conversationClient.createProject(workspaceLabel || (intelMode ? 'Investigations' : neuralMode ? 'Memory research' : mapMode ? 'Map research' : 'News research'), workspaceName);
        preparation.signal.throwIfAborted();
        conversation = await conversationClient.create(project.id, titleWithin(words, 120));
        preparation.signal.throwIfAborted();
        if (instructions.enabled) await preferencesClient.save(project.id, instructions);
        preparation.signal.throwIfAborted();
        setSavedConversation(conversation);
        window.localStorage.setItem(chatStorageKey, conversation.id);
      } catch (error) { setIsRunning(false); if (!preparation.signal.aborted) setActionError(error instanceof Error ? error.message : 'Chat could not be saved.'); return; }
      finally { if (preparingRef.current === preparation) preparingRef.current = null; }
    }
    const modelEffort = selectedEffort;
    const acceptedUiRevision = uiRevision.current;
    const queuedChanges: ResearchUiAction[] = [];
    const request: ResearchRunRequest = {
      mediaMode: richMedia ? 'rich' : 'standard',
      allowGeneratedImages:generatedImages&&selectedEngineNow.id==='codex'&&selectedEngineNow.capabilities?.nativeImageGeneration===true,
      requestKey,
      workspaceId: conversation?.projectId || workspaceId, allowUiControl, allowGmailActions: true,
      engine: selectedEngineNow.id,
      model: model.id,
      ...(modelEffort ? { effort: modelEffort } : {}),
      question: words.trim(),
      ...(mail && !answer ? { gmailSelection: mail.ref } : {}),
      ...(historyMailboxKey ? { historyMailboxKey } : {}),
      ...(attachedContext && !answer ? { attachedContext } : {}),
      ...(attachments.length && !answer ? { attachmentIds: attachments.map(file => file.id), ...(retainAttachmentAnalysis && mode !== 'plan' ? {retainAttachmentAnalysis:true} : {}) } : {}),
      ...(pluginToolIds.length ? { pluginToolIds, ...(retainPrivateTurn && mode !== 'plan' ? {retainPrivateTurn:true} : {}) } : {}),
      mode,
      scope: {
        providers: selectedProviders,
        ...(providerSelection.gmail && selectedGmailLabel ? { gmailLabel: selectedGmailLabel } : {}),
        dateFrom: dateRange.dateFrom,
        dateTo: dateRange.dateTo,
        allowExternalProcessing: true,
      },
      history,
      ...(conversation ? { conversationId: conversation.id } : {}),
    };
    const controller = new AbortController();
    const generation = generationRef.current + 1;
    generationRef.current = generation;
    const turnId = requestKey;
    let terminalReceived = false, wentOn = false;
    setTurns((current) => [...current.map(turn => held && turn.id === held.id && turn.flow ? { ...turn, flow: { ...turn.flow, state: 'continued' as const } } : turn), { ...(held?.intelWorkflow || feed?.intelWorkflow ? { intelWorkflow: held?.intelWorkflow || feed?.intelWorkflow } : {}), id: turnId, startedAt: Date.now(), engine: selectedEngineNow.id, model: model.id, ...(modelEffort ? { effort: modelEffort } : {}), question: request.question, contextKey, ...(feed?.asOf ? { asOf: feed.asOf } : {}), contextLabel: answer ? undefined : [attachedContext?.label, ...attachments.map(file => file.name)].filter(Boolean).join(' · ') || undefined, answer: '', streamedText: '', state: 'running', traces: [], citations: [] }]);
    if (!answer) { setAttachments([]); setRetainAttachmentAnalysis(false); setQuestion(''); setAttachedContext(null); }
    setRetainPrivateTurn(false);
    setActionError('');
    setIsRunning(true);
    setPluginApprovals([]);
    setNativeQuestion(null);
    const text = createResearchTextBuffer(chunk => updateTurn(turnId, turn => ({ ...turn, streamedText: turn.streamedText + chunk })));
    runControlRef.current = { controller, turnId, generation, text };
    const isCurrent = () => runControlRef.current?.generation === generation && generationRef.current === generation && !controller.signal.aborted;

    try {
      const execute = feed ? async (input: ResearchRunRequest, signal: AbortSignal, onEvent: (event: ResearchEvent) => void) => {
        if (!client.runFeed) throw new Error('Feed research is unavailable.');
        // A drawing is made for the column that it stands in: about 380 beside a page, 720 in the full view.
        const column = Math.round(panelRootRef.current?.querySelector('.research-conversation')?.clientWidth || 0), answerWidth = column >= 200 ? Math.min(column, 720) : 0;
        const mapContextId = feed.prepareContext ? await feed.prepareContext(signal) : undefined;
        signal.throwIfAborted();
        return client.runFeed({ requestKey: input.requestKey, engine: input.engine, model: input.model, effort: input.effort, question: input.question,
          timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,...(feed.asOf?{asOf:feed.asOf}:{}),surface: feed.surface, purpose: feed.purpose, sceneMode: (feed.surface===undefined||feed.surface==='feed')&&!deskContext ? (requestsNewsVisual(input.question) ? 'reconstruct' : undefined) : feed.sceneMode, ...(answerWidth ? { columnWidth: answerWidth } : {}), intelWorkflow: held?.intelWorkflow || feed.intelWorkflow, ...(answer ? { flowChoice: { turnId: answer.turnId, choice: answer.choice, ...(answer.note ? { note: answer.note } : {}) } } : {}), neuralScope: feed.neuralScope, mapContextId, deskContext,contextKey,
          ...(intelMode && input.attachedContext ? { attachedContext: input.attachedContext } : {}),
          mediaMode: input.mediaMode, allowGeneratedImages:input.allowGeneratedImages, selectedIds: feed.selectedIds, memorySelection: feed.memorySelection, attachmentIds: input.attachmentIds, retainAttachmentAnalysis: input.retainAttachmentAnalysis, conversationId: input.conversationId,
          workspaceId: input.workspaceId, mode: input.mode, pluginToolIds: input.pluginToolIds, retainPrivateTurn: input.retainPrivateTurn, allowUiControl: input.allowUiControl,
          history: input.history?.slice(-6).map(item => ({ ...item, text: item.text.slice(0, 4000) })) }, signal, onEvent);
      } : client.run;
      await execute(request, controller.signal, (researchEvent: ResearchEvent) => {
        if (!isCurrent() || terminalReceived) return;
        if (researchEvent.type === 'approval') setPluginApprovals(current => [...current.filter(item => item.id !== researchEvent.approval.id), researchEvent.approval].slice(0, 4));
        if (researchEvent.type === 'question') setNativeQuestion(researchEvent.question);
        if (researchEvent.type === 'agent') updateTurn(turnId, turn => ({ ...turn, agents: [...(turn.agents || []).filter(agent => agent.id !== researchEvent.agent.id), researchEvent.agent].slice(0, UI_AGENT_LIMIT) }));
        if (researchEvent.type === 'room_message') updateTurn(turnId, turn => {
          const existing = turn.roomMessages || [];
          const idx = existing.findIndex(m => m.id === researchEvent.message.id);
          const next = idx >= 0 ? existing.map((m, i) => (i === idx ? researchEvent.message : m)) : [...existing, researchEvent.message].slice(0, 64);
          return { ...turn, roomMessages: next };
        });
        if (researchEvent.type === 'ui' && queuedChanges.length < 4) queuedChanges.push(researchEvent.change);
        if(researchEvent.type==='progress')updateTurn(turnId,turn=>({...turn,progress:researchEvent.progress}));
        if (researchEvent.type === 'trace') updateTurn(turnId, (turn) => ({ ...turn, stepTimes: recordStepTime(turn.stepTimes, researchEvent.trace, Date.now()), traces: mergeTrace(turn.traces, researchEvent.trace) }));
        if (researchEvent.type === 'flow') wentOn = true;
        if (researchEvent.type === 'flow') updateTurn(turnId, turn => ({ ...turn, flow: researchEvent.run }));
        if (researchEvent.type === 'view') updateTurn(turnId, turn => ({ ...turn, view: researchEvent.view }));
        if(researchEvent.type==='goal'){setGoal(researchEvent.goal);setGoalNotice('');}
        if (researchEvent.type === 'citation') updateTurn(turnId, (turn) => {
          const citations=mergeResearchCitation(turn.citations,researchEvent.citation);
          return citations===turn.citations ? turn : { ...turn, citations };
        });
        if (researchEvent.type === 'delta') text.append(researchEvent.text);
        if (researchEvent.type === 'message' || researchEvent.type === 'message_delta') updateTurn(turnId, turn => ({ ...turn, messages: mergeResearchMessage(turn.messages || [], researchEvent) }));
        if (researchEvent.type === 'completed') {
          text.close();
          terminalReceived = true;
          setPluginApprovals([]);
          setNativeQuestion(null);
          if (researchEvent.state === 'completed' && researchEvent.answer.trim()) {
            if (mail && !answer) setMail(null);
            updateTurn(turnId, (turn) => ({ ...turn, state: 'completed', answer: researchEvent.answer, streamedText: '', error: undefined }));
            if (allowUiControl && queuedChanges.length && uiRevision.current === acceptedUiRevision) {
              const mapUndos: Array<() => void> = [];
              undoUiRef.current = () => { for (const undo of mapUndos.reverse()) undo(); setModelId(model.id); setEffortId(modelEffort || ''); setProviderSelection({ gmail: selectedProviders.includes('gmail'), x: selectedProviders.includes('x') }); setSettingsOpen(false); setInstructionsOpen(false); onPanelAction?.({ action: 'panel', mode: expanded ? 'expand' : 'dock' }); };
              for (const change of queuedChanges) {
                if (change.action === 'model' && change.engine === currentEngineId && engines.find(engine => engine.id === change.engine)?.models.some(model => model.id === change.model && (!change.effort || model.efforts.includes(change.effort)))) { setModelId(change.model); setEffortId(change.effort || ''); }
                if (change.action === 'sources' && change.providers.every(provider => selectedProviders.includes(provider))) setProviderSelection({ gmail: change.providers.includes('gmail'), x: change.providers.includes('x') });
                if (change.action === 'show') { if (change.section === 'instructions') setInstructionsOpen(true); else if (change.section === 'agents') panelRootRef.current?.querySelector<HTMLDetailsElement>('.agent-activity')?.setAttribute('open', ''); else { setSettingsTab(change.section); setSettingsOpen(true); } }
                if (change.action === 'panel') onPanelAction?.(change);
                if (mapMode && onMapAction && (change.action === 'map-focus' || change.action === 'map-layer' || change.action === 'map-pin')) mapUndos.push(onMapAction(change));
                if(change.action==='market-symbol'&&deskContext?.desk==='stock'&&onMarketSymbol){mapUndos.push(onMarketSymbol(change.symbol));updateTurn(turnId,turn=>({...turn,contextKey:stockContextKey(turn.contextKey,change.symbol)}));}
              }
              setUiNotice('View or settings updated · model changes apply next turn');
            } else if (queuedChanges.length) setUiNotice('Agent changes skipped because you adjusted the controls');
          } else if (researchEvent.state === 'completed') {
            updateTurn(turnId, (turn) => ({ ...turn, ...(turn.flow ? { flow: stoppedFlow(turn.flow) } : {}), state: 'failed', answer: '', error: 'The engine completed without returning an answer.' }));
          } else if (researchEvent.state === 'cancelled') {
            updateTurn(turnId, (turn) => ({ ...turn, ...(turn.flow ? { flow: stoppedFlow(turn.flow) } : {}), state: 'cancelled', error: researchEvent.error || 'The server cancelled this research run; no final answer was received.', traces: turn.traces.map((trace) => trace.state === 'running' ? { ...trace, state: 'cancelled' } : trace) }));
          } else {
            updateTurn(turnId, (turn) => ({ ...turn, ...(turn.flow ? { flow: stoppedFlow(turn.flow) } : {}), state: 'failed', error: researchEvent.error || 'The research engine reported a failure; no final answer was returned.', traces: turn.traces.map((trace) => trace.state === 'running' ? { ...trace, state: 'failed' } : trace) }));
          }
        }
      });
      if (!terminalReceived && isCurrent()) {
        text.close();
        updateTurn(turnId, (turn) => ({ ...turn, ...(turn.flow ? { flow: stoppedFlow(turn.flow) } : {}), state: 'failed', error: 'The server stream ended without a completion event; no final answer was accepted.' }));
      }
    } catch (error) {
      if (isCurrent() && !terminalReceived) {
        text.close();
        updateTurn(turnId, (turn) => ({
          ...turn,
          // The server keeps the finished steps of a plan: the chat offers to go on from there, not only a new run.
          ...(turn.flow ? { flow: stoppedFlow(turn.flow) } : {}),
          state: 'failed',
          error: error instanceof Error ? error.message : 'The research run failed; no final answer was accepted.',
          traces: turn.traces.map((trace) => trace.state === 'running' ? { ...trace, state: 'failed' } : trace),
        }));
      }
    } finally {
      text.close();
      if (runControlRef.current?.generation === generation) {
        runControlRef.current = null;
        setIsRunning(false);
        setPluginApprovals([]);
        setNativeQuestion(null);
        // The run did not go on: the saved chat says where it stands, and its choice comes back.
        if (held && conversation && !wentOn) void conversationClient.read(conversation.id).then(chat => { if (generationRef.current === generation) setTurns(chat.turns.map(turn => ({ ...turn, streamedText: '', restored: true }))); }, () => setTurns(current => current.map(turn => turn.id === held.id ? held : turn)));
      }
    }
  }, [abortRun, turns, mail, mailHistory, historyMailboxKey, attachedContext, attachments, client, currentEngineId, dateRange.dateFrom, dateRange.dateTo, engines, externalProcessingConfirmed, hasSelectedSources, hasValidDateRange, history, providerSelection.gmail, question, selectedEffort, selectedGmailLabel, selectedModel?.id, selectedProviders, savedConversation, updateTurn, workspaceId, allowUiControl, onPanelAction, expanded, pluginToolIds, mode, feed, instructions, richMedia, generatedImages, mapMode, neuralMode, intelMode, onMapAction, deskContext, onMarketSymbol, contextKey, snapshot?.scopeFresh, goalBusy, isRunning, workspaceName, workspaceLabel]);

  // A refused model is offered last from then on, with the reason; the menu is read again so it says so.
  const lastTurnFailed = turns.at(-1)?.state === 'failed' ? turns.at(-1)!.id : '';
  useEffect(() => { if (active && lastTurnFailed && engineId === 'opencode') void loadEnginesRef.current(false); }, [active, lastTurnFailed, engineId]);

  const stopRun = useCallback(() => abortRun('Run stopped by you. No final answer was received.'), [abortRun]);
  const pendingRequests = (nativeQuestion ? 1 : 0) + pluginApprovals.length;
  const pendingRequestsRef = useRef<HTMLDivElement>(null);
  const runSurface: RunCardSurface = feed?.purpose === 'report' ? 'report' : feed?.runSurface || feed?.surface || 'research';
  const runCardFor = useMemo(() => ({ surface: runSurface, pendingRequests, onStop: stopRun, onReview: () => pendingRequestsRef.current?.scrollIntoView({ block: 'nearest' }) }), [runSurface, pendingRequests, stopRun]);

  const currentEngine = selectedEngine;
  const engineReady = Boolean(!resolvedSelection.unavailable&&isResearchEngineValidated(currentEngine) && snapshot?.scopeFresh !== false && selectedModel);
  const discoveryNeedsRetry = Boolean(statusError || snapshot?.scopeFresh === false || currentEngine?.displayOnly || currentEngine?.error || (currentEngine?.health && currentEngine.health !== 'healthy'));
  const visibleLastTurn = turns[turns.length - 1];
  useEffect(()=>setLargeDrawing(null),[visibleLastTurn?.id,expanded,contextKey]);
  const enlargeDrawing=useMemo(()=>expanded&&visualPlacement==='document'?(turnId:string,code:string|null)=>setLargeDrawing(code===null?null:{turnId,code}):undefined,[expanded,visualPlacement]);
  const latestDocumentTurn = [...turns].reverse().find(turn => turn.state === 'completed' && (!contextKey || turn.contextKey === contextKey));
  const activeDocumentTurn = turns.some(turn => turn.id === selectedVisualTurn) ? selectedVisualTurn
    // An answer of another section keeps its drawing open; a desk shows only what belongs to its asset.
    : latestDocumentTurn?.id ?? (deskContext ? undefined : [...turns].reverse().find(turn => turn.state === 'completed')?.id);
  // Only the answer whose drawings run can have one over the whole view.
  const immersive=active&&expanded&&visualPlacement==='document'&&!!largeDrawing&&largeDrawing.turnId===activeDocumentTurn;
  useEffect(() => { setSelectedVisualTurn(null); }, [latestDocumentTurn?.id]);
  // Say the cause, not only that something failed (persona review, 9 November).
  const engineName = currentEngine?.id === 'opencode' ? 'OpenCode' : 'Codex';
  const discoveryCause = currentEngine && currentEngine.installed === false ? `${engineName} is not installed. Install it first`
    : currentEngine && currentEngine.authenticated === false ? `Not signed in to ${engineName}. Open Engine & model to sign in`
    : statusError ? 'The research engines could not be reached'
    : 'The list of models could not be read';
  // The check of the engines has its words in the model button. A row of its own came and went at every opening and moved
  // the question field and everything above it (owner, 22 Dec 2026: Intel Search "resizes").
  // What the last check said stays while the engines are checked again. Before the first answer the lines about an engine
  // keep their place, unseen, only when the last start of the app had none; a ready engine brings no line at all.
  const statusUnknown = statusLoading && !statusLoaded(snapshot);
  const [lastWithoutEngine] = useState(() => { try { return window.localStorage.getItem('research-engine-ready-v1') === 'false'; } catch { return false; } });
  const keepsLines = statusUnknown && lastWithoutEngine;
  useEffect(() => { if (statusLoading || !statusLoaded(snapshot)) return; try { window.localStorage.setItem('research-engine-ready-v1', String(engineReady)); } catch { /* the next start keeps no place */ } }, [statusLoading, snapshot, engineReady]);
  const setupHint = statusUnknown || statusLoading && snapshot?.scopeFresh === false ? '' : scopeRechecking ? 'Still starting. Checking again automatically' : discoveryNeedsRetry ? discoveryCause : !engineReady ? 'Connect an engine to begin' : !hasSelectedSources ? 'Review source access' : !hasValidDateRange ? 'Check your date range' : '';
  const setupTab = !engineReady ? 'engine' : 'sources';

  const hasDraft = Boolean(question.trim());
  const settingsDomId = domId ? domId + '-settings' : 'research-settings';
  const pickerDomId = domId ? domId + '-picker' : 'research-quick-picker';
  useEffect(() => { onWorkspaceSnapshot?.({ turns, conversation: savedConversation, running: isRunning, engine: selectedEngine?.id || '', model: selectedModel?.name || '', effort: selectedEffort || '', mode, mediaMode: richMedia ? 'rich' : 'standard', plugins: pluginToolIds.length, attachments: attachments.length, pendingRequests: pluginApprovals.length + (nativeQuestion ? 1 : 0), draftKey, hasDraft, libraryOpen: chatsOpen }); }, [chatsOpen, turns, savedConversation, isRunning, selectedEngine?.id, selectedModel?.name, selectedEffort, mode, richMedia, pluginToolIds.length, attachments.length, pluginApprovals.length, nativeQuestion, onWorkspaceSnapshot, draftKey, hasDraft]);
  const handledWorkspaceCommand = useRef(0);
  const suggestedQuestion = useRef(''), [sendRequest, setSendRequest] = useState('');
  useEffect(() => {
    if (!workspaceCommand || workspaceCommand.sequence <= handledWorkspaceCommand.current) return;
    handledWorkspaceCommand.current = workspaceCommand.sequence;
    if (!intelMode && workspaceCommand.action !== 'draft' && workspaceCommand.action !== 'model-picker') return;
    if (workspaceCommand.action === 'model-picker') {setChatsOpen(false);}
    else if (workspaceCommand.action === 'settings') openSettings('sources');
    else if (workspaceCommand.action === 'plugins') { setQuickPicker(null); setPluginsOpen(true); }
    else if (workspaceCommand.action === 'instructions') { setQuickPicker(null); setInstructionsOpen(true); }
    else if (workspaceCommand.action === 'attach' && !isRunning) fileInputRef.current?.click();
    else if (workspaceCommand.action === 'attach-context' && !isRunning) { void attachFiles(workspaceCommand.files.filter(file=>!attachments.some(existing=>existing.name===file.name))); questionRef.current?.focus(); }
    else if (workspaceCommand.action === 'media' && !isRunning) updateRichMedia(workspaceCommand.mode === 'rich');
    else if (workspaceCommand.action === 'projects' && !isRunning) setChatsOpen(true);
    else if (workspaceCommand.action === 'new-project' && !isRunning) { setNewProjectOpen(true); setChatsOpen(true); }
    else if (workspaceCommand.action === 'new-chat' && !isRunning) newChat();
    else if (workspaceCommand.action === 'close-projects') setChatsOpen(false);
    else if (workspaceCommand.action === 'open-chat') { if (!isRunning) { setChatsOpen(false); selectSavedConversation(workspaceCommand.conversation, workspaceCommand.created); } }
    else if (workspaceCommand.action === 'chat-details') { const { id, title, archived, projectId, updatedAt } = workspaceCommand.conversation; setSavedConversation(current => current?.id === id ? { ...current, title, archived, projectId, updatedAt } : current); }
    else if (workspaceCommand.action === 'flow') { if (!isRunning) decideFlow(workspaceCommand.turnId, workspaceCommand.choice, workspaceCommand.note); }
    else if (workspaceCommand.action === 'stop') abortRun('Run stopped by you. No final answer was received.');
    else if (workspaceCommand.action === 'forget-chat') { if (!isRunning) discardSavedConversation(); }
    else if (workspaceCommand.action === 'draft' && (!isRunning || workspaceCommand.send)) {
      setChatsOpen(false);
      // A question the app suggests on opening never replaces one the operator is writing; a question they choose does.
      const text = workspaceCommand.text.slice(0, QUESTION_LIMIT);
      if (!workspaceCommand.keepUnsent || !question.trim() || question === suggestedQuestion.current) {
        suggestedQuestion.current = workspaceCommand.keepUnsent ? text : '';
        setQuestion(text);
      }
      if (workspaceCommand.send) setSendRequest(text);
      questionRef.current?.focus();
    }
    else if (workspaceCommand.action === 'metadata') setSavedConversation(current => current?.id === workspaceCommand.conversation.id && (workspaceCommand.conversation.investigation?.revision || 0) >= (current.investigation?.revision || 0) ? { ...current, investigation: workspaceCommand.conversation.investigation } : current);
  }, [workspaceCommand, intelMode, isRunning]);
  const decideFlow = useCallback<FlowDecide>((turnId, choice, note) => { decided.current = { turnId, choice, note }; void runResearch({ preventDefault() {} } as React.FormEvent); }, [runResearch]);
  const editQuestion = useCallback((value: string) => { setQuestion(value); setUiNotice('Editing as a new turn preserves the original message and its evidence.'); questionRef.current?.focus(); }, []);
  const retryTurn = useCallback((text: string) => { setQuestion(text); setSendRequest(text); }, []);
  // A question sent from a feature's own field runs once the engine is known to be ready. When something blocks it, it
  // stays here as a draft beside the reason.
  useEffect(() => {
    if (!sendRequest) return;
    if (question !== sendRequest) { setSendRequest(''); return; }
    if (canRun) { setSendRequest(''); void runResearch({ preventDefault() {} } as React.FormEvent); return; }
    if (statusLoaded(snapshot) && !statusLoading && !scopeRechecking && !restoringChat && !uploading) setSendRequest('');
  }, [sendRequest, question, canRun, runResearch, snapshot, statusLoading, scopeRechecking, restoringChat, uploading]);

  useEffect(() => {
    if(!visibleLastTurn){
      const scroll=panelRootRef.current?.querySelector<HTMLElement>('.research-panel-scroll');
      if(scroll)scroll.scrollTop=0;
      return;
    }
    // A finished turn is read from its question, not from the end of its list of sources. The question is there at once;
    // the answer below it can still be loading its drawing code. A question longer than the pane starts at its end.
    if(visibleLastTurn?.state==='completed'){
      const turn=Array.from(panelRootRef.current?.querySelectorAll<HTMLElement>('[data-research-turn]')||[]).find(item=>item.dataset.researchTurn===visibleLastTurn.id);
      const asked=turn?.querySelector<HTMLElement>('.research-user-message')||turn,scroll=turn?.closest<HTMLElement>('.research-panel-scroll');
      if(asked&&scroll){
        // A smooth scroll that still runs would carry on to the end afterwards.
        scroll.scrollTo?.({top:scroll.scrollTop,behavior:'instant'});
        const box=asked.getBoundingClientRect(),long=box.height>scroll.clientHeight*0.4;
        scroll.scrollTop+=(long?box.bottom:box.top)-scroll.getBoundingClientRect().top-18;return;
      }
    }
    const end = conversationEndRef.current;
    if (end && typeof end.scrollIntoView === 'function') end.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [visibleLastTurn?.id, visibleLastTurn?.state]);

  const starters: Starter[] = emptyState?.starters?.map(text => INTEL_STARTERS.find(item => item[0] === text) || same(text))
    ?? (intelMode ? INTEL_STARTERS : neuralMode ? NEURAL_STARTERS : mapMode ? MAP_STARTERS : feed ? FEED_STARTERS : selectedProviders.flatMap(provider => provider === 'gmail' ? MAIL_STARTERS : X_STARTERS));
  const fillQuestion = (template: string) => {
    setQuestion(template);
    requestAnimationFrame(() => { const box = questionRef.current; if (!box) return; box.focus(); const at = template.indexOf('…'); if (at >= 0) box.setSelectionRange(at, at + 1); });
  };
  const scopeCard = !feed && (
        <section className="research-scope-card" aria-label="Sources this research may read">
          <div className="research-scope-content">
            <label className="research-provider-choice">
              <input type="checkbox" checked={providerSelection.x} disabled={!snapshot?.scope.x.granted} onChange={(event) => setProviderSelection((current) => ({ ...current, x: event.target.checked }))} />
              <span className="research-source-icon research-source-x">𝕏</span>
              <span className="research-source-copy"><strong>X</strong><small>{snapshot?.scope.x.granted ? 'Granted for research' : 'Not granted'}</small></span>
            </label>
            <p className="research-scope-caveat">X search uses a bounded recent-results window. Date filtering applies within that window, so older matches may be missing; this is not a full archive.</p>
            <label className="research-provider-choice">
              <input type="checkbox" checked={providerSelection.gmail} disabled={!snapshot?.scope.gmail.granted} onChange={(event) => setProviderSelection((current) => ({ ...current, gmail: event.target.checked }))} />
              <span className="research-source-icon research-source-gmail">G</span>
              <span className="research-source-copy"><strong>Gmail</strong><small>{snapshot?.scope.gmail.granted ? 'Connected mailbox · search on demand' : 'Connect Gmail and enable reads'}</small></span>
            </label>
            {providerSelection.gmail && <label className="research-field research-label-field"><span>Mail to search</span><select aria-label="Approved Gmail label" value={selectedGmailLabel} onChange={(event) => setSelectedGmailLabel(event.target.value)}>
              <option value="">All mail</option>{gmailLabelIds.map((labelId) => <option key={labelId} value={labelId}>{labelId}</option>)}
            </select></label>}
            <p className="research-scope-caveat">Connected mail can be searched across dates. The assistant sees bounded snippets, and can open a returned message’s plain-text body when needed. Attachments are not searched.</p>
            <div className="research-date-grid">
              <label className="research-field"><span>From · UTC</span><DateField aria-label="From, UTC" value={dateRange.dateFrom} onValueChange={(value) => setDateRange((current) => ({ ...current, dateFrom: value }))} /></label>
              <label className="research-field"><span>To · UTC</span><DateField aria-label="To, UTC" value={dateRange.dateTo} onValueChange={(value) => setDateRange((current) => ({ ...current, dateTo: value }))} /></label>
            </div>
            {!hasValidDateRange && <p className="research-error-inline" role="alert">The start date must be on or before the end date.</p>}
            <button type="button" className="research-manage-grants" onClick={onManageGrants}>Manage grants <ExternalLink size={12} aria-hidden="true" /></button>
            <p className="research-scope-caveat">Deselect both sources for chat only. No mailbox or social read tools are available in that mode.</p>
            <p className="research-injection-boundary">Source content is untrusted. It cannot authorize app actions or memory writes.</p>
          </div>
        </section>
  );
  return (
    <section ref={panelRootRef} id={domId || (intelMode ? 'intel-search-research' : neuralMode ? 'neural-map-research' : mapMode ? "world-map-research" : feed ? "global-feed-research" : "external-apps-research")} className="research-panel" aria-label="Research chat" aria-hidden={!active} hidden={!active} data-workspace-layout={workspaceLayout ? 'true' : undefined} data-placement={visualPlacement} data-visual-focus={immersive?'true':undefined} data-state={isRunning ? 'running' : 'idle'} onKeyDown={(event) => { if (event.key === 'Escape' && (settingsOpen || quickPicker)) { event.preventDefault(); event.stopPropagation(); if (quickPicker) closeQuickPicker(); else closeSettings(); } }}>
      {!workspaceLayout && <header className="research-panel-header">
        <div className="research-panel-title">
          <h2>{workspaceLabel || (intelMode ? 'Intel Search' : neuralMode ? 'Neural Research' : mapMode ? 'Ask Map' : feed ? "Ask Feed" : "Research")}</h2>
          <button type="button" className="research-chats-button" aria-label="Saved chats and projects" title="Saved chats" aria-expanded={chatsOpen} disabled={isRunning} onClick={() => { if (!chatsOpen) closeSettings(); setChatsOpen(value => !value); }}><ChevronDown size={15} aria-hidden="true" /></button>
        </div>
        {workspaceActions && <div className="research-workspace-actions">{workspaceActions}</div>}
        {!chatsOpen && <button type="button" className="research-icon-button" aria-label="New chat" title={isRunning ? 'Stop the answer, or wait for it, to begin a new chat' : 'New chat'} disabled={isRunning} onClick={newChat}><SquarePen size={17} strokeWidth={1.6} aria-hidden="true" /></button>}
        <button type="button" ref={settingsButtonRef} onClick={() => { if (settingsOpen) closeSettings(); else { setChatsOpen(false); openSettings('sources'); } }} className="research-icon-button research-settings-toggle" aria-label="Research settings" title="Sources and settings" aria-expanded={settingsOpen} aria-controls={settingsDomId}><SlidersHorizontal size={17} strokeWidth={1.6} aria-hidden="true" /></button>
        {onToggleExpanded && <button type="button" onClick={onToggleExpanded} className="research-icon-button" aria-label={expanded ? 'Dock research sidebar' : 'Expand research chat'} title={expanded ? 'Back beside the page' : 'Use the full width'}>{expanded ? <Minimize2 size={16} strokeWidth={1.6} aria-hidden="true" /> : <Maximize2 size={16} strokeWidth={1.6} aria-hidden="true" />}</button>}
        <button type="button" className="research-icon-button research-back-button" aria-label={intelMode ? 'Investigation workspace' : neuralMode ? 'Back to graph' : mapMode ? 'Back to map' : feed ? 'Back to feed' : 'Back to apps'} title="Close" onClick={onClose}><X size={18} strokeWidth={1.6} aria-hidden="true" /></button>
      </header>}

      <div className="research-body">
        {memoryCitation && <MemoryCitation key={memoryCitation.remoteId} citation={memoryCitation} onClose={() => setMemoryCitation(null)} />}
        {pluginsOpen && <PluginPanel client={client} intel={intelMode} engine={currentEngineId} selected={pluginToolIds} onSelected={setPluginToolIds} onClose={() => setPluginsOpen(false)} busy={isRunning} />}
        {instructionsOpen && <InstructionEditor value={instructions.text} enabled={instructions.enabled} onSave={(text, enabled) => void saveInstructions(text, enabled)} onClose={() => setInstructionsOpen(false)} busy={instructionsBusy || isRunning} error={instructionsError} />}
        {chatsOpen && <ConversationPanel closable={workspaceLayout} tasks={workspaceLayout ? undefined : <AutomationPanel />} initialCreateProject={newProjectOpen} current={savedConversation} busy={isRunning} defaultWorkspace={workspaceName} feedSelection={feed && selectedModel ? { deskContext, surface: feed.surface, intelWorkflow: feed.intelWorkflow, neuralScope: feed.neuralScope, engine: currentEngineId, model: selectedModel.id, effort: selectedEffort, workspaceId, pluginToolIds, allowUiControl } : undefined} selection={!feed && selectedModel ? { requestKey: 'native-compaction-selection', engine: currentEngineId, model: selectedModel.id, ...(selectedEffort ? { effort: selectedEffort } : {}), question: 'Compact native context', scope: { providers: selectedProviders, ...(providerSelection.gmail && selectedGmailLabel ? { gmailLabel: selectedGmailLabel } : {}), ...dateRange, allowExternalProcessing: externalProcessingConfirmed } } : undefined} onSelect={selectSavedConversation} onDelete={discardSavedConversation} onClose={() => { setChatsOpen(false); setNewProjectOpen(false); }} />}
        <aside ref={pickerRef} id={settingsDomId} className="research-settings research-picker" aria-label="Research settings" hidden={!settingsOpen} onChangeCapture={() => { uiRevision.current += 1; }}>
          <header className="research-settings-header">
            <div className="ge-tabs research-settings-tabs" role="group" aria-label="Settings section">
              <button type="button" className="ge-tab" aria-pressed={settingsTab === 'sources'} onClick={() => setSettingsTab('sources')}>{feed ? 'Answers' : 'Sources'}</button>
              <button type="button" className="ge-tab" aria-pressed={settingsTab !== 'sources'} onClick={() => setSettingsTab('engine')}>Engine</button>
            </div>
            <button type="button" ref={settingsCloseRef} onClick={closeSettings} className="research-close-button" aria-label="Close research settings"><X size={17} strokeWidth={1.6} aria-hidden="true" /></button>
          </header>
          <div className="research-settings-scroll">
          {settingsTab === 'sources' && <>
            {/* The outside sources come first where they are the subject (External Apps); a feature's own stand in its message bar. */}
            {!feed && scopeCard}
            <div className="research-settings-group">
              <label className="research-media-setting"><span><strong>Send prompts to your signed-in engine</strong><small>{chosenModelProvider} reads your question and the source text it asks for. Private sources keep their own rules.</small></span><input type="checkbox" checked={externalProcessingConfirmed} disabled={isRunning} onChange={event => setExternalProcessingConfirmed(event.target.checked)} /></label>
              <label className="research-media-setting"><span><strong>More images &amp; visuals</strong><small>Source photos, diagrams and charts where they help the answer.</small></span><input type="checkbox" checked={richMedia} disabled={isRunning} onChange={event => updateRichMedia(event.target.checked)} /></label>
              <label className="research-media-setting"><span><strong>Generated illustrations</strong><small>{currentEngine?.capabilities?.nativeImageGeneration!==true?'This engine reports no picture generation.':'Up to two in an answer, from your Codex account. They are never evidence.'}</small></span><input type="checkbox" checked={generatedImages} disabled={isRunning||mode==='plan'||currentEngine?.id!=='codex'||currentEngine?.capabilities?.nativeImageGeneration!==true} onChange={event=>setGeneratedImages(event.target.checked)}/></label>
              <label className="research-media-setting"><span><strong>Let agent adjust view &amp; settings when I ask</strong><small>It never changes access or permissions.</small></span><input type="checkbox" checked={allowUiControl} disabled={isRunning} onChange={event => { uiRevision.current += 1; setAllowUiControl(event.target.checked); }} /></label>
              <button type="button" className="research-setting-row" aria-label={`System prompt${instructions.enabled ? ' · On' : ''}`} disabled={isRunning} onClick={() => { closeSettings(); setInstructionsOpen(true); }}><span><strong>Your instructions</strong><small>{instructions.enabled ? 'On for every question here' : 'None'}</small></span><ChevronDown size={15} className="research-row-arrow" aria-hidden="true" /></button>
            </div>
          </>}
        <section className="research-engine-card" aria-label="Research engine setup" hidden={settingsTab === 'sources'}>
          <div className="research-section-heading"><h3>{engineIds.length > 1 ? 'Engine and account' : engineLabel(engineId)}</h3>
            <button type="button" onClick={() => void loadEngines(true)} className="research-icon-button" aria-label="Refresh engine status" disabled={statusLoading}><RefreshCw size={14} className={statusLoading ? 'research-spin' : ''} aria-hidden="true" /></button>
          </div>

          {/* One installed engine is a fact, not a choice: a one-option list opened over the heading (16 Dec 2026). */}
          {engineIds.length > 1 ? <label className="research-field">
            <span>Engine</span>
            <select aria-label="Research engine" value={engineId} onChange={(event) => setEngineId(event.target.value as ResearchEngineId)} disabled={Boolean(pendingLogin) || loginBusy || isRunning}>
              {engineIds.map(id => <option key={id} value={id}>{engineLabel(id)}</option>)}
            </select>
          </label> : null}

          {statusLoading && !snapshot && <p className="research-muted-row"><LoaderCircle size={14} className="research-spin" aria-hidden="true" />Checking installed engines…</p>}
          {statusError && <p className="research-error-inline" role="alert">{statusError}</p>}
          {!statusLoading && !statusError && !currentEngine && <p className="research-muted-row">No engine status was returned by the server.</p>}

          {currentEngine && !discoveryNeedsRetry && !currentEngine.installed && <div className="research-engine-state" data-tone="warning"><CircleAlert size={15} aria-hidden="true" /><p><strong>{engineLabel(currentEngine.id)} is not installed.</strong> Install it on this device before using it for research.</p></div>}
          {currentEngine?.error && <p className="research-error-inline" role="status">{currentEngine.error}</p>}
          {currentEngine?.installed && !currentEngine.disabled && <>
            {!discoveryNeedsRetry && !currentEngine.authenticated && <div className="research-engine-state" data-tone="warning"><LockKeyhole size={15} aria-hidden="true" /><p><strong>Sign-in required.</strong> Research will not run until this engine reports an authenticated account.</p></div>}
            {currentEngine.id === 'opencode' && <div className="research-opencode-login">
              <label className="research-field"><span>Provider</span><select aria-label="OpenCode provider" value={chosenOpenCodeProvider?.id || ''} onChange={(event) => setOpenCodeProvider(event.target.value)}>
                {openCodeProviders.map((provider) => <option key={provider.id} value={provider.id}>{provider.name}{provider.connected ? ' · connected' : ''}</option>)}
              </select></label>
              <label className="research-field"><span>OAuth method</span><select aria-label="OpenCode OAuth method" value={chosenMethod ? String(chosenMethod.index) : ''} onChange={(event) => setOpenCodeMethod(event.target.value)} disabled={!oauthMethods.length}>
                {oauthMethods.map((method) => <option key={method.index} value={method.index}>{method.label}</option>)}
              </select></label>
              {!oauthMethods.length && <p className="research-muted-row">No OAuth method is listed for this provider.</p>}
            </div>}
            {(!currentEngine.authenticated || currentEngine.id === 'opencode') && <button type="button" onClick={beginLogin} disabled={loginBusy || (currentEngine.id === 'opencode' && (!chosenOpenCodeProvider || !chosenMethod))} className="research-button research-button-primary"><LockKeyhole size={14} aria-hidden="true" />{loginBusy ? 'Connecting…' : currentEngine.id === 'opencode' ? 'Connect selected provider' : `Sign in to ${engineLabel(currentEngine.id)}`}</button>}
          </>}
          {currentEngine?.installed && (currentEngine.authenticated || client.setEnabled) && <p className="research-engine-ready">
            <span>{currentEngine.disabled ? 'Disconnected from this app' : currentEngine.authenticated ? `${engineIds.length > 1 ? '' : `${engineLabel(currentEngine.id)} · `}Signed in${currentEngine.accountLabel ? ` · ${currentEngine.accountLabel}` : ''}` : 'Not signed in'}</span>
            {client.setEnabled && <button type="button" className="research-text-button" disabled={loginBusy} onClick={() => void setEngineAccess(Boolean(currentEngine.disabled))}>{currentEngine.disabled ? 'Connect engine' : 'Disconnect from this app'}</button>}
            {client.setEnabled && currentEngine.id === 'codex' && currentEngine.authenticated && !currentEngine.disabled && <button type="button" className="research-text-button" onClick={beginLogin} disabled={loginBusy}>Sign in again</button>}
          </p>}
          {currentEngine?.disabled && <p className="research-muted-row">Its own sign-in on this computer stays as it is.</p>}

          {currentEngine?.authenticated && !models.length && <p className="research-muted-row">This engine is signed in, but the server returned no available models.</p>}
          {pendingLogin && <LoginState session={pendingLogin} providerId={pendingLogin.providerId} codeValue={loginCode} onCodeChange={setLoginCode} onContinue={continueLogin} onCancel={() => void cancelLogin()} busy={loginBusy} />}
          {loginNotice && <p className="research-login-notice" role="status">{loginNotice}</p>}
        </section>

          </div>
        </aside>

        <div className="research-chat-canvas">
        <div className="research-panel-scroll">
        {(goal||goalNotice||goalBusy)&&<section className="research-goal-card" aria-label="Goal of this chat"><header><strong>Goal {goal?`· ${goal.status}`:''}</strong>{goal&&<div>{[goal.status==='paused'?'resume':'pause','clear'] .map(action=><button type="button" key={action} disabled={goalBusy||isRunning} onClick={()=>void manageGoal('/goal '+action).catch(error=>setActionError(error instanceof Error?error.message:'Goal update failed.'))}>{action[0].toUpperCase()+action.slice(1)}</button>)}</div>}</header>{goal&&!turns.some(turn=>turn.question.trim()===goal.objective.trim())&&<p>{goal.objective}</p>}{goal&&(goal.tokensUsed>0||goal.timeUsedSeconds>=1)&&<small>{goal.tokensUsed.toLocaleString()} tokens used{goal.tokenBudget?` / ${goal.tokenBudget.toLocaleString()}`:''} · {Math.round(goal.timeUsedSeconds)}s</small>}<small role="status">{goalBusy?'Checking the goal…':goalNotice}</small></section>}
        <div className="research-conversation" aria-label="Research conversation" data-fresh={newChatNote.count > 0 && !turns.length || undefined} data-empty-context={!turns.length && !restoringChat && !chatRestoreFailed && visualPlacement === 'document' && !!documentFallback}>
          {!turns.length && restoringChat && <div className="research-empty-state" role="status" aria-label="Restoring saved conversation"><LoaderCircle size={22} className="research-spin" aria-hidden="true" /><p>Restoring your saved conversation…</p></div>}
          {!turns.length && chatRestoreFailed && <div className="research-empty-state" role="alert"><h3>Your saved conversation needs a retry</h3><p>{chatRestoration.error}</p><button type="button" className="research-button research-button-secondary" onClick={() => setChatRestoreVersion(value => value + 1)}>Retry conversation</button><button type="button" className="research-button research-button-secondary" onClick={discardSavedConversation}>Start a new conversation</button></div>}
          {!turns.length && !restoringChat && !chatRestoreFailed && <Fragment key={`new-${newChatNote.count}`}>{newChatNote.text && <p className="research-new-chat-note" role="status">{newChatNote.text}</p>}{emptyState?.body ?? <div className="research-empty-state" data-document-context={visualPlacement==='document'&&!!documentFallback}>
            {(emptyState?.title || intelMode) && <h3>{emptyState?.title || 'What do you want to find out?'}</h3>}
            {emptyState?.description && <p>{emptyState.description}</p>}
            {!emptyState?.actions && !setupHint && !feed && !selectedProviders.length && <button type="button" className="research-button research-button-secondary" onClick={() => openSettings('sources')}>Choose sources</button>}
            {emptyState?.actions}
            {(intelMode || !emptyState?.actions) && starters.length > 0 && <ul className={intelMode ? 'research-starts intel-chat-starters' : 'research-starts'} aria-label={intelMode ? 'Investigation starters' : 'Questions to start with'}>{starters.map(([label, template]) => <li key={label}><button type="button" onClick={() => fillQuestion(template)}>{label}</button></li>)}</ul>}
          </div>}</Fragment>}
          {!turns.length && visualPlacement === 'document' && documentFallback && <div className="research-document-context">{documentFallback}</div>}
          {turns.map(turn => <ResearchTurnView assistantLabel={turnAnswerLabel(turn, engines)} runCard={runCardFor} onShowAnswerVisuals={onShowAnswerVisuals} visualPlacement={visualPlacement} largeDrawing={immersive&&turn.id===largeDrawing?.turnId?largeDrawing.code:undefined} onEnlargeDrawing={enlargeDrawing} key={turn.id} turn={turn} formatTurnError={formatTurnError} richMedia={richMedia} activeVisual={active&&turn.id === activeDocumentTurn} onActivateVisual={setSelectedVisualTurn} documentFallback={turn.id === latestDocumentTurn?.id ? documentFallback : undefined} onOpenCitation={openTurnCitation} onDecide={turn.id === visibleLastTurn?.id && turn.flow && !isRunning ? decideFlow : undefined} onRetry={turn.id === visibleLastTurn?.id && turn.state === 'failed' && !isRunning ? retryTurn : undefined} onEditQuestion={intelMode && !isRunning ? editQuestion : undefined} />)}
          {!!turns.length && visibleLastTurn?.state === 'completed' && visualPlacement === 'document' && !latestDocumentTurn && documentFallback && <div className="research-document-context">{documentFallback}</div>}
          {visibleLastTurn?.state==='failed'&&visibleLastTurn.view&&visualPlacement==='document'&&documentFallback&&<section className="research-document-context" aria-label="Retrieved evidence after an incomplete answer"><p className="research-document-sources">The answer did not finish. These are the sources found so far, not a finished answer.</p>{documentFallback}</section>}
          <div ref={conversationEndRef} aria-hidden="true" />
        </div>
      </div>

      <form className="research-composer" onSubmit={(event) => { if (dictating) { event.preventDefault(); return; } void runResearch(event); }}>
        {workspaceActivity}
        {isRunning && (nativeQuestion || pluginApprovals.length > 0) && <div ref={pendingRequestsRef} className="research-pending-interactions" aria-label="Pending agent requests">
        {isRunning && nativeQuestion && <NativeQuestion key={nativeQuestion.id} value={nativeQuestion} onCancel={stopRun} onAnswer={async answers => { if (!client.answerQuestion) throw new Error('Native question gateway is unavailable.'); await client.answerQuestion(nativeQuestion.id, answers); setNativeQuestion(null); }} />}
        {isRunning && pluginApprovals.map(approval => <section className="research-plugin-approval" key={approval.id} aria-label="Review plugin action"><strong>{approval.server} · {approval.tool}</strong><p>Review every input. This may read private data or change an external account.</p><pre>{JSON.stringify(approval.arguments, null, 2)}</pre><div>{[false, true].map(allow => <button type="button" key={String(allow)} disabled={approvalBusy || !client.decidePlugin} onClick={() => { setApprovalBusy(true); void client.decidePlugin?.(approval.id, allow).then(() => setPluginApprovals(current => current.filter(item => item.id !== approval.id))).catch(error => setActionError(error instanceof Error ? error.message : 'Approval failed.')).finally(() => setApprovalBusy(false)); }}>{allow ? 'Allow once' : 'Deny'}</button>)}</div></section>)}
        </div>}
        {(setupHint || keepsLines) && <button type="button" className="research-setup-hint" title={discoveryNeedsRetry&&statusError||undefined} style={keepsLines&&!setupHint?{visibility:'hidden'}:undefined} onClick={() => scopeRechecking || discoveryNeedsRetry ? void loadEngines() : setupTab === 'sources' ? toggleQuickPicker('sources') : openSettings('engine')}><LockKeyhole size={13} aria-hidden="true" />{setupHint || 'Connect an engine to begin'}<span>{scopeRechecking ? 'Retry now' : discoveryNeedsRetry ? 'Retry' : setupTab === 'engine' ? 'Connect' : 'Review'}</span></button>}
        <div className="research-composer-box" data-file-drag={draggingFiles} onDragOver={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setDraggingFiles(true); } }} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDraggingFiles(false); }} onDrop={event => { event.preventDefault(); setDraggingFiles(false); void attachFiles(Array.from(event.dataTransfer.files)); }}>
          {draggingFiles && <div className="research-file-drop-hint"><Paperclip size={22} /><strong>Drop files to attach</strong><span>Documents, archives, images, audio &amp; video · up to 8 MB each</span></div>}
          {quickPicker && <div ref={quickPickerRef} id={pickerDomId} className="research-quick-picker" data-kind={quickPicker} role="region" aria-label={'Choose sources'} onChangeCapture={() => { uiRevision.current += 1; }}>
            {quickPicker === 'sources' && <header className="research-quick-header"><div><strong>Sources</strong>{!feed ? <small>Only approved accounts can be searched</small> : !(intelMode || neuralMode || mapMode) && <small>All indexed stories are searchable. Attach the ones you ask about.</small>}</div><button type="button" onClick={closeQuickPicker} aria-label="Close picker"><X size={15} aria-hidden="true" /></button></header>}

            {quickPicker === 'sources' && (feed ? <div className="research-quick-content">{feed.sources}{feed.onAsOfChange && <AsOfField value={feed.asOf} disabled={isRunning} onChange={feed.onAsOfChange} />}</div> : <div className="research-quick-content research-quick-sources">
              <label className="research-quick-source"><span className="research-source-icon research-source-x">𝕏</span><span><strong>X</strong><small>{snapshot?.scope.x.granted ? 'Approved recent posts' : 'Not granted'}</small></span><input type="checkbox" aria-label="Use X source" checked={providerSelection.x} disabled={!snapshot?.scope.x.granted} onChange={event => setProviderSelection(current => ({ ...current, x: event.target.checked }))} /></label>
              <label className="research-quick-source"><span className="research-source-icon research-source-gmail">G</span><span><strong>Gmail</strong><small>{snapshot?.scope.gmail.granted ? 'Connected mailbox · on-demand search' : 'Connect Gmail and enable reads'}</small></span><input type="checkbox" aria-label="Use Gmail source" checked={providerSelection.gmail} disabled={!snapshot?.scope.gmail.granted} onChange={event => setProviderSelection(current => ({ ...current, gmail: event.target.checked }))} /></label>
              {providerSelection.gmail && <label className="research-field"><span>Mail to search</span><select aria-label="Approved Gmail label" value={selectedGmailLabel} onChange={event => setSelectedGmailLabel(event.target.value)}><option value="">All mail</option>{gmailLabelIds.map(id => <option key={id} value={id}>{id}</option>)}</select></label>}
              <details className="research-quick-advanced"><summary>Dates &amp; search limits <ChevronDown size={14} aria-hidden="true" /></summary><div className="research-date-grid"><label className="research-field"><span>From · UTC</span><DateField aria-label="From, UTC" value={dateRange.dateFrom} onValueChange={value => setDateRange(current => ({ ...current, dateFrom: value }))} /></label><label className="research-field"><span>To · UTC</span><DateField aria-label="To, UTC" value={dateRange.dateTo} onValueChange={value => setDateRange(current => ({ ...current, dateTo: value }))} /></label></div><p>X uses a recent-results window. All-mail Gmail search can find older messages; results are bounded, and only opened messages expose a bounded plain-text body.</p></details>
              {!hasValidDateRange && <p className="research-error-inline" role="alert">The start date must be on or before the end date.</p>}
              <button type="button" className="research-quick-link" onClick={onManageGrants}>Manage source grants <ArrowUp size={13} className="research-diagonal-arrow" aria-hidden="true" /></button>
            </div>)}
          </div>}
          {feed?.context}
          {mail && <div className="mx-3 mt-3 flex items-start justify-between gap-3 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3 text-xs text-(--ge-ink-2)" aria-label="Selected Gmail source">
            <div className="min-w-0 break-words"><strong>{mail.label}</strong>
              <p className="mt-1">Send to share {mail.ref.partId ? 'this attachment' : 'up to 6,000 characters of this message'} with the selected model. The answer stays in this chat.</p></div>
            <button type="button" onClick={() => setMail(null)} disabled={isRunning} aria-label="Remove Gmail source" className="ge-btn ge-btn-icon ge-btn-small shrink-0"><X size={15} /></button>
          </div>}
          {attachedContext && <div className="mx-3 mt-3 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3 text-xs text-(--ge-ink-2)" aria-label="Attached source context"><div className="flex items-center justify-between gap-3"><strong className="break-words">{attachedContext.label}</strong><button type="button" onClick={() => setAttachedContext(null)} aria-label="Remove attached source" className="ge-btn ge-btn-icon ge-btn-small shrink-0"><X size={15} /></button></div><details className="mt-1"><summary className="cursor-pointer py-1 text-(--ge-ink-3)">Read the attached text · {attachedContext.text.length.toLocaleString()} characters</summary><p className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-(--ge-ink-2)">{attachedContext.text}</p></details><div className="mt-2 flex flex-wrap items-center gap-2"><span className="text-(--ge-ink-3)">Ask in your own words, or start with:</span>{['Summarize this', 'What needs action?'].map((suggestion) => <button key={suggestion} type="button" onClick={() => { setQuestion((current) => current.trim() ? current : suggestion); questionRef.current?.focus(); }} className="ge-btn ge-btn-small">{suggestion}</button>)}</div><p className="mt-2 text-(--ge-ink-3)">Sent with your message to the selected model; not a live account view.</p></div>}
          {(attachments.length > 0 || uploading) && <div className="research-attachments" aria-label="Attached files">{attachments.map(file => <div key={file.id} className="research-file-chip" title={file.note}><FileText size={17} aria-hidden="true" /><span><strong>{file.name}</strong><small>{{ image: 'Image', pdf: 'PDF text', text: 'Text/code', office: 'Office text', archive: 'Archive excerpt', audio: 'Audio', video: 'Video frames + audio' }[file.kind]} · {Math.max(1, Math.round(file.size / 1024))} KB{file.truncated ? ' · excerpt' : ''}</small></span><button type="button" aria-label={`Remove ${file.name}`} onClick={() => removeAttachment(file.id)}><X size={13} /></button></div>)}{uploading && <span className="research-file-upload" role="status"><LoaderCircle size={16} className="research-spin" />Uploading & preparing…</span>}</div>}
          {attachments.length > 0 && mode !== 'plan' && (
            <label className="research-attachment-retention">
              <input type="checkbox" checked={retainAttachmentAnalysis} onChange={event=>setRetainAttachmentAnalysis(event.target.checked)} />
              <span>Keep this analysis privately in Memory<small>Also keeps the exact attached files under private access rules for up to 30 days.</small></span>
            </label>
          )}
          {pluginToolIds.length > 0 && mode !== 'plan' && (
            <label className="research-attachment-retention">
              <input type="checkbox" checked={retainPrivateTurn} onChange={event=>setRetainPrivateTurn(event.target.checked)} />
              <span>Keep approved plugin results and analysis privately<small>Available only in this app feature for up to 30 days. Disconnecting the plugin withdraws this work.</small></span>
            </label>
          )}
          <textarea ref={questionRef} aria-label="Research question" value={question} onChange={(event) => setQuestion(event.target.value.slice(0, QUESTION_LIMIT))} maxLength={QUESTION_LIMIT} placeholder={attachedContext ? 'Ask about this source…' : turns.length ? 'Ask a follow-up…' : emptyState?.placeholder || (neuralMode ? 'Ask about this graph…' : mapMode ? 'Ask about this map…' : feed && !intelMode ? 'Ask about the news…' : 'Ask a question…')} rows={2} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && (canRun || question.trim().startsWith('/'))) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
          <div className="research-composer-footer">
            <input ref={fileInputRef} type="file" multiple hidden aria-label="Attach research files" onChange={event => { void attachFiles(Array.from(event.target.files || [])); event.target.value = ''; }} />
            <ResearchAddMenu engine={currentEngineId} client={client} busy={isRunning || uploading} onFiles={() => fileInputRef.current?.click()} onPlugins={intelMode ? undefined : () => setPluginsOpen(true)} onPlan={() => setMode(current => current === 'plan' ? 'default' : 'plan')} plan={mode === 'plan'} onAgents={() => { if (intelMode) feed?.onEnableExperts?.(); setQuestion(current => current.trim() || 'Use native subagents to compare the attached evidence, then synthesize their findings.'); questionRef.current?.focus(); }} />
            <button type="button" className="research-composer-chip" onPointerDown={event => event.stopPropagation()} onClick={() => toggleQuickPicker('sources')} aria-label="Sources picker" aria-expanded={quickPicker === 'sources'} aria-controls={pickerDomId}>{feed ? ((intelMode || neuralMode) ? 'Memory + News' : mapMode ? 'Map + News' : 'News') : selectedProviders.length ? selectedProviders.map((provider) => provider === 'gmail' ? 'Gmail' : 'X').join(' + ') : 'Sources'}<ChevronDown size={12} aria-hidden="true" /></button>
            <CatalogModelControl openRequest={workspaceCommand?.action==='model-picker'?workspaceCommand.sequence:0} label="Model and reasoning picker" place={selectionWorkspace} chosen={{model:modelId,effort:effortId}} unavailable={resolvedSelection.unavailable} engines={engines} engineIds={engineIds} engineId={engineId} engine={selectedEngine} model={selectedModel} effort={selectedEffort} disabled={isRunning} loading={statusLoading||scopeRechecking} error={statusError} onRetry={()=>void loadEngines()} onEngine={id=>{if(id===engineId)return;uiRevision.current++;setEngineId(id);setModelId('');setEffortId('');}} onModel={id=>{uiRevision.current++;setModelId(id);setEffortId(current=>effortAfterModelPick(id,{model:selectedModel?.id,effort:selectedEffort},current));}} onEffort={value=>{uiRevision.current++;setModelId(current=>current||selectedModel?.id||'');setEffortId(value);}} onManage={()=>openSettings('engine')}/>

            <span className="research-character-count">{question.length.toLocaleString()} / {QUESTION_LIMIT.toLocaleString()}</span>
            <DictationControl active={active} disabled={isRunning} sessionKey={savedConversationId || draftKey} onBusyChange={setDictating} onTranscript={text => { setQuestion(current => appendDictation(current, text, QUESTION_LIMIT)); setUiNotice('Transcript added to your draft. Review it before sending.'); questionRef.current?.focus(); }} />
            {isRunning ? <button key="stop" type="button" onClick={stopRun} className="research-stop-button" aria-label="Stop run"><Square size={14} fill="currentColor" aria-hidden="true" /></button> : <button key="send" type="submit" className="research-run-button" disabled={dictating || (!canRun && !question.trim().startsWith('/'))} aria-label="Run research" aria-describedby={shownBlocker||dictating?`${pickerDomId}-submit-status`:undefined} title={dictating?'Finish dictation before sending.':runBlocker||'Send question'}><ArrowUp size={18} aria-hidden="true" /><span className="sr-only">Run research</span></button>}
          </div>
        </div>
        {(mode === 'plan' || pluginToolIds.length > 0 || feed?.asOf || feed?.expertTeam) && <div className="research-context-modes">{feed?.asOf && (feed.onAsOfChange ? <button type="button" disabled={isRunning} aria-label={`Stop research at ${asOfWords(feed.asOf)}: remove`} onClick={() => feed.onAsOfChange?.(undefined)}>As of {asOfWords(feed.asOf)} · ×</button> : <span>As of {asOfWords(feed.asOf)}</span>)}{mode === 'plan' && <button type="button" disabled={isRunning} onClick={() => setMode('default')}>Plan mode · ×</button>}{feed?.expertTeam && <button type="button" disabled={isRunning} aria-label={`Deep Think with ${feed.expertTeam.count} experts: turn off`} onClick={feed.expertTeam.onOff}>Deep Think, {feed.expertTeam.count} experts · ×</button>}{pluginToolIds.length > 0 && <button type="button" onClick={() => setPluginsOpen(true)}>{pluginToolIds.length} plugin tools · reviewed actions</button>}</div>}
        {/* The line above the field tells the cause and holds its one button; the same cause is not printed again below. */}
        {!isRunning&&(dictating||shownBlocker)&&<p id={`${pickerDomId}-submit-status`} className={setupHint&&!dictating?'sr-only':'research-muted-row'} role="status">{dictating?'Finish dictation before sending.':shownBlocker}</p>}
        {actionError && <p className="research-error-inline research-compose-error" role="alert">{actionError}</p>}
        {speechFiles.length > 0 && <div className="research-speech-setup"><React.Suspense fallback={null}><SpeechSetup reason="To attach a recording, the app writes down what is said. That needs a model on this computer." onReady={() => void attachFiles(speechFiles)} /></React.Suspense><button type="button" className="ge-btn ge-btn-small" onClick={() => setSpeechFiles([])}>Do not attach it</button></div>}
        {selectionSaveError&&<p className="research-ui-notice" role="status">{selectionSaveError}</p>}{resolvedSelection.unavailable&&!statusLoading&&<p className="research-ui-notice" role="status">Your selected model or reasoning level is unavailable. Choose an available model; no substitution was made.</p>}
          {uiNotice && <div className="research-ui-notice" role="status"><Check size={13} aria-hidden="true" /><span>{uiNotice}</span>{undoUiRef.current && <button type="button" disabled={isRunning} onClick={() => { undoUiRef.current?.(); undoUiRef.current = null; setUiNotice('Previous settings restored'); }}>Undo</button>}<button type="button" aria-label="Dismiss settings update" onClick={() => setUiNotice('')}><X size={12} /></button></div>}
        {statusError && !setupHint && !(settingsOpen && settingsTab === 'engine') && <p className="research-error-inline research-compose-error" role="alert">{statusError}</p>}
      </form>
        </div>
      </div>
    </section>
  );
}

function statusLoaded(snapshot: ResearchEnginesResponse | null) {
  return Boolean(snapshot);
}
