import { startRunningWork } from '../../../platform/sessions/runningWork';
import { startVisibilityOwnedInterval } from '../../../utils/visibilityScheduler';
import type { FlowRunEnd, FlowWork } from '../server/flowStore';
import { FLOW_EVENT, flowRequest, flowsInSight, keepRun, rest, type FlowSignal, type RunFlowOptions } from './flowClient';
import { clip, FLOW_LIMITS, describeWhen, flowBlanks, stepKind, stepSentence, stepsWithoutInput, usesModel, type Flow, type FlowItem, type FlowMade, type FlowOpen, type FlowProblem, type FlowRun, type FlowStepRun, type StepKindId } from './flowModel';
import { problemOf, runStep, STARTING, StepProblem, type FlowMessage, type FlowServices, type StepResult } from './flowSteps';
import { cutText, firstLine, onlyNew, seenKey } from './flowText';

/**
 * The one runner of workflows and automations (21 Dec 2026). Every screen, the sidebar and the app-wide host use it.
 *
 * It belongs to this app window, not to a screen: opening another feature does not touch a run. The server keeps each
 * step when it ends, so a run goes on after a reload, in another window, or from the step that failed. While a run works it
 * renews its lease once a minute; at rest it holds no timer.
 *
 * "Try it" lives in this window's memory only: no request writes anything and no model is used.
 */
export interface FlowServer {
  begin(flow: Flow, input: FlowItem[]): Promise<{ work: FlowWork; already: boolean }>;
  claim(): Promise<FlowWork | null>;
  renew(id: string): Promise<unknown>;
  step(id: string, step: FlowStepRun, items: FlowItem[]): Promise<unknown>;
  end(id: string, end: FlowRunEnd): Promise<FlowRun>;
  resume(id: string, how: { from?: string; allow?: boolean; flow?: Flow }): Promise<FlowWork>;
  stop(id: string): Promise<FlowRun>;
}
export type RunnerParts = {
  server: FlowServer;
  services: FlowServices;
  /** Where a screen reads the run. */
  keep(run: FlowRun): void;
  now?: () => number;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** While a kept run works here: calls back each minute, until the returned function is called. */
  beat?: (work: () => void) => () => void;
  /** Shows the run among the app's running work until the returned function is called. */
  show?: (run: FlowRun, stop: () => void) => () => void;
  /** A run that started by itself ended, and the person should know: see `wordsFor`. */
  tell?: (run: FlowRun, words: RunWords) => void;
};
export type RunWords = Omit<FlowMessage, 'title' | 'runId'> & { about: string; open: FlowOpen };
/**
 * What a person hears of a run that started by itself while they did something else (22 Dec 2026): that it waits for them,
 * why it stopped, or that the report of the day is there. A workflow with its own "Tell me" says the last one itself, and a
 * run for each new story or each hour does not disturb. Nothing found says nothing. One message for one run, never one for
 * each step: only after the person let it go on can the same run speak again.
 */
export function wordsFor(run: FlowRun, flow: Pick<Flow, 'steps' | 'when'>): RunWords | null {
  if (run.try || run.why === 'hand') return null;
  if (run.steps.some(step => step.kind === 'tell-me' && step.state === 'done' && step.count)) return null;
  const see = (label: string): FlowOpen => ({ app: 'tools', title: 'Tactical Tools', label, data: { flowId: run.flowId, runId: run.id } }), hidden = run.steps.some(step => step.preview.some(item => item.private));
  if (run.state === 'needs-you') return { text: 'Ready for you. The next step uses an AI model.', level: 'success', open: see('Go on'), private: false, about: `asks:${run.steps.find(step => step.state === 'needs-you')?.stepId || ''}` };
  if (run.state === 'failed') return { text: `It stopped. ${run.problem?.message || run.result?.sentence || ''}`.trim(), level: 'warning', open: see('See why'), private: false, about: `stopped:${run.steps.find(step => step.state === 'failed')?.stepId || ''}` };
  const written = lastWhere(run.steps, step => step.state === 'done' && step.count && (step.kind === 'report' || step.kind === 'research'));
  if (run.state !== 'done' || !written || flow.when.kind !== 'daily' || flow.steps.some(step => step.kind === 'tell-me')) return null;
  return { text: written.line || written.sentence, level: 'success', open: written.open || run.result?.open || see('Open'), private: hidden, about: 'done' };
}
const FREE_LIMIT_MS = 4 * 60_000, MODEL_LIMIT_MS = 20 * 60_000, SECOND_TRY_MS = 20_000, TRIES_KEPT = 6;
/** The result that the end of a run opens first. */
const OPENS: readonly StepKindId[] = ['report', 'save-file', 'timeline', 'save-memory', 'show-map'];
const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const timer = setTimeout(done, ms);
  function done() { signal.removeEventListener('abort', stopped); resolve(); }
  function stopped() { clearTimeout(timer); reject(signal.reason); }
  if (signal.aborted) stopped(); else signal.addEventListener('abort', stopped, { once: true });
});
/** A service that does not listen to the signal must not hold a stopped run. */
const orStop = <T>(work: Promise<T>, signal: AbortSignal) => new Promise<T>((resolve, reject) => {
  const stopped = () => reject(signal.reason);
  if (signal.aborted) { work.catch(() => undefined); stopped(); return; }
  signal.addEventListener('abort', stopped, { once: true });
  work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stopped));
});
/** What a screen shows of a result: its text only where the text is the result. */
const shown = (item: FlowItem): FlowItem => {
  const { text, ...rest } = item, whole = item.kind === 'text' || item.kind === 'report' || item.kind === 'file' || item.kind === 'alert';
  return { ...rest, ...(text ? { text: cutText(text, whole ? FLOW_LIMITS.previewText : 320) } : {}) };
};
const lastWhere = <T>(list: readonly T[], test: (item: T) => boolean): T | undefined => [...list].reverse().find(test);
const blank = (flow: Flow): FlowStepRun[] => flow.steps.map(step => ({ stepId: step.id, kind: step.kind, title: stepSentence(step), state: 'waiting', count: null, sentence: '', preview: [], startedAt: null, endedAt: null }));
const settled = (step: FlowStepRun) => step.state === 'done' || step.state === 'stopped';

export function createFlowRunner(parts: RunnerParts) {
  const { server, services, keep, now = Date.now, wait = pause } = parts;
  const live = new Map<string, { stop: AbortController; run: FlowRun }>(), tries = new Map<string, { flow: Flow; input: FlowItem[] }>(), failing = new Set<string>();
  let stopBeat: (() => void) | null = null;
  const beat = () => {
    const real = [...live.values()].some(item => !item.run.try);
    if (real && !stopBeat && parts.beat) stopBeat = parts.beat(() => {
      for (const { run, stop } of live.values()) if (!run.try) server.renew(run.id).catch(error => { if ((error as { status?: number }).status === 409 || (error as { status?: number }).status === 404) stop.abort(LOST); });
    });
    else if (!real && stopBeat) { stopBeat(); stopBeat = null; }
  };

  /** Does the steps that are left, one after the other. Never throws: the run itself says how it ended. */
  async function execute(work: FlowWork, trying: boolean, local = trying): Promise<FlowRun> {
    const { flow } = work, stop = new AbortController(), { signal } = stop, entry = { stop, run: work.run };
    let run = work.run, items = { ...work.items }, input = work.input, finish = () => {};
    const publish = (change: Partial<FlowRun>) => { run = { ...run, ...change }; entry.run = run; keep(run); };
    const put = (index: number, change: Partial<FlowStepRun>) => publish({ steps: run.steps.map((step, at) => at === index ? { ...step, ...change } : step) });
    const close = async (end: FlowRunEnd, change: Partial<FlowRun> = {}) => {
      publish({ state: end.state, endedAt: end.state === 'needs-you' ? null : now(), result: end.result || (end.sentence ? { sentence: end.sentence } : null), problem: end.problem || undefined, ...change });
      if (!local) await keeping(() => server.end(run.id, end), signal);
    };
    live.set(run.id, entry); beat();
    let ended = false;
    publish({ state: 'working', startedAt: run.startedAt ?? now(), endedAt: null, problem: undefined, result: null });
    if (!trying) finish = parts.show?.(run, () => void stopRun(run.id)) || finish;
    let index = run.steps.findIndex(step => !settled(step));
    if (index < 0) index = run.steps.length;
    try {
      // An automation that a story or an alert starts has nothing to work on by hand: the newest one stands in for it.
      const first = flow.steps[0];
      if (index === 0 && !input.length && (flow.when.kind === 'story' || flow.when.kind === 'alert') && first && stepKind(first.kind).takes.length && run.why === 'hand') {
        put(0, { state: 'working', startedAt: now(), sentence: flow.when.kind === 'story' ? 'Looking for the newest story that would start this.' : 'Looking for the newest alert.' });
        const found = await orStop(services.newestCause(flow.when, signal), signal);
        input = found.items;
        if (found.cause) publish({ cause: found.cause });
        if (!input.length) {
          put(0, { state: 'waiting', sentence: '', startedAt: null });
          const sentence = flow.when.kind === 'story' ? `No story from the last 30 days would start this. It starts by itself ${describeWhen(flow.when).replace(/^W/, 'w')}.` : 'There is no alert yet. It starts by itself when one comes.';
          await close({ state: 'done', sentence, result: { sentence } });
          return run;
        }
      }
      const before = lastWhere(run.steps.slice(0, index), item => item.state === 'done');
      let given = before ? items[before.stepId] || [] : input, follows = Boolean(before);
      for (; index < flow.steps.length; index += 1) {
        const step = flow.steps[index], model = usesModel(step), nothing = follows && !given.length && stepKind(step.kind).takes.length > 0;
        if (model && !trying && !nothing && run.why !== 'hand' && !flow.allowModelAlone && !work.allowed) {
          const sentence = 'Ready for you: the next step uses an AI model.';
          put(index, { state: 'needs-you', sentence });
          await close({ state: 'needs-you', sentence, atStep: step.id });
          ended = true;
          return run;
        }
        const startedAt = now(), limit = AbortSignal.any([signal, AbortSignal.timeout(model ? MODEL_LIMIT_MS : FREE_LIMIT_MS)]);
        put(index, { state: 'working', startedAt, endedAt: null, sentence: STARTING[step.kind], title: stepSentence(step), problem: undefined });
        // A model step must never start twice by itself, so the server knows of it before it starts.
        if (model && !local && !nothing) await keeping(() => server.step(run.id, run.steps[index], []), signal);
        const attempt = () => orStop(runStep({
          flow, step, input: given, follows, services, signal: limit, run: { id: run.id, try: trying, why: run.why, cause: run.cause, startedAt: run.startedAt ?? startedAt },
          parts: run.steps.slice(0, index).flatMap(item => item.part ? [{ text: item.part, ...(item.open ? { open: item.open } : {}) }] : []),
          earlier: flow.steps.slice(0, index).map(item => item.id).reverse(),
          progress: sentence => { if (!limit.aborted) put(index, { sentence }); },
        }), limit);
        let result: StepResult;
        try { result = await attempt(); }
        catch (error) {
          // A computer that just woke has no network for some seconds: an automation reads its source once more.
          if (signal.aborted || run.why === 'hand' || stepKind(step.kind).group !== 'get') throw error;
          put(index, { sentence: 'The source did not answer. Trying once more.' });
          await wait(SECOND_TRY_MS, signal);
          result = await attempt();
        }
        const gave = result.preview ?? result.items, preview = gave.slice(0, FLOW_LIMITS.preview).map(shown), line = result.count ? result.line ?? firstLine(gave) : undefined;
        const done: FlowStepRun = { stepId: step.id, kind: step.kind, title: stepSentence(step), state: result.plan ? 'waiting' : 'done', count: result.plan && !result.count ? null : result.count, sentence: result.sentence, preview, startedAt, endedAt: now(), ...(result.open ? { open: result.open } : {}), ...(result.note ? { note: result.note } : {}), ...(result.part ? { part: result.part } : {}),
          ...(result.saved?.length ? { made: result.saved.slice(0, FLOW_LIMITS.preview) } : {}), ...(line ? { line } : {}) };
        items = { ...items, [step.id]: result.items };
        // A planned step of a try shows "waiting"; the next one still gets the results.
        given = result.items; follows = true;
        publish({ steps: run.steps.map((other, at) => at === index ? done : other) });
        if (!local) await keeping(() => server.step(run.id, done, result.items), signal);
      }
      const result = resultOf(run, trying);
      const seen = flow.steps.flatMap(step => onlyNew(step) ? (items[step.id] || []).map(seenKey) : []);
      await close({ state: 'done', sentence: result.sentence, result, seen: [...new Set(seen)] });
      ended = true;
    } catch (error) {
      if (signal.aborted) {
        // Another window took this run over; that window tells how it goes on.
        if (signal.reason === LOST) return run;
        publish({ state: 'stopped', endedAt: now(), result: { sentence: 'Stopped. The results so far are kept.' }, steps: run.steps.map(step => step.state === 'working' ? { ...step, state: 'stopped', sentence: 'Stopped.', endedAt: now() } : step) });
        return run;
      }
      if ((error as { server?: boolean }).server) return run;
      const problem: FlowProblem = problemOf(error), failed = Math.min(index, flow.steps.length - 1), at = run.steps[failed];
      put(failed, { state: 'failed', sentence: problem.message, problem, endedAt: now() });
      const made = run.steps.slice(0, failed).flatMap(step => step.part ? [step.part] : []), sentence = `Step ${failed + 1} did not work: ${problem.message}`;
      await close({ state: 'failed', sentence, problem, atStep: at?.stepId ?? null, result: { sentence, ...(made.length ? { parts: partsOf(run) } : {}) } }).then(() => { ended = true; }, () => undefined);
    } finally {
      live.delete(run.id); beat(); finish();
      // A source that is away for a day is told once, not each hour.
      const words = ended ? wordsFor(run, flow) : null, again = run.state === 'failed' && failing.has(run.flowId);
      if (run.state === 'failed') failing.add(run.flowId); else if (run.state === 'done') failing.delete(run.flowId);
      if (words && !again) parts.tell?.(run, words);
    }
    return run;
  }
  /** A write to the app's own server: once more after a moment, for a server that restarts. */
  async function keeping<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> {
    try { return await work(); }
    catch (error) {
      const status = (error as { status?: number }).status;
      if (status && status < 500) throw status === 409 || status === 404 ? Object.assign(error as Error, { server: true, status: 409 }) : error;
      await wait(2_000, signal);
      return work();
    }
  }

  function startTry(id: string, flow: Flow, input: FlowItem[], local: boolean, trying: boolean) {
    tries.delete(id); tries.set(id, { flow, input });
    if (tries.size > TRIES_KEPT) tries.delete(tries.keys().next().value!);
    const at = now();
    void execute({ flow, input, items: {}, allowed: null, run: { id, flowId: flow.id, name: flow.name, try: trying, why: 'hand', state: 'working', createdAt: at, startedAt: at, endedAt: null, steps: blank(flow), result: null } }, trying, local);
  }
  async function startRun(flow: Flow, options: RunFlowOptions = {}): Promise<string> {
    if (!flow.steps.length) throw new Error('Add a step first.');
    const question = flowBlanks(flow)[0]?.ask;
    if (question) throw new Error(question);
    if (!options.input?.length && stepsWithoutInput(flow).length) throw new Error('The first step has nothing to work with. Put a step that gets something before it.');
    if (options.try) {
      // One try at a time for one workflow: a new one takes the place of the last.
      for (const [id, item] of live) if (item.run.try && item.run.flowId === flow.id) await stopRun(id);
      const id = `try-${crypto.randomUUID()}`;
      startTry(id, structuredClone(flow), options.input || [], true, true);
      return id;
    }
    const { work, already } = await server.begin(flow, options.input || []);
    if (already) { if (!live.has(work.run.id)) keep(work.run); return work.run.id; }
    void execute(work, false);
    return work.run.id;
  }
  async function stopRun(id: string): Promise<void> {
    const here = live.get(id);
    here?.stop.abort(STOPPED);
    if (here?.run.try) return;
    const run = await server.stop(id);
    if (!here) keep(run);
  }
  async function resume(id: string, how: { from?: string; allow?: boolean; flow?: Flow }) {
    if (live.has(id)) throw new Error('This run works already.');
    void execute(await server.resume(id, how), false);
  }
  const continueRun = (id: string) => resume(id, { allow: true });
  /** The person pressed it, so a model step may go on. */
  async function tryAgain(id: string, stepId?: string, flow?: Flow): Promise<void> {
    const tried = tries.get(id);
    if (tried) { if (live.has(id)) await stopRun(id); startTry(id, structuredClone(flow || tried.flow), tried.input, true, true); return; }
    await resume(id, { ...(stepId ? { from: stepId } : {}), allow: true, ...(flow ? { flow } : {}) });
  }
  /** Does every run that waits, one after the other. Two calls at once are one. */
  let taking: Promise<number> | null = null;
  function takeWaiting(): Promise<number> {
    return taking ??= (async () => {
      let count = 0;
      for (let work = await server.claim(); work; work = await server.claim()) {
        // A run that works in this window already is never done a second time beside itself.
        if (live.has(work.run.id)) continue;
        count += 1; await execute(work, false);
      }
      return count;
    })().finally(() => { taking = null; });
  }
  return {
    startRun, stopRun, continueRun, tryAgain, takeWaiting, isRunningHere: (id: string) => live.has(id),
    /** Another window stopped a run that works here, or it was deleted. */
    stoppedElsewhere(id: string) { live.get(id)?.stop.abort(STOPPED); },
  };
}
const LOST = new StepProblem('This run goes on in another window.'), STOPPED = new StepProblem('Stopped.');
const partsOf = (run: FlowRun): { text: string; open?: FlowOpen }[] => run.steps.flatMap(step => step.part ? [{ text: step.part, ...(step.open ? { open: step.open } : {}) }] : []);
/** The step whose result a person wants to see first: the report, else the file, the timeline, the record, the map, the last answer. */
const mainOf = (run: FlowRun, has: (step: FlowStepRun) => boolean) => OPENS.map(kind => lastWhere(run.steps, step => step.kind === kind && has(step))).find(Boolean) || lastWhere(run.steps, step => step.kind !== 'tell-me' && has(step)) || lastWhere(run.steps, has);
function madeBy(run: FlowRun): FlowMade[] {
  const main = mainOf(run, step => Boolean(step.made?.length)), all = [main, ...run.steps].flatMap(step => step?.made || []);
  return [...new Map(all.map(made => [`${made.kind}:${made.id}`, made])).values()].slice(0, FLOW_LIMITS.preview);
}
function resultOf(run: FlowRun, trying: boolean): NonNullable<FlowRun['result']> {
  const parts = partsOf(run), last = lastWhere(run.steps, step => Boolean(step.sentence)), open = mainOf(run, step => Boolean(step.open))?.open, line = mainOf(run, step => Boolean(step.line))?.line, made = madeBy(run);
  const said = parts.map(part => part.text).join(' ') || last?.sentence || 'Done.', planned = trying ? run.steps.filter(step => step.state === 'waiting' && step.sentence).length : 0;
  return { sentence: clip(planned ? `${said} Nothing was changed; ${planned === 1 ? 'one step waits' : `${planned} steps wait`} for Run.` : said, 900), ...(open ? { open } : {}), ...(parts.length ? { parts } : {}), ...(made.length ? { made } : {}), ...(line ? { line } : {}) };
}

// --- This app window ------------------------------------------------------------------------------------------------------
/** The name of this window: its leases carry it. */
export const FLOW_OWNER = `window-${globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2)}`;
const at = (id: string, action: string) => `/api/tools/flows/runs/${encodeURIComponent(id)}/${action}`;
const appServer: FlowServer = {
  begin: (flow, input) => flowRequest('/api/tools/flows/runs', { json: { flow, input, owner: FLOW_OWNER } }),
  claim: async () => (await flowRequest<{ work: FlowWork | null }>('/api/tools/flows/runs/claim', { json: { owner: FLOW_OWNER } })).work,
  renew: id => flowRequest(at(id, 'renew'), { json: { owner: FLOW_OWNER } }),
  step: (id, step, items) => flowRequest(at(id, 'step'), { json: { owner: FLOW_OWNER, step, items } }),
  end: async (id, end) => (await flowRequest<{ run: FlowRun }>(at(id, 'end'), { json: { owner: FLOW_OWNER, end } })).run,
  resume: async (id, how) => (await flowRequest<{ work: FlowWork }>(at(id, 'resume'), { json: { owner: FLOW_OWNER, ...how } })).work,
  stop: async id => (await flowRequest<{ run: FlowRun }>(at(id, 'stop'), { json: {} })).run,
};
/** While this window works: the lease goes on, a stop from another window is heard, and a reload or a closed window gives
 * the runs back at once, so they go on in the next window. */
function whileWorking(renew: () => void) {
  // The run goes on while the window is hidden, so its lease does too. It ends with the last run that works here.
  const lease = startVisibilityOwnedInterval(renew, 60_000, { whileHidden: true });
  const hear = (event: Event) => { const signal = (event as CustomEvent<FlowSignal>).detail; if (signal?.type === 'run' && signal.state === 'stopped') app?.stoppedElsewhere(signal.runId); };
  const leave = () => { void fetch('/api/tools/flows/runs/release', { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ owner: FLOW_OWNER }) }).catch(() => undefined); };
  window.addEventListener(FLOW_EVENT, hear); window.addEventListener('pagehide', leave);
  return () => { lease.stop(); window.removeEventListener(FLOW_EVENT, hear); window.removeEventListener('pagehide', leave); };
}
let app: ReturnType<typeof createFlowRunner> | null = null;
async function runner() {
  if (app) return app;
  const { appFlowServices } = await import('./flowServices');
  return app ??= createFlowRunner({
    server: appServer, services: appFlowServices, keep: keepRun,
    beat: work => { const stop = whileWorking(work); return () => { stop(); rest(); }; },
    // The screen of the workflows shows it already when it is open.
    tell: (run, words) => { if (!flowsInSight() || document.hidden) void appFlowServices.tell({ title: run.name, ...words, runId: run.id }).catch(() => undefined); },
    show: (run, stop) => startRunningWork({ feature: 'tools', label: clip(run.name, 80) || 'Workflow', life: 'app', host: { kind: 'app', feature: 'tools' }, stop }),
  });
}
export const startRun = async (flow: Flow, options: RunFlowOptions) => (await runner()).startRun(flow, options);
export const stopRun = async (id: string) => (await runner()).stopRun(id);
export const continueRun = async (id: string) => (await runner()).continueRun(id);
export const tryAgain = async (id: string, stepId?: string, flow?: Flow) => (await runner()).tryAgain(id, stepId, flow);
export const takeWaiting = async () => (await runner()).takeWaiting();
export const isRunningHere = (id: string) => app?.isRunningHere(id) ?? false;
