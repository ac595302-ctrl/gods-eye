import { randomUUID } from 'node:crypto';
import fsSync from 'node:fs';
import nodeFs from 'node:fs/promises';
import path from 'node:path';
import type { NodeBuildJob, NodeBuildJobState, NodeBuildScreen } from '../../../shared/nodeBuildJob';

/** Neural Map Builds that belong to the server, so that a reload, another feature or a closed window does not lose a paid
 * run (21 December 2026; before that a run belonged to the request that asked for it).
 *
 * Owner: this class. Place: `node-builds/<id>/` in the app's data folder.
 *   job.json       state, prompt, model, source record IDs with their revisions, times
 *   input.json     what the run was given, and the map tab's unsaved scene
 *   evidence.json  the record texts of that model conversation; it goes with the conversation
 *   events.ndjson  the received valid geometry (while it runs, and after an interruption)
 *   result.json    the finished scene
 *   native/        the model conversation, only while it can still go on
 * Bounds: MAX_JOBS, MAX_BYTES and MAX_AGE; the oldest that does not run goes first. A job also goes when its construct is
 * saved, cleared or replaced. Clean-up runs when a Build starts; there is no timer at rest.
 * Recovery: a record that still says "running" when the server starts was cut off. It shows as interrupted with its
 * geometry and waits for Continue; nothing paid starts by itself.
 * It is a journal of runs, not a store of research: a construct is kept by saving it to Unified Memory. */
export const MAX_JOBS = 24;
export const MAX_BYTES = 256 * 1024 * 1024;
export const MAX_AGE = 14 * 24 * 60 * 60_000;
/** Received geometry that is kept for a later screen; the same bound as one reply stream. */
const MAX_EVENT_BYTES = 4 * 1024 * 1024;
const WRITE_DELAY = 2_000;
const JOB_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export interface BuildEvent { type: string; [key: string]: unknown }
type StoredEvent = BuildEvent & { seq: number };
interface JobRecord extends Omit<NodeBuildJob, 'records' | 'changedRecords' | 'sameConversation'> {
  version: 1;
  /** The records whose text or links the model was given, with their revisions at that time. */
  sources: Array<{ id: string; revision: number }>;
  /** The model conversation that can go on: its folder key and its own ID. */
  thread?: { key: string; id: string };
}
/** What was asked, and the map tab's own state. */
export interface BuildInput { body: unknown; screen?: NodeBuildScreen }
export type BuildEvidence = Array<{ id: string; title: string; text: string }>;
export interface BuildRun {
  job: { id: string; request: string };
  input: BuildInput;
  /** Set when an interrupted run goes on. `thread` is there when the model conversation can be opened again. */
  continued?: { thread?: { key: string; id: string; evidence: BuildEvidence }; sources: Array<{ id: string; revision: number }> };
  /** Where the model conversation lives while the job can still go on; absent for a run without a job. */
  session?: { directory: string; opened(key: string, id: string): void };
  signal: AbortSignal;
  emit(event: BuildEvent): void;
  /** Called once the sources are known and before any model request. */
  resolved(sources: Array<{ id: string; revision: number }>, evidence: BuildEvidence): Promise<void>;
}
/** Runs one Build. Throws an Error; `interrupted: true` on it means the model connection broke and the run can go on. */
export type BuildRunner = (run: BuildRun) => Promise<Record<string, unknown>>;
export interface AccessCheck { missing: number; changed: number }

interface ActiveRun {
  record: JobRecord; input: BuildInput; controller: AbortController; events: StoredEvent[]; bytes: number; seq: number;
  /** The latest character count: sent to screens, never stored. */
  counter?: BuildEvent;
  listeners: Set<(event: BuildEvent) => void>;
  unwritten: string; timer?: NodeJS.Timeout; writing: Promise<void>; clearFirst: boolean; replaceFile: boolean; finished: Promise<void>;
}
type Files = Pick<typeof nodeFs, 'mkdir' | 'writeFile' | 'appendFile' | 'rename' | 'rm' | 'readFile' | 'readdir' | 'stat'>;

export class BuildJobError extends Error { constructor(readonly status: number, message: string) { super(message); } }

export class NodeBuildJobs {
  private readonly records = new Map<string, JobRecord>();
  private readonly active = new Map<string, ActiveRun>();
  /** Jobs that could not be written (a full disk): held here while the app is open. */
  private readonly held = new Map<string, { input: BuildInput; events: StoredEvent[]; result?: unknown }>();
  private loading?: Promise<void>;
  private readonly idle = new Set<() => void>();
  /** Map tabs whose Build is starting: two presses start one. */
  private readonly starting = new Set<string>();
  /** Runs that were stopped before their (larger) request was read, newest last. */
  private readonly stoppedEarly = new Set<string>();
  private readonly ends = new Set<() => void>();
  private closing = false;
  private readonly root: string; private readonly files: Files; private readonly now: () => number;
  constructor(private readonly options: { root: string; run: BuildRunner; access(ids: Array<{ id: string; revision: number }>, signal: AbortSignal): Promise<AccessCheck>; files?: Files; now?: () => number; ended?(job: NodeBuildJob, watched: boolean): void; changed?(): void }) {
    this.root = options.root; this.files = options.files || nodeFs; this.now = options.now || Date.now;
  }
  private folder(id: string) { return path.join(this.root, id); }
  /** The records are read once, when a screen first asks: nothing is read at start-up. */
  private load() {
    return this.loading ||= (async () => {
      const names = await this.files.readdir(this.root).catch(error => { if (absent(error)) return [] as string[]; throw unread(); });
      for (const name of names as string[]) {
        // One that this run started while the folder could not be read is known better here.
        if (!JOB_ID.test(name) || this.records.has(name)) continue;
        try {
          const record = await this.readJson<JobRecord>(name, 'job.json');
          // A record of a newer app version is not this one's to remove.
          if (typeof record?.version === 'number' && record.version !== 1) continue;
          // No record, or not one of this folder: nothing in it can be opened again.
          if (record?.version !== 1 || record.id !== name) { await this.files.rm(this.folder(name), { recursive: true, force: true }).catch(() => {}); continue; }
          if (record.state === 'running') {
            record.state = 'interrupted'; record.endedAt = this.now(); record.error = 'The app closed before this Build was done.';
            record.parts = (await this.readEvents(name)).filter(isGeometry).length;
          }
          this.records.set(name, record);
        } catch { /* A read that fails now (too many open files, a permission, the disk) says nothing about the Build: it stays, and the next start reads it again. */ }
      }
    })().catch(error => { this.loading = undefined; throw error; });
  }
  /** A Build that is known here needs no folder. */
  private async known(id: string) { if (!this.records.has(id)) await this.load(); return this.records.get(id); }
  private view(record: JobRecord): NodeBuildJob {
    const { version: _version, sources, thread, ...job } = record;
    return { ...job, records: sources.length, sameConversation: record.state === 'interrupted' && Boolean(thread) && record.kept };
  }
  async list(workspaceId?: string): Promise<NodeBuildJob[]> {
    await this.load();
    return [...this.records.values()].filter(record => !workspaceId || record.workspaceId === workspaceId).sort((a, b) => b.startedAt - a.startedAt).map(record => this.view(record));
  }
  get running() { return this.active.size; }
  /** False when one that runs could not be stored. */
  get kept() { return [...this.active.values()].every(run => run.record.kept); }

  /** Starts a run. The earlier finished job of the same map tab goes: the tab shows one Build. */
  async start(input: BuildInput, asked: { id?: string; workspaceId: string; request: string; model: string; effort: string }): Promise<NodeBuildJob> {
    // A folder that cannot be read stops no new Build: it runs, says that it is not kept, and the next question reads again.
    await this.load().catch(() => {});
    const { id = randomUUID(), ...about } = asked;
    if (!JOB_ID.test(id) || this.records.has(id)) throw new BuildJobError(400, 'This Build was already started.');
    if (this.stoppedEarly.delete(id)) throw new BuildJobError(409, 'Stopped.');
    const same = [...this.records.values()].filter(record => record.workspaceId === about.workspaceId);
    if (this.starting.has(about.workspaceId) || same.some(record => this.active.has(record.id))) throw new BuildJobError(409, 'This map already has a Build at work. Stop it, or wait until it is done.');
    this.starting.add(about.workspaceId);
    try { for (const record of same) await this.remove(record.id); await this.trim(); } finally { this.starting.delete(about.workspaceId); }
    const record: JobRecord = { version: 1, id, ...about, state: 'running', startedAt: this.now(), parts: 0, kept: true, sources: [] };
    this.records.set(record.id, record);
    const run = this.open(record, input, []);
    await this.store(run, async () => {
      await this.files.mkdir(this.folder(record.id), { recursive: true, mode: 0o700 });
      await this.write(record.id, 'input.json', JSON.stringify(input));
      await this.saveRecord(record);
    });
    this.begin(run);
    return this.view(record);
  }
  /** One press on Continue. The sources are checked again before anything is sent. */
  async continue(id: string, signal: AbortSignal): Promise<NodeBuildJob> {
    const record = await this.known(id);
    if (!record) throw new BuildJobError(404, 'This Build is no longer kept.');
    if (this.active.has(id)) return this.view(record);
    if (record.state !== 'interrupted') throw new BuildJobError(409, 'This Build has ended.');
    const checked = await this.options.access(record.sources, signal);
    if (checked.missing) throw withdrawn(checked.missing);
    const held = this.held.get(id), input = held?.input || await this.readJson<BuildInput>(id, 'input.json');
    if (!input) throw new BuildJobError(410, 'What this Build was given is no longer on this computer. Start it again from the prompt.');
    const events = held?.events || await this.readEvents(id);
    // Several clicks, or two windows, start it once: nothing waits between this line and `open`.
    if (this.active.has(id)) return this.view(record);
    const run = this.open(record, input, events);
    record.state = 'running'; delete record.error; delete record.endedAt;
    // The geometry stays on the screen until the new reply draws its first part.
    run.clearFirst = true;
    await this.store(run, () => this.saveRecord(record));
    const evidence = record.thread && record.kept ? await this.readJson<BuildEvidence>(id, 'evidence.json') : null;
    this.begin(run, { ...(record.thread && evidence ? { thread: { ...record.thread, evidence } } : {}), sources: record.sources });
    return this.view(record);
  }
  private open(record: JobRecord, input: BuildInput, events: StoredEvent[]): ActiveRun {
    const run: ActiveRun = { record, input, controller: new AbortController(), events, bytes: events.reduce((sum, event) => sum + JSON.stringify(event).length, 0), seq: events.at(-1)?.seq || 0,
      listeners: new Set(), unwritten: '', writing: Promise.resolve(), clearFirst: false, replaceFile: false, finished: Promise.resolve() };
    this.active.set(record.id, run); this.options.changed?.();
    return run;
  }
  private begin(run: ActiveRun, continued?: BuildRun['continued']) {
    const { record } = run;
    // What was received in the last two seconds is written when the process ends in order (Quit, an update).
    const last = () => this.end();
    process.once('exit', last);
    run.finished = this.execute(run, continued).finally(() => { process.off('exit', last); });
  }
  private async execute(run: ActiveRun, continued?: BuildRun['continued']) {
    const { record } = run;
    let state: NodeBuildJobState | 'stopped' = 'done', result: Record<string, unknown> | undefined, failure: unknown;
    try {
      result = await this.options.run({ job: record, input: run.input, continued, signal: run.controller.signal, emit: event => this.emit(run, event),
        session: { directory: path.join(this.folder(record.id), 'native'), opened: (key, id) => { if (record.thread?.id === id) return; record.thread = { key, id }; void this.store(run, () => this.saveRecord(record)); } },
        resolved: async (sources, evidence) => { record.sources = sources; delete record.thread; await this.store(run, async () => { await this.write(record.id, 'evidence.json', JSON.stringify(evidence)); await this.saveRecord(record); }); } });
      run.controller.signal.throwIfAborted();
    } catch (error) { failure = error; // A Continue that could not start leaves the earlier geometry, and can be pressed again.
      state = run.controller.signal.aborted ? 'stopped' : (error as { interrupted?: boolean })?.interrupted || run.clearFirst ? 'interrupted' : 'failed'; }
    // The process is ending: the record keeps "running", so the next start shows it as interrupted.
    if (this.closing) return;
    clearTimeout(run.timer); run.timer = undefined;
    record.endedAt = this.now();
    if (state === 'stopped') { this.active.delete(record.id); await this.drop(record.id); this.close(run, { type: 'stopped' }); return; }
    record.state = state;
    if (state !== 'interrupted') delete record.thread;
    if (failure) record.error = (failure instanceof Error ? failure.message : 'The scene could not be written.').slice(0, 600);
    const title = (result?.spec as { title?: unknown } | undefined)?.title;
    if (typeof title === 'string') record.title = title.slice(0, 200);
    await this.finishFiles(run, result);
    this.active.delete(record.id);
    const error = failure as { diagnostic?: unknown; sourceBlock?: unknown } | undefined;
    const watched = run.listeners.size > 0;
    this.options.ended?.(this.view(record), watched);
    if (result) this.close(run, { type: 'complete', result, kept: record.kept });
    else this.close(run, { type: 'error', message: record.error, diagnostic: error?.diagnostic, sourceBlock: error?.sourceBlock, ...(state === 'interrupted' ? { interrupted: true, sameConversation: this.view(record).sameConversation } : {}) });
    // A failed Build has nothing to go on from. A screen that was there has shown why; otherwise the next one does.
    if (state === 'failed' && watched) await this.remove(record.id);
  }
  /** The result first, then the record, then what is no longer needed: a crash in between loses nothing. */
  private async finishFiles(run: ActiveRun, result?: Record<string, unknown>) {
    const { record } = run, id = record.id;
    await run.writing;
    const complete = async () => {
      await this.files.mkdir(this.folder(id), { recursive: true, mode: 0o700 });
      await this.write(id, 'input.json', JSON.stringify(run.input));
      if (result) await this.write(id, 'result.json', JSON.stringify(result));
      else await this.write(id, 'events.ndjson', run.events.map(event => JSON.stringify(event) + '\n').join(''));
      await this.saveRecord({ ...record, kept: true });
    };
    try {
      if (!record.kept) await complete();
      else {
        if (result) await this.write(id, 'result.json', JSON.stringify(result));
        else await this.flush(run);
        await this.saveRecord(record);
      }
      record.kept = true;
      this.held.delete(id);
      if (result || record.state === 'failed') for (const name of ['native', 'events.ndjson', 'evidence.json']) await this.files.rm(path.join(this.folder(id), name), { recursive: true, force: true }).catch(() => {});
    } catch { record.kept = false; this.held.set(id, { input: run.input, events: result ? [] : run.events, result }); }
  }
  private close(run: ActiveRun, event: BuildEvent) {
    const listeners = [...run.listeners]; run.listeners.clear(); this.options.changed?.();
    for (const listener of listeners) listener(event);
    for (const ended of [...this.ends]) ended();
    if (!this.active.size) { for (const done of this.idle) done(); this.idle.clear(); }
  }
  private emit(run: ActiveRun, event: BuildEvent) {
    if (run.controller.signal.aborted) return;
    if (event.type === 'progress' && event.characters !== undefined) { run.counter = event; for (const listener of run.listeners) listener(event); return; }
    if (event.type === 'progress' && run.events.some(item => item.type === 'progress' && item.message === event.message)) { for (const listener of run.listeners) listener(event); return; }
    if (run.clearFirst && event.type === 'preview-start') {
      run.clearFirst = false; run.events = []; run.bytes = 0; run.record.parts = 0; run.unwritten = ''; run.replaceFile = true;
      this.add(run, { type: 'reset' });
    }
    this.add(run, event);
  }
  private add(run: ActiveRun, event: BuildEvent) {
    const stored: StoredEvent = { ...event, seq: ++run.seq }, line = JSON.stringify(stored) + '\n';
    if (isGeometry(stored)) run.record.parts++;
    if (run.bytes + line.length <= MAX_EVENT_BYTES) {
      run.events.push(stored); run.bytes += line.length; run.unwritten += line;
      // One write for all that arrived in two seconds; no timer when nothing arrives.
      if (!run.timer) { run.timer = setTimeout(() => { run.timer = undefined; void this.store(run, () => this.flush(run)); }, WRITE_DELAY); run.timer.unref?.(); }
    }
    for (const listener of run.listeners) listener(stored);
  }
  private async flush(run: ActiveRun) {
    if (!run.unwritten) return;
    const text = run.unwritten, file = path.join(this.folder(run.record.id), 'events.ndjson'); run.unwritten = '';
    if (run.replaceFile) { run.replaceFile = false; await this.files.writeFile(file, text, { mode: 0o600 }); }
    else await this.files.appendFile(file, text, { mode: 0o600 });
  }
  /** Writes one after the other. A write that fails never stops the paid run: the job says that it is not kept. */
  private store(run: ActiveRun, work: () => Promise<void>) {
    return run.writing = run.writing.then(async () => {
      if (!run.record.kept || this.active.get(run.record.id) !== run) return;
      try { await work(); }
      catch (error) {
        run.record.kept = false; this.options.changed?.();
        const full = ['ENOSPC', 'EDQUOT'].includes((error as NodeJS.ErrnoException)?.code || '');
        this.add(run, { type: 'not-kept', reason: full ? 'full' : 'write' });
      }
    });
  }
  private async write(id: string, name: string, text: string) {
    const file = path.join(this.folder(id), name), next = `${file}.next`;
    await this.files.writeFile(next, text, { mode: 0o600 });
    await this.files.rename(next, file);
  }
  private saveRecord(record: JobRecord) { return this.write(record.id, 'job.json', JSON.stringify(record)); }
  /** Null when the file is not there or is not JSON. Every other error is thrown: the file can still be good. */
  private async readJson<T>(id: string, name: string): Promise<T | null> {
    const text = await this.readText(id, name);
    try { return text === null ? null : JSON.parse(text) as T; } catch { return null; }
  }
  private async readText(id: string, name: string): Promise<string | null> {
    try { return String(await this.files.readFile(path.join(this.folder(id), name), 'utf8')); }
    catch (error) { if (absent(error)) return null; throw unread(); }
  }
  private async readEvents(id: string): Promise<StoredEvent[]> {
    const text = await this.readText(id, 'events.ndjson') || '';
    // The last line can be cut off by a crash; it is left out.
    return text.split('\n').flatMap(line => { try { return line ? [JSON.parse(line) as StoredEvent] : []; } catch { return []; } });
  }

  /** The access check of every attach: a withdrawn source hides the result and its geometry. */
  private async readable(record: JobRecord, signal: AbortSignal): Promise<NodeBuildJob> {
    const checked = record.sources.length ? await this.options.access(record.sources, signal) : { missing: 0, changed: 0 };
    if (checked.missing) throw withdrawn(checked.missing);
    return { ...this.view(record), ...(checked.changed ? { changedRecords: checked.changed } : {}) };
  }
  /** The job with the map tab's unsaved scene and what the run was given. */
  async input(id: string, signal: AbortSignal): Promise<{ job: NodeBuildJob; screen?: NodeBuildScreen; body: unknown }> {
    const record = await this.known(id);
    if (!record) throw new BuildJobError(404, 'This Build is no longer kept.');
    const job = await this.readable(record, signal), input = this.active.get(id)?.input || this.held.get(id)?.input || await this.readJson<BuildInput>(id, 'input.json');
    if (!input) throw new BuildJobError(410, 'What this Build was given is no longer on this computer.');
    return { job, screen: input.screen, body: input.body };
  }
  /** Everything after `after`, then what arrives, until the job ends or the screen goes. */
  async attach(id: string, after: number, send: (event: BuildEvent) => void, signal: AbortSignal): Promise<void> {
    const record = await this.known(id);
    if (!record) throw new BuildJobError(404, 'This Build is no longer kept.');
    const job = await this.readable(record, signal);
    signal.throwIfAborted();
    send({ type: 'job', job });
    const run = this.active.get(id);
    if (run) {
      for (const event of run.events) if (event.seq > after) send(event);
      if (run.counter) send(run.counter);
      await new Promise<void>(resolve => {
        const listener = (event: BuildEvent) => { send(event); if (['complete', 'error', 'stopped'].includes(event.type)) resolve(); };
        run.listeners.add(listener);
        signal.addEventListener('abort', () => { run.listeners.delete(listener); resolve(); }, { once: true });
      });
      return;
    }
    const held = this.held.get(id);
    if (record.state === 'done') {
      const result = held?.result || await this.readJson<unknown>(id, 'result.json');
      if (result) send({ type: 'complete', result, kept: record.kept });
      else send({ type: 'error', message: 'The finished scene is no longer on this computer. Build it again.' });
      return;
    }
    for (const event of held?.events || await this.readEvents(id)) if (event.seq > after) send(event);
    send({ type: 'error', message: record.error || 'The Build stopped.', ...(record.state === 'interrupted' ? { interrupted: true, sameConversation: job.sameConversation } : {}) });
  }
  /** Answers when one of these jobs no longer runs, with every one that ended: one waiting request for all the Builds
   * that no screen shows. A job that is gone is left out of the answer's list and named in `gone`. */
  async ended(ids: string[], signal: AbortSignal): Promise<{ ended: NodeBuildJob[]; gone: string[] }> {
    if (ids.some(id => !this.records.has(id))) await this.load();
    const read = () => ({ ended: ids.flatMap(id => { const record = this.records.get(id); return record && !this.active.has(id) ? [this.view(record)] : []; }), gone: ids.filter(id => !this.records.has(id)) });
    for (;;) {
      const now = read();
      if (now.ended.length || now.gone.length || signal.aborted) return now;
      await new Promise<void>(resolve => { const go = () => { this.ends.delete(go); signal.removeEventListener('abort', go); resolve(); }; this.ends.add(go); signal.addEventListener('abort', go, { once: true }); });
    }
  }
  /** The person's Stop: the run ends and the job goes. */
  async stop(id: string) {
    await this.known(id);
    const run = this.active.get(id);
    if (!run && !this.records.has(id) && JOB_ID.test(id)) { this.stoppedEarly.add(id); while (this.stoppedEarly.size > 50) this.stoppedEarly.delete(this.stoppedEarly.values().next().value!); return; }
    if (run) { run.controller.abort(); await run.finished; } else await this.remove(id);
  }
  /** Saved, cleared or replaced. A running job must be stopped first. */
  async remove(id: string) { await this.known(id); if (!this.active.has(id)) await this.drop(id); }
  private async drop(id: string) {
    this.records.delete(id); this.held.delete(id);
    await this.files.rm(this.folder(id), { recursive: true, force: true }).catch(() => {});
  }
  private async trim() {
    const waiting = [...this.records.values()].filter(record => !this.active.has(record.id) && record.state !== 'running').sort((a, b) => a.startedAt - b.startedAt);
    const sizes = new Map<string, number>();
    for (const record of waiting) sizes.set(record.id, await this.size(this.folder(record.id)));
    let bytes = [...sizes.values()].reduce((sum, size) => sum + size, 0), count = this.records.size + 1;
    for (const record of waiting) {
      if (count <= MAX_JOBS && bytes <= MAX_BYTES && this.now() - (record.endedAt || record.startedAt) <= MAX_AGE) continue;
      await this.drop(record.id); count--; bytes -= sizes.get(record.id) || 0;
    }
  }
  private async size(folder: string): Promise<number> {
    let total = 0;
    for (const name of await this.files.readdir(folder).catch(() => [] as string[]) as string[]) {
      const file = path.join(folder, name), stat = await this.files.stat(file).catch(() => null);
      total += stat?.isDirectory() ? await this.size(file) : stat?.size || 0;
    }
    return total;
  }
  /** The app ends in order: what arrived is written, and the record keeps "running", so the next start offers to go on. */
  end() {
    if (this.closing) return;
    this.closing = true;
    for (const run of this.active.values()) {
      if (!run.record.kept || !run.unwritten) continue;
      const file = path.join(this.folder(run.record.id), 'events.ndjson');
      try { if (run.replaceFile) fsSync.writeFileSync(file, run.unwritten); else fsSync.appendFileSync(file, run.unwritten); run.unwritten = ''; } catch { /* the earlier parts are kept */ }
    }
  }
  /** Quit chose "finish in the background": called once when no Build runs. */
  whenIdle(done: () => void) { if (!this.active.size) done(); else this.idle.add(done); return () => { this.idle.delete(done); }; }
}
const absent = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';
const unread = () => new BuildJobError(503, 'This computer could not read the Build just now. It is still kept. Try again.');
const isGeometry = (event: BuildEvent) => event.type === 'preview-part' || event.type === 'preview-point';
const withdrawn = (missing: number) => new BuildJobError(403, `${missing === 1 ? 'One record that this Build used is' : `${missing} records that this Build used are`} no longer available, so the result stays hidden. Build again from the current records, or remove this Build.`);
