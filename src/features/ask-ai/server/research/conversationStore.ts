import {capturedSourceReferences} from '../../../../shared/sourceDependencies';
import { titleWithin } from '../../../../shared/wordLines';
import type {InvestigationContext} from '../../../../shared/investigationContext';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { z } from 'zod';
import type { ResearchMessage } from '../../../../shared/researchMessages';
import { researchMessageSchema } from '../../../../shared/researchMessageSchema';
import { intelWorkflowSchema, type IntelWorkflow } from '../../../../shared/intelWorkflow';
import { flowForScreen, flowRunSchema, type FlowRun, type SavedFlowRun } from '../../../../shared/intelFlow';
import { intelInvestigationSchema, type IntelInvestigation } from '../../../../shared/intelInvestigation';
import { agentRoomMessageSchema, type AgentRoomMessage } from '../../../../shared/agentCoordinationRoom';
import { PROGRAM_LIMITS } from '../../../../shared/researchProgram';
import type { ResearchAgentActivity, ResearchCitation, ResearchEngineId, ResearchTrace } from '../../../../shared/externalResearch';
import { godsEyeDataPath } from '../../../../server/dataDirectory';
import { researchViewSchema, type ResearchView } from '../../../../shared/researchView';
import { coldFiles } from '../../../../platform/memory/server/coldTier/coldFiles';
import { decryptLocalBytes, decryptLocalSecret, encryptLocalBytes, encryptLocalSecret } from '../../../../platform/workspace/server/workspaceStore';

/** Saved chats (27 Dec 2026): one file for each chat and one small list of all of them.
 *
 * Until then every chat lay in one encrypted file of at most 20 MB, read and written whole for each change; about 13 long
 * investigations filled it. Now the only bound is the disk. In the folder beside the old file:
 *   index.geci      the list: projects and, for each chat, its title, project, dates, native threads and sizes. What the list
 *                   says of these is what counts, so a new name, project, Archive or Recycle Bin writes this file only.
 *   <chat id>.gec   the words of one chat: messages, summary, annotations and its accepted requests.
 * Both are compressed, then sealed with this computer's key; a chat's own id is part of the seal. A chat's file is written
 * before the list, so an interrupted change never leaves the list with a chat that has no file.
 *
 * The old file stays for the build before this one. A chat deleted forever leaves it too; a chat that an older build changed
 * there since is taken over again; it goes after two weeks. The file of a chat that nobody opened for long may also be in
 * Google Drive (platform/memory/server/coldTier/coldFiles.ts); `ready` in the routes brings it back before it is read. */
const SCHEMA = 'gods-eye.research-conversations.v1' as const;
const INDEX_SCHEMA = 'gods-eye.research-chat-index.v1' as const, CHAT_SCHEMA = 'gods-eye.research-chat.v1' as const;
const MAGIC = Buffer.from('GECHAT1\n');
const MAX_DELETED_KEYS = 5000;
const MAX_PAGE_SIZE = 100, OLD_FILE_DAYS = 14;
/** Free disk that a new question needs. An answer that finds the disk full afterwards would be lost. */
const ROOM = 64 * 1024 * 1024;
const UUID = z.string().uuid();
const REQUEST_KEY = z.string().min(16).max(128).regex(/^[A-Za-z0-9:_-]+$/);
export type ResearchFinalStatus = 'completed' | 'failed' | 'cancelled';

export interface ResearchProjectDto { id: string; name: string; workspace: string; description: string; createdAt: string; updatedAt: string }
export interface ResearchMessageDto {
  id: string; role: 'user' | 'assistant'; requestKey: string | null; text: string;
  citations: ResearchCitation[]; traces: ResearchTrace[]; finalStatus: ResearchFinalStatus | null;
  view?: ResearchView;
  contextKey?:string;
  /** The day this answer's research stopped at (YYYY-MM-DD), when it ran as of a date. */
  asOf?:string;
  engine?: ResearchEngineId; model?: string; messages?: ResearchMessage[]; agents?: ResearchAgentActivity[]; roomMessages?: AgentRoomMessage[]; intelWorkflow?: IntelWorkflow; createdAt: string;
  /** On the question: the run of the plan's steps. It is written after each step, so a run that stops can go on. */ flow?: FlowRun;
}
export interface ResearchContextSummaryDto { text: string; approved: true; approvedAt: string; throughMessageId: string | null; revision: number }
export interface ResearchConversationDto {
  id: string; projectId: string; title: string; acceptedQuestion: string | null;
  archived?: boolean;
  /** Set when the chat is in Trash (3 Dec 2026): hidden from lists and closed to new turns until restored or deleted forever. */
  trashedAt?: string;
  investigation?: IntelInvestigation;
  contextSummary: ResearchContextSummaryDto | null; messages: ResearchMessageDto[]; createdAt: string; updatedAt: string;
  nativeSessions?: Partial<Record<ResearchEngineId, { key: string; threadId?: string; binding: string }>>;
}
export interface ResearchConversationListItem {
  id: string; projectId: string; title: string; acceptedQuestion: string | null;
  archived?: boolean;
  messageCount: number; createdAt: string; updatedAt: string;
}

/** Synchronous local backend. Project/workspace values are logical labels, never filesystem roots. */
export interface ResearchConversationStoreApi {
  listProjects(input?: { limit?: number; cursor?: string }): ResearchProjectDto[];
  createProject(input: { name: string; workspace?: string; description?: string }): ResearchProjectDto;
  /** Remove a project and keep its chats: they go to another project, with their dates. Returns the chats that moved. */
  dissolveProject(id: string, into: string): { project: ResearchProjectDto; moved: string[] };
  /** Move chats to a project without a change of their dates; chats that are gone are left out. */
  fileConversations(ids: string[], projectId: string): number;
  conversationIndex(): ResearchConversationListItem[];
  updateProject(id: string, patch: { name?: string; workspace?: string; description?: string | null }): ResearchProjectDto;
  deleteProject(id: string): void;
  listConversations(input?: { projectId?: string; limit?: number; cursor?: string }): ResearchConversationListItem[];
  investigationStates?(limit?: number): Array<{ id: string; title: string; archived: boolean; updatedAt: string; annotations: IntelInvestigation['annotations'] }>;
  revision?(): string;
  createConversation(input: { projectId: string; title: string }): ResearchConversationDto;
  getConversation(id: string): ResearchConversationDto;
  updateConversation(id: string, patch: { projectId?: string; title?: string; archived?: boolean }): ResearchConversationDto;
  forkConversation(id: string): ResearchConversationDto;
  deleteConversation(id: string): void;
  /** Move a chat to Trash, or restore it (restore = true). Its record and native files stay until deleted forever. */
  trashConversation?(id: string, restore?: boolean): ResearchConversationListItem & { trashVersion?: string };
  setInvestigation(id: string, input: IntelInvestigation): ResearchConversationDto;
  acceptQuestion(id: string, input: { requestKey: string; question: string; contextKey?:string }): ResearchMessageDto;
  appendCompletedMessage(id: string, input: {
    requestKey: string; text: string; citations: ResearchCitation[]; traces: ResearchTrace[];
    view?: ResearchView;
    contextKey?:string;
    asOf?:string;
    finalStatus: ResearchFinalStatus; engine?: ResearchEngineId; model?: string; messages?: ResearchMessage[]; agents?: ResearchAgentActivity[]; roomMessages?: AgentRoomMessage[]; intelWorkflow?: IntelWorkflow;
  }): ResearchMessageDto;
  saveFlow(id: string, requestKey: string, run: FlowRun, plan?: IntelWorkflow): void;
  flowRuns(limit?: number): SavedFlowRun[];
  setContextSummary(id: string, input: { text: string; approved: true }): ResearchContextSummaryDto;
  nativeSession(id: string, engine: ResearchEngineId, binding: string): { key: string; threadId?: string };
  /** A new native thread under the same binding: the old one lacks a tool that this chat has now. */
  renewNativeSession(id: string, engine: ResearchEngineId): { key: string };
  bindNativeThread(id: string, engine: ResearchEngineId, key: string, threadId: string): void;
  /** Every chat with its stored size and the native folders it uses, for Settings → Data (3 Dec 2026). */
  storageIndex?(): ResearchChatStorageRow[];
}
export type ChatTrashSelection = { id: string; trashVersion: string };
export interface ResearchChatStorageRow {
  id: string; title: string; archived: boolean; updatedAt: string; messageCount: number; trashedAt?: string; trashVersion?: string;
  /** Bytes of this chat's words before compression, and of its file on this computer (none while it is only in Google Drive). */
  recordBytes: number;
  fileBytes?: number;
  /** It has notes, a watched question or steps that wait: its words stay on this computer. */
  stays?: boolean;
  native: Array<{ engine: ResearchEngineId; key: string; threadId?: string }>;
}

export class ResearchConversationStoreError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) { super(message); }
}

type Project = ResearchProjectDto;
type Message = ResearchMessageDto;
type Conversation = ResearchConversationDto;
type RequestRecord = { requestKey: string; conversationId: string | null; question: string; userMessageId: string | null; resultMessageId: string | null; status: 'accepted' | 'completed' | 'deleted' };
type State = { schema: typeof SCHEMA; projects: Project[]; conversations: Conversation[]; requests: RequestRecord[] };
type Row = Omit<Conversation, 'messages' | 'contextSummary' | 'investigation'> & {
  messageCount: number; recordBytes: number;
  /** Has annotations; the latest start of a run of steps, and whether one waits. */
  notes?: boolean; steps?: string; waits?: boolean;
};
type Index = { schema: typeof INDEX_SCHEMA; projects: Project[]; chats: Row[]; keys: Array<[key: string, chat: string | null]>; old?: { revision: string; until: string } };
type Words = { schema: typeof CHAT_SCHEMA; id: string; row: { projectId: string; title: string; createdAt: string; updatedAt: string }; acceptedQuestion: string | null; contextSummary: ResearchContextSummaryDto | null; investigation?: IntelInvestigation; messages: Message[]; requests: RequestRecord[] };
/** A chat as it is changed: its row, its words and its accepted requests. */
type Open = { chat: Conversation; requests: RequestRecord[]; row: Row; index: Index };
type Envelope = { schema: typeof SCHEMA; algorithm: 'aes-256-gcm'; ciphertext: string; iv: string; tag: string };

const citationSchema = z.object({ newsReference:z.object({articleId:z.string().min(1).max(180),revisionId:z.string().min(1).max(180)}).strict().optional(), mailboxKey: z.string().regex(/^[0-9a-f]{64}$/).optional(), id: z.string().min(1).max(256), provider: z.enum(['gmail', 'x', 'news', 'map', 'memory']), remoteId: z.string().min(1).max(256), title: z.string().min(1).max(1000), url: z.string().max(4000).optional(), image: z.string().max(4000).optional(), author: z.string().max(500).optional(), date: z.string().max(100).optional() }).strict();
const traceSchema = z.object({ memoryObjectId: z.string().min(1).max(180).optional(), id: z.string().min(1).max(256), tool: z.string().min(1).max(256), summary: z.string().max(4000), state: z.enum(['running', 'completed', 'failed', 'cancelled']), itemCount: z.number().int().nonnegative().optional(), error: z.string().max(2000).optional(),
  program: z.object({ code: z.string().max(PROGRAM_LIMITS.codeChars), output: z.string().max(PROGRAM_LIMITS.outputChars + 200), ms: z.number().nonnegative() }).strict().optional() }).strict();
const agentSchema = z.object({ id: z.string().min(1).max(160), name: z.string().min(1).max(200), task: z.string().max(4000), state: z.enum(['queued', 'running', 'completed', 'failed', 'cancelled']), summary: z.string().max(4000).optional(), startedAt: z.string().datetime().optional(), endedAt: z.string().datetime().optional() }).strict();
const messageSchema = z.object({ id: UUID, role: z.enum(['user', 'assistant']), requestKey: REQUEST_KEY.nullable(), text: z.string(), citations: z.array(citationSchema), traces: z.array(traceSchema), finalStatus: z.enum(['completed', 'failed', 'cancelled']).nullable(), engine: z.enum(['codex', 'opencode']).optional(), model: z.string().max(200).optional(), messages: z.array(researchMessageSchema).optional(), agents: z.array(agentSchema).max(12).optional(), roomMessages: z.array(agentRoomMessageSchema).max(64).optional(), intelWorkflow: intelWorkflowSchema.optional(), flow: flowRunSchema.optional(), view:researchViewSchema.optional(), contextKey:z.string().min(1).max(80).optional(), asOf:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), createdAt: z.string().datetime() }).strict();
const summarySchema = z.object({ text: z.string().min(1).max(16_000), approved: z.literal(true), approvedAt: z.string().datetime(), throughMessageId: UUID.nullable(), revision: z.number().int().positive() }).strict();
const projectSchema = z.object({ id: UUID, name: z.string().min(1).max(120), workspace: z.string().min(1).max(100), description: z.string().max(2000), createdAt: z.string().datetime(), updatedAt: z.string().datetime() }).strict();
const nativeSessionSchema = z.object({ key: UUID, threadId: z.string().min(1).max(200).regex(/^[A-Za-z0-9_-]+$/).optional(), binding: z.string().min(1).max(256) }).strict();
const conversationSchema = z.object({ id: UUID, projectId: UUID, title: z.string().min(1).max(200), archived: z.boolean().optional(), trashedAt: z.string().datetime().optional(), investigation: intelInvestigationSchema.optional(), acceptedQuestion: z.string().max(4000).nullable(), contextSummary: summarySchema.nullable(), messages: z.array(messageSchema), createdAt: z.string().datetime(), updatedAt: z.string().datetime(), nativeSessions: z.object({ codex: nativeSessionSchema.optional(), opencode: nativeSessionSchema.optional() }).strict().optional() }).strict();
const requestSchema = z.object({ requestKey: REQUEST_KEY, conversationId: UUID.nullable(), question: z.string().max(4000), userMessageId: UUID.nullable(), resultMessageId: UUID.nullable(), status: z.enum(['accepted', 'completed', 'deleted']) }).strict();
const stateSchema = z.object({ schema: z.literal(SCHEMA), projects: z.array(projectSchema), conversations: z.array(conversationSchema), requests: z.array(requestSchema) }).strict();
const rowSchema = conversationSchema.omit({ messages: true, contextSummary: true, investigation: true }).extend({ messageCount: z.number().int().nonnegative(), recordBytes: z.number().int().nonnegative(), notes: z.boolean().optional(), steps: z.string().max(40).optional(), waits: z.boolean().optional() }).strict();
const indexSchema = z.object({ schema: z.literal(INDEX_SCHEMA), projects: z.array(projectSchema), chats: z.array(rowSchema), keys: z.array(z.tuple([z.string(), UUID.nullable()])), old: z.object({ revision: z.string(), until: z.string().datetime() }).strict().optional() }).strict();
const wordsSchema = z.object({ schema: z.literal(CHAT_SCHEMA), id: UUID, row: z.object({ projectId: UUID, title: z.string(), createdAt: z.string(), updatedAt: z.string() }).strict(), acceptedQuestion: z.string().max(4000).nullable(), contextSummary: summarySchema.nullable(), investigation: intelInvestigationSchema.optional(), messages: z.array(messageSchema), requests: z.array(requestSchema) }).strict();

/** The key of a deleted chat only stops a late repeat of its request, so the oldest of those leave first. */
export function dropDeletedKeys(index: { keys: Array<[key: string, chat: string | null]> }, limit = MAX_DELETED_KEYS) {
  let over = index.keys.reduce((count, [, chat]) => count + Number(chat === null), 0) - limit;
  if (over > 0) index.keys = index.keys.filter(([, chat]) => chat !== null || over-- <= 0);
}
const listItem = ({ id, projectId, title, archived, acceptedQuestion, messageCount, createdAt, updatedAt }: Row): ResearchConversationListItem => ({ id, projectId, title, archived, acceptedQuestion, messageCount, createdAt, updatedAt });
const newest = (a: { updatedAt: string; id: string }, b: { updatedAt: string; id: string }) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id);
function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
function invalid(message: string): never { throw new ResearchConversationStoreError('invalid_input', message); }
function damaged(): never { throw new ResearchConversationStoreError('store_integrity', 'Research conversation storage could not be authenticated or read; refusing to overwrite it.', 500); }
const revisionOf = (file: string) => { try { const stat = fs.statSync(file); return `${stat.size}:${stat.mtimeMs}`; } catch { return 'none'; } };
function validateState(value: unknown): State {
  const parsed = stateSchema.safeParse(value);
  if (!parsed.success) throw new ResearchConversationStoreError('store_integrity', 'Research conversation storage is invalid; refusing to overwrite it.', 500);
  const data = parsed.data as State;
  const projectIds = new Set(data.projects.map((item) => item.id)), conversationIds = new Set(data.conversations.map((item) => item.id));
  const requestKeys = new Set<string>();
  if (projectIds.size !== data.projects.length || conversationIds.size !== data.conversations.length) throw new ResearchConversationStoreError('store_integrity', 'Research conversation storage is invalid; refusing to overwrite it.', 500);
  for (const chat of data.conversations) {
    if (!projectIds.has(chat.projectId)) throw new ResearchConversationStoreError('store_integrity', 'Research conversation storage is invalid; refusing to overwrite it.', 500);
    for (const message of chat.messages) if (message.id === '') throw new ResearchConversationStoreError('store_integrity', 'Research conversation storage is invalid; refusing to overwrite it.', 500);
  }
  for (const request of data.requests) {
    if (requestKeys.has(request.requestKey)) throw new ResearchConversationStoreError('store_integrity', 'Research conversation storage is invalid; refusing to overwrite it.', 500);
    requestKeys.add(request.requestKey);
    if (request.status !== 'deleted' && (!request.conversationId || !conversationIds.has(request.conversationId))) throw new ResearchConversationStoreError('store_integrity', 'Research conversation storage is invalid; refusing to overwrite it.', 500);
  }
  return data;
}

export class EncryptedResearchConversationStore implements ResearchConversationStoreApi {
  /** The folder of the chats: the old file's name without its ending. */
  readonly folder: string;
  constructor(readonly filePath = godsEyeDataPath('research-conversations.json')) { this.folder = filePath.replace(/\.json$/i, '') + (/\.json$/i.test(filePath) ? '' : '.chats'); }
  get indexPath() { return path.join(this.folder, 'index.geci'); }
  chatPath(id: string) { this.validId(id); return path.join(this.folder, `${id.toLowerCase()}.gec`); }

  listProjects(input: { limit?: number; cursor?: string } = {}): ResearchProjectDto[] {
    const options = this.listInput(input);
    const rows = [...this.view().projects].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    return clone(this.page(rows, options.cursor, options.limit));
  }
  allProjects(): ResearchProjectDto[] { return clone(this.view().projects).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)); }
  createProject(input: { name: string; workspace?: string; description?: string }): ResearchProjectDto {
    const value = z.object({ name: z.string().trim().min(1).max(120), workspace: z.string().trim().min(1).max(100).optional(), description: z.string().max(2000).optional() }).strict().safeParse(input);
    if (!value.success) invalid('Invalid research project.');
    return this.change((index, now) => {
      const row: Project = { id: crypto.randomUUID(), name: value.data.name, workspace: value.data.workspace ?? 'default', description: value.data.description ?? '', createdAt: now, updatedAt: now };
      index.projects.push(row); return clone(row);
    });
  }
  updateProject(id: string, patch: { name?: string; workspace?: string; description?: string | null }): ResearchProjectDto {
    this.validId(id); const value = z.object({ name: z.string().trim().min(1).max(120).optional(), workspace: z.string().trim().min(1).max(100).optional(), description: z.string().max(2000).nullable().optional() }).strict().refine((v) => Object.keys(v).length > 0).safeParse(patch);
    if (!value.success) invalid('Invalid project update.');
    return this.change((index, now) => { const row = index.projects.find((p) => p.id === id); if (!row) this.notFound('Project');
      if (value.data.name !== undefined) row.name = value.data.name; if (value.data.workspace !== undefined) row.workspace = value.data.workspace;
      if (value.data.description !== undefined) row.description = value.data.description ?? ''; row.updatedAt = now; return clone(row); });
  }
  deleteProject(id: string): void {
    this.validId(id); this.change((index) => { const i = index.projects.findIndex((p) => p.id === id); if (i < 0) this.notFound('Project');
      if (index.chats.some((c) => c.projectId === id)) throw new ResearchConversationStoreError('project_not_empty', 'Delete or move the project conversations first.', 409); index.projects.splice(i, 1); });
  }
  dissolveProject(id: string, into: string): { project: ResearchProjectDto; moved: string[] } {
    this.validId(id); this.validId(into); if (id === into) invalid('Invalid project move.');
    return this.change((index) => {
      const at = index.projects.findIndex((p) => p.id === id); if (at < 0 || !index.projects.some((p) => p.id === into)) this.notFound('Project');
      const chats = index.chats.filter((c) => c.projectId === id); for (const chat of chats) chat.projectId = into;
      return { project: clone(index.projects.splice(at, 1)[0]), moved: chats.map((c) => c.id) };
    });
  }
  fileConversations(ids: string[], projectId: string): number {
    this.validId(projectId); const wanted = new Set(ids);
    return this.change((index) => { if (!index.projects.some((p) => p.id === projectId)) this.notFound('Project');
      const chats = index.chats.filter((c) => wanted.has(c.id)); for (const chat of chats) chat.projectId = projectId; return chats.length; });
  }
  /** Every chat outside the Recycle Bin, newest first, without its messages. A page of 100 hid the older chats from the list
   * and its search. */
  conversationIndex(): ResearchConversationListItem[] { return this.view().chats.filter((item) => !item.trashedAt).sort(newest).map(listItem); }
  listConversations(input: { projectId?: string; limit?: number; cursor?: string } = {}): ResearchConversationListItem[] {
    const options = z.object({ projectId: UUID.optional(), limit: z.number().int().min(1).max(MAX_PAGE_SIZE).optional(), cursor: UUID.optional() }).strict().safeParse(input);
    if (!options.success) invalid('Invalid conversation list request.');
    const rows = this.view().chats.filter((item) => !item.trashedAt && (!options.data.projectId || item.projectId === options.data.projectId)).sort(newest);
    return this.page(rows, options.data.cursor, options.data.limit).map(listItem);
  }
  /** Investigations with annotations, for the attention list (23 Nov): bounded, newest first, no messages. */
  investigationStates(limit = 100) {
    return this.view().chats.filter(row => !row.trashedAt && row.notes).sort(newest).slice(0, limit)
      .map(row => ({ id: row.id, title: row.title, archived: Boolean(row.archived), updatedAt: row.updatedAt, annotations: clone(this.small(row).annotations) }));
  }
  /** Changes on every write: each one also writes the list. */
  revision() { return revisionOf(this.indexPath); }
  investigationReferences(context: InvestigationContext) {
    return this.view().chats.filter(row => !row.trashedAt && row.notes).sort(newest).flatMap(row => {
      const references = this.small(row).annotations.flatMap(item => item.context ? capturedSourceReferences(item.context, context) : []);
      return references.length ? [{ id: row.id, title: row.title, updatedAt: row.updatedAt, archived: Boolean(row.archived), references }] : [];
    });
  }
  createConversation(input: { projectId: string; title: string }): ResearchConversationDto {
    const value = z.object({ projectId: UUID, title: z.string().trim().min(1).max(200) }).strict().safeParse(input); if (!value.success) invalid('Invalid research conversation.');
    return this.change((index, now) => { if (!index.projects.some((p) => p.id === value.data.projectId)) this.notFound('Project');
      return clone(this.add(index, { id: crypto.randomUUID(), projectId: value.data.projectId, title: value.data.title, acceptedQuestion: null, contextSummary: null, messages: [], createdAt: now, updatedAt: now }, [])); });
  }
  getConversation(id: string): ResearchConversationDto { this.validId(id); return clone(this.read(this.rowOf(this.view(), id)).chat); }
  updateConversation(id: string, patch: { projectId?: string; title?: string; archived?: boolean }): ResearchConversationDto {
    this.validId(id); const value = z.object({ projectId: UUID.optional(), title: z.string().trim().min(1).max(200).optional(), archived: z.boolean().optional() }).strict().refine((v) => Object.keys(v).length > 0).safeParse(patch); if (!value.success) invalid('Invalid conversation update.');
    this.change((index, now) => { const row = this.rowOf(index, id);
      if (value.data.projectId !== undefined) { if (!index.projects.some((p) => p.id === value.data.projectId)) this.notFound('Project'); row.projectId = value.data.projectId; }
      if (value.data.title !== undefined) row.title = value.data.title;
      if (value.data.archived !== undefined) row.archived = value.data.archived;
      row.updatedAt = now; });
    return this.getConversation(id);
  }
  /** Copy completed receipts only. Never reuse a native session or execution key. */
  forkConversation(id: string): ResearchConversationDto {
    this.validId(id);
    return this.change((index, now) => {
      const source = this.read(this.rowOf(index, id)).chat, requests: RequestRecord[] = [];
      const pairs = source.messages.filter(message => message.role === 'user').map(question => ({ question, answer: source.messages.find(message => message.role === 'assistant' && message.requestKey === question.requestKey && message.finalStatus === 'completed') })).filter(pair => pair.answer);
      const chat: Conversation = { id: crypto.randomUUID(), projectId: source.projectId, title: `${titleWithin(source.title, 113)} · fork`, acceptedQuestion: null, contextSummary: null, messages: [], createdAt: now, updatedAt: now };
      const ids = new Map<string, string>();
      for (const { question, answer } of pairs) {
        const requestKey = crypto.randomUUID();
        const user = { ...clone(question), id: crypto.randomUUID(), requestKey };
        const assistant = { ...clone(answer!), id: crypto.randomUUID(), requestKey };
        ids.set(question.id, user.id); ids.set(answer!.id, assistant.id);
        chat.messages.push(user, assistant);
        requests.push({ requestKey, conversationId: chat.id, question: user.text, userMessageId: user.id, resultMessageId: assistant.id, status: 'completed' });
      }
      if (source.contextSummary) {
        const cutoff = source.messages.findIndex(message => message.id === source.contextSummary!.throughMessageId);
        const through = source.messages.slice(0, cutoff + 1).reverse().find(message => ids.has(message.id));
        chat.contextSummary = { ...clone(source.contextSummary), throughMessageId: through ? ids.get(through.id)! : null };
      }
      if (source.investigation) {
        const copiedTurnIds = new Map(pairs.map(({ question }, at) => [question.requestKey, chat.messages[at * 2].requestKey]));
        chat.investigation = { ...clone(source.investigation), revision: 0, annotations: source.investigation.annotations.map(item => ({ ...clone(item), evidence: item.evidence.filter(ref => copiedTurnIds.has(ref.turnId)).map(ref => ({ ...ref, turnId: copiedTurnIds.get(ref.turnId)! })) })) };
      }
      return clone(this.add(index, chat, requests));
    });
  }
  // A review belongs to one move, even if restore and re-trash happen in the same millisecond.
  // Keep only one receipt per trashed chat. A restart or an external rewrite of the sealed index
  // retires all receipts, without changing the strict on-disk v1 format or the displayed dates.
  private trashReviews = new Map<string, { version: string; fingerprint: string }>();
  private indexFingerprint = '';
  private observeIndex(index: Index, bytes: Buffer, ownWrite = false) {
    const digest = crypto.createHash('sha256').update(bytes).digest('hex');
    if (!ownWrite && digest === this.indexFingerprint) return;
    const reviews = new Map<string, { version: string; fingerprint: string }>();
    for (const row of index.chats) {
      if (!row.trashedAt) continue;
      const fingerprint = crypto.createHash('sha256').update(JSON.stringify(row)).digest('hex');
      const prior = ownWrite && this.trashReviews.get(row.id);
      reviews.set(row.id, prior && prior.fingerprint === fingerprint ? prior : { version: crypto.randomUUID(), fingerprint });
    }
    this.trashReviews = reviews;
    this.indexFingerprint = digest;
    this.list = null;
  }
  private reviewedRows(index: Index, selection: ChatTrashSelection[]) {
    const wanted = new Map(selection.map(item => [item.id, item.trashVersion]));
    const rows = index.chats.filter(row => row.trashedAt && wanted.has(row.id));
    if (!selection.length || rows.length !== selection.length || rows.some(row => !wanted.get(row.id) || this.trashReviews.get(row.id)?.version !== wanted.get(row.id))) {
      throw new ResearchConversationStoreError('trash_changed', 'Chats in Trash changed. Refresh Trash and review them again.', 409);
    }
    return rows;
  }
  readTrashedChat(item: ChatTrashSelection): ResearchConversationDto {
    return this.withLock(() => {
      const [row] = this.reviewedRows(this.readIndex(true), [item]);
      return this.readChat(row).chat;
    });
  }
  /** Only the list changes, so a chat that is in Google Drive goes to the Recycle Bin and back without a download. */
  trashConversation(id: string, restore = false): ResearchConversationListItem & { trashVersion?: string } {
    this.validId(id);
    const item = this.change((index, now) => {
      const row = this.rowOf(index, id);
      if (restore) delete row.trashedAt;
      else {
        if (row.trashedAt) throw new ResearchConversationStoreError('trashed', 'This chat is already in Trash.', 409);
        row.trashedAt = now;
      }
      return listItem(row);
    });
    return restore ? item : { ...item, trashVersion: this.trashReviews.get(id)!.version };
  }
  /** Validate the entire selection under the writer lock before touching any record or file. */
  changeTrash(selection: ChatTrashSelection[], action: 'restore' | 'delete') {
    const removed = this.change(index => {
      const rows = this.reviewedRows(index, selection);
      if (action === 'restore') {
        for (const row of rows) delete row.trashedAt;
        return [];
      }
      const receipts = rows.map(row => ({ id: row.id, native: nativeRows(row),
        investigation: row.notes ? this.readChat(row).chat.investigation : undefined }));
      this.removeRows(index, new Set(rows.map(row => row.id)));
      return receipts;
    });
    for (const row of removed) this.removeWords(row.id);
    return removed;
  }
  deleteConversation(id: string): void {
    this.validId(id);
    this.change(index => { this.rowOf(index, id); this.removeRows(index, new Set([id])); });
    this.removeWords(id);
  }
  private removeRows(index: Index, ids: Set<string>) {
    index.chats = index.chats.filter(row => !ids.has(row.id));
    index.keys = index.keys.map(([key, chat]) => [key, chat && ids.has(chat) ? null : chat]);
    this.forgetInOldFile(index, ids);
  }
  private removeWords(id: string) {
    this.kept.delete(id); this.smalls.delete(id);
    fs.rmSync(this.chatPath(id), { force: true }); coldFiles().forget(this.chatPath(id));
  }
  /** What an annotation owner needs of a chat, without its messages. */
  notesOf(id: string): Pick<ResearchConversationDto, 'id' | 'investigation'> { const row = this.rowOf(this.view(), id); return row.notes ? { id, investigation: clone(this.read(row).chat.investigation) } : { id }; }
  hasConversation(id: string) { return UUID.safeParse(id).success && this.view().chats.some(row => row.id === id); }
  nativeOf(id: string): ResearchChatStorageRow['native'] { return nativeRows(this.rowOf(this.view(), id)); }
  setInvestigation(id: string, input: IntelInvestigation): ResearchConversationDto {
    this.validId(id);
    const value = intelInvestigationSchema.safeParse(input);
    if (!value.success) invalid('Invalid investigation annotations.');
    return this.changeChat(id, ({ chat }, now) => {
      if (chat.trashedAt) throw new ResearchConversationStoreError('trashed', 'Restore this chat from Trash before editing annotations.', 409);
      if (chat.archived) throw new ResearchConversationStoreError('archived', 'Restore this conversation before editing annotations.', 409);
      if (value.data.revision !== (chat.investigation?.revision || 0)) throw new ResearchConversationStoreError('revision_conflict', 'Investigation changed. Reload before saving; your draft has not been overwritten.', 409);
      for (const item of value.data.annotations) for (const ref of item.evidence) {
        if (!chat.messages.some(message => message.role === 'assistant' && message.requestKey === ref.turnId && message.citations.some(citation => citation.id === ref.citationId))) invalid('Evidence must refer to a saved citation in this conversation.');
      }
      chat.investigation = { ...value.data, revision: value.data.revision + 1 }; chat.updatedAt = now; return clone(chat);
    });
  }
  acceptQuestion(id: string, input: { requestKey: string; question: string; contextKey?:string }): ResearchMessageDto {
    this.validId(id); const value = z.object({ requestKey: REQUEST_KEY, question: z.string().trim().min(1).max(4000), contextKey:messageSchema.shape.contextKey }).strict().safeParse(input); if (!value.success) invalid('Invalid accepted question.');
    return this.changeChat(id, ({ chat, requests, index }, now) => {
      if (chat.trashedAt) throw new ResearchConversationStoreError('trashed', 'Restore this chat from Trash before sending a message.', 409);
      if (chat.archived) throw new ResearchConversationStoreError('archived', 'Restore this chat before sending a message.', 409);
      const conflict = () => { throw new ResearchConversationStoreError('request_key_conflict', 'Request key was already used.', 409); };
      const existing = requests.find((r) => r.requestKey === value.data.requestKey);
      if (existing) { if (existing.question !== value.data.question || !existing.userMessageId) conflict();
        const prior = chat.messages.find((m) => m.id === existing.userMessageId); if (!prior) this.notFound('Accepted question'); if (prior.contextKey !== value.data.contextKey) conflict(); return clone(prior); }
      if (index.keys.some(([key]) => key === value.data.requestKey)) conflict();
      this.needRoom();
      const message: Message = { id: crypto.randomUUID(), role: 'user', requestKey: value.data.requestKey, ...(value.data.contextKey ? {contextKey:value.data.contextKey} : {}), text: value.data.question, citations: [], traces: [], finalStatus: null, createdAt: now };
      chat.messages.push(message); chat.acceptedQuestion = value.data.question; chat.updatedAt = now;
      requests.push({ requestKey: value.data.requestKey, conversationId: id, question: value.data.question, userMessageId: message.id, resultMessageId: null, status: 'accepted' });
      index.keys.push([value.data.requestKey, id]); return clone(message); });
  }
  /** The run of the steps so far, and its plan until the answer brings its own copy. */
  saveFlow(id: string, requestKey: string, run: FlowRun, plan?: IntelWorkflow) {
    this.validId(id); const value = flowRunSchema.safeParse(run); if (!value.success) invalid('Invalid run of the steps.');
    this.changeChat(id, ({ chat }, now) => {
      const question = chat.messages.find(message => message.role === 'user' && message.requestKey === requestKey); if (!question) this.notFound('Accepted question');
      question.flow = clone(value.data); if (plan) question.intelWorkflow = clone(plan); chat.updatedAt = now;
    });
  }
  /** The runs of all chats, newest first, without the long texts of their steps. */
  flowRuns(limit = 24): SavedFlowRun[] {
    const rows = this.view().chats.filter(row => !row.trashedAt && row.steps).sort((a, b) => b.steps!.localeCompare(a.steps!)).slice(0, limit);
    return rows.flatMap(row => this.small(row).runs).sort((a, b) => b.run.startedAt.localeCompare(a.run.startedAt)).slice(0, limit);
  }
  appendCompletedMessage(id: string, input: { requestKey: string; text: string; citations: ResearchCitation[]; traces: ResearchTrace[]; finalStatus: ResearchFinalStatus; engine?: ResearchEngineId; model?: string; messages?: ResearchMessage[]; agents?: ResearchAgentActivity[]; roomMessages?: AgentRoomMessage[]; intelWorkflow?: IntelWorkflow; view?:ResearchView;contextKey?:string;asOf?:string }): ResearchMessageDto {
    this.validId(id); const value = messageSchema.omit({id:true,role:true,createdAt:true}).extend({requestKey:REQUEST_KEY,finalStatus:z.enum(['completed','failed','cancelled'])}).safeParse(input);
    if (!value.success) invalid('Invalid completed research message.');
    return this.changeChat(id, ({ chat, requests }, now) => {
      const request = requests.find((r) => r.requestKey === value.data.requestKey); if (!request) throw new ResearchConversationStoreError('not_found', 'Accepted request not found.', 404);
      if (request.status === 'completed' && request.resultMessageId) { const old = chat.messages.find((m) => m.id === request.resultMessageId); if (old && this.sameResult(old, value.data)) return clone(old); throw new ResearchConversationStoreError('request_key_conflict', 'Request key already has a different result.', 409); }
      if (request.status !== 'accepted') throw new ResearchConversationStoreError('duplicate_run', 'Request is not awaiting a result.', 409);
      const message: Message = { id: crypto.randomUUID(), role: 'assistant', requestKey: value.data.requestKey, text: value.data.text, citations: clone(value.data.citations), traces: clone(value.data.traces), finalStatus: value.data.finalStatus, ...(value.data.contextKey?{contextKey:value.data.contextKey}:{}), ...(value.data.asOf?{asOf:value.data.asOf}:{}), ...(value.data.view?{view:clone(value.data.view)}:{}), ...(value.data.engine ? { engine: value.data.engine } : {}), ...(value.data.model ? { model: value.data.model } : {}), ...(value.data.messages ? { messages: clone(value.data.messages) } : {}), ...(value.data.agents ? { agents: clone(value.data.agents) } : {}), ...(value.data.roomMessages ? { roomMessages: clone(value.data.roomMessages) } : {}), ...(value.data.intelWorkflow ? { intelWorkflow: clone(value.data.intelWorkflow) } : {}), createdAt: now };
      const asked = chat.messages.find(item => item.role === 'user' && item.requestKey === value.data.requestKey); if (asked && message.intelWorkflow) delete asked.intelWorkflow;
      chat.messages.push(message); chat.updatedAt = now; request.status = 'completed'; request.resultMessageId = message.id; return clone(message); });
  }
  setContextSummary(id: string, input: { text: string; approved: true }): ResearchContextSummaryDto {
    this.validId(id); const value = z.object({ text: z.string().trim().min(1).max(16_000), approved: z.literal(true) }).strict().safeParse(input); if (!value.success) invalid('Explicit approval is required for a context summary.');
    return this.changeChat(id, ({ chat }, now) => {
      const summary: ResearchContextSummaryDto = { text: value.data.text, approved: true, approvedAt: now, throughMessageId: chat.messages.at(-1)?.id ?? null, revision: (chat.contextSummary?.revision ?? 0) + 1 };
      chat.contextSummary = summary; chat.updatedAt = now; return clone(summary); });
  }

  nativeSession(id: string, engine: ResearchEngineId, binding: string) {
    this.validId(id);
    if (!['codex', 'opencode'].includes(engine) || !binding || binding.length > 256) invalid('Invalid native session binding.');
    return this.change(index => {
      const row = this.rowOf(index, id);
      row.nativeSessions ??= {};
      if (row.nativeSessions[engine]?.binding !== binding) row.nativeSessions[engine] = { key: crypto.randomUUID(), binding };
      const { key, threadId } = row.nativeSessions[engine]!;
      return { key, ...(threadId ? { threadId } : {}) };
    });
  }
  renewNativeSession(id: string, engine: ResearchEngineId) {
    this.validId(id);
    return this.change(index => {
      const row = this.rowOf(index, id), session = row.nativeSessions?.[engine]; if (!session) this.notFound('Native session');
      row.nativeSessions![engine] = { key: crypto.randomUUID(), binding: session.binding };
      return { key: row.nativeSessions![engine]!.key };
    });
  }
  bindNativeThread(id: string, engine: ResearchEngineId, key: string, threadId: string) {
    this.validId(id);
    if (!UUID.safeParse(key).success || !/^[A-Za-z0-9_-]{1,200}$/.test(threadId)) invalid('Invalid native thread.');
    this.change(index => {
      const session = this.rowOf(index, id).nativeSessions?.[engine];
      if (!session || session.key !== key || session.threadId && session.threadId !== threadId) throw new ResearchConversationStoreError('session_changed', 'Native session ownership changed.', 409);
      session.threadId = threadId;
    });
  }

  storageIndex(): ResearchChatStorageRow[] {
    return this.view().chats.map(row => { const fileBytes = fs.statSync(this.chatPath(row.id), { throwIfNoEntry: false })?.size ?? 0;
      return { id: row.id, title: row.title, archived: Boolean(row.archived), updatedAt: row.updatedAt, messageCount: row.messageCount, ...(row.trashedAt ? { trashedAt: row.trashedAt, trashVersion: this.trashReviews.get(row.id)?.version } : {}),
        ...(row.notes || row.waits ? { stays: true } : {}), recordBytes: row.recordBytes, fileBytes, native: nativeRows(row) }; });
  }


  private sameResult(old: Message, value: z.infer<typeof messageSchema> | { requestKey: string; text: string; citations: ResearchCitation[]; traces: ResearchTrace[]; finalStatus: ResearchFinalStatus; engine?: ResearchEngineId; model?: string; messages?: ResearchMessage[]; agents?: ResearchAgentActivity[]; roomMessages?: AgentRoomMessage[]; intelWorkflow?: IntelWorkflow }) {
    if(old.contextKey!==('contextKey' in value?value.contextKey:undefined))return false;
    if(old.asOf!==('asOf' in value?value.asOf:undefined))return false;
    return old.role === 'assistant' && old.text === value.text && old.finalStatus === value.finalStatus && old.engine === value.engine && old.model === value.model && JSON.stringify(old.citations) === JSON.stringify(value.citations) && JSON.stringify(old.traces) === JSON.stringify(value.traces) && JSON.stringify(old.messages || []) === JSON.stringify(value.messages || []) && JSON.stringify(old.agents || []) === JSON.stringify(value.agents || []) && JSON.stringify(old.roomMessages || []) === JSON.stringify('roomMessages' in value ? value.roomMessages || [] : []) && JSON.stringify(old.intelWorkflow || null) === JSON.stringify(value.intelWorkflow || null) && JSON.stringify(old.view||null)===JSON.stringify('view' in value?value.view||null:null);
  }
  private validId(id: string) { if (!UUID.safeParse(id).success) invalid('Invalid research ID.'); }
  private notFound(what: string): never { throw new ResearchConversationStoreError('not_found', `${what} not found.`, 404); }
  private rowOf(index: Index, id: string): Row { const row = index.chats.find((c) => c.id === id); if (!row) this.notFound('Conversation'); return row; }
  private listInput(input: { limit?: number; cursor?: string }) { const result = z.object({ limit: z.number().int().min(1).max(MAX_PAGE_SIZE).optional(), cursor: UUID.optional() }).strict().safeParse(input); if (!result.success) invalid('Invalid list request.'); return { limit: result.data.limit ?? 50, cursor: result.data.cursor }; }
  private page<T extends { id: string }>(rows: T[], cursor?: string, limit = 50) { if (!cursor) return rows.slice(0, limit); const i = rows.findIndex((row) => row.id === cursor); if (i < 0) throw new ResearchConversationStoreError('invalid_cursor', 'List cursor not found.'); return rows.slice(i + 1, i + 1 + limit); }

  // Reading. The list and the few chats read last stay for a minute; a changed file is read again. A change never uses these
  // copies: it reads the files itself.
  private list: { revision: string; index: Index; timer?: NodeJS.Timeout } | null = null;
  private readonly kept = new Map<string, { revision: string; open: Omit<Open, 'index'>; timer?: NodeJS.Timeout }>();
  /** Annotations and runs of the chats that have some: small, kept as long as the chat's file is the same. */
  private readonly smalls = new Map<string, { revision: string; annotations: IntelInvestigation['annotations']; runs: SavedFlowRun[] }>();
  private view(): Index {
    const revision = this.revision();
    if (!this.list || this.list.revision !== revision || revision === 'none' || this.olderBuildWrote(this.list.index)) {
      clearTimeout(this.list?.timer); const index = this.readIndex(); this.list = { revision: this.revision(), index };
    }
    const list = this.list; clearTimeout(list.timer);
    list.timer = setTimeout(() => { if (this.list === list) this.list = null; }, 60_000); list.timer.unref?.();
    return list.index;
  }
  private read(row: Row): Omit<Open, 'index'> {
    const revision = revisionOf(this.chatPath(row.id)); let kept = this.kept.get(row.id);
    if (kept?.revision !== revision) {
      clearTimeout(kept?.timer); this.kept.delete(row.id);
      kept = { revision, open: this.readChat(row) }; this.kept.set(row.id, kept);
      for (const [id, old] of this.kept) { if (this.kept.size <= 3) break; clearTimeout(old.timer); this.kept.delete(id); }
    }
    const entry = kept!; clearTimeout(entry.timer);
    entry.timer = setTimeout(() => { if (this.kept.get(row.id) === entry) this.kept.delete(row.id); }, 60_000); entry.timer.unref?.();
    // The list says what a chat is called and where it is filed, also when only the list was written since.
    return { ...entry.open, row, chat: joined(row, entry.open.chat) };
  }
  private small(row: Row) {
    const revision = revisionOf(this.chatPath(row.id)), known = this.smalls.get(row.id);
    if (known && (known.revision === revision || revision === 'none')) return known;
    if (revision === 'none') return { revision, annotations: [], runs: [] };
    const { chat } = this.readChat(row);
    const runs = chat.messages.filter(question => question.role === 'user' && question.flow && question.flow.state !== 'continued').flatMap(question => {
      const plan = question.intelWorkflow || chat.messages.find(answer => answer.role === 'assistant' && answer.requestKey === question.requestKey)?.intelWorkflow;
      return plan ? [{ chatId: chat.id, turnId: question.requestKey || question.id, run: flowForScreen(question.flow!), shape: { name: plan.name, nodes: plan.nodes.map(({ id, name, role, dependsOn }) => ({ id, name, role, dependsOn })), ...(plan.flow ? { flow: plan.flow } : {}) } }] : [];
    });
    const small = { revision, annotations: chat.investigation?.annotations || [], runs: clone(runs) as SavedFlowRun[] };
    this.smalls.set(row.id, small); return small;
  }
  private readChat(row: Row): Omit<Open, 'index'> {
    let bytes: Buffer;
    try { bytes = fs.readFileSync(this.chatPath(row.id)); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      if (coldFiles().has(this.chatPath(row.id))) throw new ResearchConversationStoreError('in_drive', 'This chat is in Google Drive. Open it while you are connected.', 409);
      throw new ResearchConversationStoreError('store_integrity', 'The file of this chat is missing. Restore it from a backup.', 500);
    }
    const words = this.openWords(row.id, bytes);
    return { row, requests: words.requests, chat: joined(row, words as unknown as Conversation) };
  }
  private openWords(id: string, bytes: Buffer): Words { const parsed = wordsSchema.safeParse(this.unseal(bytes, `${CHAT_SCHEMA}:${id.toLowerCase()}`)); if (!parsed.success || parsed.data.id !== id) damaged(); return parsed.data as Words; }

  // Writing.
  private change<T>(work: (index: Index, now: string) => T): T { return this.withLock(() => { const index = this.readIndex(true), result = work(index, new Date().toISOString()); this.writeIndex(index); return result; }); }
  private changeChat<T>(id: string, work: (open: Open, now: string) => T): T {
    return this.change((index, now) => {
      const row = this.rowOf(index, id), open = { ...this.readChat(row), index }, result = work(open, now);
      this.writeChat(open.chat, open.requests, row, index); return result;
    });
  }
  private add(index: Index, chat: Conversation, requests: RequestRecord[]) {
    const row: Row = { id: chat.id, projectId: chat.projectId, title: chat.title, acceptedQuestion: chat.acceptedQuestion, createdAt: chat.createdAt, updatedAt: chat.updatedAt, messageCount: 0, recordBytes: 0 };
    for (const key of ['archived', 'trashedAt', 'nativeSessions'] as const) if (chat[key] !== undefined) Object.assign(row, { [key]: chat[key] });
    this.writeChat(chat, requests, row, index);
    index.chats.push(row); index.keys.push(...requests.map(request => [request.requestKey, chat.id] as [string, string]));
    return chat;
  }
  private writeChat(chat: Conversation, requests: RequestRecord[], row: Row, index: Index) {
    const words: Words = { schema: CHAT_SCHEMA, id: chat.id, row: { projectId: row.projectId, title: row.title, createdAt: chat.createdAt, updatedAt: chat.updatedAt }, acceptedQuestion: chat.acceptedQuestion, contextSummary: chat.contextSummary, ...(chat.investigation ? { investigation: chat.investigation } : {}), messages: chat.messages, requests };
    const parsed = wordsSchema.safeParse(words); if (!parsed.success) throw new ResearchConversationStoreError('store_integrity', 'Research conversation storage is invalid; refusing to overwrite it.', 500);
    const text = Buffer.from(JSON.stringify(parsed.data));
    this.writeFile(this.chatPath(chat.id), this.seal(text, `${CHAT_SCHEMA}:${chat.id.toLowerCase()}`)); this.kept.delete(chat.id);
    // A words-only change may keep the same size and timestamp. Retire the review even if the index write fails.
    if (this.trashReviews.delete(chat.id)) { this.indexFingerprint = ''; this.list = null; }
    const flows = chat.messages.filter(message => message.flow && message.flow.state !== 'continued').map(message => message.flow!);
    Object.assign(row, { acceptedQuestion: chat.acceptedQuestion, updatedAt: chat.updatedAt, messageCount: chat.messages.length, recordBytes: text.length });
    const mark = <K extends 'notes' | 'steps' | 'waits'>(key: K, value: Row[K]) => { if (value) row[key] = value; else delete row[key]; };
    mark('notes', Boolean(chat.investigation?.annotations.length)); mark('steps', flows.map(flow => flow.startedAt).sort().at(-1)); mark('waits', flows.some(flow => ['waiting', 'running'].includes(flow.state)));
  }
  private writeIndex(index: Index) {
    dropDeletedKeys(index);
    const parsed = indexSchema.safeParse(index); if (!parsed.success || new Set(index.chats.map(row => row.id)).size !== index.chats.length) throw new ResearchConversationStoreError('store_integrity', 'Research conversation storage is invalid; refusing to overwrite it.', 500);
    const bytes = this.seal(Buffer.from(JSON.stringify(parsed.data)), INDEX_SCHEMA);
    this.writeFile(this.indexPath, bytes);
    this.observeIndex(parsed.data as Index, bytes, true);
  }
  private seal(plain: Buffer, use: string): Buffer {
    try { const sealed = encryptLocalBytes(zlib.zstdCompressSync(plain), use); return Buffer.concat([MAGIC, sealed.iv, sealed.tag, sealed.ciphertext]); }
    catch { throw new ResearchConversationStoreError('encryption_unavailable', 'Encrypted storage is unavailable; no plaintext was written.', 503); }
  }
  private unseal(bytes: Buffer, use: string): unknown {
    try {
      if (!bytes.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('unsupported file');
      const at = MAGIC.length; return JSON.parse(zlib.zstdDecompressSync(decryptLocalBytes({ iv: bytes.subarray(at, at + 12), tag: bytes.subarray(at + 12, at + 28), ciphertext: bytes.subarray(at + 28) }, use)).toString('utf8'));
    } catch { return damaged(); }
  }
  private writeFile(file: string, bytes: Buffer | string) {
    const dir = path.dirname(file); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const temp = path.join(dir, `.${path.basename(file)}.${process.pid}.${crypto.randomUUID()}.tmp`); let fd: number | null = null;
    try { fd = fs.openSync(temp, 'wx', 0o600); fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); fs.closeSync(fd); fd = null; fs.renameSync(temp, file); }
    catch (error) {
      if (fd !== null) fs.closeSync(fd); try { fs.unlinkSync(temp); } catch { /* no temp file */ }
      if ((error as NodeJS.ErrnoException).code === 'ENOSPC') throw new ResearchConversationStoreError('capacity', DISK_FULL, 507);
      throw error;
    }
  }
  private needRoom() { let free = Infinity; try { const disk = fs.statfsSync(this.folder); free = disk.bavail * disk.bsize; } catch { /* not measured: the write itself says so */ } if (free < ROOM) throw new ResearchConversationStoreError('capacity', DISK_FULL, 507); }

  private readIndex(locked = false): Index {
    let bytes: Buffer | null = null;
    try { bytes = fs.readFileSync(this.indexPath); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    if (!bytes) {
      this.trashReviews.clear(); this.indexFingerprint = ''; this.list = null;
      if (!fs.existsSync(this.filePath)) return emptyIndex();
      return locked ? this.takeOver(emptyIndex()) : this.withLock(() => fs.existsSync(this.indexPath) ? this.readIndex(true) : this.takeOver(emptyIndex()));
    }
    const parsed = indexSchema.safeParse(this.unseal(bytes, INDEX_SCHEMA)); if (!parsed.success) damaged();
    const index = parsed.data as Index;
    this.observeIndex(index, bytes);
    if (!this.olderBuildWrote(index)) return index;
    return locked ? this.takeOver(index) : this.withLock(() => this.readIndex(true));
  }

  // The old single file.
  private olderBuildWrote(index: Index) { return Boolean(index.old) && ![index.old!.revision, 'none'].includes(revisionOf(this.filePath)); }
  /** Takes the chats of the old file over: all of them once, later only what an older build changed there since. */
  private takeOver(index: Index): Index {
    const first = !index.old; let old: State;
    try { old = this.readOldFile(); }
    catch (error) {
      // Its chats are here already. A damaged leftover of an older build must not lock them.
      if (first) throw error;
      console.warn('[research] The old file of the saved chats cannot be read. The chats taken over before are used.');
      index.old!.revision = revisionOf(this.filePath); this.writeIndex(index); return index;
    }
    for (const project of old.projects) if (!index.projects.some(item => item.id === project.id)) index.projects.push(project);
    for (const chat of old.conversations) {
      const at = index.chats.findIndex(row => row.id === chat.id), requests = old.requests.filter(request => request.conversationId === chat.id);
      if (at >= 0 && index.chats[at].updatedAt >= chat.updatedAt) continue;
      if (at >= 0) { index.chats.splice(at, 1); index.keys = index.keys.filter(([, owner]) => owner !== chat.id); }
      this.add(index, chat, requests);
    }
    if (first) index.keys.push(...old.requests.filter(request => request.status === 'deleted').map(request => [request.requestKey, null] as [string, null]));
    index.old = { revision: revisionOf(this.filePath), until: index.old?.until || new Date(Date.now() + OLD_FILE_DAYS * 86_400_000).toISOString() };
    this.writeIndex(index); return index;
  }
  /** Removes the old file two weeks after its chats were taken over. The host calls it at a quiet moment. */
  retireOldFile(now = Date.now()) {
    const { old } = this.view(); if (!old || Date.parse(old.until) > now) return false;
    this.change(index => { fs.rmSync(this.filePath, { force: true }); delete index.old; }); return true;
  }
  /** A chat deleted forever goes from the old file too. */
  private forgetInOldFile(index: Index, ids: Set<string>) {
    if (!index.old || !fs.existsSync(this.filePath)) return;
    const old = this.readOldFile(); if (!old.conversations.some(chat => ids.has(chat.id))) return;
    const state: State = { ...old, conversations: old.conversations.filter(chat => !ids.has(chat.id)), requests: old.requests.map(request => request.conversationId && ids.has(request.conversationId) ? { ...request, status: 'deleted', question: '', conversationId: null, userMessageId: null, resultMessageId: null } : request) };
    const envelope: Envelope = { schema: SCHEMA, algorithm: 'aes-256-gcm', ...encryptLocalSecret(JSON.stringify(validateState(state)), SCHEMA) };
    this.writeFile(this.filePath, `${JSON.stringify(envelope)}\n`); index.old.revision = revisionOf(this.filePath);
  }
  private readOldFile(): State {
    try {
      const envelope = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<Envelope>; if (envelope.schema !== SCHEMA || envelope.algorithm !== 'aes-256-gcm' || typeof envelope.ciphertext !== 'string' || typeof envelope.iv !== 'string' || typeof envelope.tag !== 'string') throw new Error('unsupported envelope');
      return validateState(JSON.parse(decryptLocalSecret(envelope as Envelope, SCHEMA)));
    } catch (error) { if (error instanceof ResearchConversationStoreError) throw error; return damaged(); }
  }

  private locked = 0;
  private withLock<T>(work: () => T): T {
    if (this.locked) return work();
    fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 }); const lock = `${this.filePath}.lock`, deadline = Date.now() + 5000; let fd: number | null = null;
    while (fd === null) { try { fd = fs.openSync(lock, 'wx', 0o600); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 30_000) { fs.unlinkSync(lock); continue; } } catch { continue; }
      if (Date.now() >= deadline) throw new ResearchConversationStoreError('storage_busy', 'Research storage is busy.', 503); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10); } }
    this.locked++;
    try { fs.writeFileSync(fd, `${process.pid}\n`); return work(); } finally { this.locked--; fs.closeSync(fd); try { fs.unlinkSync(lock); } catch { /* best effort */ } }
  }
}
const DISK_FULL = 'The disk of this computer is full, so the chat could not be saved. Free some space, then try again.';
const emptyIndex = (): Index => ({ schema: INDEX_SCHEMA, projects: [], chats: [], keys: [] });
const nativeRows = (row: Row): ResearchChatStorageRow['native'] => Object.entries(row.nativeSessions || {}).map(([engine, session]) => ({ engine: engine as ResearchEngineId, key: session!.key, ...(session!.threadId ? { threadId: session!.threadId } : {}) }));
/** A chat for its readers: the list's row over the words of its file. */
const joined = (row: Row, words: Pick<Conversation, 'acceptedQuestion' | 'contextSummary' | 'investigation' | 'messages'>): Conversation => ({ id: row.id, projectId: row.projectId, title: row.title, acceptedQuestion: words.acceptedQuestion, ...(row.archived !== undefined ? { archived: row.archived } : {}), ...(row.trashedAt ? { trashedAt: row.trashedAt } : {}), ...(words.investigation ? { investigation: words.investigation } : {}), contextSummary: words.contextSummary, messages: words.messages, createdAt: row.createdAt, updatedAt: row.updatedAt, ...(row.nativeSessions ? { nativeSessions: row.nativeSessions } : {}) });

export { EncryptedResearchConversationStore as ResearchConversationStore };

export function createResearchConversationStore(filePath = godsEyeDataPath('research-conversations.json')): ResearchConversationStoreApi {
  return new EncryptedResearchConversationStore(filePath);
}
