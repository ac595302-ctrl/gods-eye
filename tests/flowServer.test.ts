import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { FLOW_LIMITS, makeFlow, makeStep, type Flow, type FlowItem, type FlowStepRun } from '../src/features/automation/runtime/flowModel';
import { FLOW_LEASE_MS, createFlowStore, type FlowStore } from '../src/features/automation/server/flowStore';
import { matchesStory, createFlowScheduler } from '../src/features/automation/server/flowScheduler';

/** Saved flows, due times and runs with a clock of its own and a real database file: no server and no window. */
const MINUTE = 60_000, HOUR = 60 * MINUTE;
const directory = mkdtempSync(path.join(tmpdir(), 'ge-flows-'));
const file = path.join(directory, 'flows.sqlite');
const clock = { now: new Date(2026, 11, 21, 7, 0, 0).getTime() };
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();

/** Timers that run when the test moves the clock, in order. */
function timers() {
  let next = 1;
  const waiting = new Map<number, { at: number; run: () => void }>();
  return {
    waiting,
    set: (run: () => void, ms: number) => { waiting.set(next, { at: clock.now + ms, run }); return next++; },
    clear: (id: number) => { waiting.delete(id); },
    to(moment: number) {
      for (;;) {
        const due = [...waiting].filter(([, timer]) => timer.at <= moment).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        waiting.delete(due[0]); clock.now = Math.max(clock.now, due[1].at); due[1].run();
      }
      clock.now = moment;
    },
  };
}
function open(db = new Database(file)) {
  const store = createFlowStore(db, () => clock.now), time = timers(), wake = new EventEmitter();
  const stories = new Set<(article: any) => void>(), alerts = new Set<(event: any) => void>();
  const scheduler = createFlowScheduler({
    store, wake, now: () => clock.now, setTimer: time.set, clearTimer: time.clear,
    stories: listener => { stories.add(listener); return () => { stories.delete(listener); }; },
    alerts: listener => { alerts.add(listener); return () => { alerts.delete(listener); }; },
  });
  const due: number[] = [];
  scheduler.onDue(waiting => due.push(waiting));
  return { db, store, scheduler, time, wake, stories, alerts, due };
}
const news = (when: Flow['when'], change: Partial<Flow> = {}) => makeFlow({ name: 'Morning news', steps: [makeStep('find-news', { words: 'Panama ports' }), makeStep('report', { by: 'outline' })], when, on: when.kind !== 'hand', ...change }, clock.now);
const doneStep = (flow: Flow, index: number, count = 1): FlowStepRun => ({ stepId: flow.steps[index].id, kind: flow.steps[index].kind, title: 'A step', state: 'done', count, sentence: `${count} results.`, preview: [], startedAt: clock.now, endedAt: clock.now });
const item = (id: string): FlowItem => ({ id, kind: 'article', title: `Story ${id}` });
const finish = (store: FlowStore, owner: string, runId: string, seen: string[] = []) => store.end(runId, owner, { state: 'done', sentence: 'Done.', seen });

try {
  // --- At rest nothing waits: no automation, or only a workflow that runs by hand. -----------------------------------
  let app = open();
  app.scheduler.start();
  assert.deepEqual(app.scheduler.holds(), { timer: false, stories: false, alerts: false });
  app.store.save(news({ kind: 'hand' }));
  assert.deepEqual(app.scheduler.holds(), { timer: false, stories: false, alerts: false }, 'a workflow by hand needs no timer');
  assert.deepEqual(app.scheduler.ready(), { waiting: 0, on: 0 });

  // --- A daily time: one timer, one run at the exact time, and the next time is the next weekday. ---------------------
  const daily = app.store.save(news({ kind: 'daily', at: '08:00', days: [1, 2, 3, 4, 5] }));
  assert.equal(daily.nextRunAt, at(21, 8), '21 December 2026 is a Monday');
  assert.equal(app.time.waiting.size, 1, 'one timer');
  app.time.to(at(21, 7, 59));
  assert.equal(app.store.readyCount(), 0, 'nothing before the time');
  app.time.to(at(21, 8));
  assert.equal(app.store.readyCount(), 1);
  assert.deepEqual(app.due, [1], 'the windows hear it once');
  assert.equal(app.store.get(daily.id)!.nextRunAt, at(22, 8));

  // --- Two windows ask at once: one gets the run. ----------------------------------------------------------------------
  const work = app.store.claim('window-a')!;
  assert.equal(app.store.claim('window-b'), null, 'the second window gets nothing');
  assert.equal(work.run.why, 'time');
  assert.equal(work.run.steps.length, 2);
  assert.equal(work.run.steps[0].state, 'working');
  assert.throws(() => app.store.step(work.run.id, 'window-b', doneStep(work.flow, 0)), /another window/);
  app.store.step(work.run.id, 'window-a', doneStep(work.flow, 0, 2), [item('a'), item('b')]);
  assert.equal(app.store.run(work.run.id)!.steps[1].state, 'working');
  finish(app.store, 'window-a', work.run.id, ['a', 'b']);
  assert.equal(app.store.run(work.run.id)!.state, 'done');
  assert.equal((app.db.prepare('SELECT COUNT(*) AS n FROM flow_run_items').get() as any).n, 0, 'a finished run keeps no working data');
  assert.deepEqual(app.store.fresh(daily.id, ['a', 'b', 'c']), ['c'], 'a story is new once');
  assert.equal(app.store.get(daily.id)!.lastRun!.state, 'done');

  // The same due time never makes a second run, even when something puts the time back.
  app.db.prepare('UPDATE flows SET next_at=? WHERE id=?').run(at(21, 8), daily.id);
  assert.equal(app.store.takeDue(), 0);

  // --- A new name keeps the next run; a new time starts the clock again. ----------------------------------------------
  const renamed = app.store.save({ ...app.store.get(daily.id)!, name: 'Panama, each morning' });
  assert.equal(renamed.nextRunAt, at(22, 8));
  assert.equal(app.store.save({ ...renamed, when: { kind: 'daily', at: '06:30', days: [] } }).nextRunAt, at(22, 6, 30));
  app.store.save({ ...app.store.get(daily.id)!, when: { kind: 'daily', at: '08:00', days: [1, 2, 3, 4, 5] } });

  // --- The app was closed for days: one late run, not a pile. ----------------------------------------------------------
  app.scheduler.stop();
  assert.deepEqual(app.scheduler.holds(), { timer: false, stories: false, alerts: false }, 'Quit leaves nothing');
  app.db.close();
  clock.now = at(25, 12);
  app = open();
  app.scheduler.start();
  assert.equal(app.store.readyCount(), 1, 'three missed mornings are one run');
  const late = app.store.claim('window-a')!;
  assert.equal(late.run.why, 'missed');
  assert.equal(app.store.get(daily.id)!.nextRunAt, at(28, 8), 'then the next weekday, a Monday');

  // --- The window closes in the middle: the next one goes on with the results so far. ----------------------------------
  app.store.step(late.run.id, 'window-a', doneStep(late.flow, 0, 1), [item('x')]);
  assert.equal(app.store.release('window-a'), 1);
  const again = app.store.claim('window-b')!;
  assert.equal(again.run.id, late.run.id);
  assert.deepEqual(again.items[late.flow.steps[0].id].map(each => each.id), ['x']);
  assert.throws(() => app.store.step(late.run.id, 'window-a', doneStep(late.flow, 1)), /another window/, 'the old window cannot write any more');

  // A window that stops answering loses its lease; three times is enough.
  app.time.to(clock.now + FLOW_LEASE_MS + 1);
  assert.equal(app.store.run(late.run.id)!.state, 'waiting');
  app.store.claim('window-c'); app.time.to(clock.now + FLOW_LEASE_MS + 1);
  app.store.claim('window-d'); app.time.to(clock.now + FLOW_LEASE_MS + 1);
  assert.equal(app.store.run(late.run.id)!.state, 'failed');
  assert.match(app.store.run(late.run.id)!.problem!.message, /three times/);

  // --- A step that failed: again from there, or from an earlier step, never past a step without a result. -------------
  const taken = app.store.resume(late.run.id, 'window-a', {});
  assert.equal(taken.run.steps[0].state, 'done', 'the first step keeps its result');
  assert.equal(taken.run.steps[1].state, 'working');
  app.store.end(late.run.id, 'window-a', { state: 'failed', sentence: 'The report was not saved.', problem: { message: 'The report was not saved.' }, atStep: late.flow.steps[1].id });
  // The window that did it wrote no result for this step. Who reads the run later still sees where it failed, and why.
  const broken = app.store.run(late.run.id)!;
  assert.deepEqual(broken.steps.map(step => step.state), ['done', 'failed']);
  assert.equal(broken.steps[1].sentence, 'The report was not saved.');
  assert.equal(broken.steps[1].problem?.message, 'The report was not saved.');
  const first = app.store.resume(late.run.id, 'window-a', { from: late.flow.steps[0].id });
  assert.equal(first.run.steps[0].state, 'working');
  assert.deepEqual(first.items, {});

  // "Go on without this step": the failed step is left out and the next one works. A step repaired in place runs again.
  const three = news({ kind: 'hand' }, { name: 'Three steps', steps: [makeStep('find-news', { words: 'Suez' }), makeStep('people-places'), makeStep('save-file')] });
  const begun3 = app.store.begin(three, [], 'window-a').work, [find, names, keep] = begun3.flow.steps;
  app.store.step(begun3.run.id, 'window-a', doneStep(begun3.flow, 0), [item('n')]);
  const broke = () => { app.store.step(begun3.run.id, 'window-a', { ...doneStep(begun3.flow, 1), state: 'failed', count: null }); app.store.end(begun3.run.id, 'window-a', { state: 'failed', sentence: 'No names.', atStep: names.id }); };
  broke();
  const without = app.store.resume(begun3.run.id, 'window-a', { from: keep.id });
  assert.deepEqual(without.run.steps.map(step => step.state), ['done', 'stopped', 'working']);
  assert.deepEqual(Object.keys(without.items), [find.id], 'the results of the last step that worked are there');
  app.store.end(begun3.run.id, 'window-a', { state: 'failed', sentence: 'No file.', atStep: keep.id });
  const repaired = app.store.resume(begun3.run.id, 'window-a', { from: names.id, flow: { ...begun3.flow, steps: [find, { ...names, settings: { ...names.settings, count: 5 } }, keep] } });
  assert.deepEqual(repaired.run.steps.map(step => step.state), ['done', 'working', 'waiting']);
  assert.equal(repaired.flow.steps[1].settings.count, 5);
  app.store.stop(begun3.run.id);
  assert.deepEqual(app.store.run(begun3.run.id)!.steps.map(step => step.state), ['done', 'stopped', 'waiting'], 'a stopped run says where it stopped');
  const earlier = app.store.resume(begun3.run.id, 'window-a', { from: names.id, flow: { ...repaired.flow, steps: [{ ...find, settings: { ...find.settings, words: 'Panama' } }, ...repaired.flow.steps.slice(1)] } });
  assert.deepEqual(earlier.run.steps.map(step => step.state), ['working', 'waiting', 'waiting'], 'a changed first step makes its old results wrong');
  app.store.stop(begun3.run.id);

  // --- Stop works from any window, and the window that works cannot write after it. -----------------------------------
  assert.equal(app.store.stop(late.run.id).state, 'stopped');
  assert.throws(() => app.store.step(late.run.id, 'window-a', doneStep(late.flow, 0)), /another window/);
  assert.equal(app.store.claim('window-a'), null, 'a stopped run does not come back');

  // --- The computer slept: a window that still works keeps its run. ----------------------------------------------------
  const every = app.store.save(news({ kind: 'every', minutes: 60 }, { name: 'Each hour' }));
  assert.equal(every.nextRunAt, clock.now + HOUR);
  app.time.to(clock.now + HOUR);
  const hourly = app.store.claim('window-a')!;
  assert.equal(hourly.flow.name, 'Each hour');
  clock.now += 9 * HOUR; // No timer ran: the computer slept.
  app.wake.emit('gods-eye-returned');
  assert.equal(app.store.run(hourly.run.id)!.state, 'working');
  app.store.renew(hourly.run.id, 'window-a');
  finish(app.store, 'window-a', hourly.run.id);
  assert.ok(app.store.get(every.id)!.nextRunAt! > clock.now, 'nine missed hours do not run');
  assert.equal(app.store.readyCount(), 0);
  app.store.save({ ...app.store.get(every.id)!, on: false });
  assert.equal(app.store.get(every.id)!.nextRunAt, null);

  // --- A model step that was interrupted waits for the person; only the newest run asks. -------------------------------
  const model = app.store.save(news({ kind: 'hand' }, { name: 'With a model', steps: [makeStep('find-news', { words: 'Suez' }), makeStep('report', { by: 'model' })] }));
  const ask = (owner: string) => { const begun = app.store.begin(model, [], owner).work; app.store.step(begun.run.id, owner, doneStep(begun.flow, 0), [item('s')]); return begun; };
  const one = ask('window-a');
  assert.equal(app.store.begin(model, [], 'window-b').already, true, 'the same workflow does not run twice at once');
  app.store.step(one.run.id, 'window-a', { ...doneStep(one.flow, 1), state: 'working', endedAt: null });
  app.store.release('window-a');
  assert.equal(app.store.run(one.run.id)!.state, 'needs-you');
  assert.equal(app.store.claim('window-b'), null, 'a model step never starts again by itself');
  const two = ask('window-b');
  app.store.end(two.run.id, 'window-b', { state: 'needs-you', sentence: 'Ready for you.', atStep: two.flow.steps[1].id });
  assert.equal(app.store.run(one.run.id)!.state, 'stopped');
  assert.equal(app.store.run(two.run.id)!.steps[1].state, 'needs-you');
  const go = app.store.resume(two.run.id, 'window-b', { allow: true });
  assert.equal(go.allowed, two.flow.steps[1].id);
  finish(app.store, 'window-b', two.run.id);
  assert.throws(() => app.store.resume(two.run.id, 'window-b', {}), /finished/);

  // --- Stories: it listens only while an automation waits for one; a burst is one run. ---------------------------------
  assert.equal(app.stories.size, 0);
  const watch = app.store.save(news({ kind: 'story', words: ['port strike'], match: 'any', topics: [] }, { name: 'Port strikes', steps: [makeStep('timeline'), makeStep('tell-me')] }));
  assert.equal(app.stories.size, 1);
  // A story starts it by the same rule as the live result shows it: "chip" for "chips", in any order, accents ignored.
  const starts = (words: string[], title: string, change: Partial<{ match: 'any' | 'all'; topics: string[] }> = {}) => matchesStory({ when: { kind: 'story', words, match: 'any', topics: [], ...change } }, { title, summary: '', topic: 'TECH' });
  assert.deepEqual([starts(['taiwan chip'], 'Chips from Taiwan get dearer'), starts(['panamas ports'], 'Panamá port talks go on'), starts(['taiwan chip'], 'Taiwan votes'), starts(['taiwan', 'chips'], 'Taiwan votes'), starts(['taiwan', 'chips'], 'Taiwan votes', { match: 'all' }), starts(['taiwan'], 'Taiwan votes', { topics: ['world'] }), starts([], 'Taiwan votes', { topics: ['tech'] }), starts([], 'Taiwan votes')], [true, true, false, true, false, false, true, false]);
  const story = (id: string, title: string) => ({ articleId: id, revisionId: `${id}-1`, title, summary: '', publisher: 'A paper', publishedAt: '2026-12-25T10:00:00.000Z', url: `https://news.test/${id}`, topic: 'WORLD' });
  const say = (article: ReturnType<typeof story>) => { for (const listener of app.stories) listener(article); };
  say(story('1', 'Port strike in Panama')); say(story('2', 'Weather today')); say(story('3', 'A second PORT STRIKE begins')); say(story('1', 'Port strike in Panama'));
  assert.equal(app.store.readyCount(), 0, 'it gathers for a few seconds');
  app.time.to(clock.now + 6_000);
  const told = app.store.claim('window-a')!;
  assert.equal(told.run.why, 'story');
  assert.deepEqual(told.input.map(each => each.id), ['story:news.test/1', 'story:news.test/3']);
  assert.match(told.run.cause!, /^Port strike in Panama/);
  assert.equal(told.input[0].at, '2026-12-25T10:00:00.000Z');
  say(story('4', 'Port strike ends')); app.time.to(clock.now + 6_000);
  finish(app.store, 'window-a', told.run.id);
  assert.equal(app.store.claim('window-a'), null, 'the next run by stories rests five minutes');
  app.time.to(clock.now + 5 * MINUTE);
  const later = app.store.claim('window-a')!;
  assert.deepEqual(later.input.map(each => each.id), ['story:news.test/4'], 'and nothing was lost');
  finish(app.store, 'window-a', later.run.id);

  // --- Alerts: only the chosen rule. ------------------------------------------------------------------------------------
  const onAlert = app.store.save(news({ kind: 'alert', ruleId: 'rule-1', ruleName: 'Fed' }, { name: 'After an alert', steps: [makeStep('tell-me')] }));
  const alert = (ruleId: string, type = 'created') => ({ type, alert: { id: `alert-${ruleId}`, ruleId, ruleName: 'Fed', title: 'The Fed moves', signals: [{ id: 's', text: 'Two publishers.' }], sources: [{ articleId: 'f1', revisionId: 'f1-1', title: 'Fed cuts', publisher: 'A paper', url: 'https://news.test/f1', publishedAt: null }], updatedAt: '2026-12-25T10:00:00.000Z' } });
  for (const listener of app.alerts) { listener(alert('rule-2')); listener(alert('rule-1', 'updated')); }
  assert.equal(app.store.readyCount(), 0);
  for (const listener of app.alerts) listener(alert('rule-1'));
  const alerted = app.store.claim('window-a')!;
  assert.deepEqual(alerted.input.map(each => each.kind), ['alert', 'article']);
  assert.equal('at' in alerted.input[1], false, 'a story without a date stays without one');
  finish(app.store, 'window-a', alerted.run.id);
  app.store.remove(watch.id); app.store.remove(onAlert.id);
  assert.deepEqual([app.stories.size, app.alerts.size], [0, 0]);

  // --- "When the app opens": once for each start. ----------------------------------------------------------------------
  app.store.save(news({ kind: 'open' }, { name: 'At the start' }));
  assert.equal(app.store.readyCount(), 0, 'switching it on does not run it');
  app.scheduler.stop(); app.db.close();
  app = open(); app.scheduler.start();
  assert.equal(app.store.readyCount(), 1);
  const opened = app.store.claim('window-a')!;
  assert.equal(opened.run.why, 'open');
  finish(app.store, 'window-a', opened.run.id);
  assert.equal(app.store.claim('window-a'), null);

  // --- Only the server started again (24 Dec 2026): a window that still works keeps its run; a window that is gone does not hold it. ---
  {
    // Only this run matters here: the workflows with a time or a start of their own are off.
    for (const { id } of app.store.list()) { const kept = app.store.get(id)!; if (kept.on) app.store.save({ ...kept, on: false }); }
    const plain = app.store.save(news({ kind: 'hand' }, { name: 'Goes on' })), begun = app.store.begin(plain, [], 'window-a').work;
    app.store.step(begun.run.id, 'window-a', doneStep(begun.flow, 0), [item('kept')]);
    const again = () => { app.scheduler.stop(); app.db.close(); clock.now += 5_000; app = open(); app.scheduler.start(); };
    again(); const start = clock.now;
    assert.equal(app.store.claim('window-b'), null, 'the run is not started a second time beside the first');
    app.time.to(start + MINUTE); app.store.renew(begun.run.id, 'window-a'); app.time.to(start + 2 * MINUTE);
    assert.equal(app.store.run(begun.run.id)!.state, 'working', 'its window renewed, so it keeps the run'); assert.equal(app.store.claim('window-b'), null);
    // Four starts, and the window is gone each time: the run goes on, and closing the app is not a failed try.
    let owner = 'window-a';
    for (const next of ['window-c', 'window-d', 'window-e', 'window-f']) {
      again(); const from = clock.now; app.time.to(from + 70_000); assert.equal(app.store.claim(next), null, `${owner} may still be there`);
      app.time.to(from + 80_000); const taken = app.store.claim(next)!; assert.equal(taken.run.id, begun.run.id); assert.deepEqual(taken.items[begun.flow.steps[0].id].map(each => each.id), ['kept']); owner = next;
    }
    finish(app.store, owner, begun.run.id);
  }

  // --- Limits. -----------------------------------------------------------------------------------------------------------
  const many = news({ kind: 'hand' }, { name: 'Many runs' });
  for (let count = 0; count < 30; count += 1) { clock.now += 1_000; const begun = app.store.begin(many, [], 'window-a').work; app.store.step(begun.run.id, 'window-a', doneStep(begun.flow, 0)); finish(app.store, 'window-a', begun.run.id, Array.from({ length: 40 }, (_, index) => `${count}-${index}`)); }
  assert.equal(app.store.runs(many.id).length, FLOW_LIMITS.runsPerFlow);
  assert.equal((app.db.prepare('SELECT COUNT(*) AS n FROM flow_run_steps WHERE run_id NOT IN (SELECT id FROM flow_runs)').get() as any).n, 0, 'the steps go with the run');
  assert.equal((app.db.prepare('SELECT COUNT(*) AS n FROM flow_seen WHERE flow_id=?').get(many.id) as any).n, 500);
  assert.throws(() => app.store.save(news({ kind: 'daily', at: '25:99', days: [] })), /Choose a time/);
  assert.throws(() => app.store.save(news({ kind: 'daily', at: '08:00', days: [] }, { steps: [makeStep('find-news')] })), /\?|What|Which/, 'an automation with an empty place cannot be switched on');
  assert.throws(() => app.store.begin({ ...many, id: 'x' }, [], 'window-a'), /identity/);

  // --- Every read uses an index: no whole-table walk. ------------------------------------------------------------------
  for (const [name, query] of Object.entries({
    due: 'SELECT * FROM flows WHERE next_at<=1 ORDER BY next_at', earliest: 'SELECT next_at FROM flows WHERE next_at>0 ORDER BY next_at LIMIT 1',
    ready: "SELECT * FROM flow_runs WHERE state='waiting' AND ready_at<=1 ORDER BY ready_at LIMIT 1", open: "SELECT * FROM flow_runs WHERE state='working' ORDER BY ready_at",
    history: "SELECT * FROM flow_runs WHERE flow_id='a' ORDER BY created_at DESC LIMIT 20", recent: 'SELECT * FROM flow_runs ORDER BY created_at DESC LIMIT 50', seen: "SELECT 1 FROM flow_seen WHERE flow_id='a' AND item='b'",
  })) {
    const plan = (app.db.prepare(`EXPLAIN QUERY PLAN ${query}`).all() as { detail: string }[]).map(row => row.detail).join('; ');
    assert.match(plan, /USING (?:COVERING )?(?:INDEX|PRIMARY KEY)/, `${name}: ${plan}`);
    assert.doesNotMatch(plan, /TEMP B-TREE/, `${name}: ${plan}`);
  }
  app.scheduler.stop(); app.db.close();
  console.log('ok flowServer');
} finally { rmSync(directory, { recursive: true, force: true }); }
