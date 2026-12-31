import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import express, { type Request, type RequestHandler } from 'express';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { ResearchRunRequest } from '../src/shared/externalResearch';
import { ResearchAutomationRuntime, type ResearchAutomationRunner } from '../src/features/ask-ai/server/research/automationRuntime';
import { registerResearchAutomationRoutes } from '../src/features/ask-ai/server/research/automationRoutes';
import { EncryptedResearchAutomationStore, type AutomationCreateInput, type AutomationLease } from '../src/features/ask-ai/server/research/automationStore';
import { encryptLocalSecret } from '../src/platform/workspace/server/workspaceStore';
import type { AutomationClient } from '../src/features/ask-ai/ui/research/automationClient';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'external-research-automations-'));
const previousKey = process.env.GODS_EYE_VAULT_KEY;
process.env.GODS_EYE_VAULT_KEY = 'research-automation-test-key-never-print';
const initialTime = Date.UTC(2026, 8, 28, 12, 0, 0);
const originalBinding = 'a'.repeat(64);
const replacementBinding = 'b'.repeat(64);
const isoDate = '2026-09-28';

function fakeClock(initial = initialTime) {
  let value = initial;
  type Handle = { callback: () => void; delay: number; cleared: boolean; unrefCalled: boolean; unref(): void };
  const handles = new Map<ReturnType<typeof setTimeout>, Handle>();
  return {
    now: () => value,
    set: (next: number) => { value = next; },
    handles,
    setTimer: ((callback: () => void, delay: number) => {
      const record: Handle = { callback, delay, cleared: false, unrefCalled: false, unref() { this.unrefCalled = true; } };
      const key = record as unknown as ReturnType<typeof setTimeout>;
      handles.set(key, record);
      return key;
    }) as typeof setTimeout,
    clearTimer: ((timer: ReturnType<typeof setTimeout>) => { const record = handles.get(timer); if (record) record.cleared = true; }) as typeof clearTimeout,
  };
}

function input(question = 'Summarize the public port update.'): Extract<AutomationCreateInput, { kind: 'delegation' }> {
  return {
    kind: 'delegation', title: 'Private automation fixture',
    request: {
      conversationId: crypto.randomUUID(), requestKey: crypto.randomUUID(), engine: 'codex', model: 'fixture-model', question,
      scope: { providers: [], dateFrom: isoDate, dateTo: isoDate, allowExternalProcessing: true },
    },
    questions: [question], consentConfirmed: true, consentDurationHours: 24,
  };
}

const successfulRunner: ResearchAutomationRunner = async (request, emit) => {
  emit({ type: 'completed', runId: crypto.randomUUID(), answer: `Read-only answer: ${request.question}`, state: 'completed' });
};

function makeRuntime(file: string, clock = fakeClock(), run: ResearchAutomationRunner = successfulRunner, binding: (request: ResearchRunRequest) => string = () => originalBinding) {
  const store = new EncryptedResearchAutomationStore(file);
  const runtime = new ResearchAutomationRuntime({
    store, run, binding, now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, ownerId: crypto.randomUUID(),
  });
  return { store, runtime, clock };
}

async function runPersistentLifecycleTests() {
  {
    const file = path.join(root, 'delegation.json');
    const calls: ResearchRunRequest[] = [];
    let active = 0, maximumActive = 0;
    const runner: ResearchAutomationRunner = async (request, emit) => {
      active += 1; maximumActive = Math.max(maximumActive, active); calls.push(request);
      await Promise.resolve();
      emit({ type: 'completed', runId: crypto.randomUUID(), answer: `Answer for ${request.question}`, state: 'completed' });
      active -= 1;
    };
    const { store, runtime, clock } = makeRuntime(file, fakeClock(), runner);
    const task = runtime.create({ ...input('Parent grouping request'), questions: ['First child', 'Second child'] });
    assert.equal(task.connectionBinding, originalBinding, 'the trusted binding is persisted on the task');
    assert.ok([...clock.handles.values()].some((timer) => timer.unrefCalled), 'durable host timers are unreferenced');
    await runtime.runDueNow();
    const completed = store.get(task.id);
    assert.equal(completed.status, 'completed');
    assert.equal(completed.runHistory.length, 2);
    assert.ok(completed.runHistory.every((receipt) => receipt.status === 'completed'));
    assert.equal(calls.length, 2);
    assert.equal(maximumActive, 1, 'delegation children run one at a time');
    assert.deepEqual(calls.map((call) => call.question), ['First child', 'Second child']);
    assert.ok(calls.every((call) => call.conversationId === undefined && call.history === undefined), 'workers receive no saved-chat ID or parent history');
    assert.ok(calls.every((call) => call.scope.providers.length === 0), 'source-free mode performs no provider reads');
    assert.equal(new Set(calls.map((call) => call.requestKey)).size, 2, 'each child gets a unique request key');
    assert.ok(calls.every((call) => call.requestKey !== task.request.requestKey), 'child keys differ from the accepted parent request key');
    const encrypted = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(encrypted, /Private automation fixture|First child|Second child|Read-only answer|a{64}/, 'research data and the policy binding are encrypted at rest');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    await runtime.dispose();
  }

  {
    const calls: ResearchRunRequest[] = [];
    const runner: ResearchAutomationRunner = async (request, emit) => {
      calls.push(request);
      emit({ type: 'completed', runId: crypto.randomUUID(), answer: 'Scheduled read-only result', state: 'completed' });
    };
    const { runtime, store, clock } = makeRuntime(path.join(root, 'pause.json'), fakeClock(), runner);
    const task = runtime.create({
      kind: 'schedule', title: 'Paused interval', request: input().request,
      schedule: { type: 'interval', intervalMinutes: 15 }, consentConfirmed: true, consentDurationHours: 24,
    });
    runtime.pause(task.id);
    clock.set(initialTime + 15 * 60_000);
    await runtime.runDueNow();
    assert.equal(calls.length, 0, 'paused schedules do not run when due');
    assert.equal(store.get(task.id).status, 'paused');
    const resumed = runtime.resume(task.id);
    assert.equal(resumed.connectionBinding, task.connectionBinding, 'resume keeps the original host-owned binding');
    assert.ok(Date.parse(resumed.nextRunAt!) > clock.now(), 'resume skips a missed occurrence');
    clock.set(Date.parse(resumed.nextRunAt!));
    await runtime.runDueNow();
    assert.equal(calls.length, 1);
    assert.equal(store.get(task.id).status, 'active', 'a successful recurring schedule advances to its next future occurrence');
    assert.ok(Date.parse(store.get(task.id).nextRunAt!) > clock.now());
    await runtime.dispose();
  }

  {
    const { runtime, store, clock } = makeRuntime(path.join(root, 'cancel.json'));
    let entered = false;
    const blockingRunner: ResearchAutomationRunner = async (_request, emit, signal) => new Promise<void>((resolve) => {
      entered = true;
      signal.addEventListener('abort', () => {
        emit({ type: 'completed', runId: crypto.randomUUID(), answer: '', state: 'cancelled' });
        resolve();
      }, { once: true });
    });
    await runtime.dispose();
    const blocking = makeRuntime(path.join(root, 'cancel.json'), clock, blockingRunner);
    const task = blocking.runtime.create(input('Cancel me'));
    const running = blocking.runtime.runDueNow();
    assert.equal(entered, true, 'the fake runner is active before cancellation');
    blocking.runtime.cancel(task.id);
    await running;
    const cancelled = blocking.store.get(task.id);
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.runHistory.at(-1)?.status, 'cancelled', 'cancellation is persisted as a visible receipt');
    await blocking.runtime.dispose();
  }

  {
    const { runtime, store, clock } = makeRuntime(path.join(root, 'expiry.json'));
    const shortConsent = { ...input('This consent expires'), consentDurationHours: 1 };
    const task = runtime.create(shortConsent);
    clock.set(initialTime + 60 * 60_000);
    await runtime.runDueNow();
    assert.equal(store.get(task.id).status, 'expired');
    assert.equal(store.get(task.id).runHistory.length, 0, 'expired consent prevents the first runner call');
    await runtime.dispose();
  }

  {
    const clock = fakeClock();
    let runnerAborted = false;
    const blockingRunner: ResearchAutomationRunner = async (_request, emit, signal) => new Promise<void>((resolve) => {
      signal.addEventListener('abort', () => {
        runnerAborted = true;
        emit({ type: 'completed', runId: crypto.randomUUID(), answer: '', state: 'cancelled' });
        resolve();
      }, { once: true });
    });
    const { runtime, store } = makeRuntime(path.join(root, 'expiry-during-run.json'), clock, blockingRunner);
    const task = runtime.create({ ...input('Consent expires mid-run'), consentDurationHours: 1 });
    const running = runtime.runDueNow();
    const deadline = [...clock.handles.values()].find((timer) => !timer.cleared && timer.delay === 60 * 60_000);
    assert.ok(deadline, 'an active call has a timer at the consent deadline');
    clock.set(initialTime + 60 * 60_000);
    deadline.callback();
    await running;
    assert.equal(runnerAborted, true, 'consent expiry aborts an already-running engine call');
    assert.equal(store.get(task.id).status, 'expired');
    assert.equal(store.get(task.id).runHistory[0].status, 'failed');
    assert.match(store.get(task.id).runHistory[0].error || '', /consent expired during this run/i);
    await runtime.dispose();
  }

  {
    const file = path.join(root, 'crash.json');
    let calls = 0;
    const neverRun: ResearchAutomationRunner = async () => { calls += 1; };
    const first = makeRuntime(file, fakeClock(), neverRun);
    const task = first.runtime.create(input('Crash fixture'));
    const lease: AutomationLease = {
      ownerId: crypto.randomUUID(), taskId: task.id, executionId: crypto.randomUUID(), startedAt: new Date(initialTime).toISOString(),
      activeChild: { index: 0, question: 'Crash fixture', requestKey: crypto.randomUUID(), startedAt: new Date(initialTime).toISOString() },
    };
    assert.equal(first.store.claim(task.id, lease, initialTime), true);
    await first.runtime.dispose();
    const restarted = makeRuntime(file, fakeClock(initialTime + 30_000), neverRun);
    const recovered = restarted.store.get(task.id);
    assert.equal(recovered.status, 'failed');
    assert.equal(recovered.runHistory.at(-1)?.status, 'unknown');
    assert.match(recovered.runHistory.at(-1)?.error || '', /not automatically retried/i);
    await restarted.runtime.runDueNow();
    assert.equal(calls, 0, 'crash recovery never replays interrupted work');
    await restarted.runtime.dispose();
  }

  {
    const file = path.join(root, 'binding-restart.json');
    const first = makeRuntime(file, fakeClock(), successfulRunner, () => originalBinding);
    const task = first.runtime.create({
      kind: 'schedule', title: 'Binding fixture', request: input().request,
      schedule: { type: 'interval', intervalMinutes: 15 }, consentConfirmed: true, consentDurationHours: 24,
    });
    first.runtime.pause(task.id);
    await first.runtime.dispose();
    const secondClock = fakeClock(initialTime + 14 * 60_000);
    let calls = 0;
    const newAccountRunner: ResearchAutomationRunner = async () => { calls += 1; };
    const restarted = makeRuntime(file, secondClock, newAccountRunner, () => replacementBinding);
    const resumed = restarted.runtime.resume(task.id);
    assert.equal(resumed.connectionBinding, originalBinding, 'encrypted binding survives host restart and resume without rebinding');
    secondClock.set(Date.parse(resumed.nextRunAt!));
    await restarted.runtime.runDueNow();
    const failed = restarted.store.get(task.id);
    assert.equal(calls, 0, 'a changed Gmail/X connection or grant binding blocks the runner');
    assert.equal(failed.status, 'failed');
    assert.equal(failed.runHistory.length, 1);
    assert.equal(failed.runHistory[0].status, 'failed');
    assert.match(failed.runHistory[0].error || '', /connection or grant policy changed/i);
    assert.match(failed.runHistory[0].error || '', /new task with renewed consent/i);
    await restarted.runtime.dispose();
  }

  {
    const file = path.join(root, 'legacy-unbound.json');
    const first = makeRuntime(file);
    const task = first.runtime.create(input('Legacy task without a pinned binding'));
    await first.runtime.dispose();
    const legacyTask: Record<string, unknown> = { ...task };
    delete legacyTask.connectionBinding;
    const schema = 'gods-eye.research-automations.v1';
    const encrypted = encryptLocalSecret(JSON.stringify({ schema, tasks: [legacyTask], lease: null }), schema);
    fs.writeFileSync(file, JSON.stringify({ schema, algorithm: 'aes-256-gcm', ...encrypted }), { mode: 0o600 });
    let calls = 0;
    const restarted = makeRuntime(file, fakeClock(), async () => { calls += 1; });
    const failed = restarted.store.get(task.id);
    assert.equal(failed.status, 'failed', 'pre-binding tasks are retired rather than silently rebound');
    assert.match(failed.runHistory[0].error || '', /no trusted connection and grant binding/i);
    await restarted.runtime.runDueNow();
    assert.equal(calls, 0);
    await restarted.runtime.dispose();
  }
}

async function runRouteTests() {
  const { runtime } = makeRuntime(path.join(root, 'routes.json'));
  const app = express();
  app.use(express.json());
  const pass: RequestHandler = (_request, _response, next) => next();
  registerResearchAutomationRoutes(app, {
    runtime, requireRead: pass, requireMutation: pass,
    assertOperator(actor) { if ((actor as Request).headers['x-role'] !== 'operator') throw new Error('operator required'); },
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api/connectors/research/automations`;
  const headers = { 'content-type': 'application/json', 'x-role': 'operator' };
  try {
    const malformed = { ...input('Rejected browser binding'), connectionBinding: originalBinding };
    const rejected = await fetch(base, { method: 'POST', headers, body: JSON.stringify(malformed) });
    assert.equal(rejected.status, 400, 'the browser cannot set a host-owned connection binding');
    assert.equal((await rejected.json() as { code: string }).code, 'invalid_input');

    const createdResponse = await fetch(base, { method: 'POST', headers, body: JSON.stringify(input('Route-created task')) });
    assert.equal(createdResponse.status, 201);
    const createdBody = await createdResponse.json() as { task: Record<string, unknown> };
    assert.equal(Object.hasOwn(createdBody.task, 'connectionBinding'), false, 'create DTO omits the opaque binding');
    const listedResponse = await fetch(base, { headers: { 'x-role': 'operator' } });
    assert.equal(listedResponse.headers.get('cache-control'), 'no-store');
    const listedBody = await listedResponse.json() as { tasks: Array<Record<string, unknown>> };
    assert.equal(Object.hasOwn(listedBody.tasks[0], 'connectionBinding'), false, 'list DTO omits the opaque binding');

    const badPatch = await fetch(`${base}/not-a-uuid`, { method: 'PATCH', headers, body: JSON.stringify({ action: 'pause' }) });
    assert.equal(badPatch.status, 400, 'malformed route IDs are client errors rather than server errors');
    const badDelete = await fetch(`${base}/not-a-uuid`, { method: 'DELETE', headers });
    assert.equal(badDelete.status, 400);
    const agent = await fetch(base, { headers: { authorization: 'Bearer gek_v1.scoped-agent', 'x-role': 'operator' } });
    assert.equal(agent.status, 403, 'connector agent credentials cannot read operator-owned automation state');
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await runtime.dispose();
  }
}

async function runPanelAbortTests() {
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost:3000/', pretendToBeVisual: true });
  const keys = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT', 'fetch'] as const;
  const previous = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const pendingSignals: AbortSignal[] = [];
  const sharedDiscoverySignals = new Set<AbortSignal>();
  const pending = (signal?: AbortSignal) => new Promise<never>((_resolve, reject) => {
    if (!signal) throw new Error('Expected an abort signal for every panel request.');
    pendingSignals.push(signal);
    if (signal.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  });
  const fetchStub = ((input: RequestInfo | URL, init: RequestInit = {}) => {
    if (String(input).includes('/research/engines') && init.signal) sharedDiscoverySignals.add(init.signal);
    return pending(init.signal || undefined);
  }) as typeof fetch;
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true, fetch: fetchStub })) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  let rootNode: import('react-dom/client').Root | null = null;
  try {
    const [{ createRoot }, { default: AutomationPanel }] = await Promise.all([
      import('react-dom/client'), import('../src/features/ask-ai/ui/research/AutomationPanel'),
    ]);
    const container = dom.window.document.getElementById('root');
    assert.ok(container);
    rootNode = createRoot(container);
    const client: AutomationClient = {
      list: (signal) => pending(signal), create: (_input, signal) => pending(signal),
      setAction: (_id, _action, signal) => pending(signal), cancel: (_id, signal) => pending(signal),
    };
    let parentEscapeHandled = false;
    await act(async () => {
      rootNode!.render(React.createElement('section', {
        className: 'research-panel', onKeyDown: () => { parentEscapeHandled = true; },
      }, React.createElement(AutomationPanel, { client })));
    });
    const trigger = container.querySelector<HTMLButtonElement>('[aria-label="Tasks and schedules"]');
    assert.ok(trigger);
    await act(async () => { trigger.click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
    assert.ok(pendingSignals.length >= 3, 'opening the drawer owns its list, saved-chat, and engine requests');
    const firstBatch = pendingSignals.length;
    const close = container.querySelector<HTMLButtonElement>('[aria-label="Close automations"]');
    assert.ok(close);
    await act(async () => { close.click(); await Promise.resolve(); });
    assert.ok(pendingSignals.slice(0, firstBatch).filter(signal => !sharedDiscoverySignals.has(signal)).every((signal) => signal.aborted), 'closing the drawer aborts all pane-owned requests');
    assert.ok([...sharedDiscoverySignals].every(signal => !signal.aborted), 'closing one drawer cannot cancel shared native discovery for another pane');

    await act(async () => { trigger.click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
    const secondBatch = pendingSignals.length;
    assert.ok(secondBatch > firstBatch);
    const tab = container.querySelector<HTMLButtonElement>('[role="tab"]');
    assert.ok(tab);
    await act(async () => {
      tab.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    assert.equal(container.querySelector('#research-automations-drawer'), null, 'Escape closes the automation drawer');
    assert.equal(parentEscapeHandled, false, 'the parent Research panel never receives the same Escape event');
    assert.equal(dom.window.document.activeElement, trigger, 'Escape restores focus to the Tasks & schedules trigger');
    assert.ok(pendingSignals.slice(firstBatch, secondBatch).filter(signal => !sharedDiscoverySignals.has(signal)).every((signal) => signal.aborted));

    await act(async () => { trigger.click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
    const thirdBatch = pendingSignals.length;
    await act(async () => { rootNode!.unmount(); await Promise.resolve(); });
    rootNode = null;
    assert.ok(pendingSignals.slice(secondBatch, thirdBatch).filter(signal => !sharedDiscoverySignals.has(signal)).every((signal) => signal.aborted), 'unmounting the panel aborts its own in-flight requests');
  } finally {
    if (rootNode) await act(async () => { rootNode!.unmount(); });
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as Record<string, unknown>)[key];
    }
    dom.window.close();
  }
}

try {
  await runPersistentLifecycleTests();
  await runRouteTests();
  await runPanelAbortTests();
} finally {
  if (previousKey === undefined) delete process.env.GODS_EYE_VAULT_KEY;
  else process.env.GODS_EYE_VAULT_KEY = previousKey;
  fs.rmSync(root, { recursive: true, force: true });
}

console.log('Research automations: encrypted bounded store, serial isolated delegation, pause/cancel/expiry/crash recovery, grant-binding pinning, operator routes/DTO privacy, and panel abort ownership passed.');
