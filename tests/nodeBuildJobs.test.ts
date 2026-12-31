import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MAX_JOBS, NodeBuildJobs, type BuildEvent, type BuildRun } from '../src/features/neural-map/server/nodeBuildJobs';

/** Item 3 of 21 December 2026: a Build belongs to the server. A stand-in runner, a scratch folder; no model, no Memory. */
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ge-build-jobs-'));
const live = new AbortController().signal;
const settle = () => new Promise(resolve => setTimeout(resolve, 15));
const runs: Array<{ run: BuildRun; finish(value: Record<string, unknown>): void; fail(error: Error): void }> = [];
const runner = (run: BuildRun) => new Promise<Record<string, unknown>>((finish, fail) => {
  runs.push({ run, finish, fail }); run.signal.addEventListener('abort', () => fail(Error('Stopped')), { once: true });
});
let missing = 0, changed = 0; const ended: string[] = [];
const open = (folder: string, extra: Partial<ConstructorParameters<typeof NodeBuildJobs>[0]> = {}) => new NodeBuildJobs({ root: path.join(root, folder), run: runner, access: async () => ({ missing, changed }), ended: (job, watched) => { ended.push(`${job.state}:${watched}`); }, ...extra });
const about = (workspaceId: string) => ({ workspaceId, request: `Build for ${workspaceId}`, model: 'fixture', effort: 'low' });
const part = (id: string): BuildEvent => ({ type: 'preview-part', part: { id } });
const watch = (jobs: NodeBuildJobs, id: string, after = 0) => {
  const events: BuildEvent[] = [], owner = new AbortController(), done = jobs.attach(id, after, event => { events.push(event); }, owner.signal);
  return { events, leave: () => owner.abort(), done, parts: () => events.filter(event => event.type === 'preview-part').map(event => (event.part as { id: string }).id) };
};
try {
  // A reload in the middle: the run goes on, the next screen gets everything, and a screen that comes back only the rest.
  const jobs = open('reload'), job = await jobs.start({ body: { request: 'x' }, screen: { draft: 'kept' } }, about('map-1'));
  const first = watch(jobs, job.id); await settle();
  await runs[0].run.resolved([{ id: 'rec-1', revision: 3 }], [{ id: 'rec-1', title: 'A', text: 'text' }]);
  runs[0].run.session!.opened('key-1', 'thread-1');
  runs[0].run.emit({ type: 'progress', stage: 'model', message: 'Writing the scene' });
  runs[0].run.emit({ type: 'progress', stage: 'model', message: 'Writing the scene' });
  runs[0].run.emit({ type: 'preview-start', header: {} }); runs[0].run.emit(part('a'));
  runs[0].run.emit({ type: 'progress', stage: 'model', message: 'Writing the scene', characters: 900 });
  await settle(); first.leave(); await first.done;
  assert.equal(runs[0].run.signal.aborted, false, 'a screen that goes does not stop the run');
  runs[0].run.emit(part('b'));
  const second = watch(jobs, job.id); await settle();
  assert.deepEqual(second.parts(), ['a', 'b']);
  assert.equal(second.events.filter(event => event.type === 'progress' && event.message === 'Writing the scene' && !event.characters).length, 1, 'a repeated line is kept once');
  assert.equal(second.events.at(-1)?.characters, 900, 'the newest count, once');
  const seen = Math.max(...first.events.map(event => Number(event.seq) || 0));
  const third = watch(jobs, job.id, seen); await settle(); assert.deepEqual(third.parts(), ['b'], 'only what came after');
  assert.deepEqual((await jobs.input(job.id, live)).screen, { draft: 'kept' });
  // One map tab has one Build; two tabs run at the same time.
  await assert.rejects(jobs.start({ body: {} }, about('map-1')), /already has a Build at work/);
  const other = await jobs.start({ body: {} }, about('map-2')); assert.equal(jobs.running, 2);
  // One waiting request for the Builds that no screen shows.
  const waitingEnd = jobs.ended([job.id, other.id], live);
  // A Stop that arrives before the larger request was read.
  const early = '11111111-2222-4333-8444-555555555555'; await jobs.stop(early); await assert.rejects(jobs.start({ body: {} }, { ...about('map-9'), id: early }), /Stopped/);
  await assert.rejects(jobs.start({ body: {} }, { ...about('map-9'), id: '../x' }), /already started/); assert.equal(jobs.running, 2);
  // Quit chose to finish in the background: told once, after the last one.
  let idle = 0; jobs.whenIdle(() => { idle++; });
  runs[0].finish({ spec: { title: 'Bridge' }, evidence: [] }); await second.done;
  assert.deepEqual([(await waitingEnd).ended.map(item => item.id), (await waitingEnd).gone], [[job.id], []]);
  assert.equal(second.events.at(-1)?.type, 'complete'); assert.equal(second.events.at(-1)?.kept, true); assert.equal(idle, 0);
  const folder = path.join(root, 'reload', job.id);
  assert.deepEqual((await fs.readdir(folder)).sort(), ['input.json', 'job.json', 'result.json'], 'geometry, record texts and the conversation go when the scene is there');
  // Stop is the person's: the run ends and nothing stays.
  const stopping = watch(jobs, other.id); await settle(); await jobs.stop(other.id); await stopping.done;
  assert.equal(stopping.events.at(-1)?.type, 'stopped'); assert.equal(idle, 1); assert.deepEqual((await fs.readdir(path.join(root, 'reload'))), [job.id]);
  // The app closed and opened again: the finished scene waits.
  const next = open('reload'), waiting = await next.list('map-1');
  assert.deepEqual([waiting.length, waiting[0].state, waiting[0].title, waiting[0].records], [1, 'done', 'Bridge', 1]);
  const after = watch(next, job.id); await after.done; assert.equal((after.events.at(-1)?.result as { spec: { title: string } }).spec.title, 'Bridge');
  // A withdrawn source hides the result; a changed one is told.
  missing = 1; await assert.rejects(watch(next, job.id).done, /One record that this Build used is no longer available/); await assert.rejects(next.input(job.id, live), /no longer available/);
  missing = 0; changed = 1; const told = watch(next, job.id); await told.done; assert.equal((told.events[0].job as { changedRecords: number }).changedRecords, 1); changed = 0;
  await next.remove(job.id); assert.deepEqual(await fs.readdir(path.join(root, 'reload')), []);

  // A crash: the record still says "running". The geometry is kept, and Continue goes on in the same conversation.
  const before = open('crash'), cut = await before.start({ body: { request: 'x' } }, about('map-1')), lost = runs.at(-1)!;
  await lost.run.resolved([{ id: 'rec-1', revision: 3 }], [{ id: 'rec-1', title: 'A', text: 'text' }]);
  lost.run.session!.opened('key-9', 'thread-9'); lost.run.emit({ type: 'preview-start', header: {} }); lost.run.emit(part('a')); lost.run.emit(part('b'));
  await new Promise(resolve => setTimeout(resolve, 2_150));
  await fs.appendFile(path.join(root, 'crash', cut.id, 'events.ndjson'), '{"type":"preview-part","part":{"id":"cu');
  const count = runs.length, restarted = open('crash'), [shown] = await restarted.list();
  assert.deepEqual([shown.state, shown.parts, shown.sameConversation], ['interrupted', 2, true]);
  const kept = watch(restarted, cut.id); await kept.done;
  assert.deepEqual(kept.parts(), ['a', 'b'], 'the line that the crash cut off is left out');
  assert.equal(kept.events.at(-1)?.interrupted, true); assert.equal(runs.length, count, 'nothing paid starts by itself');
  missing = 1; await assert.rejects(restarted.continue(cut.id, live), /no longer available/); missing = 0; assert.equal(runs.length, count);
  await Promise.all([restarted.continue(cut.id, live), restarted.continue(cut.id, live)]); await settle();
  assert.equal(runs.length, count + 1, 'two presses start it once');
  const again = runs.at(-1)!; assert.deepEqual(again.run.continued?.thread, { key: 'key-9', id: 'thread-9', evidence: [{ id: 'rec-1', title: 'A', text: 'text' }] });
  const going = watch(restarted, cut.id); await settle(); assert.deepEqual(going.parts(), ['a', 'b'], 'the earlier geometry stays until the new reply draws');
  again.run.emit({ type: 'preview-start', header: {} }); again.run.emit(part('c')); await settle();
  assert.deepEqual(going.events.slice(-3).map(event => event.type), ['reset', 'preview-start', 'preview-part']);
  const late = watch(restarted, cut.id); await settle(); assert.deepEqual(late.parts(), ['c']); late.leave();
  // The model connection breaks: interrupted again. Continue that cannot start keeps what is there.
  again.fail(Object.assign(Error('The connection to the model ended.'), { interrupted: true })); await going.done;
  assert.deepEqual([going.events.at(-1)?.interrupted, going.events.at(-1)?.sameConversation], [true, true]);
  await restarted.continue(cut.id, live); await settle(); runs.at(-1)!.fail(Error('Connect Codex first.')); await settle(); await settle();
  const [still] = await restarted.list(); assert.deepEqual([still.state, still.error, still.parts], ['interrupted', 'Connect Codex first.', 1]);
  // A refused scene is told to the screen that is there, and then goes; without a screen it waits for the next one.
  const refused = await restarted.start({ body: {} }, about('map-3')), told2 = watch(restarted, refused.id); await settle(); runs.at(-1)!.fail(Error('The scene could not be used.')); await told2.done; await settle();
  assert.equal(told2.events.at(-1)?.message, 'The scene could not be used.'); assert.equal((await restarted.list('map-3')).length, 0);
  await restarted.start({ body: {} }, about('map-3')); runs.at(-1)!.fail(Error('Refused.')); await settle(); await settle(); assert.equal((await restarted.list('map-3'))[0].state, 'failed');

  // A full disk never stops a paid run: the job says that it is not kept, works on, and is written when there is room again.
  let full = true;
  const small = { ...fs, writeFile: async (...args: Parameters<typeof fs.writeFile>) => { if (full) throw Object.assign(Error('no space'), { code: 'ENOSPC' }); return fs.writeFile(...args); }, appendFile: async (...args: Parameters<typeof fs.appendFile>) => { if (full) throw Object.assign(Error('no space'), { code: 'ENOSPC' }); return fs.appendFile(...args); } };
  const tight = open('full', { files: small as never }), one = await tight.start({ body: { request: 'x' } }, about('map-1')), view = watch(tight, one.id); await settle();
  assert.equal(one.kept, false); assert.equal(view.events.find(event => event.type === 'not-kept')?.reason, 'full');
  runs.at(-1)!.run.emit({ type: 'preview-start', header: {} }); runs.at(-1)!.run.emit(part('a')); runs.at(-1)!.finish({ spec: { title: 'Held' } }); await view.done;
  assert.equal(view.events.at(-1)?.kept, false); const back = watch(tight, one.id); await back.done; assert.equal((back.events.at(-1)?.result as { spec: { title: string } }).spec.title, 'Held', 'still there while the app is open');
  full = false; const two = await tight.start({ body: {} }, about('map-2')); assert.equal(two.kept, true); full = true; runs.at(-1)!.run.emit(part('z')); await tight.stop(two.id); full = false;
  const three = await tight.start({ body: {} }, about('map-4')); runs.at(-1)!.finish({ spec: { title: 'Room again' } }); await settle(); await settle(); assert.equal((await tight.list('map-4'))[0].kept, true); await tight.remove(three.id);

  // A read that fails now is no reason to remove a paid result: the folder stays, and the next start shows the Build. A
  // record of a newer app version stays too. Only a folder without a record of its own goes.
  const jobsRoot = path.join(root, 'unread'), first1 = open('unread'), paid = await first1.start({ body: { request: 'x' } }, about('map-1')); runs.at(-1)!.finish({ spec: { title: 'Paid' } }); await settle(); await settle();
  const newer = '22222222-2222-4222-8222-222222222222', empty = '33333333-3333-4333-8333-333333333333', foreign = '44444444-4444-4444-8444-444444444444';
  for (const [id, text] of [[newer, JSON.stringify({ version: 2, build: newer })], [empty, ''], [foreign, JSON.stringify({ version: 1, id: paid.id })]]) { await fs.mkdir(path.join(jobsRoot, id)); if (text) await fs.writeFile(path.join(jobsRoot, id, 'job.json'), text); }
  let failing = 'job.json', failures = 1;
  const flaky = { ...fs, readFile: async (...args: Parameters<typeof fs.readFile>) => { if (failures && String(args[0]).endsWith(path.join(paid.id, failing))) { failures--; throw Object.assign(Error('too many open files'), { code: 'EMFILE' }); } return fs.readFile(...args); },
    readdir: async (...args: Parameters<typeof fs.readdir>) => { if (failures && failing === 'list') { failures--; throw Object.assign(Error('denied'), { code: 'EACCES' }); } return fs.readdir(...args); } };
  assert.deepEqual(await open('unread', { files: flaky as never }).list(), [], 'skipped in this run'); assert.equal(failures, 0);
  assert.deepEqual((await fs.readdir(jobsRoot)).sort(), [paid.id, newer].sort());
  const reopened = open('unread', { files: flaky as never }); assert.deepEqual((await reopened.list()).map(item => item.title), ['Paid']);
  failing = 'result.json'; failures = 1; await assert.rejects(watch(reopened, paid.id).done, /still kept. Try again/); const readAgain = watch(reopened, paid.id); await readAgain.done; assert.equal(readAgain.events.at(-1)?.type, 'complete');
  failing = 'list'; failures = 1; const asked = open('unread', { files: flaky as never }); await assert.rejects(asked.list(), /still kept/); assert.equal((await asked.list()).length, 1, 'the next question reads the folder again');

  // A folder that cannot be read stops no new Build, and reading it later does not take a running one for an interrupted one.
  failing = 'list'; failures = 1; const blind = open('unread', { files: flaky as never }), started = await blind.start({ body: { request: 'x' } }, about('map-9')), sight = watch(blind, started.id); await settle();
  assert.deepEqual((await blind.list()).map(item => item.state).sort(), ['done', 'running']); runs.at(-1)!.finish({ spec: { title: 'Blind' } }); await sight.done; assert.equal(sight.events.at(-1)?.type, 'complete'); await blind.remove(started.id);

  // The app ends in order: the parts of the last two seconds are written, and the next start offers to go on.
  let changes = 0; const leaving = open('leaving', { changed: () => { changes++; } }), open1 = await leaving.start({ body: {} }, about('map-1')); const leftRun = runs.at(-1)!; await settle();
  leftRun.run.emit({ type: 'preview-start', header: {} }); leftRun.run.emit(part('a')); leaving.end(); leftRun.fail(Error('The engine was closed.')); await settle();
  assert.equal(changes, 1); const [asLeft] = await open('leaving').list(); assert.deepEqual([asLeft.id, asLeft.state, asLeft.parts, asLeft.error], [open1.id, 'interrupted', 1, 'The app closed before this Build was done.']);

  // Bounds: the oldest that does not run goes first; an old one goes by age.
  let clock = 1; const many = open('bounds', { now: () => clock });
  for (let index = 0; index < MAX_JOBS + 3; index++) { clock++; await many.start({ body: {} }, about(`tab-${index}`)); runs.at(-1)!.finish({ spec: { title: String(index) } }); await settle(); }
  const left = await many.list(); assert.equal(left.length, MAX_JOBS); assert.equal(left.at(-1)?.workspaceId, 'tab-3');
  clock += 15 * 24 * 60 * 60_000; await many.start({ body: {} }, about('new')); assert.deepEqual((await many.list()).map(item => item.workspaceId), ['new']);
  assert.ok(ended.includes('done:true') && ended.includes('done:false'), 'the shell learns whether a screen saw the end');
  console.log('Build jobs: reload, two tabs, stop, quit, crash, continue, withdrawn source, full disk and bounds passed. No model calls.');
} catch (error) { console.error(error); process.exitCode = 1; }
for (const item of runs) item.finish({});
await settle(); await settle(); await fs.rm(root, { recursive: true, force: true });
process.exit();
