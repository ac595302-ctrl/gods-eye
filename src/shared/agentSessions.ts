import { RESEARCH_MESSAGE_CHARS } from './researchMessages';
/**
 * One item and event model for the Codex and OpenCode views in External Apps (design: docs/AGENT_VIEWS_DESIGN_2026-11-26.md).
 * Both protocol adapters translate their engine's native frames into these events; the one view shell draws them.
 *
 * Storage: the item log stays in the engine's own session storage under a God's Eye-owned directory. This module is
 * the bounded in-memory projection the view draws. It is not a second durable copy of a conversation.
 */
export type AgentEngineId = 'codex' | 'opencode';
export type AgentRunState = 'idle' | 'running' | 'completed' | 'interrupted' | 'failed';
export type AgentItemState = 'running' | 'completed' | 'failed' | 'declined' | 'cancelled';
/** `version` names the exact change the person saw: Keep it and Undo are refused when the file changed since. */
export type AgentFileChange = { path: string; change: 'add' | 'delete' | 'update'; movedTo?: string; diff: string; additions: number; deletions: number; version?: string; binary?: boolean };
/**
 * What a chat may do. The server holds these limits; the view only shows them.
 * - `read`: looks and answers. The standard choice of a new chat.
 * - `ask`: reads freely; each file change and each command that could change something waits for a yes.
 * - `copy`: edits and runs commands in a separate git worktree; the project changes only when the person keeps a change.
 */
export type AgentAccessMode = 'ask' | 'copy' | 'read';
export const AGENT_ACCESS_MODES: readonly AgentAccessMode[] = ['ask', 'copy', 'read'];
export interface AgentProject { id: string; name: string; path: string; /** Why this folder cannot have a separate copy; absent when it can. */ copyOff?: string; /** Why the folder cannot be used now. */ problem?: string }
export interface AgentCopy { path: string; branch: string; createdAt: number }
/** Context, allowance and cost, only as the engine reports them. A missing figure stays missing. */
export interface AgentUsage { used?: number; window?: number; cost?: number; allowance?: Array<{ usedPercent: number; minutes?: number; resetsAt?: number }> }
export interface AgentCommand { name: string; text: string; /** `view` acts in the app; `engine` is a command the engine itself reports. */ source: 'view' | 'engine' }
export type AgentPlanStep = { step: string; status: 'pending' | 'inProgress' | 'completed' };
export type AgentQuestion = { id: string; header: string; question: string; options: Array<{ label: string; description: string }>; multiple?: boolean; custom?: boolean; secret?: boolean };

type ItemBase = { id: string; turnId?: string };
export type AgentItem = ItemBase & (
  | { kind: 'user'; text: string; files?: string[]; at?: number; /** How long the engine worked on it, once it ended. */ tookMs?: number }
  | { kind: 'assistant'; text: string; state: 'running' | 'completed'; phase?: 'commentary' | 'final'; truncated?: boolean }
  | { kind: 'reasoning'; text: string; state: 'running' | 'completed'; truncated?: boolean }
  | { kind: 'plan'; text: string; steps: AgentPlanStep[]; explanation?: string; state: 'running' | 'completed'; truncated?: boolean }
  | { kind: 'tool'; name: string; summary: string; state: AgentItemState; detail?: string }
  /** `output` is the head; `tail` and `omitted` appear once the output passes AGENT_OUTPUT_LIMIT. */
  | { kind: 'command'; command: string; cwd?: string; output: string; tail?: string; omitted?: number; /** What a reading command looked at, as the engine itself sorted it. */ looks?: Array<{ what: 'read' | 'search' | 'list'; name: string }>; exitCode?: number | null; durationMs?: number | null; state: AgentItemState }
  /** `decision` is set on the changes the person can keep or undo; without it the item is a step of the work. */
  | { kind: 'fileChange'; files: AgentFileChange[]; state: AgentItemState; decision?: 'open' | 'kept' | 'undone' | 'replaced' }
  | { kind: 'approval'; request: 'command' | 'fileChange' | 'permission'; title: string; detail: string; reason?: string; state: 'pending' | 'approved' | 'declined' | 'expired'; replyId: string;
      /** Where it would act, the files it would change, whether the exact command can be allowed again, and when no answer becomes a no. */
      place?: 'project' | 'copy'; files?: AgentFileChange[]; always?: boolean; expiresAt?: number; byRule?: boolean }
  | { kind: 'question'; questions: AgentQuestion[]; state: 'pending' | 'answered' | 'dismissed'; replyId: string }
  | { kind: 'notice'; tone: 'info' | 'error'; text: string }
);
export type AgentItemKind = AgentItem['kind'];
export type AgentEvent =
  | { type: 'item'; item: AgentItem }
  /** Appends to an item that is already known; a delta for an unknown id starts that item. */
  | { type: 'delta'; id: string; kind: 'assistant' | 'reasoning' | 'plan' | 'command'; text: string; turnId?: string }
  /** `limitUntil`: the provider's limit is used up until this time; 0 when it does not say until when. */
  | { type: 'turn'; turnId: string; state: AgentRunState; error?: string; startedAt?: number; endedAt?: number; limitUntil?: number }
  /** The chat went back: this item and every later one is gone. */
  | { type: 'rewind'; before: string }
  | { type: 'usage'; usage: AgentUsage }
  /** Changed rows of the list (titles, states). Not part of one conversation. */
  | { type: 'sessions'; sessions: AgentSessionSummary[]; removed?: string[] };

export interface AgentSessionSummary { id: string; engine: AgentEngineId; title: string; updatedAt: number; preview?: string; state?: AgentRunState;
  projectId?: string; access?: AgentAccessMode; /** Waits for the person. */ waiting?: 'approval' | 'question'; startedAt?: number; /** Files changed and not yet kept or undone. */ changed?: number;
  archived?: boolean; parentId?: string; copy?: AgentCopy; model?: string; effort?: string; usage?: AgentUsage }
export interface AgentSessionPage { sessions: AgentSessionSummary[]; projects: AgentProject[]; /** More, older chats exist past this page. */ cursor?: string }
export interface AgentReview { files: AgentFileChange[]; place: 'project' | 'copy'; project?: AgentProject; copy?: AgentCopy; /** Why changes cannot be listed here. */ problem?: string }
export interface AgentFolderEntry { name: string; folder: boolean; size?: number }
export interface AgentFileView { path: string; kind: 'text' | 'image' | 'page' | 'other'; text?: string; data?: string; mime?: string; size: number }
/** What the engine and the current permission level can serve. The view hides every control that is false. */
export interface AgentCapabilities {
  engine: AgentEngineId; available: boolean; reason?: string;
  send: boolean; interrupt: boolean; steer: boolean; compact: boolean; plan: boolean; questions: boolean;
  approvals: boolean;
  tools: string[];
  /** The permission choices this computer can hold, and why one is missing. */
  access?: AgentAccessMode[]; accessOff?: Partial<Record<AgentAccessMode, string>>;
  /** The computer itself holds commands to the folder (macOS). Without it every command asks. */
  holdsCommands?: boolean;
  rewind?: boolean; fork?: boolean; review?: boolean; terminal?: boolean; commands?: AgentCommand[];
}

export const AGENT_ITEM_LIMIT = 500;
export const AGENT_OUTPUT_LIMIT = 64 * 1024;
/** An answer has no limit; this stops a broken program only (researchMessages.ts). */
export const AGENT_TEXT_LIMIT = RESEARCH_MESSAGE_CHARS;

export interface AgentTranscript {
  readonly order: readonly string[];
  readonly items: ReadonlyMap<string, AgentItem>;
  /** Items dropped from memory to keep AGENT_ITEM_LIMIT; the engine still has them. */
  readonly dropped: number;
  readonly run: { state: AgentRunState; turnId?: string; error?: string; startedAt?: number; endedAt?: number; limitUntil?: number };
  readonly usage?: AgentUsage;
}

export const emptyTranscript = (): AgentTranscript => ({ order: [], items: new Map(), dropped: 0, run: { state: 'idle' } });

function appendText<T extends { text: string; truncated?: boolean }>(item: T, text: string): T {
  if (item.truncated || !text) return item;
  const room = AGENT_TEXT_LIMIT - item.text.length;
  return room >= text.length ? { ...item, text: item.text + text } : { ...item, text: item.text + text.slice(0, Math.max(0, room)), truncated: true };
}

/** Keeps the first half and the last half of AGENT_OUTPUT_LIMIT; the middle is counted, not kept. */
export function appendOutput(item: Extract<AgentItem, { kind: 'command' }>, text: string): Extract<AgentItem, { kind: 'command' }> {
  if (!text) return item;
  const half = AGENT_OUTPUT_LIMIT / 2;
  if (item.tail === undefined && item.output.length + text.length <= AGENT_OUTPUT_LIMIT) return { ...item, output: item.output + text };
  const joined = item.tail === undefined ? item.output + text : item.tail + text;
  const head = item.tail === undefined ? joined.slice(0, half) : item.output;
  const rest = item.tail === undefined ? joined.slice(half) : joined;
  const tail = rest.slice(-half);
  return { ...item, output: head, tail, omitted: (item.omitted || 0) + rest.length - tail.length };
}

function startedBy(event: Extract<AgentEvent, { type: 'delta' }>): AgentItem {
  const base = { id: event.id, ...(event.turnId ? { turnId: event.turnId } : {}) };
  if (event.kind === 'command') return { ...base, kind: 'command', command: '', output: '', state: 'running' };
  if (event.kind === 'plan') return { ...base, kind: 'plan', text: '', steps: [], state: 'running' };
  return { ...base, kind: event.kind, text: '', state: 'running' };
}

/** Applies a batch of events with one copy of the item map. Unchanged items keep their object identity, so memoised
 * rows for finished items do not re-render while the live item streams. */
export function applyAgentEvents(transcript: AgentTranscript, events: readonly AgentEvent[]): AgentTranscript {
  if (!events.length) return transcript;
  const items = new Map(transcript.items);
  let order = transcript.order as string[], orderCopied = false, run = transcript.run, usage = transcript.usage;
  const add = (id: string) => { if (!orderCopied) { order = [...order]; orderCopied = true; } order.push(id); };
  for (const event of events) {
    if (event.type === 'sessions') continue;
    if (event.type === 'usage') { usage = { ...usage, ...event.usage }; continue; }
    if (event.type === 'rewind') {
      const from = order.indexOf(event.before);
      if (from < 0) continue;
      for (const id of order.slice(from)) items.delete(id);
      order = order.slice(0, from); orderCopied = true;
      continue;
    }
    if (event.type === 'turn') {
      const startedAt = event.startedAt ?? (run.turnId === event.turnId ? run.startedAt : undefined);
      run = { state: event.state, turnId: event.turnId, ...(event.error ? { error: event.error } : {}), ...(startedAt ? { startedAt } : {}), ...(event.endedAt ? { endedAt: event.endedAt } : {}), ...(event.limitUntil === undefined ? {} : { limitUntil: event.limitUntil }) };
      // A turn that ended can no longer use a pending reply, and nothing in it is still streaming.
      if (event.state === 'completed' || event.state === 'interrupted' || event.state === 'failed') for (const [id, item] of items) {
        if ((item.kind === 'approval' || item.kind === 'question') && item.state === 'pending') items.set(id, item.kind === 'approval' ? { ...item, state: 'expired' } : { ...item, state: 'dismissed' });
        else if ((item.kind === 'assistant' || item.kind === 'reasoning') && item.state === 'running') items.set(id, { ...item, state: 'completed' });
        else if ((item.kind === 'tool' || item.kind === 'command' || item.kind === 'fileChange') && item.state === 'running') items.set(id, { ...item, state: event.state === 'completed' ? 'completed' : 'cancelled' });
      }
      continue;
    }
    if (event.type === 'item') {
      const previous = items.get(event.item.id);
      if (!previous) add(event.item.id);
      // A completed item replaces the streamed copy, except that a later snapshot never shortens the head/tail
      // bookkeeping of command output that arrived as deltas.
      items.set(event.item.id, previous?.kind === 'command' && event.item.kind === 'command' && previous.tail !== undefined && event.item.tail === undefined
        ? { ...event.item, output: previous.output, tail: previous.tail, omitted: previous.omitted } : event.item);
      continue;
    }
    const known = items.get(event.id);
    const item = known ?? startedBy(event);
    if (!known) add(event.id);
    if (item.kind === 'command') items.set(event.id, appendOutput(item, event.text));
    else if (item.kind === 'assistant' || item.kind === 'reasoning' || item.kind === 'plan') items.set(event.id, appendText(item, event.text));
  }
  let dropped = transcript.dropped;
  if (order.length > AGENT_ITEM_LIMIT) {
    const excess = order.length - AGENT_ITEM_LIMIT;
    for (const id of order.slice(0, excess)) items.delete(id);
    order = order.slice(excess);
    dropped += excess;
  }
  return { order, items, dropped, run, ...(usage ? { usage } : {}) };
}

/** Counts added and removed lines of one unified diff body, without the file headers. */
export function diffStats(diff: string): { additions: number; deletions: number } {
  let additions = 0, deletions = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) additions++; else if (line.startsWith('-')) deletions++;
  }
  return { additions, deletions };
}

/** Splits a multi-file unified diff (`diff --git a/… b/…` sections) into per-file changes. */
export function splitUnifiedDiff(diff: string): AgentFileChange[] {
  const files: AgentFileChange[] = [];
  for (const section of diff.split(/^(?=diff --git )/m)) {
    const header = section.match(/^diff --git a\/(.+?) b\/(.+)$/m);
    if (!header) continue;
    const body = section.slice(section.indexOf('\n') + 1);
    const change = /^new file mode/m.test(body) ? 'add' : /^deleted file mode/m.test(body) ? 'delete' : 'update';
    files.push({ path: header[1], change, ...(header[2] !== header[1] ? { movedTo: header[2] } : {}), diff: body, ...diffStats(body) });
  }
  return files;
}
