import { noJson } from '../../../shared/noJson';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../../../store/useAppStore';
import { flowsFromOldRecords, OLD_COLLECTIONS, oldRecordOf } from './flowOldRecords';
import { briefOf, flowRunFromOld, isOldRun, lastResultOf, oldRunId, oldRunsByFlow } from './flowOldRuns';
import { cleanFlow, cleanStep, FLOW_LIMITS, isStepKind, makeFlow, makeStep, newFlowId, type Flow, type FlowItem, type FlowListItem, type FlowMade, type FlowMadeState, type FlowModelChoice, type FlowOpen, type FlowRun, type FlowRunBrief } from './flowModel';
import type { FlowDraft } from './flowDraft';
import { askForFlow } from './flowHandover';
import { flowFromStart, type FlowStart } from './flowStart';
import type { StepPreview } from './flowPreview';

/**
 * What a screen calls for workflows and automations (21 Dec 2026). A screen imports from here and from `flowModel.ts`
 * only. The runner, the step services and the drafting rules load on first use.
 *
 * Reads: `useFlows()` the saved list, `useFlowRun(id)` one run (live while it works), `useFlowRuns(flowId)` its history,
 * `useRunningFlows()` what runs now, `previewStep` the live result beside a step. Acts: `runFlow`, `stopRun`, `continueRun`, `tryAgain`, `saveFlow`, `setFlowOn`,
 * `duplicateFlow`, `deleteFlow`, `undoDelete`, `openFlowResult`, `checkMade`, `openFlowWith`.
 *
 * Nothing here polls: the server announces a change on the event line that the app already keeps open for Alerts
 * (`gods-eye:flows`), and a list is read again only while a screen shows it.
 */
export * from './flowModel';
export type { FlowDraft } from './flowDraft';
export type { FlowStart } from './flowStart';
export type { StepPreview } from './flowPreview';

// --- One small store for this app window ---------------------------------------------------------------------------------
type Loaded<T> = { value: T; state: 'loading' | 'ready' | 'error'; problem?: string };
const listeners = new Set<() => void>();
const emit = () => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
let saved: Loaded<FlowListItem[]> = { value: [], state: 'loading' };
const runs = new Map<string, FlowRun>();
const histories = new Map<string, Loaded<FlowRunBrief[]>>();
/** Runs kept in this window's memory: what a screen shows, what works now, and the last tries. */
const RUNS_IN_MEMORY = 60;

export async function flowRequest<T>(url: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...rest, ...(json === undefined ? {} : { method: rest.method || 'POST', body: JSON.stringify(json) }), headers: { 'Content-Type': 'application/json', ...(rest.headers || {}) } });
  const body = await response.json().catch(noJson) as T & { error?: string };
  if (!response.ok) throw Object.assign(new Error(body.error && body.error.length < 400 ? body.error : 'The app could not do that. Try again.'), { status: response.status });
  return body;
}

// --- The saved list -------------------------------------------------------------------------------------------------------
let reading: Promise<void> | null = null, readAgain = false;
/** Goes up when a write starts and when it ends: a list that was read around a write may be older than its answer. */
let writes = 0;
export function refreshFlows(): Promise<void> {
  if (reading) { readAgain = true; return reading; }
  reading = (async () => {
    const before = writes;
    try {
      const { flows } = await flowRequest<{ flows: FlowListItem[] }>('/api/tools/flows');
      if (writes !== before) { readAgain = true; return; }
      saved = { value: flows, state: 'ready' };
    } catch (error) {
      saved = { value: saved.value, state: 'error', problem: error instanceof Error ? error.message : 'The saved workflows could not be read.' };
    }
    emit();
  })().finally(() => { reading = null; if (readAgain) { readAgain = false; void refreshFlows(); } });
  return reading;
}
function keepListItem(item: FlowListItem) {
  saved = { value: [item, ...saved.value.filter(other => other.id !== item.id)], state: 'ready' };
  emit();
}
/** The saved ones and the old ones that nobody changed yet. */
function everyFlow(kept: FlowListItem[], storage: Parameters<typeof flowsFromOldRecords>[0]): FlowListItem[] {
  const from = ({ origin }: Pick<Flow, 'origin'>) => origin.kind === 'old-workflow' || origin.kind === 'old-automation' ? `${origin.kind}:${origin.id}` : '', taken = new Set(kept.map(from));
  return [...kept, ...flowsFromOldRecords(storage).filter(flow => !taken.has(from(flow))).map(flow => ({ ...flow, nextRunAt: null, lastRun: null, lastResult: null, waiting: [], old: true }))];
}
/** What the former builders kept of their runs. It is only read. */
function useOldRuns() {
  const byWorkflow = useAppStore(state => state.storage['tactical-scene-runs']), once = useAppStore(state => state.storage['automation-runs']);
  return useMemo(() => ({ 'tactical-scene-runs': byWorkflow, 'automation-runs': once }), [byWorkflow, once]);
}
/** Every saved workflow and automation, the old ones included, newest first. */
export function useFlows(): { flows: FlowListItem[]; state: 'loading' | 'ready' | 'error'; problem?: string; retry(): void } {
  const loaded = useSyncExternalStore(subscribe, () => saved, () => saved);
  const collections = useAppStore(useShallow(state => OLD_COLLECTIONS.map(name => state.storage[name]))), oldRuns = useOldRuns();
  useWatch('flows', true);
  const flows = useMemo(() => {
    const every = everyFlow(loaded.value, Object.fromEntries(OLD_COLLECTIONS.map((name, index) => [name, collections[index]]))), before = oldRunsByFlow(every, oldRuns);
    // Until it ran here, an old one shows its last run in the former builder.
    return every.map(flow => { const last = flow.lastRun ? undefined : before.get(flow.id)?.[0], run = last && flowRunFromOld(last, flow); return run ? { ...flow, lastRun: briefOf(run), lastResult: lastResultOf(run) } : flow; }).sort((a, b) => b.updatedAt - a.updatedAt);
  }, [loaded, collections, oldRuns]);
  return { flows, state: loaded.state, ...(loaded.problem ? { problem: loaded.problem } : {}), retry: () => void refreshFlows() };
}

/** One write of a workflow at a time, always of its newest state (22 Dec 2026). A change that comes while a write is on its
 * way waits for it, and takes the place of one that waits already: both get the same answer. Every write also has a
 * number, so the server leaves out one that was held up on its way and comes after a newer one. */
type Write = { flow: Flow; precondition?: {current: Flow | null}; sent: boolean; answer: Promise<FlowListItem> };
const writing = new Map<string, Write>(), thisWindow = globalThis.crypto.randomUUID();
let count = 0;
export async function saveFlow(flow: Flow, precondition?: {current: Flow | null}): Promise<FlowListItem> {
  const clean = cleanFlow(flow), last = writing.get(clean.id);
  if (last && !last.sent && last.precondition === precondition) { last.flow = clean; return last.answer; }
  const mine = { flow: clean, precondition, sent: false } as Write;
  mine.answer = (async () => {
    await last?.answer.catch(() => undefined);
    mine.sent = true; writes += 1; count += 1;
    try {
      const expected = mine.precondition?.current;
      const { flow: kept } = await flowRequest<{ flow: FlowListItem }>(`/api/tools/flows/${encodeURIComponent(clean.id)}`, { method: 'PUT', json: { ...mine.flow, ...(mine.precondition ? expected ? {expected} : {createOnly:true} : {}), change: { by: thisWindow, count } } });
      if (mine.precondition) mine.precondition.current = kept;
      keepListItem(kept);
      return kept;
    } finally { writes += 1; if (writing.get(clean.id) === mine) writing.delete(clean.id); }
  })();
  writing.set(clean.id, mine);
  return mine.answer;
}
/** Restore only into an unused identity. The server checks and writes in one operation. */
export async function restoreSavedFlow(flow: Flow): Promise<FlowListItem> {
  while (writing.has(flow.id)) await writing.get(flow.id)!.answer.catch(() => undefined);
  writes += 1; count += 1;
  try {
    const { flow: kept } = await flowRequest<{ flow: FlowListItem }>(`/api/tools/flows/${encodeURIComponent(flow.id)}`, { method: 'PUT', json: { ...cleanFlow(flow), createOnly: true, change: { by: thisWindow, count } } });
    keepListItem(kept); return kept;
  } finally { writes += 1; }
}
/** Switches an automation on or off. When `needsModelAnswer(flow)` is true, the switch asks first and gives the answer as
 * `alone`: true for "Do it by itself each time", false for "Ask me first". An old item is kept as a flow first, so its old
 * record stays as it was. */
export async function setFlowOn(flow: Flow, on: boolean, alone?: boolean): Promise<FlowListItem> {
  const acknowledged = { current: (flow as FlowListItem).old ? null : flow };
  return saveFlow({ ...flow, on, ...(alone === undefined ? {} : { allowModelAlone: alone }) }, acknowledged);
}
export async function duplicateFlow(flow: Flow): Promise<FlowListItem> {
  const now = Date.now();
  return saveFlow({ ...makeFlow({ ...flow, id: newFlowId(), name: `${flow.name} (copy)`, on: false, origin: { kind: 'made' } }, now), steps: flow.steps.map(step => cleanStep({ ...step, id: newFlowId('step') })), createdAt: now, updatedAt: now });
}
/** Moves a workflow to the Recycle Bin, with its switch off. Its reports, records and files stay where they are. */
export async function deleteFlow(flow: Flow): Promise<void> {
  const { moveToLocalTrash, listLocalTrash, takeFromLocalTrash, withLocalTrashLock } = await import('../../recycle-bin/runtime/localTrash');
  while (writing.has(flow.id)) await writing.get(flow.id)!.answer.catch(() => undefined);
  await withLocalTrashLock(async () => {
    // Read the server, never the possibly stale list cached by a window. Compare contents apart from save timestamps.
    const { flows } = await flowRequest<{flows: FlowListItem[]}>('/api/tools/flows');
    const current = flows.find(item => item.id === flow.id), old = oldRecordOf(flow, useAppStore.getState().storage);
    const same = (a: Flow, b: Flow) => JSON.stringify(cleanFlow(a, 0)) === JSON.stringify(cleanFlow(b, 0));
    if (current && !same(current, flow)) throw new Error('This workflow changed in another window. Refresh and try again.');
    if (!current && !old) throw new Error('This workflow is no longer available. Refresh and try again.');
    const exact = current || flow;
    const detail = `${exact.when.kind === 'hand' ? 'Workflow' : 'Automation'} with ${exact.steps.length} step${exact.steps.length === 1 ? '' : 's'}`;
    const before = new Set(listLocalTrash().map(item => item.id));
    if (!moveToLocalTrash([{ id: flow.id, kind: 'flow', title: exact.name, detail, payload: { flow: { ...exact, on: false }, ...(old ? { old } : {}) } }])) throw new Error('The Recycle Bin is full, so this was not deleted. Empty it and try again.');
    const added = listLocalTrash().find(item => !before.has(item.id));
    try {
      if (current) await flowRequest(`/api/tools/flows/${encodeURIComponent(flow.id)}`, { method: 'DELETE', json: { expected: current } });
    } catch (error) {
      // A definite refusal did not delete. A transport/server failure may have happened after deletion: keep recovery.
      const status = (error as {status?: number}).status;
      if (added && status && [400, 401, 403, 404, 409, 422].includes(status)) takeFromLocalTrash([added.id]);
      throw error;
    }
    if (old) for (const { collection, item } of [old, ...(old.copies || [])]) {
      const present = (useAppStore.getState().storage[collection] || []).find(value => value.id === item.id);
      if (!present || JSON.stringify(present) !== JSON.stringify(item)) throw new Error('The older workflow changed during deletion. Its recovery copy remains in the Recycle Bin.');
    }
    if (old) for (const { collection, item } of [old, ...(old.copies || [])]) useAppStore.getState().removeAppData(collection, item.id);
    writes += 1;
    saved = { ...saved, value: saved.value.filter(item => item.id !== flow.id) };
    emit();
  });
}
/** Takes the newest Recycle Bin entry of this workflow back. False when it is no longer there. */
export async function undoDelete(flowId: string): Promise<boolean> {
  const [{ listLocalTrash }, { restoreLocalTrash }] = await Promise.all([import('../../recycle-bin/runtime/localTrash'), import('../../recycle-bin/runtime/localTrashRestore')]);
  const entry = listLocalTrash().filter(item => item.kind === 'flow' && (item.payload as { flow?: Flow } | null)?.flow?.id === flowId).sort((a, b) => b.trashedAt - a.trashedAt)[0];
  if (!entry) return false;
  const { restored, reasons } = await restoreLocalTrash([entry.id]);
  if (!restored || reasons.length) throw new Error(reasons[0] || 'The workflow could not be restored.');
  return true;
}

/** Each run of the former builders with the workflow that made it, the newest first. */
function oldRunsOf(kept: FlowListItem[], storage: Record<string, any[] | undefined>) {
  const flows = everyFlow(kept, storage), found = oldRunsByFlow(flows, storage);
  return flows.flatMap(flow => (found.get(flow.id) || []).map(run => [flow, run] as const));
}

// --- Runs -----------------------------------------------------------------------------------------------------------------
/** The runner reports here; a screen reads here. */
export function keepRun(run: FlowRun) {
  runs.delete(run.id);
  runs.set(run.id, run);
  if (runs.size > RUNS_IN_MEMORY) for (const [id, old] of runs) { if (runs.size <= RUNS_IN_MEMORY) break; if (old.state !== 'working' && old.state !== 'waiting') runs.delete(id); }
  emit();
}
export const knownRun = (id: string) => runs.get(id) || null;
export async function readRun(id: string): Promise<FlowRun | null> {
  if (isOldRun(id)) {
    const { storage } = useAppStore.getState();
    for (const [flow, old] of oldRunsOf(saved.value, storage)) if (oldRunId(old) === id) { const run = flowRunFromOld(old, flow); keepRun(run); return run; }
    return null;
  }
  try { const { run } = await flowRequest<{ run: FlowRun }>(`/api/tools/flows/runs/${encodeURIComponent(id)}`); keepRun(run); return run; }
  catch (error) { if ((error as { status?: number }).status === 404) return null; throw error; }
}
/** One run: live while it works, in this window or another one. Null while it is read, or when it is no longer kept. */
export function useFlowRun(id: string | null | undefined): FlowRun | null {
  const run = useSyncExternalStore(subscribe, () => id ? runs.get(id) || null : null, () => null);
  useEffect(() => { if (id && !runs.has(id)) void readRun(id).catch(() => undefined); }, [id]);
  useWatch(`run:${id}`, Boolean(id));
  return run;
}
async function refreshHistory(flowId: string) {
  try { const { runs: list } = await flowRequest<{ runs: FlowRunBrief[] }>(`/api/tools/flows/runs?flow=${encodeURIComponent(flowId)}`); histories.set(flowId, { value: list, state: 'ready' }); }
  catch (error) { histories.set(flowId, { value: histories.get(flowId)?.value || [], state: 'error', problem: error instanceof Error ? error.message : undefined }); }
  emit();
}
const NO_RUNS: Loaded<FlowRunBrief[]> = { value: [], state: 'loading' };
/** The last runs of one workflow, newest first (at most 20 are kept), then those of the former builders. */
export function useFlowRuns(flowId: string | null | undefined): { runs: FlowRunBrief[]; state: 'loading' | 'ready' | 'error' } {
  const loaded = useSyncExternalStore(subscribe, () => (flowId && histories.get(flowId)) || NO_RUNS, () => NO_RUNS);
  const list = useSyncExternalStore(subscribe, () => saved, () => saved), oldRuns = useOldRuns();
  useWatch(`history:${flowId}`, Boolean(flowId));
  const before = useMemo(() => oldRunsOf(list.value, { ...useAppStore.getState().storage, ...oldRuns }).filter(([flow]) => flow.id === flowId).slice(0, FLOW_LIMITS.runsPerFlow).map(([flow, old]) => briefOf(flowRunFromOld(old, flow))), [flowId, list, oldRuns]);
  const all = useMemo(() => before.length ? [...loaded.value, ...before] : loaded.value, [loaded, before]);
  return { runs: all, state: loaded.state };
}
let working: FlowRun[] = [];
function workingNow() {
  const next = [...runs.values()].filter(run => run.state === 'working' && !run.try);
  if (next.length !== working.length || next.some((run, index) => run !== working[index])) working = next;
  return working;
}
/** The workflows that work now, as this window knows them. */
export const useRunningFlows = () => useSyncExternalStore(subscribe, workingNow, workingNow);

const runner = () => import('./flowRunner');
export type RunFlowOptions = {
  /** "Try it": free reads happen, nothing changes, no model is used. Nothing of it is kept. */
  try?: boolean;
  /** What the first step works on, when something else started it. */
  input?: FlowItem[];
};
/** Starts a run by hand and returns its ID at once; follow it with `useFlowRun`. The flow does not have to be saved. */
export async function runFlow(flow: Flow, options: RunFlowOptions = {}): Promise<string> { return (await runner()).startRun(flow, options); }
/** Stops at once. What the finished steps found and made stays. */
export async function stopRun(id: string): Promise<void> { return (await runner()).stopRun(id); }
/** "Ready for you": the person lets the waiting model step go on. */
export async function continueRun(id: string): Promise<void> { return (await runner()).continueRun(id); }
/**
 * Runs again from this step (the one that failed when none is named), with the results so far. `flow` is the workflow with
 * a step that the person changed in place. "Go on without this step" names the step after the failed one: that step then
 * works with the last results there are.
 */
export async function tryAgain(id: string, stepId?: string, flow?: Flow): Promise<void> { return (await runner()).tryAgain(id, stepId, flow); }

// --- The live result beside a step ------------------------------------------------------------------------------------------
/**
 * What this step gives now, from data that is on this computer: no provider, no model, nothing written. Call it after each
 * change of a word in the step; a newer call for the same step ends the older one with an `AbortError`. `choices` holds the
 * count for each choice of a control, for the choice list: `choices.hours['24']` is 6.
 */
let previews: Promise<typeof import('./flowPreview')> | null = null;
export async function previewStep(flow: Flow, stepId: string, signal?: AbortSignal): Promise<StepPreview> { return (await (previews ??= import('./flowPreview'))).previewStep(flow, stepId, signal); }

/** The person asks for it: what was read, a failure too, is not used again. */
export async function forgetPreviews(): Promise<void> { (await previews)?.forgetPreviews(); }

// --- At rest ----------------------------------------------------------------------------------------------------------------
const RUNS_AT_REST = 4;
let looking = 0;
export const flowsInSight = () => looking > 0;
const resting: (() => void)[] = [];
/** A part that loads later says here how to empty what it holds for a run that works or for "Try again" on an open screen. */
export const onRest = (forget: () => void) => { resting.push(forget); };
export function rest() { if (!looking && !workingNow().length) for (const forget of resting) forget(); }
/** A screen of the workflows is open. When the last one closes, the kept previews and the older finished runs go: the next visit reads them from this computer again. */
export function lookAtFlows(): () => void {
  looking += 1;
  return () => {
    looking -= 1;
    if (looking) return;
    for (const [id, run] of runs) { if (runs.size <= RUNS_AT_REST) break; if (run.state === 'done' || run.state === 'failed' || run.state === 'stopped') runs.delete(id); }
    histories.clear(); rest();
    void previews?.then(module => { if (!looking) module.forgetPreviews(); }).catch(() => undefined);
  };
}

// --- Drafts ---------------------------------------------------------------------------------------------------------------
/** A sentence becomes a draft by local rules: no model, no request. */
export async function draftFromSentence(text: string): Promise<FlowDraft> { return (await import('./flowDraft')).draftFromSentence(text); }
/** The same with a model, when the person asks for it. The answer is checked against the step catalogue. */
export async function draftWithModel(text: string, choice: FlowModelChoice, signal: AbortSignal): Promise<Flow> {
  const { draft } = await flowRequest<{ draft: unknown }>('/api/tools/flows/draft', { json: { goal: text.slice(0, 2_000), engine: choice.engine, model: choice.model, effort: choice.effort || '' }, signal });
  return (await import('./flowModelDraft')).flowFromModelDraft(draft);
}

// --- What a step needs ----------------------------------------------------------------------------------------------------
export type StepNeedState = { stepId: string; message: string; fix: FlowOpen };
/** What is missing before these steps can run (no model signed in, no connected app), each with the place to repair it. */
export async function missingNeeds(flow: Pick<Flow, 'steps' | 'model'>): Promise<StepNeedState[]> { return (await import('./flowNeeds')).missingNeeds(flow); }

// --- Opening --------------------------------------------------------------------------------------------------------------
const OWNER_WAIT_MS = 1_500;
/** Whether the things that a run made are still there, by the ID of each. `unknown`: the owner did not answer. */
export async function checkMade(made: readonly FlowMade[]): Promise<Record<string, FlowMadeState>> {
  const { appMadeReaders, stateOf } = await import('./flowMade'), readers = await appMadeReaders(), signal = AbortSignal.timeout(OWNER_WAIT_MS * 4);
  return Object.fromEntries(await Promise.all(made.map(async item => [item.id, await stateOf(item, readers, signal)] as const)));
}
/**
 * Opens a result where it lives. A report or a record that was deleted since then answers `gone` and nothing opens: never an
 * empty new report. `unread`: Memory did not give the report now. The person reads why in a short message; with `quiet` the
 * screen says it itself.
 */
export async function openFlowResult(open: FlowOpen, { quiet = false }: { quiet?: boolean } = {}): Promise<'opened' | 'gone' | 'unread'> {
  if (open.data?.reportId || open.data?.objectId) {
    const { appMadeReaders, referenceOf, stateOf } = await import('./flowMade'), reference = referenceOf(open), report = reference?.kind === 'report';
    // A report of this device answers at once; one that only Memory has takes a read. A busy Memory does not hold the press
    // for a record, because Unified Files shows what it has.
    const state = reference ? await stateOf(reference, await appMadeReaders(), AbortSignal.timeout(report ? OWNER_WAIT_MS * 8 : OWNER_WAIT_MS)) : 'here';
    if (state === 'gone' || (state === 'unknown' && report)) {
      const [title, message] = state === 'unknown' ? ['The report cannot be read now', 'Try again in a moment.'] : [report ? 'This report was deleted' : 'This record was deleted', 'Run the workflow again to make a new one.'];
      if (!quiet) (await import('../../../store/useNotificationStore')).useNotificationStore.getState().pushNotification({ featureId: 'workflows', level: 'info', personal: true, passing: true, title, message });
      return state === 'unknown' ? 'unread' : 'gone';
    }
  }
  // A workflow itself, for "Go on" and "See why" of a message.
  if (open.app === 'tools' && typeof open.data?.flowId === 'string') {
    await refreshFlows();
    const flow = saved.value.find(item => item.id === open.data!.flowId);
    if (!flow) {
      const unread = saved.state !== 'ready';
      if (!quiet) (await import('../../../store/useNotificationStore')).useNotificationStore.getState().pushNotification({ featureId: 'workflows', level: 'info', personal: true, title: unread ? 'The workflow cannot be read now' : 'This workflow was deleted', message: unread ? 'Try again in a moment.' : 'You find it in the Recycle Bin.' });
      return unread ? 'unread' : 'gone';
    }
    openFlowWith({ flow, ...(typeof open.data.runId === 'string' ? { runId: open.data.runId } : {}) });
    return 'opened';
  }
  useAppStore.getState().openWindow(open.app, open.title, open.data, { width: 1180, height: 780 });
  return 'opened';
}

/** "Use in a workflow": opens Tactical Tools with a draft made from what the other feature has in front of it. */
export function openFlowWith(start: FlowStart | { flow: Flow; runId?: string }) {
  const flow = 'flow' in start ? start.flow : flowFromStart(start), view = flow.when.kind === 'hand' ? 'workflow' : 'automation';
  const sequence = Date.now();
  askForFlow({ flow, view, sequence, ...('flow' in start && start.runId ? { runId: start.runId } : {}) });
  if (globalThis.location?.pathname === '/dashboard/tools') return; // The page itself takes the request.
  useAppStore.getState().openWindow('tools', 'Tactical Tools', { toolsView: view === 'workflow' ? 'pipeline' : 'automation', flowRequest: sequence }, { width: 1180, height: 780 });
}

// --- Changes from the server ----------------------------------------------------------------------------------------------
/** What the server says on the open event line. `AlertWatcher` passes it on as `gods-eye:flows`. */
export type FlowSignal = { type: 'ready'; waiting: number; on: number } | { type: 'due'; waiting: number } | { type: 'flows' } | { type: 'run'; runId: string; flowId: string; state: FlowRun['state'] };
export const FLOW_EVENT = 'gods-eye:flows';
const watched = new Map<string, number>();
let listening = false;
function onSignal(event: Event) {
  const signal = (event as CustomEvent<FlowSignal>).detail;
  if (!signal) return;
  if (watched.has('flows') && signal.type !== 'due') void refreshFlows();
  if (signal.type !== 'run') return;
  if (watched.has(`history:${signal.flowId}`)) void refreshHistory(signal.flowId);
  if (watched.has(`run:${signal.runId}`)) void runner().then(module => module.isRunningHere(signal.runId) ? undefined : readRun(signal.runId)).catch(() => undefined);
}
/** Reads a list when a screen starts to show it, and again when the server says that it changed. */
function useWatch(key: string, active: boolean) {
  useEffect(() => {
    if (!active) return;
    if (!listening) { listening = true; window.addEventListener(FLOW_EVENT, onSignal); }
    watched.set(key, (watched.get(key) || 0) + 1);
    if (key === 'flows') void refreshFlows();
    else if (key.startsWith('history:')) void refreshHistory(key.slice(8));
    return () => {
      const left = (watched.get(key) || 1) - 1;
      if (left) watched.set(key, left); else watched.delete(key);
      if (!watched.size && listening) { listening = false; window.removeEventListener(FLOW_EVENT, onSignal); }
    };
  }, [key, active]);
}
export { isStepKind, makeFlow, makeStep };
