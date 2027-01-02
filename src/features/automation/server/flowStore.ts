import type Database from 'better-sqlite3';
import { FLOW_LIMITS, cleanFlow, nextTimeAfter, stepSentence, usesModel, type Flow, type FlowItem, type FlowLastResult, type FlowListItem, type FlowProblem, type FlowRun, type FlowRunBrief, type FlowRunState, type FlowRunWhy, type FlowStepRun } from '../runtime/flowModel';

/**
 * Workflows, automations and their runs (21 Dec 2026).
 *
 * Owner: Tactical Tools, in the workspace database through its one shared connection, so the backup and a restore hold
 * them. This is a list of instructions and run receipts, not research: what a run finds and makes is kept by Unified
 * Memory, Report Studio, Unified Files, Timeline and Alerts, each with its own record.
 *
 * - `flows`: one small row each (at most 200).
 * - `flow_runs`: one small row for each run; the newest 20 of a flow and 400 in all are kept, older ones go when a run ends.
 * - `flow_run_steps`: one row for each step, written once when the step ends.
 * - `flow_run_items`: what a finished step passes on, so a stopped or failed run can go on from there. Removed when the
 *   run is done, and with the run.
 * - `flow_seen`: the last 500 results of a flow, so an automation reports a story only once.
 *
 * Two windows, one run: SQLite and this process take a run once (`claim`), and `(flow_id, due_at)` is unique, so a due
 * time never makes a second run. A window that works renews its lease; a lease that ends, and every lease at start-up,
 * gives the run back. A step that used a model is never started again by itself: the run then waits for the person.
 */
export const FLOW_LEASE_MS = 3 * 60_000;
/** After a start: longer than the minute after which a window that works renews its lease. */
export const FLOW_START_LEASE_MS = 75_000;
const STORY_REST_MS = 5 * 60_000, LATE_MS = 2 * 60_000, SEEN = 500, ATTEMPTS = 3;
export const FLOW_ITEMS_BYTES = 600_000;

export class FlowError extends Error { constructor(message: string, readonly status = 400) { super(message); } }
type RunRow = {
  id: string; flow_id: string; name: string; flow: string; why: FlowRunWhy; cause: string | null; input: string | null; state: FlowRunState;
  created_at: number; started_at: number | null; ended_at: number | null; due_at: number | null; ready_at: number | null;
  owner: string | null; lease_until: number | null; attempts: number; at_step: string | null; allowed: string | null; sentence: string; problem: string | null; result: string | null;
};
type FlowRow = { id: string; body: string; is_on: number; next_at: number | null; anchor: number };
/** What a window needs to do a run: the flow as it was at the start, the trigger's input, and the results so far. */
export type FlowWork = { run: FlowRun; flow: Flow; input: FlowItem[]; items: Record<string, FlowItem[]>; /** The model step that the person let go on. */ allowed: string | null };
/** Which window made a change, and its number there. */
export type FlowChange = { by: string; count: number };
export type FlowServerSignal = { type: 'due'; waiting: number } | { type: 'flows' } | { type: 'run'; runId: string; flowId: string; state: FlowRunState };
export type FlowRunEnd = { state: 'done' | 'failed' | 'stopped' | 'needs-you'; sentence: string; result?: FlowRun['result']; problem?: FlowProblem | null; atStep?: string | null; seen?: string[] };

const parse = <T>(text: string | null, fallback: T): T => { if (!text) return fallback; try { return JSON.parse(text) as T; } catch { return fallback; } };

export function createFlowStore(db: Database.Database, now: () => number = Date.now) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS flows(id TEXT PRIMARY KEY, body TEXT NOT NULL, is_on INTEGER NOT NULL DEFAULT 0, next_at INTEGER, anchor INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_flows_next ON flows(next_at);
    CREATE TABLE IF NOT EXISTS flow_runs(id TEXT PRIMARY KEY, flow_id TEXT NOT NULL, name TEXT NOT NULL, flow TEXT NOT NULL, why TEXT NOT NULL, cause TEXT, input TEXT, state TEXT NOT NULL,
      created_at INTEGER NOT NULL, started_at INTEGER, ended_at INTEGER, due_at INTEGER, ready_at INTEGER, owner TEXT, lease_until INTEGER, attempts INTEGER NOT NULL DEFAULT 0,
      at_step TEXT, allowed TEXT, sentence TEXT NOT NULL DEFAULT '', problem TEXT, result TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_flow_runs_due ON flow_runs(flow_id, due_at) WHERE due_at IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_flow_runs_flow ON flow_runs(flow_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_flow_runs_created ON flow_runs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_flow_runs_state ON flow_runs(state, ready_at);
    CREATE TABLE IF NOT EXISTS flow_run_steps(run_id TEXT NOT NULL, step_id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(run_id, step_id)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS flow_run_items(run_id TEXT NOT NULL, step_id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(run_id, step_id));
    CREATE TABLE IF NOT EXISTS flow_seen(flow_id TEXT NOT NULL, item TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(flow_id, item)) WITHOUT ROWID;`);
  const sql = {
    flows: db.prepare('SELECT * FROM flows ORDER BY updated_at DESC'),
    flow: db.prepare('SELECT * FROM flows WHERE id=?'),
    count: db.prepare('SELECT COUNT(*) AS n FROM flows'),
    putFlow: db.prepare('INSERT INTO flows(id,body,is_on,next_at,anchor,updated_at) VALUES(@id,@body,@is_on,@next_at,@anchor,@updated_at) ON CONFLICT(id) DO UPDATE SET body=excluded.body,is_on=excluded.is_on,next_at=excluded.next_at,anchor=excluded.anchor,updated_at=excluded.updated_at'),
    nextAt: db.prepare('UPDATE flows SET next_at=? WHERE id=?'),
    due: db.prepare('SELECT * FROM flows WHERE next_at<=? ORDER BY next_at'),
    earliest: db.prepare('SELECT next_at AS at FROM flows WHERE next_at>0 ORDER BY next_at LIMIT 1'),
    deleteFlow: db.prepare('DELETE FROM flows WHERE id=?'),
    run: db.prepare('SELECT * FROM flow_runs WHERE id=?'),
    runsOf: db.prepare('SELECT * FROM flow_runs WHERE flow_id=? ORDER BY created_at DESC LIMIT ?'),
    lastGood: db.prepare("SELECT id, ended_at, result FROM flow_runs WHERE flow_id=? AND state='done' AND json_extract(result,'$.line') IS NOT NULL ORDER BY created_at DESC LIMIT 1"),
    recent: db.prepare('SELECT * FROM flow_runs ORDER BY created_at DESC LIMIT ?'),
    addRun: db.prepare(`INSERT OR IGNORE INTO flow_runs(id,flow_id,name,flow,why,cause,input,state,created_at,started_at,due_at,ready_at,owner,lease_until)
      VALUES(@id,@flow_id,@name,@flow,@why,@cause,@input,@state,@created_at,@started_at,@due_at,@ready_at,@owner,@lease_until)`),
    input: db.prepare('UPDATE flow_runs SET input=?, cause=? WHERE id=?'),
    take: db.prepare("UPDATE flow_runs SET state='working', owner=?, lease_until=?, started_at=COALESCE(started_at,?), ended_at=NULL, problem=NULL, result=NULL, sentence='', at_step=NULL, allowed=? WHERE id=?"),
    runFlow: db.prepare('UPDATE flow_runs SET flow=? WHERE id=?'),
    renew: db.prepare("UPDATE flow_runs SET lease_until=? WHERE id=? AND owner=? AND state='working'"),
    at: db.prepare('UPDATE flow_runs SET at_step=?, lease_until=? WHERE id=?'),
    state: db.prepare("UPDATE flow_runs SET state=@state, sentence=@sentence, problem=@problem, result=@result, ended_at=@ended_at, ready_at=@ready_at, attempts=@attempts, owner=NULL, lease_until=NULL, at_step=@at_step, allowed=NULL WHERE id=@id"),
    inState: db.prepare('SELECT * FROM flow_runs WHERE state=? ORDER BY ready_at'),
    ready: db.prepare("SELECT * FROM flow_runs WHERE state='waiting' AND ready_at<=? ORDER BY ready_at LIMIT 1"),
    readyCount: db.prepare("SELECT COUNT(*) AS n FROM flow_runs WHERE state='waiting' AND ready_at<=?"),
    steps: db.prepare('SELECT step_id, body FROM flow_run_steps WHERE run_id=?'),
    putStep: db.prepare('INSERT INTO flow_run_steps(run_id,step_id,body) VALUES(?,?,?) ON CONFLICT(run_id,step_id) DO UPDATE SET body=excluded.body'),
    deleteStep: db.prepare('DELETE FROM flow_run_steps WHERE run_id=? AND step_id=?'),
    items: db.prepare('SELECT step_id, body FROM flow_run_items WHERE run_id=?'),
    putItems: db.prepare('INSERT INTO flow_run_items(run_id,step_id,body) VALUES(?,?,?) ON CONFLICT(run_id,step_id) DO UPDATE SET body=excluded.body'),
    deleteItems: db.prepare('DELETE FROM flow_run_items WHERE run_id=? AND step_id=?'),
    dropItems: db.prepare('DELETE FROM flow_run_items WHERE run_id=?'),
    dropSteps: db.prepare('DELETE FROM flow_run_steps WHERE run_id=?'),
    dropRun: db.prepare('DELETE FROM flow_runs WHERE id=?'),
    extraOf: db.prepare('SELECT id, state FROM flow_runs WHERE flow_id=? ORDER BY created_at DESC LIMIT 200 OFFSET ?'),
    extra: db.prepare('SELECT id, state FROM flow_runs ORDER BY created_at DESC LIMIT 200 OFFSET ?'),
    seen: db.prepare('SELECT 1 FROM flow_seen WHERE flow_id=? AND item=?'),
    see: db.prepare('INSERT INTO flow_seen(flow_id,item,at) VALUES(?,?,?) ON CONFLICT(flow_id,item) DO UPDATE SET at=excluded.at'),
    forget: db.prepare('DELETE FROM flow_seen WHERE flow_id=? AND item IN (SELECT item FROM flow_seen WHERE flow_id=? ORDER BY at DESC LIMIT -1 OFFSET ?)'),
    forgetAll: db.prepare('DELETE FROM flow_seen WHERE flow_id=?'),
  };
  const listeners = new Set<(signal: FlowServerSignal) => void>();
  /** The newest change of the last 100 changed workflows, while the app is open. */
  const changes = new Map<string, FlowChange>();
  const emit = (signal: FlowServerSignal) => { for (const listener of listeners) { try { listener(signal); } catch { /* a listener never blocks a run */ } } };

  // --- Rows to shapes --------------------------------------------------------------------------------------------------
  const rowOf = (id: string) => sql.run.get(id) as RunRow | undefined;
  const lastOf = (flowId: string) => sql.runsOf.get(flowId, 1) as RunRow | undefined;
  const inState = (state: FlowRunState) => sql.inState.all(state) as RunRow[];
  const openOf = (flowId: string) => [...inState('working'), ...inState('waiting')].find(row => row.flow_id === flowId);
  const openedBy = (row: RunRow) => parse<FlowRun['result']>(row.result, null)?.open;
  const briefOf = (row: RunRow | undefined): FlowRunBrief | null => row ? { id: row.id, state: row.state, why: row.why, createdAt: row.created_at, endedAt: row.ended_at, sentence: row.sentence, ...(openedBy(row) ? { open: openedBy(row)! } : {}) } : null;
  /** The last run that gave something: a morning without news does not hide the report of the day before. */
  const lastResultOf = (flowId: string): FlowLastResult | null => {
    const row = sql.lastGood.get(flowId) as Pick<RunRow, 'id' | 'ended_at' | 'result'> | undefined, result = parse<FlowRun['result']>(row?.result ?? null, null);
    return row && result?.line ? { runId: row.id, at: row.ended_at!, sentence: result.sentence, line: result.line, ...(result.open ? { open: result.open } : {}), made: result.made || [] } : null;
  };
  const flowOf = (row: { body?: string; flow?: string }) => parse<Flow | null>(row.body ?? row.flow ?? null, null);
  const stepsOf = (flow: Flow | null) => JSON.stringify(flow?.steps || []);
  function listItem(row: FlowRow): FlowListItem | null {
    const flow = flowOf(row);
    // A run that waits for the person goes on with the steps it started with, also when the workflow was changed since.
    const waiting = flow ? inState('needs-you').filter(run => run.flow_id === row.id).sort((a, b) => b.created_at - a.created_at).map(run => ({ ...briefOf(run)!, ...(stepsOf(flowOf(run)) === stepsOf(flow) ? {} : { beforeChange: true as const }) })) : [];
    return flow ? { ...flow, on: Boolean(row.is_on), nextRunAt: row.next_at, lastRun: briefOf(lastOf(row.id)), lastResult: lastResultOf(row.id), waiting, old: false } : null;
  }
  function runOf(row: RunRow): FlowRun {
    const flow = flowOf(row), done = new Map((sql.steps.all(row.id) as { step_id: string; body: string }[]).map(step => [step.step_id, parse<FlowStepRun | null>(step.body, null)]));
    // A free step does not write that it starts; the first step without a result is the one that works.
    // A run that failed or was stopped keeps its place too: a person who comes back sees which step it was and goes on there.
    const halted = row.started_at && (row.state === 'failed' || row.state === 'stopped'), at = row.at_step || (row.state === 'working' || halted ? flow?.steps.find(step => !done.get(step.id))?.id : null);
    const problem = parse<FlowProblem | null>(row.problem, null);
    const steps = (flow?.steps || []).map((step): FlowStepRun => {
      const kept = done.get(step.id);
      if (kept) return kept;
      const state = at === step.id && row.state !== 'done' ? row.state : 'waiting' as const;
      return { stepId: step.id, kind: step.kind, title: stepSentence(step), state, count: null, sentence: state === 'failed' ? problem?.message || row.sentence : state === 'stopped' ? 'Stopped.' : '', preview: [], startedAt: null, endedAt: state === 'failed' || state === 'stopped' ? row.ended_at : null, ...(state === 'failed' && problem ? { problem } : {}) };
    });
    return { id: row.id, flowId: row.flow_id, name: row.name, try: false, why: row.why, ...(row.cause ? { cause: row.cause } : {}), state: row.state, createdAt: row.created_at, startedAt: row.started_at, endedAt: row.ended_at, steps, result: parse(row.result, null) || (row.sentence ? { sentence: row.sentence } : null), ...(problem ? { problem } : {}) };
  }
  function workOf(row: RunRow): FlowWork {
    const flow = flowOf(row);
    if (!flow) throw new FlowError('This run cannot be read any more.', 410);
    const items = Object.fromEntries((sql.items.all(row.id) as { step_id: string; body: string }[]).map(item => [item.step_id, parse<FlowItem[]>(item.body, [])]));
    return { run: runOf(row), flow, input: parse<FlowItem[]>(row.input, []), items, allowed: row.allowed };
  }

  // --- Changes of one run ----------------------------------------------------------------------------------------------
  const announce = (row: Pick<RunRow, 'id' | 'flow_id'>, state: FlowRunState) => emit({ type: 'run', runId: row.id, flowId: row.flow_id, state });
  type Closing = Partial<{ sentence: string; problem: FlowProblem | null; result: FlowRun['result']; ready_at: number | null; attempts: number; at_step: string | null }>;
  const close = (row: RunRow, state: FlowRunState, change: Closing = {}) => {
    const ended = state === 'done' || state === 'failed' || state === 'stopped';
    // Only the newest run of the same steps asks for the person: a week of mornings is one question, not seven.
    if (state === 'needs-you') for (const other of inState('needs-you')) if (other.flow_id === row.flow_id && other.id !== row.id && stepsOf(flowOf(other)) === stepsOf(flowOf(row))) close(other, 'stopped', { sentence: 'A newer run took its place.' });
    sql.state.run({ id: row.id, state, sentence: change.sentence ?? row.sentence, problem: change.problem ? JSON.stringify(change.problem) : null, result: change.result ? JSON.stringify(change.result) : null, ended_at: ended ? now() : null, ready_at: change.ready_at ?? null, attempts: change.attempts ?? row.attempts, at_step: change.at_step === undefined ? row.at_step : change.at_step });
    announce(row, state);
  };
  const newRunId = () => `run-${globalThis.crypto.randomUUID()}`;
  const addRun = (flow: Flow, change: Partial<RunRow> & { id: string; why: FlowRunWhy }) => sql.addRun.run({ flow_id: flow.id, name: flow.name, flow: JSON.stringify(flow), cause: null, input: null, state: 'waiting', created_at: now(), started_at: null, due_at: null, ready_at: now(), owner: null, lease_until: null, ...change }).changes > 0;
  const prune = (flowId: string) => {
    const extra = [...sql.extraOf.all(flowId, FLOW_LIMITS.runsPerFlow), ...sql.extra.all(FLOW_LIMITS.runs)] as { id: string; state: FlowRunState }[];
    for (const { id, state } of extra) if (state !== 'waiting' && state !== 'working') { sql.dropItems.run(id); sql.dropSteps.run(id); sql.dropRun.run(id); }
  };
  /** The window that did this run is gone. A model step waits for the person; anything else goes on by itself. */
  const giveBack = (row: RunRow, counts: boolean) => {
    const step = flowOf(row)?.steps.find(item => item.id === row.at_step), attempts = row.attempts + (counts ? 1 : 0);
    if (step && usesModel(step)) return close(row, 'needs-you', { attempts, sentence: 'The app closed while the model worked. Continue does this step again.' });
    if (attempts >= ATTEMPTS) return close(row, 'failed', { attempts, sentence: 'This run stopped three times before it was finished.', problem: { message: 'This run stopped three times before it was finished.' } });
    close(row, 'waiting', { attempts, ready_at: now(), sentence: '' });
  };
  /** The leases as a start left them. */
  const shortened = new Map<string, number>();
  const owned = (id: string, owner: string) => {
    const row = rowOf(id);
    if (!row) throw new FlowError('This run is no longer kept.', 404);
    if (row.state !== 'working' || row.owner !== owner) throw new FlowError('This run goes on in another window.', 409);
    return row;
  };
  const clean = (input: Flow) => { try { return cleanFlow(input, now()); } catch (error) { throw new FlowError(error instanceof Error ? error.message : 'This workflow cannot be read.'); } };

  const store = {
    onSignal(listener: (signal: FlowServerSignal) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },

    // --- Flows ---------------------------------------------------------------------------------------------------------
    list: (): FlowListItem[] => (sql.flows.all() as FlowRow[]).map(listItem).filter((flow): flow is FlowListItem => Boolean(flow)),
    get(id: string): FlowListItem | null { const row = sql.flow.get(id) as FlowRow | undefined; return row ? listItem(row) : null; },
    /** `change`: the number that the window gave this change. One that was held up on its way and comes after a newer one
     * of the same window is left out: the answer is what is kept. */
    save(input: Flow, change?: FlowChange, createOnly = false, expected?: Flow): FlowListItem {
      const flow = clean(input), before = sql.flow.get(flow.id) as FlowRow | undefined, was = before ? flowOf(before) : null, newest = changes.get(flow.id);
      if (expected && (!was || JSON.stringify(was) !== JSON.stringify(cleanFlow(expected, expected.updatedAt)))) throw new FlowError('This workflow changed in another window. Refresh before saving.', 409);
      if (createOnly && before) throw new FlowError('A workflow with this identity already exists. It was not replaced.', 409);
      if (change && newest?.by === change.by && change.count < newest.count) {
        if (before) return listItem(before)!;
        throw new FlowError('This workflow was deleted.', 409);
      }
      if (!before && (sql.count.get() as { n: number }).n >= FLOW_LIMITS.flows) throw new FlowError(`There are ${FLOW_LIMITS.flows} saved workflows. Delete one first.`, 409);
      // Only a new time or the switch starts the clock again: a new name or a new step keeps the next run.
      const same = Boolean(before?.is_on && flow.on && was && JSON.stringify(was.when) === JSON.stringify(flow.when));
      const anchor = same ? before!.anchor : now(), next = !flow.on ? null : same && before!.next_at ? before!.next_at : nextTimeAfter(flow.when, now(), anchor);
      db.transaction(() => {
        sql.putFlow.run({ id: flow.id, body: JSON.stringify(flow), is_on: flow.on ? 1 : 0, next_at: next, anchor, updated_at: flow.updatedAt });
        // Switched off: a run that waits for a window does not start any more.
        const open = flow.on ? undefined : openOf(flow.id);
        if (open?.state === 'waiting' && open.why !== 'hand') close(open, 'stopped', { sentence: 'Switched off before it started.' });
      })();
      if (change) { changes.delete(flow.id); changes.set(flow.id, change); if (changes.size > 100) changes.delete(changes.keys().next().value!); }
      emit({ type: 'flows' });
      return store.get(flow.id)!;
    },
    remove(id: string, expected?: Flow) {
      db.transaction(() => {
        if (expected) {
          const row = sql.flow.get(id) as FlowRow | undefined;
          const current = row && flowOf(row);
          if (!current || JSON.stringify(current) !== JSON.stringify(cleanFlow(expected, expected.updatedAt))) throw new FlowError('This workflow changed or is no longer available. Refresh and try again.', 409);
        }
        const open = openOf(id);
        if (open) close(open, 'stopped', { sentence: 'The workflow was deleted.' });
        sql.deleteFlow.run(id); sql.forgetAll.run(id);
      })();
      emit({ type: 'flows' });
    },
    /** The flows that are on and wait for something other than a time. */
    listening(): { story: Flow[]; alert: Flow[]; open: Flow[]; on: number } {
      const flows = (sql.flows.all() as FlowRow[]).filter(row => row.is_on).map(flowOf).filter((flow): flow is Flow => Boolean(flow));
      return { story: flows.filter(flow => flow.when.kind === 'story'), alert: flows.filter(flow => flow.when.kind === 'alert'), open: flows.filter(flow => flow.when.kind === 'open'), on: flows.length };
    },

    // --- What is due ---------------------------------------------------------------------------------------------------
    /** One waiting run for each flow whose time has come. A flow that still waits or works does not get a second one. */
    takeDue(): number {
      return db.transaction(() => {
        let made = 0;
        for (const row of sql.due.all(now()) as FlowRow[]) {
          const flow = flowOf(row), due = row.next_at!;
          if (flow && !openOf(row.id) && addRun(flow, { id: newRunId(), why: now() - due > LATE_MS ? 'missed' : 'time', due_at: due })) made += 1;
          sql.nextAt.run(flow ? nextTimeAfter(flow.when, now(), row.anchor) : null, row.id);
        }
        return made;
      })();
    },
    /** The time zone may have changed while the app was closed: future clock times are worked out again. */
    refreshTimes() {
      db.transaction(() => {
        for (const row of sql.flows.all() as FlowRow[]) {
          const flow = row.is_on && row.next_at && row.next_at > now() ? flowOf(row) : null;
          if (flow?.when.kind !== 'daily') continue;
          const next = nextTimeAfter(flow.when, now(), row.anchor);
          if (next !== row.next_at) sql.nextAt.run(next, row.id);
        }
      })();
    },
    /** A story, an alert or the start of the app that an automation waits for. What comes while a run waits joins it. */
    addTrigger(flowId: string, why: 'story' | 'alert' | 'open', items: FlowItem[] = [], cause = ''): boolean {
      return db.transaction(() => {
        const row = sql.flow.get(flowId) as FlowRow | undefined, flow = row?.is_on ? flowOf(row) : null;
        if (!flow) return false;
        const waiting = inState('waiting').find(run => run.flow_id === flowId), last = lastOf(flowId);
        const merged = (kept: FlowItem[]) => [...new Map([...kept, ...items].map(item => [item.id, item])).values()].slice(-FLOW_LIMITS.items);
        if (waiting) { if (items.length) sql.input.run(JSON.stringify(merged(parse(waiting.input, []))), waiting.cause || cause.slice(0, 300) || null, waiting.id); return true; }
        // Stories never start a pile of runs: the next run comes five minutes after the last one at the earliest.
        const ready = why === 'story' && last ? Math.max(now(), (last.started_at || last.created_at) + STORY_REST_MS) : now();
        return addRun(flow, { id: newRunId(), why, cause: cause.slice(0, 300) || null, input: items.length ? JSON.stringify(merged([])) : null, ready_at: ready });
      })();
    },
    /** Leases that ended (a closed or stopped window); at start-up, every lease. */
    giveBackLeases(all = false): number {
      return db.transaction(() => { const rows = inState('working').filter(row => all || (row.lease_until || 0) <= now()); for (const row of rows) giveBack(row, !all && shortened.get(row.id) !== row.lease_until); return rows.length; })();
    },
    /** At a start nobody knows yet which windows are left: each has until its next renewal. A run that then goes on in
     * another window was stopped with the app, so it does not count as a try that failed. */
    shortenLeases() { for (const row of inState('working')) { const until = Math.min(row.lease_until || 0, now() + FLOW_START_LEASE_MS); shortened.set(row.id, until); sql.renew.run(until, row.id, row.owner); } },
    /** After the computer slept, a window may still work: its lease starts again instead of ending. */
    extendLeases() { for (const row of inState('working')) sql.renew.run(now() + FLOW_LEASE_MS, row.id, row.owner); },
    readyCount: () => (sql.readyCount.get(now()) as { n: number }).n,
    /** The one moment to wake for; null when nothing has a time and nothing waits or works. */
    nextMoment(): number | null {
      const at = [(sql.earliest.get() as { at: number } | undefined)?.at, ...inState('waiting').map(row => row.ready_at).filter(value => value && value > now()), ...inState('working').map(row => row.lease_until)].filter((value): value is number => typeof value === 'number');
      return at.length ? Math.min(...at) : null;
    },

    // --- Runs ----------------------------------------------------------------------------------------------------------
    runs: (flowId?: string): FlowRunBrief[] => (flowId ? sql.runsOf.all(flowId, FLOW_LIMITS.runsPerFlow) : sql.recent.all(50)).map(row => briefOf(row as RunRow)!),
    run(id: string) { const row = rowOf(id); return row ? runOf(row) : null; },
    /** Starts a run by hand in this window. The same workflow does not run twice at once: its present run is given back. */
    begin(input: Flow, items: FlowItem[], owner: string): { work: FlowWork; already: boolean } {
      const flow: Flow = { ...clean({ ...input, on: false }), updatedAt: Number(input.updatedAt) || now(), on: input.on === true };
      if (!flow.steps.length) throw new FlowError('Add a step first.');
      const open = openOf(flow.id);
      if (open?.state === 'working') return { work: workOf(open), already: true };
      const id = newRunId();
      addRun(flow, { id, why: 'hand', state: 'working', started_at: now(), ready_at: null, owner, lease_until: now() + FLOW_LEASE_MS, input: items.length ? JSON.stringify(items.slice(0, FLOW_LIMITS.items)) : null });
      announce({ id, flow_id: flow.id }, 'working');
      return { work: workOf(rowOf(id)!), already: false };
    },
    /** The next run that waits, for the window that asks first. */
    claim(owner: string): FlowWork | null {
      const row = db.transaction(() => {
        const next = sql.ready.get(now()) as RunRow | undefined;
        if (next) sql.take.run(owner, now() + FLOW_LEASE_MS, now(), null, next.id);
        return next ? rowOf(next.id)! : null;
      })();
      if (!row) return null;
      announce(row, 'working');
      return workOf(row);
    },
    renew(id: string, owner: string) { if (!sql.renew.run(now() + FLOW_LEASE_MS, id, owner).changes) throw new FlowError('This run goes on in another window.', 409); },
    /** A model step tells that it starts (it must not start twice by itself). Every step is written once, when it ends. */
    step(id: string, owner: string, step: FlowStepRun, items: FlowItem[] = []) {
      const row = owned(id, owner), body = items.length ? JSON.stringify(items) : '';
      if (body.length > FLOW_ITEMS_BYTES) throw new FlowError('This step gave more than a run can keep. Ask for fewer results.', 413);
      db.transaction(() => {
        if (step.state !== 'working') { sql.putStep.run(id, step.stepId, JSON.stringify(step)); if (body) sql.putItems.run(id, step.stepId, body); }
        sql.at.run(step.state === 'working' ? step.stepId : null, now() + FLOW_LEASE_MS, id);
      })();
      announce(row, 'working');
    },
    end(id: string, owner: string, end: FlowRunEnd): FlowRun {
      const row = owned(id, owner);
      db.transaction(() => {
        close(row, end.state, { sentence: end.sentence, result: end.result || null, problem: end.problem || null, at_step: end.state === 'done' ? null : end.atStep ?? row.at_step });
        if (end.state === 'done') {
          sql.dropItems.run(id);
          const seen = (end.seen || []).slice(0, SEEN);
          for (const item of seen) sql.see.run(row.flow_id, item.slice(0, 300), now());
          if (seen.length) sql.forget.run(row.flow_id, row.flow_id, SEEN);
        }
        prune(row.flow_id);
      })();
      return runOf(rowOf(id)!);
    },
    /**
     * Goes on with a run that waits for the person, or again from a step, with the results so far. `flow` is the workflow
     * with a step that the person repaired in place. A step after the failed one may be named ("Go on without this
     * step"): the steps in between are left out, and the next step works with the last results there are.
     */
    resume(id: string, owner: string, how: { from?: string; allow?: boolean; flow?: Flow }): FlowWork {
      const row = rowOf(id);
      if (!row) throw new FlowError('This run is no longer kept.', 404);
      if (row.state === 'working') throw new FlowError('This run works already.', 409);
      if (row.state === 'done') throw new FlowError('This run is finished. Press Run to do it again.', 409);
      const before = flowOf(row);
      if (!before) throw new FlowError('This run cannot be read any more.', 410);
      const flow = how.flow ? { ...clean({ ...how.flow, id: row.flow_id, on: false }), on: before.on, updatedAt: before.updatedAt } : before;
      const kept = new Map((sql.steps.all(id) as { step_id: string; body: string }[]).map(step => [step.step_id, parse<FlowStepRun | null>(step.body, null)]));
      const first = flow.steps.findIndex(step => kept.get(step.id)?.state !== 'done'), asked = how.from ? flow.steps.findIndex(step => step.id === how.from) : Math.max(0, first);
      if (asked < 0) throw new FlowError('This step is not in the run.');
      // An earlier step that was changed too makes its old results wrong: the run starts again from there.
      const changed = flow.steps.findIndex((step, index) => index < asked && kept.get(step.id)?.state === 'done' && JSON.stringify(step) !== JSON.stringify(before.steps.find(other => other.id === step.id)));
      const from = changed < 0 ? asked : changed;
      db.transaction(() => {
        const ids = new Set(flow.steps.slice(0, from).map(step => step.id));
        for (const stepId of kept.keys()) if (!ids.has(stepId)) { sql.deleteStep.run(id, stepId); sql.deleteItems.run(id, stepId); }
        for (const step of flow.steps.slice(0, from)) if (kept.get(step.id)?.state !== 'done') sql.putStep.run(id, step.id, JSON.stringify({ stepId: step.id, kind: step.kind, title: stepSentence(step), state: 'stopped', count: null, sentence: 'Left out this time.', preview: [], startedAt: null, endedAt: now() } satisfies FlowStepRun));
        if (how.flow) sql.runFlow.run(JSON.stringify(flow), id);
        sql.take.run(owner, now() + FLOW_LEASE_MS, now(), how.allow ? flow.steps[from].id : null, id);
      })();
      announce(row, 'working');
      return workOf(rowOf(id)!);
    },
    /** Stops a run in any window; the window that does it hears it on the event line. */
    stop(id: string): FlowRun {
      const row = rowOf(id);
      if (!row) throw new FlowError('This run is no longer kept.', 404);
      if (row.state === 'waiting' || row.state === 'working' || row.state === 'needs-you') db.transaction(() => { close(row, 'stopped', { sentence: 'Stopped. The results so far are kept.' }); prune(row.flow_id); })();
      return runOf(rowOf(id)!);
    },
    /** A window closes or reloads: its runs go on in the next one. */
    release(owner: string): number {
      return db.transaction(() => { const rows = inState('working').filter(row => row.owner === owner); for (const row of rows) giveBack(row, false); return rows.length; })();
    },
    /** Which of these a flow has not reported before. They count as reported when the run is done, not before. */
    fresh: (flowId: string, ids: string[]) => ids.slice(0, 400).filter(id => !sql.seen.get(flowId, id.slice(0, 300))),
  };
  return store;
}
export type FlowStore = ReturnType<typeof createFlowStore>;
