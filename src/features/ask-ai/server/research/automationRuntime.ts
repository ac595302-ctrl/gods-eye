import crypto from 'node:crypto';
import path from 'node:path';
import type { ResearchEvent, ResearchRunRequest, ResearchTrace, ResearchCitation } from '../../../../shared/externalResearch';
import {
  nextAutomationOccurrence,
  parseAutomationCreateInput,
  ResearchAutomationStoreError,
  type AutomationCreateInput,
  type AutomationLease,
  type AutomationReceipt,
  type AutomationStatus,
  type ResearchAutomationStoreApi,
  type ResearchAutomationTask,
} from './automationStore';
import { RESEARCH_MESSAGE_CHARS } from '../../../../shared/researchMessages';

export type ResearchAutomationRunner = (request: ResearchRunRequest, emit: (event: ResearchEvent) => void, signal: AbortSignal) => Promise<void>;

export interface AutomationRuntimeOptions {
  store: ResearchAutomationStoreApi;
  run: ResearchAutomationRunner;
  /** Opaque current connection/grant policy fingerprint supplied only by the host. */
  binding?(request: ResearchRunRequest): string;
  now?: () => number;
  setTimer?: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (timer: ReturnType<typeof setTimeout>) => void;
  ownerId?: string;
  onError?: (error: unknown) => void;
}

export interface ResearchAutomationRuntimeApi {
  list(): ResearchAutomationTask[];
  create(input: AutomationCreateInput): ResearchAutomationTask;
  pause(id: string): ResearchAutomationTask;
  resume(id: string): ResearchAutomationTask;
  cancel(id: string): ResearchAutomationTask;
  dispose(): Promise<void>;
}

const liveOwners = new Map<string, string>();
const MAX_ANSWER_CHARS = RESEARCH_MESSAGE_CHARS;
const CONSENT_EXPIRY_ABORT_REASON = 'Research automation processing consent expired.';

function wasConsentExpiryAbort(signal: AbortSignal) {
  return signal.aborted && signal.reason instanceof Error && signal.reason.message === CONSENT_EXPIRY_ABORT_REASON;
}

function safeFailure(error: unknown): string {
  if (error instanceof ResearchAutomationStoreError && error.code === 'lease_lost') return 'The automation no longer owned this research run; no retry was attempted.';
  return 'The research run ended without a terminal receipt. It was not automatically retried.';
}

function addTrace(traces: ResearchTrace[], trace: ResearchTrace) {
  const index = traces.findIndex((item) => item.id === trace.id);
  if (index >= 0) traces[index] = trace;
  else traces.push(trace);
}

function addCitation(citations: ResearchCitation[], citation: ResearchCitation) {
  if (citations.some((item) => item.id === citation.id && item.provider === citation.provider)) return;
  citations.push(citation);
}

export class ResearchAutomationRuntime implements ResearchAutomationRuntimeApi {
  private readonly now: () => number;
  private readonly setTimer: NonNullable<AutomationRuntimeOptions['setTimer']>;
  private readonly clearTimer: NonNullable<AutomationRuntimeOptions['clearTimer']>;
  private readonly ownerId: string;
  private readonly runtimeKey: string;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private consentTimer: ReturnType<typeof setTimeout> | null = null;
  private activeController: AbortController | null = null;
  private activeTaskId: string | null = null;
  private activeWork: Promise<void> | null = null;
  private disposed = false;

  constructor(private readonly options: AutomationRuntimeOptions) {
    this.now = options.now ?? Date.now;
    this.setTimer = options.setTimer ?? setTimeout;
    this.clearTimer = options.clearTimer ?? clearTimeout;
    this.ownerId = options.ownerId ?? crypto.randomUUID();
    this.runtimeKey = path.resolve(options.store.filePath);
    if (liveOwners.has(this.runtimeKey)) throw new ResearchAutomationStoreError('runtime_exists', 'A research automation runtime already owns this host store.', 409);
    liveOwners.set(this.runtimeKey, this.ownerId);
    try {
      const current = this.now();
      options.store.recoverInterrupted(current);
      options.store.failUnboundTasks(current);
      options.store.skipMissedSchedules(current);
      options.store.expireConsent(current);
      this.scheduleTimer();
    } catch (error) {
      liveOwners.delete(this.runtimeKey);
      throw error;
    }
  }

  list(): ResearchAutomationTask[] { return this.options.store.list(); }

  create(input: AutomationCreateInput): ResearchAutomationTask {
    this.assertLive();
    const now = this.now();
    const validated = parseAutomationCreateInput(input, now);
    let connectionBinding: string;
    try { connectionBinding = this.options.binding?.(validated.request) || ''; }
    catch { connectionBinding = ''; }
    if (!/^[a-f0-9]{64}$/.test(connectionBinding)) {
      throw new ResearchAutomationStoreError('binding_unavailable', 'Trusted connection and grant binding is unavailable; no automation was saved.', 503);
    }
    const task = this.options.store.create(validated, now, connectionBinding);
    this.scheduleTimer();
    return task;
  }

  pause(id: string): ResearchAutomationTask {
    this.assertLive();
    const task = this.options.store.pause(id, this.now());
    this.scheduleTimer();
    return task;
  }

  resume(id: string): ResearchAutomationTask {
    this.assertLive();
    const task = this.options.store.resume(id, this.now());
    this.scheduleTimer();
    return task;
  }

  cancel(id: string): ResearchAutomationTask {
    this.assertLive();
    const task = this.options.store.cancel(id, this.now());
    if (this.activeTaskId === id) {
      this.clearConsentTimer();
      this.activeController?.abort(new Error('Research automation was cancelled by the operator.'));
    }
    this.scheduleTimer();
    return task;
  }

  /** An explicit host/test wake-up; normal operation is driven by the durable timer. */
  async runDueNow(): Promise<void> {
    this.assertLive();
    do {
      await this.tick();
    } while (!this.activeWork && this.options.store.due(this.now()).length > 0 && !this.disposed);
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    if (this.timer) this.clearTimer(this.timer);
    this.timer = null;
    this.clearConsentTimer();
    this.activeController?.abort(new Error('Research automation runtime is shutting down.'));
    try { await this.activeWork; } catch { /* the durable lease is recovered as UNKNOWN on the next host start */ }
    if (liveOwners.get(this.runtimeKey) === this.ownerId) liveOwners.delete(this.runtimeKey);
  }

  private assertLive() { if (this.disposed) throw new ResearchAutomationStoreError('runtime_closed', 'Research automation runtime is shutting down.', 503); }

  private scheduleTimer() {
    if (this.disposed) return;
    if (this.timer) this.clearTimer(this.timer);
    this.timer = null;
    if (this.activeWork) return;
    try {
      const tasks = this.options.store.list().filter((task) => task.status === 'active' && task.nextRunAt);
      if (!tasks.length) return;
      const dueAt = Math.min(...tasks.map((task) => Date.parse(task.nextRunAt!)));
      const delay = Math.max(0, Math.min(2_147_000_000, dueAt - this.now()));
      this.timer = this.setTimer(() => {
        this.timer = null;
        void this.tick().catch((error) => this.options.onError?.(error));
      }, delay);
      this.timer.unref?.();
    } catch (error) { this.options.onError?.(error); }
  }

  private tick(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.activeWork) return this.activeWork;
    const work = this.executeNext().finally(() => {
      if (this.activeWork === work) this.activeWork = null;
      this.activeController = null;
      this.activeTaskId = null;
      this.clearConsentTimer();
      this.scheduleTimer();
    });
    this.activeWork = work;
    return work;
  }

  private async executeNext() {
    const now = this.now();
    this.options.store.expireConsent(now);
    const task = this.options.store.due(now)[0];
    if (!task) return;
    const executionId = crypto.randomUUID();
    const firstQuestion = task.kind === 'delegation' ? task.questions[0] : task.request.question;
    const lease: AutomationLease = {
      ownerId: this.ownerId, taskId: task.id, executionId, startedAt: new Date(now).toISOString(),
      activeChild: { index: 0, question: firstQuestion, requestKey: this.uniqueRequestKey(), startedAt: new Date(now).toISOString() },
    };
    if (!this.options.store.claim(task.id, lease, now)) return;
    const controller = new AbortController();
    this.activeTaskId = task.id;
    this.activeController = controller;
    const consentDelay = Math.max(1, Date.parse(task.consent.expiresAt) - now);
    this.consentTimer = this.setTimer(() => {
      this.consentTimer = null;
      if (this.activeController === controller && !controller.signal.aborted) controller.abort(new Error(CONSENT_EXPIRY_ABORT_REASON));
    }, consentDelay);
    this.consentTimer.unref?.();
    await this.executeLease(lease, task, controller);
  }

  private async executeLease(initialLease: AutomationLease, initialTask: ResearchAutomationTask, controller: AbortController) {
    let lease = initialLease;
    let failed = false;
    const questions = initialTask.kind === 'delegation' ? initialTask.questions : [initialTask.request.question];

    for (;;) {
      let task = this.options.store.get(lease.taskId);
      const startedAt = lease.activeChild.startedAt;
      const traces: ResearchTrace[] = [];
      const citations: ResearchCitation[] = [];
      let answer = '';
      let receipt: AutomationReceipt | null = null;
      let runnerFailure: unknown;
      const now = this.now();
      const preflightError = Date.parse(task.consent.expiresAt) <= now
        ? 'Processing consent expired before this research call started.'
        : task.status === 'cancelled' || controller.signal.aborted ? 'This research call was cancelled before it started.' : '';
      const bindingChanged = !preflightError && !this.bindingMatches(task);
      const guardedError = preflightError || (bindingChanged
        ? 'The saved connection or grant policy changed, or no trusted binding was saved. No provider read was started. Create a new task with renewed consent.'
        : '');

      const makeReceipt = (status: AutomationReceipt['status'], error?: string): AutomationReceipt => ({
        id: crypto.randomUUID(), executionId: lease.executionId, requestKey: lease.activeChild.requestKey,
        question: lease.activeChild.question, status, startedAt, finishedAt: new Date(this.now()).toISOString(),
        answer: answer.slice(0, MAX_ANSWER_CHARS), citations, traces, ...(error ? { error: error.slice(0, 2000) } : {}),
      });
      const persistReceipt = (value: AutomationReceipt) => {
        try { this.options.store.recordReceipt(lease, value); receipt = value; }
        catch (error) { this.options.onError?.(error); }
      };

      if (guardedError) {
        persistReceipt(makeReceipt(task.status === 'cancelled' || controller.signal.aborted ? 'cancelled' : 'failed', guardedError));
      } else {
        const request = this.childRequest(task.request, lease.activeChild.requestKey, lease.activeChild.question);
        try {
          await this.options.run(request, (event) => {
            if (receipt || event.type === 'started') return;
            if (event.type === 'trace') addTrace(traces, event.trace);
            else if (event.type === 'citation') addCitation(citations, event.citation);
            else if (event.type === 'delta') answer = `${answer}${event.text}`.slice(0, MAX_ANSWER_CHARS);
            else if (event.type === 'completed') {
              if (event.state === 'completed') answer = event.answer.slice(0, MAX_ANSWER_CHARS);
              const consentExpired = wasConsentExpiryAbort(controller.signal);
              const status = event.state === 'completed' && answer.trim() ? 'completed'
                : consentExpired ? 'failed' : event.state === 'cancelled' ? 'cancelled' : 'failed';
              const error = consentExpired ? 'Processing consent expired during this run; the research call was aborted.'
                : event.error || (status === 'failed' ? 'The engine did not return a final answer.' : undefined);
              persistReceipt(makeReceipt(status, error));
            }
          }, controller.signal);
        } catch (error) {
          runnerFailure = error;
          this.options.onError?.(error);
        }
        if (!receipt) {
          const consentExpired = wasConsentExpiryAbort(controller.signal);
          persistReceipt(makeReceipt(consentExpired ? 'failed' : 'unknown', consentExpired
            ? 'Processing consent expired during this run; the research call was aborted.'
            : safeFailure(runnerFailure)));
        }
      }

      if (!receipt) {
        // Keep the persisted lease intact. A later host recovery records UNKNOWN rather than risking a duplicate call.
        return;
      }
      failed ||= receipt.status !== 'completed';
      task = this.options.store.get(lease.taskId);
      const currentTime = this.now();
      const expired = Date.parse(task.consent.expiresAt) <= currentTime || wasConsentExpiryAbort(controller.signal);
      const cancelled = task.status === 'cancelled' || controller.signal.aborted && !expired;
      const nextIndex = lease.activeChild.index + 1;

      if (!cancelled && !expired && task.kind === 'delegation' && nextIndex < questions.length) {
        const nextChild = {
          index: nextIndex, question: questions[nextIndex], requestKey: this.uniqueRequestKey(), startedAt: new Date(currentTime).toISOString(),
        };
        try {
          this.options.store.advanceAfterReceipt({ lease, nextChild, nowMs: currentTime });
          lease = { ...lease, activeChild: nextChild };
          continue;
        } catch (error) {
          this.options.onError?.(error);
          return;
        }
      }

      let finalStatus: AutomationStatus;
      let nextRunAt: string | null = null;
      if (cancelled) finalStatus = 'cancelled';
      else if (expired) finalStatus = 'expired';
      else if (failed) finalStatus = 'failed';
      else if (task.kind === 'delegation' || task.schedule.type === 'once') finalStatus = 'completed';
      else {
        const nextAt = nextAutomationOccurrence(task.schedule, currentTime, Date.parse(task.createdAt));
        if (nextAt >= Date.parse(task.consent.expiresAt)) finalStatus = 'expired';
        else { finalStatus = 'active'; nextRunAt = new Date(nextAt).toISOString(); }
      }
      try { this.options.store.advanceAfterReceipt({ lease, nextChild: null, finalStatus, nextRunAt, nowMs: currentTime }); }
      catch (error) { this.options.onError?.(error); }
      return;
    }
  }

  private childRequest(snapshot: ResearchRunRequest, requestKey: string, question: string): ResearchRunRequest {
    // conversationId is encrypted grouping metadata only; every run gets a fresh native session.
    const { history: _untrustedHistory, conversationId: _groupingOnly, ...saved } = snapshot;
    return { ...saved, requestKey, question };
  }

  private bindingMatches(task: ResearchAutomationTask) {
    if (!this.options.binding) return false;
    try { return this.options.binding(task.request) === task.connectionBinding; }
    catch { return false; }
  }

  private clearConsentTimer() {
    if (this.consentTimer) this.clearTimer(this.consentTimer);
    this.consentTimer = null;
  }

  private uniqueRequestKey() {
    let requestKey = crypto.randomUUID();
    while (this.options.store.hasRequestKey(requestKey)) requestKey = crypto.randomUUID();
    return requestKey;
  }
}
