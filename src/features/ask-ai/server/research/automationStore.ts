import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { ResearchCitation, ResearchRunRequest, ResearchTrace } from '../../../../shared/externalResearch';
import { titleWithin } from '../../../../shared/wordLines';
import { godsEyeDataPath } from '../../../../server/dataDirectory';
import { decryptLocalSecret, encryptLocalSecret } from '../../../../platform/workspace/server/workspaceStore';
import { RESEARCH_MESSAGE_CHARS } from '../../../../shared/researchMessages';

const SCHEMA = 'gods-eye.research-automations.v1' as const;
const MAX_TASKS = 100;
const MAX_RUN_HISTORY = 20;
/** A task keeps its last results; an answer has no limit of its own. */
const MAX_STORE_BYTES = 512 * 1024 * 1024;
const MAX_TASK_BYTES = 128 * 1024 * 1024;
const MAX_CONSENT_MS = 7 * 24 * 60 * 60 * 1000;
const UUID = z.string().uuid();
const REQUEST_KEY = z.string().min(16).max(128).regex(/^[A-Za-z0-9:_-]+$/);
const CONNECTION_BINDING = z.string().regex(/^[a-f0-9]{64}$/);
const PROVIDER = z.enum(['gmail', 'x']);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
});

export type AutomationStatus = 'paused' | 'active' | 'running' | 'completed' | 'failed' | 'cancelled' | 'expired';
export type AutomationReceiptStatus = 'completed' | 'failed' | 'cancelled' | 'unknown';
export type AutomationSchedule =
  | { type: 'once'; runAt: string }
  | { type: 'daily'; timeUtc: string }
  | { type: 'interval'; intervalMinutes: number };

export interface AutomationReceipt {
  id: string;
  executionId: string;
  requestKey: string;
  question: string;
  status: AutomationReceiptStatus;
  startedAt: string;
  finishedAt: string;
  answer: string;
  citations: ResearchCitation[];
  traces: ResearchTrace[];
  error?: string;
}

interface AutomationBase {
  id: string;
  title: string;
  status: AutomationStatus;
  request: ResearchRunRequest;
  /** Server-derived connection/grant policy fingerprint; never accepted from browser input. */
  connectionBinding?: string;
  consent: { approved: true; approvedAt: string; expiresAt: string };
  nextRunAt: string | null;
  runHistory: AutomationReceipt[];
  createdAt: string;
  updatedAt: string;
}

export interface DelegationTask extends AutomationBase {
  kind: 'delegation';
  questions: string[];
}

export interface ScheduleTask extends AutomationBase {
  kind: 'schedule';
  schedule: AutomationSchedule;
}

export type ResearchAutomationTask = DelegationTask | ScheduleTask;
export type ResearchAutomationTaskDto = Omit<DelegationTask, 'connectionBinding'> | Omit<ScheduleTask, 'connectionBinding'>;

export type AutomationCreateInput =
  | { kind: 'delegation'; title?: string; request: ResearchRunRequest; questions: string[]; consentConfirmed: true; consentDurationHours: number }
  | { kind: 'schedule'; title?: string; request: ResearchRunRequest; schedule: AutomationSchedule; consentConfirmed: true; consentDurationHours: number };

export interface AutomationLease {
  ownerId: string;
  taskId: string;
  executionId: string;
  startedAt: string;
  activeChild: { index: number; question: string; requestKey: string; startedAt: string };
}

export interface ResearchAutomationStoreApi {
  readonly filePath: string;
  list(): ResearchAutomationTask[];
  get(id: string): ResearchAutomationTask;
  hasRequestKey(requestKey: string): boolean;
  create(input: AutomationCreateInput, nowMs?: number, connectionBinding?: string): ResearchAutomationTask;
  pause(id: string, nowMs?: number): ResearchAutomationTask;
  resume(id: string, nowMs?: number): ResearchAutomationTask;
  cancel(id: string, nowMs?: number): ResearchAutomationTask;
  expireConsent(nowMs: number): void;
  failUnboundTasks(nowMs: number): void;
  skipMissedSchedules(nowMs: number): void;
  recoverInterrupted(nowMs: number): void;
  due(nowMs: number): ResearchAutomationTask[];
  claim(id: string, lease: AutomationLease, nowMs: number): boolean;
  recordReceipt(lease: AutomationLease, receipt: AutomationReceipt): ResearchAutomationTask;
  advanceAfterReceipt(input: {
    lease: AutomationLease;
    nextChild: AutomationLease['activeChild'] | null;
    finalStatus?: AutomationStatus;
    nextRunAt?: string | null;
    nowMs: number;
  }): ResearchAutomationTask;
}

export class ResearchAutomationStoreError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) { super(message); }
}

type State = { schema: typeof SCHEMA; tasks: ResearchAutomationTask[]; lease: AutomationLease | null };
type Envelope = { schema: typeof SCHEMA; algorithm: 'aes-256-gcm'; ciphertext: string; iv: string; tag: string };

const requestSchema = z.object({
  conversationId: UUID,
  requestKey: REQUEST_KEY,
  engine: z.enum(['codex', 'opencode']),
  model: z.string().trim().min(1).max(200),
  effort: z.string().max(30).optional(),
  question: z.string().trim().min(1).max(4000),
  scope: z.object({
    providers: z.array(PROVIDER).max(2).refine((providers) => new Set(providers).size === providers.length),
    gmailLabel: z.string().max(128).optional(),
    dateFrom: date,
    dateTo: date,
    allowExternalProcessing: z.literal(true),
  }).strict(),
  history: z.never().optional(),
}).strict().superRefine((value, ctx) => {
  const from = Date.parse(`${value.scope.dateFrom}T00:00:00Z`);
  const until = Date.parse(`${value.scope.dateTo}T00:00:00Z`) + 86_400_000;
  if (from >= until || until - from > 31 * 86_400_000) ctx.addIssue({ code: 'custom', message: 'Choose a date range of at most 31 days.' });
  if (value.scope.providers.includes('gmail') && !value.scope.gmailLabel) ctx.addIssue({ code: 'custom', message: 'Choose an approved Gmail label.' });
});

const scheduleSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('once'), runAt: z.string().datetime() }).strict(),
  z.object({ type: z.literal('daily'), timeUtc: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) }).strict(),
  z.object({ type: z.literal('interval'), intervalMinutes: z.number().int().min(15).max(525_600) }).strict(),
]);
const consentSchema = z.object({ approved: z.literal(true), approvedAt: z.string().datetime(), expiresAt: z.string().datetime() }).strict();
const citationSchema = z.object({ newsReference:z.object({articleId:z.string().min(1).max(180),revisionId:z.string().min(1).max(180)}).strict().optional(), id: z.string().min(1).max(256), provider: PROVIDER, remoteId: z.string().min(1).max(256), title: z.string().min(1).max(1000), url: z.string().max(4000).optional(), author: z.string().max(500).optional(), date: z.string().max(100).optional() }).strict();
const traceSchema = z.object({ id: z.string().min(1).max(256), tool: z.string().min(1).max(256), summary: z.string().max(4000), state: z.enum(['running', 'completed', 'failed', 'cancelled']), itemCount: z.number().int().nonnegative().optional(), error: z.string().max(2000).optional() }).strict();
const receiptSchema = z.object({
  id: UUID, executionId: UUID, requestKey: REQUEST_KEY, question: z.string().max(4000),
  status: z.enum(['completed', 'failed', 'cancelled', 'unknown']), startedAt: z.string().datetime(), finishedAt: z.string().datetime(),
  answer: z.string().max(RESEARCH_MESSAGE_CHARS), citations: z.array(citationSchema), traces: z.array(traceSchema), error: z.string().max(2000).optional(),
}).strict();
const taskBaseSchema = z.object({
  id: UUID, title: z.string().min(1).max(120), status: z.enum(['paused', 'active', 'running', 'completed', 'failed', 'cancelled', 'expired']),
  request: requestSchema, connectionBinding: CONNECTION_BINDING.optional(), consent: consentSchema, nextRunAt: z.string().datetime().nullable(), runHistory: z.array(receiptSchema).max(MAX_RUN_HISTORY),
  createdAt: z.string().datetime(), updatedAt: z.string().datetime(),
});
const taskSchema = z.discriminatedUnion('kind', [
  taskBaseSchema.extend({ kind: z.literal('delegation'), questions: z.array(z.string().trim().min(1).max(4000)).min(1).max(3) }).strict(),
  taskBaseSchema.extend({ kind: z.literal('schedule'), schedule: scheduleSchema }).strict(),
]);
const childSchema = z.object({ index: z.number().int().nonnegative().max(2), question: z.string().max(4000), requestKey: REQUEST_KEY, startedAt: z.string().datetime() }).strict();
const leaseSchema = z.object({ ownerId: UUID, taskId: UUID, executionId: UUID, startedAt: z.string().datetime(), activeChild: childSchema }).strict();
const stateSchema = z.object({ schema: z.literal(SCHEMA), tasks: z.array(taskSchema).max(MAX_TASKS), lease: leaseSchema.nullable() }).strict();

function empty(): State { return { schema: SCHEMA, tasks: [], lease: null }; }
function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
function invalid(message: string): never { throw new ResearchAutomationStoreError('invalid_input', message); }
function taskQuestions(task: ResearchAutomationTask): string[] { return task.kind === 'delegation' ? task.questions : [task.request.question]; }

function validateState(value: unknown): State {
  const parsed = stateSchema.safeParse(value);
  if (!parsed.success) throw new ResearchAutomationStoreError('store_integrity', 'Research automation storage is invalid; refusing to overwrite it.', 500);
  const state = parsed.data as State;
  const ids = new Set(state.tasks.map((task) => task.id));
  const requestKeys = new Set<string>();
  if (ids.size !== state.tasks.length) throw new ResearchAutomationStoreError('store_integrity', 'Research automation storage is invalid; refusing to overwrite it.', 500);
  for (const task of state.tasks) {
    const consentStart = Date.parse(task.consent.approvedAt), consentEnd = Date.parse(task.consent.expiresAt);
    if (consentEnd <= consentStart || consentEnd - consentStart > MAX_CONSENT_MS) throw new ResearchAutomationStoreError('store_integrity', 'Research automation consent is invalid; refusing to overwrite it.', 500);
    if (requestKeys.has(task.request.requestKey)) throw new ResearchAutomationStoreError('store_integrity', 'Research automation request IDs are not unique.', 500);
    requestKeys.add(task.request.requestKey);
    for (const receipt of task.runHistory) {
      if (requestKeys.has(receipt.requestKey)) throw new ResearchAutomationStoreError('store_integrity', 'Research automation request IDs are not unique.', 500);
      requestKeys.add(receipt.requestKey);
    }
    if (task.kind === 'schedule' && task.schedule.type === 'once' && task.nextRunAt && task.status === 'active' && task.nextRunAt !== task.schedule.runAt) {
      // Once schedules retain their original due time; a missed run is expired, never shifted.
      throw new ResearchAutomationStoreError('store_integrity', 'One-time schedule state is invalid; refusing to overwrite it.', 500);
    }
  }
  if (state.lease) {
    const task = state.tasks.find((candidate) => candidate.id === state.lease!.taskId);
    if (!task || !['running', 'cancelled'].includes(task.status) || state.lease.activeChild.index >= taskQuestions(task).length) {
      throw new ResearchAutomationStoreError('store_integrity', 'Research automation lease is invalid; refusing to overwrite it.', 500);
    }
    const receiptAlreadyRecorded = task.runHistory.some((receipt) => receipt.executionId === state.lease!.executionId && receipt.requestKey === state.lease!.activeChild.requestKey);
    if (requestKeys.has(state.lease.activeChild.requestKey) && !receiptAlreadyRecorded) throw new ResearchAutomationStoreError('store_integrity', 'Research automation request IDs are not unique.', 500);
  } else if (state.tasks.some((task) => task.status === 'running')) {
    throw new ResearchAutomationStoreError('store_integrity', 'A running research automation has no owner lease.', 500);
  }
  return state;
}

function nextOccurrence(schedule: AutomationSchedule, nowMs: number, createdAtMs: number): number {
  if (schedule.type === 'once') return Date.parse(schedule.runAt);
  if (schedule.type === 'interval') {
    const interval = schedule.intervalMinutes * 60_000;
    const elapsed = nowMs - createdAtMs;
    return createdAtMs + (Math.floor(elapsed / interval) + 1) * interval;
  }
  const [hour, minute] = schedule.timeUtc.split(':').map(Number);
  const candidate = new Date(nowMs);
  candidate.setUTCHours(hour, minute, 0, 0);
  if (candidate.getTime() <= nowMs) candidate.setUTCDate(candidate.getUTCDate() + 1);
  return candidate.getTime();
}

export function nextAutomationOccurrence(schedule: AutomationSchedule, nowMs: number, createdAtMs: number): number {
  return nextOccurrence(schedule, nowMs, createdAtMs);
}

const createSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('delegation'), title: z.string().trim().min(1).max(120).optional(), request: requestSchema, questions: z.array(z.string().trim().min(1).max(4000)).min(1).max(3), consentConfirmed: z.literal(true), consentDurationHours: z.number().int().min(1).max(168) }).strict(),
  z.object({ kind: z.literal('schedule'), title: z.string().trim().min(1).max(120).optional(), request: requestSchema, schedule: scheduleSchema, consentConfirmed: z.literal(true), consentDurationHours: z.number().int().min(1).max(168) }).strict(),
]);

export function parseAutomationCreateInput(raw: unknown, nowMs = Date.now()): AutomationCreateInput {
  const parsed = createSchema.safeParse(raw);
  if (!parsed.success) invalid('Invalid automation. Confirm processing consent, choose a saved chat and request, and provide one to three bounded child questions or a valid schedule.');
  const expiresAt = nowMs + parsed.data.consentDurationHours * 60 * 60_000;
  if (parsed.data.kind === 'schedule') {
    const dueAt = nextOccurrence(parsed.data.schedule, nowMs, nowMs);
    if (!Number.isFinite(dueAt) || dueAt <= nowMs || dueAt >= expiresAt) {
      throw new ResearchAutomationStoreError('invalid_schedule', 'The next schedule occurrence must be in the future and within the processing-consent window.');
    }
  }
  return parsed.data as AutomationCreateInput;
}

export class EncryptedResearchAutomationStore implements ResearchAutomationStoreApi {
  constructor(readonly filePath = godsEyeDataPath('research-automations.json')) {}

  list(): ResearchAutomationTask[] { return clone(this.read().tasks.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))); }
  get(id: string): ResearchAutomationTask { this.validId(id); const task = this.read().tasks.find((row) => row.id === id); if (!task) this.notFound(); return clone(task); }
  hasRequestKey(requestKey: string): boolean {
    const state = this.read();
    return this.requestKeyInUse(state, requestKey) || state.lease?.activeChild.requestKey === requestKey;
  }

  create(input: AutomationCreateInput, nowMs = Date.now(), connectionBinding?: string): ResearchAutomationTask {
    const body = parseAutomationCreateInput(input, nowMs);
    if (!CONNECTION_BINDING.safeParse(connectionBinding).success) {
      throw new ResearchAutomationStoreError('binding_unavailable', 'Trusted connection and grant binding is unavailable; no automation was saved.', 503);
    }
    return this.mutate((state) => {
      if (state.tasks.length >= MAX_TASKS) throw new ResearchAutomationStoreError('capacity', 'Research automation capacity is full.', 429);
      if (state.lease) throw new ResearchAutomationStoreError('storage_busy', 'A research automation is running; try again shortly.', 409);
      if (state.tasks.some((task) => task.request.requestKey === body.request.requestKey || task.runHistory.some((item) => item.requestKey === body.request.requestKey))) {
        throw new ResearchAutomationStoreError('request_key_conflict', 'This request ID has already been used.', 409);
      }
      const now = new Date(nowMs).toISOString();
      const expiresAt = nowMs + body.consentDurationHours * 60 * 60_000;
      const base: AutomationBase = {
        id: crypto.randomUUID(), title: body.title?.trim() || titleWithin(body.kind === 'schedule' ? body.request.question : body.questions[0], 120),
        status: 'active', request: clone(body.request), connectionBinding, consent: { approved: true, approvedAt: now, expiresAt: new Date(expiresAt).toISOString() },
        nextRunAt: null, runHistory: [], createdAt: now, updatedAt: now,
      };
      let task: ResearchAutomationTask;
      if (body.kind === 'delegation') {
        task = { ...base, kind: 'delegation', questions: body.questions };
        task.nextRunAt = now;
      } else {
        task = { ...base, kind: 'schedule', schedule: body.schedule };
        const dueAt = nextOccurrence(body.schedule, nowMs, nowMs);
        if (!Number.isFinite(dueAt) || dueAt <= nowMs || dueAt >= expiresAt) {
          throw new ResearchAutomationStoreError('invalid_schedule', 'The next schedule occurrence must be in the future and within the processing-consent window.');
        }
        task.nextRunAt = new Date(dueAt).toISOString();
      }
      if (this.requestKeyInUse(state, task.request.requestKey)) throw new ResearchAutomationStoreError('request_key_conflict', 'This request ID has already been used.', 409);
      if (Buffer.byteLength(JSON.stringify(task), 'utf8') > MAX_TASK_BYTES) throw new ResearchAutomationStoreError('input_budget', 'Automation exceeds the storage limit.', 413);
      state.tasks.push(task);
      return clone(task);
    });
  }

  pause(id: string, nowMs = Date.now()): ResearchAutomationTask {
    this.validId(id);
    return this.mutate((state) => {
      const task = this.find(state, id);
      if (task.kind !== 'schedule' || task.status !== 'active') throw new ResearchAutomationStoreError('invalid_transition', 'Only an active schedule can be paused.', 409);
      task.status = 'paused'; task.updatedAt = new Date(nowMs).toISOString(); return clone(task);
    });
  }

  resume(id: string, nowMs = Date.now()): ResearchAutomationTask {
    this.validId(id);
    return this.mutate((state) => {
      const task = this.find(state, id);
      if (task.kind !== 'schedule' || task.status !== 'paused') throw new ResearchAutomationStoreError('invalid_transition', 'Only a paused schedule can be resumed.', 409);
      if (Date.parse(task.consent.expiresAt) <= nowMs) { task.status = 'expired'; task.nextRunAt = null; task.updatedAt = new Date(nowMs).toISOString(); return clone(task); }
      const next = nextOccurrence(task.schedule, nowMs, Date.parse(task.createdAt));
      if (task.schedule.type === 'once' && next <= nowMs) { task.status = 'expired'; task.nextRunAt = null; task.updatedAt = new Date(nowMs).toISOString(); return clone(task); }
      if (next >= Date.parse(task.consent.expiresAt)) { task.status = 'expired'; task.nextRunAt = null; task.updatedAt = new Date(nowMs).toISOString(); return clone(task); }
      task.nextRunAt = new Date(next).toISOString(); task.status = 'active'; task.updatedAt = new Date(nowMs).toISOString(); return clone(task);
    });
  }

  cancel(id: string, nowMs = Date.now()): ResearchAutomationTask {
    this.validId(id);
    return this.mutate((state) => {
      const task = this.find(state, id);
      if (['completed', 'failed', 'cancelled', 'expired'].includes(task.status)) throw new ResearchAutomationStoreError('invalid_transition', 'This automation is already terminal.', 409);
      task.status = 'cancelled'; task.nextRunAt = null; task.updatedAt = new Date(nowMs).toISOString(); return clone(task);
    });
  }

  expireConsent(nowMs: number): void {
    this.mutate((state) => {
      for (const task of state.tasks) {
        if (['active', 'paused'].includes(task.status) && Date.parse(task.consent.expiresAt) <= nowMs) {
          task.status = 'expired'; task.nextRunAt = null; task.updatedAt = new Date(nowMs).toISOString();
        }
      }
    });
  }

  failUnboundTasks(nowMs: number): void {
    this.mutate((state) => {
      for (const task of state.tasks) {
        if (task.connectionBinding || !['active', 'paused'].includes(task.status)) continue;
        const now = new Date(nowMs).toISOString();
        this.pushReceipt(task, {
          id: crypto.randomUUID(), executionId: crypto.randomUUID(), requestKey: crypto.randomUUID(),
          question: task.request.question, status: 'failed', startedAt: now, finishedAt: now, answer: '', citations: [], traces: [],
          error: 'No trusted connection and grant binding was saved for this task. It was not run. Create a new task with renewed consent.',
        });
        task.status = 'failed'; task.nextRunAt = null; task.updatedAt = now;
      }
    });
  }

  skipMissedSchedules(nowMs: number): void {
    this.mutate((state) => {
      for (const task of state.tasks) {
        if (task.kind !== 'schedule' || task.status !== 'active' || !task.nextRunAt || Date.parse(task.nextRunAt) > nowMs) continue;
        if (Date.parse(task.consent.expiresAt) <= nowMs || task.schedule.type === 'once') {
          task.status = task.schedule.type === 'once' ? 'expired' : 'expired'; task.nextRunAt = null;
        } else {
          const next = nextOccurrence(task.schedule, nowMs, Date.parse(task.createdAt));
          if (next >= Date.parse(task.consent.expiresAt)) { task.status = 'expired'; task.nextRunAt = null; }
          else task.nextRunAt = new Date(next).toISOString();
        }
        task.updatedAt = new Date(nowMs).toISOString();
      }
    });
  }

  recoverInterrupted(nowMs: number): void {
    this.mutate((state) => {
      if (!state.lease) return;
      const lease = state.lease;
      const task = this.find(state, lease.taskId);
      let receipt = task.runHistory.find((item) => item.executionId === lease.executionId && item.requestKey === lease.activeChild.requestKey);
      if (!receipt) {
        receipt = {
          id: crypto.randomUUID(), executionId: lease.executionId, requestKey: lease.activeChild.requestKey, question: lease.activeChild.question,
          status: 'unknown', startedAt: lease.activeChild.startedAt, finishedAt: new Date(nowMs).toISOString(), answer: '', citations: [], traces: [],
          error: 'The host stopped before a terminal research receipt was saved. This work was not automatically retried.',
        };
        this.pushReceipt(task, receipt);
      }
      if (task.status !== 'cancelled') this.recoverTaskAfterCrash(task, receipt, lease.activeChild.index, nowMs);
      task.updatedAt = new Date(nowMs).toISOString(); state.lease = null;
    });
  }

  due(nowMs: number): ResearchAutomationTask[] {
    const state = this.read();
    if (state.lease) return [];
    return clone(state.tasks.filter((task) => task.status === 'active' && task.nextRunAt !== null && Date.parse(task.nextRunAt) <= nowMs && Date.parse(task.consent.expiresAt) > nowMs));
  }

  claim(id: string, lease: AutomationLease, nowMs: number): boolean {
    this.validId(id);
    return this.mutate((state) => {
      if (state.lease) return false;
      const task = state.tasks.find((row) => row.id === id);
      if (!task || task.status !== 'active' || !task.nextRunAt || Date.parse(task.nextRunAt) > nowMs) return false;
      if (Date.parse(task.consent.expiresAt) <= nowMs) { task.status = 'expired'; task.nextRunAt = null; task.updatedAt = new Date(nowMs).toISOString(); return false; }
      if (lease.taskId !== id || lease.activeChild.index >= taskQuestions(task).length || this.requestKeyInUse(state, lease.activeChild.requestKey)) {
        throw new ResearchAutomationStoreError('request_key_conflict', 'A unique research request ID is required.', 409);
      }
      task.status = 'running'; task.updatedAt = new Date(nowMs).toISOString(); state.lease = clone(lease); return true;
    });
  }

  recordReceipt(lease: AutomationLease, receipt: AutomationReceipt): ResearchAutomationTask {
    return this.mutate((state) => {
      const current = state.lease;
      if (!current || current.ownerId !== lease.ownerId || current.taskId !== lease.taskId || current.executionId !== lease.executionId || current.activeChild.requestKey !== lease.activeChild.requestKey) {
        throw new ResearchAutomationStoreError('lease_lost', 'This automation run no longer owns the research lease.', 409);
      }
      const task = this.find(state, current.taskId);
      if (this.requestKeyInUse(state, receipt.requestKey, true) || receipt.requestKey !== current.activeChild.requestKey || receipt.executionId !== current.executionId) {
        throw new ResearchAutomationStoreError('request_key_conflict', 'A research request ID was already recorded.', 409);
      }
      if (task.runHistory.some((item) => item.executionId === current.executionId && item.requestKey === receipt.requestKey)) {
        throw new ResearchAutomationStoreError('duplicate_receipt', 'A terminal receipt was already recorded for this request.', 409);
      }
      this.pushReceipt(task, receipt); task.updatedAt = receipt.finishedAt;
      return clone(task);
    });
  }

  advanceAfterReceipt(input: { lease: AutomationLease; nextChild: AutomationLease['activeChild'] | null; finalStatus?: AutomationStatus; nextRunAt?: string | null; nowMs: number }): ResearchAutomationTask {
    return this.mutate((state) => {
      const current = state.lease;
      if (!current || current.ownerId !== input.lease.ownerId || current.taskId !== input.lease.taskId || current.executionId !== input.lease.executionId || current.activeChild.requestKey !== input.lease.activeChild.requestKey) {
        throw new ResearchAutomationStoreError('lease_lost', 'This automation run no longer owns the research lease.', 409);
      }
      const task = this.find(state, current.taskId);
      const receipt = task.runHistory.find((item) => item.executionId === current.executionId && item.requestKey === current.activeChild.requestKey);
      if (!receipt) throw new ResearchAutomationStoreError('receipt_required', 'Persist a terminal receipt before advancing an automation run.', 409);
      const cancelled = task.status === 'cancelled';
      if (!cancelled && input.nextChild && Date.parse(task.consent.expiresAt) > input.nowMs) {
        if (this.requestKeyInUse(state, input.nextChild.requestKey)) throw new ResearchAutomationStoreError('request_key_conflict', 'A unique research request ID is required.', 409);
        current.activeChild = clone(input.nextChild); task.updatedAt = new Date(input.nowMs).toISOString(); return clone(task);
      }
      if (cancelled) { task.status = 'cancelled'; task.nextRunAt = null; }
      else {
        task.status = input.finalStatus ?? 'failed';
        task.nextRunAt = input.nextRunAt ?? null;
      }
      task.updatedAt = new Date(input.nowMs).toISOString(); state.lease = null;
      return clone(task);
    });
  }

  private pushReceipt(task: ResearchAutomationTask, receipt: AutomationReceipt) {
    const parsed = receiptSchema.safeParse(receipt);
    if (!parsed.success) throw new ResearchAutomationStoreError('invalid_receipt', 'The research receipt is invalid.', 500);
    if (Buffer.byteLength(JSON.stringify(parsed.data), 'utf8') > MAX_TASK_BYTES) throw new ResearchAutomationStoreError('capacity', 'Research receipt exceeds the storage limit.', 413);
    task.runHistory.push(clone(parsed.data));
    if (task.runHistory.length > MAX_RUN_HISTORY) task.runHistory.splice(0, task.runHistory.length - MAX_RUN_HISTORY);
  }
  private requestKeyInUse(state: State, requestKey: string, allowCurrentLeaseKey = false) {
    return state.tasks.some((task) => task.request.requestKey === requestKey || task.runHistory.some((receipt) => receipt.requestKey === requestKey))
      || (!allowCurrentLeaseKey && state.lease?.activeChild.requestKey === requestKey
        && !state.tasks.find((task) => task.id === state.lease?.taskId)?.runHistory.some((receipt) => receipt.executionId === state.lease?.executionId && receipt.requestKey === requestKey));
  }
  private recoverTaskAfterCrash(task: ResearchAutomationTask, receipt: AutomationReceipt | undefined, interruptedIndex: number, nowMs: number) {
    const consentExpired = Date.parse(task.consent.expiresAt) <= nowMs;
    if (task.kind === 'delegation') {
      const executionReceipts = task.runHistory.filter((item) => item.executionId === receipt?.executionId);
      const allCompleted = executionReceipts.length === task.questions.length && executionReceipts.every((item) => item.status === 'completed');
      task.status = allCompleted && interruptedIndex === task.questions.length - 1 ? 'completed' : 'failed'; task.nextRunAt = null; return;
    }
    if (consentExpired) { task.status = 'expired'; task.nextRunAt = null; return; }
    if (receipt?.status === 'failed') { task.status = 'failed'; task.nextRunAt = null; return; }
    if (receipt?.status === 'cancelled') { task.status = 'cancelled'; task.nextRunAt = null; return; }
    if (task.schedule.type === 'once') { task.status = receipt?.status === 'completed' ? 'completed' : 'failed'; task.nextRunAt = null; return; }
    const next = nextOccurrence(task.schedule, nowMs, Date.parse(task.createdAt));
    if (next >= Date.parse(task.consent.expiresAt)) { task.status = 'expired'; task.nextRunAt = null; }
    else { task.status = 'active'; task.nextRunAt = new Date(next).toISOString(); }
  }
  private find(state: State, id: string): ResearchAutomationTask { const task = state.tasks.find((row) => row.id === id); if (!task) this.notFound(); return task; }
  private validId(id: string) { if (!UUID.safeParse(id).success) invalid('Invalid automation ID.'); }
  private notFound(): never { throw new ResearchAutomationStoreError('not_found', 'Research automation not found.', 404); }
  private mutate<T>(change: (state: State) => T): T { return this.withLock(() => { const state = this.read(); const result = change(state); this.write(state); return result; }); }

  private read(): State {
    if (!fs.existsSync(this.filePath)) return empty();
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      if (Buffer.byteLength(raw, 'utf8') > MAX_STORE_BYTES * 2) throw new Error('oversized');
      const envelope = JSON.parse(raw) as Partial<Envelope>;
      if (envelope.schema !== SCHEMA || envelope.algorithm !== 'aes-256-gcm' || typeof envelope.ciphertext !== 'string' || typeof envelope.iv !== 'string' || typeof envelope.tag !== 'string') throw new Error('unsupported envelope');
      const payload = decryptLocalSecret(envelope as Envelope, SCHEMA);
      if (Buffer.byteLength(payload, 'utf8') > MAX_STORE_BYTES) throw new Error('oversized payload');
      return validateState(JSON.parse(payload));
    } catch (error) {
      if (error instanceof ResearchAutomationStoreError) throw error;
      throw new ResearchAutomationStoreError('store_integrity', 'Research automation storage could not be authenticated or read; refusing to overwrite it.', 500);
    }
  }

  private write(state: State) {
    const payload = JSON.stringify(validateState(state));
    if (Buffer.byteLength(payload, 'utf8') > MAX_STORE_BYTES) throw new ResearchAutomationStoreError('capacity', 'Research automation storage is full.', 429);
    let encrypted: ReturnType<typeof encryptLocalSecret>;
    try { encrypted = encryptLocalSecret(payload, SCHEMA); }
    catch { throw new ResearchAutomationStoreError('encryption_unavailable', 'Encrypted storage is unavailable; no plaintext was written.', 503); }
    const envelope: Envelope = { schema: SCHEMA, algorithm: 'aes-256-gcm', ...encrypted };
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const temp = path.join(dir, `.${path.basename(this.filePath)}.${process.pid}.${crypto.randomUUID()}.tmp`);
    let fd: number | null = null;
    try {
      fd = fs.openSync(temp, 'wx', 0o600); fs.writeFileSync(fd, `${JSON.stringify(envelope)}\n`); fs.fsyncSync(fd); fs.closeSync(fd); fd = null;
      fs.renameSync(temp, this.filePath); fs.chmodSync(this.filePath, 0o600);
    } catch (error) {
      if (fd !== null) fs.closeSync(fd);
      try { fs.unlinkSync(temp); } catch { /* no temp file */ }
      throw error;
    }
  }

  private withLock<T>(work: () => T): T {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    const lock = `${this.filePath}.lock`, deadline = Date.now() + 5000;
    let fd: number | null = null;
    while (fd === null) {
      try { fd = fs.openSync(lock, 'wx', 0o600); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        try { if (Date.now() - fs.statSync(lock).mtimeMs > 30_000) { fs.unlinkSync(lock); continue; } } catch { continue; }
        if (Date.now() >= deadline) throw new ResearchAutomationStoreError('storage_busy', 'Research automation storage is busy.', 503);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
      }
    }
    try { fs.writeFileSync(fd, `${process.pid}\n`); return work(); }
    finally { fs.closeSync(fd); try { fs.unlinkSync(lock); } catch { /* best effort */ } }
  }
}

export { EncryptedResearchAutomationStore as ResearchAutomationStore };
export function createResearchAutomationStore(filePath = godsEyeDataPath('research-automations.json')): ResearchAutomationStoreApi {
  return new EncryptedResearchAutomationStore(filePath);
}
