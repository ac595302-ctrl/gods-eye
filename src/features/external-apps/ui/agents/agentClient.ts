import { noJson } from '../../../../shared/noJson';
import type { ResearchAttachment, ResearchEngineStatus } from '../../../../shared/externalResearch';
import type { AgentAccessMode, AgentCapabilities, AgentEngineId, AgentEvent, AgentFileView, AgentFolderEntry, AgentItem, AgentProject, AgentReview, AgentSessionPage, AgentSessionSummary } from '../../../../shared/agentSessions';
import { researchClient } from '../../../ask-ai/ui/research/researchClient';

export type AgentSend = { text: string; model: string; effort?: string; mode: 'default' | 'plan'; attachments?: string[]; command?: 'init' | 'review' };
export type AgentReply = { decision: 'approve' | 'always' | 'decline' } | { answers: Record<string, string[]> } | { dismiss: true };
export type AgentStreamState = 'connecting' | 'open' | 'offline';
export type AgentNew = { projectId?: string; access?: AgentAccessMode; sideOf?: string };
export type AgentChange = { title?: string; archived?: boolean; access?: AgentAccessMode; projectId?: string | null };
type Events = (events: AgentEvent[]) => void;

/** One client for both views. The engine id selects the server adapter; nothing here is engine-specific, and no
 * permission is decided here: the server holds each limit. */
export interface AgentClient {
  capabilities(engine: AgentEngineId, signal?: AbortSignal): Promise<AgentCapabilities>;
  /** The shared signed-in research catalog; the views do not run a second model discovery. */
  engine(engine: AgentEngineId, signal?: AbortSignal): Promise<ResearchEngineStatus | null>;
  list(engine: AgentEngineId, query?: { search?: string; archived?: boolean; cursor?: string }, signal?: AbortSignal): Promise<AgentSessionPage>;
  /** Changed rows of the list, pushed by the server. */
  watch(engine: AgentEngineId, onEvents: Events): () => void;
  folders(engine: AgentEngineId, path: string, signal?: AbortSignal): Promise<Array<{ name: string; path: string }>>;
  addProject(engine: AgentEngineId, path: string): Promise<AgentProject>;
  removeProject(engine: AgentEngineId, projectId: string): Promise<void>;
  /** The newest page of a chat, read from the engine's own storage. */
  open(engine: AgentEngineId, sessionId: string, signal?: AbortSignal): Promise<{ items: AgentItem[]; olderAvailable: boolean; session?: AgentSessionSummary }>;
  create(engine: AgentEngineId, input?: AgentNew): Promise<AgentSessionSummary>;
  change(engine: AgentEngineId, sessionId: string, change: AgentChange): Promise<AgentSessionSummary>;
  fork(engine: AgentEngineId, sessionId: string): Promise<AgentSessionSummary>;
  remove(engine: AgentEngineId, sessionId: string, withCopy: boolean): Promise<void>;
  removeCopy(engine: AgentEngineId, sessionId: string, sure: boolean): Promise<AgentSessionSummary>;
  send(engine: AgentEngineId, sessionId: string, input: AgentSend): Promise<void>;
  interrupt(engine: AgentEngineId, sessionId: string): Promise<void>;
  compact(engine: AgentEngineId, sessionId: string, selection: { model: string; effort?: string }): Promise<void>;
  /** Back to a message: it and everything after it leaves the chat. Files stay as they are. */
  rewind(engine: AgentEngineId, sessionId: string, item: string): Promise<void>;
  reply(engine: AgentEngineId, sessionId: string, replyId: string, reply: AgentReply): Promise<void>;
  review(engine: AgentEngineId, sessionId: string, signal?: AbortSignal): Promise<AgentReview>;
  /** Keep it or Undo, for exactly the versions that the person saw. */
  decide(engine: AgentEngineId, sessionId: string, action: 'keep' | 'undo', files: Array<{ path: string; version: string }>): Promise<AgentReview>;
  folder(engine: AgentEngineId, sessionId: string, path: string, signal?: AbortSignal): Promise<AgentFolderEntry[]>;
  file(engine: AgentEngineId, sessionId: string, path: string, signal?: AbortSignal): Promise<AgentFileView>;
  /** The person's own command line in the copy. `close` ends it. */
  terminal(engine: AgentEngineId, sessionId: string, onText: (text: string) => void, onEnd: () => void): Promise<{ run(line: string): Promise<void>; close(): void }>;
  upload(file: File, signal?: AbortSignal): Promise<ResearchAttachment>;
  removeUpload(id: string): void;
  subscribe(engine: AgentEngineId, sessionId: string, onEvents: Events, onState: (state: AgentStreamState) => void): () => void;
}

const base = (engine: AgentEngineId) => `/api/agent-sessions/${engine}`;
const chat = (engine: AgentEngineId, id: string) => `${base(engine)}/sessions/${encodeURIComponent(id)}`;
async function json<T>(response: Response, fallback: string): Promise<T> {
  const body = await response.json().catch(noJson) as { error?: string };
  if (!response.ok) throw new Error(typeof body.error === 'string' && body.error.length < 400 ? body.error : `${fallback} (HTTP ${response.status}).`);
  return body as T;
}
const read = async <T,>(url: string, fallback: string, signal?: AbortSignal) => json<T>(await fetch(url, { credentials: 'same-origin', signal }), fallback);
const write = async <T,>(method: 'POST' | 'PATCH' | 'DELETE', url: string, fallback: string, body: unknown = {}) => json<T>(await fetch(url, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), fallback);
const frames = (onEvents: Events) => (message: MessageEvent) => { try { const events = JSON.parse(message.data) as AgentEvent[]; if (Array.isArray(events)) onEvents(events); } catch { /* a malformed frame is dropped, not drawn */ } };

export const httpAgentClient: AgentClient = {
  capabilities: (engine, signal) => read(`${base(engine)}/capabilities`, 'The status is not available', signal),
  engine: async (engine, signal) => (await researchClient.getEngines(signal, false, engine)).engines.find(item => item.id === engine) ?? null,
  list: (engine, query = {}, signal) => {
    const search = new URLSearchParams({ ...(query.search ? { search: query.search } : {}), ...(query.archived ? { archived: 'true' } : {}), ...(query.cursor ? { cursor: query.cursor } : {}) });
    return read(`${base(engine)}/sessions${search.size ? `?${search}` : ''}`, 'The chats are not available', signal);
  },
  watch(engine, onEvents) { const source = new EventSource(`${base(engine)}/sessions/events`, { withCredentials: true }); source.onmessage = frames(onEvents); return () => source.close(); },
  folders: async (engine, path, signal) => (await read<{ folders: Array<{ name: string; path: string }> }>(`${base(engine)}/projects/folders?${new URLSearchParams({ path })}`, 'The folders are not available', signal)).folders,
  addProject: (engine, path) => write('POST', `${base(engine)}/projects`, 'The folder was not added', { path }),
  removeProject: async (engine, id) => { await write('DELETE', `${base(engine)}/projects/${encodeURIComponent(id)}`, 'The project stayed in the list'); },
  open: (engine, id, signal) => read(chat(engine, id), 'This chat could not be opened', signal),
  create: (engine, input = {}) => write('POST', `${base(engine)}/sessions`, 'A new chat could not be started', input),
  change: (engine, id, change) => write('PATCH', chat(engine, id), 'The chat was not changed', change),
  fork: (engine, id) => write('POST', `${chat(engine, id)}/fork`, 'The second chat was not started'),
  remove: async (engine, id, withCopy) => { await write('DELETE', `${chat(engine, id)}${withCopy ? '?copy=true' : ''}`, 'The chat was not deleted'); },
  removeCopy: (engine, id, sure) => write('DELETE', `${chat(engine, id)}/copy${sure ? '?sure=true' : ''}`, 'The copy was not removed'),
  send: async (engine, id, input) => { await write('POST', `${chat(engine, id)}/send`, 'The message was not sent', input); },
  interrupt: async (engine, id) => { await write('POST', `${chat(engine, id)}/interrupt`, 'Stop did not arrive'); },
  compact: async (engine, id, selection) => { await write('POST', `${chat(engine, id)}/compact`, 'The chat was not shortened', selection); },
  rewind: async (engine, id, item) => { await write('POST', `${chat(engine, id)}/rewind`, 'The chat did not go back', { item }); },
  reply: async (engine, id, replyId, reply) => { await write('POST', `${chat(engine, id)}/reply/${encodeURIComponent(replyId)}`, 'The answer did not arrive', reply); },
  review: (engine, id, signal) => read(`${chat(engine, id)}/review`, 'The changes are not available', signal),
  decide: (engine, id, action, files) => write('POST', `${chat(engine, id)}/review`, action === 'keep' ? 'The change was not kept' : 'The change was not undone', { action, files }),
  folder: async (engine, id, path, signal) => (await read<{ entries: AgentFolderEntry[] }>(`${chat(engine, id)}/folder?${new URLSearchParams({ path })}`, 'The folder is not available', signal)).entries,
  file: (engine, id, path, signal) => read(`${chat(engine, id)}/file?${new URLSearchParams({ path })}`, 'The file is not available', signal),
  async terminal(engine, id, onText, onEnd) {
    const { terminal } = await write<{ terminal: string }>('POST', `${chat(engine, id)}/terminal`, 'The terminal did not start'), url = `${chat(engine, id)}/terminal/${encodeURIComponent(terminal)}`;
    const source = new EventSource(url, { withCredentials: true });
    source.onmessage = message => { try { const { text } = JSON.parse(message.data) as { text?: string }; if (typeof text === 'string') onText(text); } catch { /* dropped */ } };
    source.onerror = () => { source.close(); onEnd(); };
    return { run: async line => { await write('POST', url, 'The command did not start', { line }); }, close: () => source.close() };
  },
  upload: (file, signal) => researchClient.uploadAttachment!(file, signal),
  removeUpload: id => { void researchClient.removeAttachment?.(id).catch(() => undefined); },
  subscribe(engine, id, onEvents, onState) {
    let source: EventSource | null = null, closed = false, retry: ReturnType<typeof setTimeout> | undefined, attempt = 0;
    const connect = () => {
      if (closed) return;
      onState('connecting');
      source = new EventSource(`${chat(engine, id)}/events`, { withCredentials: true });
      source.onopen = () => { attempt = 0; onState('open'); };
      source.onmessage = frames(onEvents);
      source.onerror = () => {
        source?.close(); source = null; onState('offline');
        // Bounded reconnect inside the current view; the transcript already drawn stays.
        if (!closed && attempt < 6) retry = setTimeout(connect, Math.min(8000, 500 * 2 ** attempt++));
      };
    };
    connect();
    return () => { closed = true; if (retry) clearTimeout(retry); source?.close(); };
  },
};
