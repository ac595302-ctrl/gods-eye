import fs from 'node:fs';
import path from 'node:path';
import { refusedPlace } from '../../../datasets/server/datasetSources';
import type { OriginalKind } from '../../originals/shared/originalKinds';
import type { SeenSteps, Step } from '../shared/sharedLog';
import type { StartMark } from '../shared/stepStore';
import { cleanWords, isPersonId, TOGETHER_NAME } from '../shared/togetherContract';
import { failure, readPerson, type TogetherSession, type Wire } from './togetherSession';
import { stepLines, stepsInLines, unpackStart, writeWhole } from './togetherStore';

/** Editing together through a folder that both can open (22 Dec 2026): one kept in step by a cloud program, or a share
 * on the network. Nobody needs a server or an account. Each app writes only files with its own name, so two of them
 * never write the same one:
 *   about.json                    what is shared here, written once
 *   start-<clock>-<app>.json      the document as everyone settled it up to there; a later one takes its place
 *   <app>.steps-<n>.jsonl         the app's own changes, only added to, a new file at 1 MB
 *   <app>.person.json             who it is, what it has and where it is, at most every 15 s
 * Owner: whoever makes the folder. Bound: 1 MB a file; files that a new start holds are deleted by the app that wrote
 * them. Recovery: every app keeps all changes itself and writes what is missing here again. The folder is read while
 * a window shows the document: when the system says that it changed, and every 3 s (10 s when nobody else is here). */
const SEGMENT = 1024 * 1024, READ_MOST = 64 * 1024 * 1024, PERSON_EVERY = 15_000, SIGN = 5 * 60_000, HERE = 6 * 60_000, FILES = 5_000;
const ENDING = '.together';
export type About = { app: 'together'; version: 1; session: string; kind: OriginalKind; title: string; by: string; at: number };

const words = (error: unknown) => {
  const { code } = error as NodeJS.ErrnoException;
  if (code === 'ENOENT' || code === 'ENOTDIR') return 'The shared folder is not there now.';
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return 'This computer may not write in the shared folder.';
  if (code === 'ENOSPC' || code === 'EDQUOT') return 'The shared folder is full.';
  return 'The shared folder cannot be reached now.';
};
/** The real place of a folder the person chose. */
export async function sharedPlace(input: string): Promise<string> {
  if (!path.isAbsolute(input)) throw failure('Choose a folder on this computer first.');
  let real: string;
  try { real = await fs.promises.realpath(path.resolve(input)); } catch (error) { throw failure((error as NodeJS.ErrnoException).code === 'ENOENT' ? 'That folder is not there.' : words(error), 404); }
  const refused = await refusedPlace(real, 'shared from this app');
  if (refused) throw failure(refused, 403);
  if (!(await fs.promises.stat(real)).isDirectory()) throw failure('Choose a folder, not a file.');
  return real;
}
async function readAbout(folder: string): Promise<About | null> {
  try {
    const file = path.join(folder, 'about.json'), stat = await fs.promises.lstat(file);
    if (!stat.isFile() || stat.size > 10_000) return null;
    const about = JSON.parse(await fs.promises.readFile(file, 'utf8')) as About;
    if (about?.app !== 'together' || !isPersonId(about.session) || !['sheet', 'document', 'deck'].includes(about.kind)) return null;
    if (about.version !== 1) throw failure('This shared document was made with a newer version of the app. Update the app to open it.', 422);
    return { ...about, title: cleanWords(about.title, 200) || 'Untitled', by: cleanWords(about.by, TOGETHER_NAME) };
  } catch (error) { if ((error as { statusCode?: number }).statusCode) throw error; return null; }
}
/** The shared document in a folder: the folder itself, or the one shared document that it holds. */
export async function findShared(input: string): Promise<{ folder: string; about: About }> {
  const place = await sharedPlace(input), own = await readAbout(place);
  if (own) return { folder: place, about: own };
  const found: Array<{ folder: string; about: About }> = [];
  for (const entry of await fs.promises.readdir(place, { withFileTypes: true })) if (entry.isDirectory() && entry.name.endsWith(ENDING)) { const folder = path.join(place, entry.name), about = await readAbout(folder); if (about) found.push({ folder, about }); }
  if (!found.length) throw failure('There is no shared document in this folder. If it was just shared, wait until your cloud program has brought it here.', 404);
  if (found.length > 1) throw failure(`This folder holds ${found.length} shared documents. Open the one you want: ${found.map(item => path.basename(item.folder)).join(', ')}.`, 409);
  return found[0];
}
/** Makes the folder of a new shared document in the one the person chose. */
export async function makeShared(input: string, about: About, start: Buffer, mark: StartMark, self: string): Promise<string> {
  const place = await sharedPlace(input), name = about.title.replace(/[\\/:*?"<>|\p{Cc}\s]+/gu, ' ').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 80) || 'Document';
  for (let n = 1; n < 100; n++) {
    const folder = path.join(place, `${name}${n > 1 ? ` ${n}` : ''}${ENDING}`);
    try { await fs.promises.mkdir(folder); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue; throw failure(words(error), 422); }
    try { await writeWhole(path.join(folder, startName(mark, self)), start); await writeWhole(path.join(folder, 'about.json'), JSON.stringify(about)); }
    catch (error) { await fs.promises.rm(folder, { recursive: true, force: true }); throw failure(words(error), 422); }
    return folder;
  }
  throw failure('This folder holds too many shared documents of this name.', 409);
}
const startName = (mark: StartMark, self: string) => `start-${mark.floor?.t ?? 0}-${self}.json`;
const START = /^start-(\d{1,15})-([a-z0-9]{8,40})\.json$/, STEPS = /^([a-z0-9]{8,40})\.steps-(\d{1,6})\.jsonl$/, PERSON = /^([a-z0-9]{8,40})\.person\.json$/;
const startsIn = (names: readonly string[], from = 0) => names.flatMap(name => { const at = START.exec(name); return at && Number(at[1]) >= from ? [{ name, t: Number(at[1]) }] : []; }).sort((a, b) => b.t - a.t || (a.name < b.name ? -1 : 1));
/** The latest start that is there completely. */
export async function latestStart(folder: string): Promise<Buffer> {
  for (const { name } of startsIn(await fs.promises.readdir(folder))) { const bytes = await readPlain(path.join(folder, name)); if (bytes && unpackStart(bytes)) return bytes; }
  throw failure('The shared document is not in this folder yet. Wait until your cloud program has brought it here, then try again.', 409);
}
async function readPlain(file: string, from = 0): Promise<Buffer | null> {
  const stat = await fs.promises.lstat(file).catch(() => null);
  if (!stat?.isFile() || stat.size > READ_MOST) return null;
  const handle = await fs.promises.open(file, 'r');
  try { const bytes = Buffer.alloc(Math.max(0, stat.size - from)); let at = 0; while (at < bytes.length) { const { bytesRead } = await handle.read(bytes, at, bytes.length - at, from + at); if (!bytesRead) break; at += bytesRead; } return bytes.subarray(0, at); } finally { await handle.close(); }
}

export class FolderWire implements Wire {
  private readonly folder: string;
  private readonly read = new Map<string, { size: number; mtimeMs: number; at: number }>();
  /** My own files of steps: how far each goes, by name. */
  private readonly own = new Map<number, SeenSteps>();
  private sent: SeenSteps = {};
  private segment = 1; private size = 0; private known = false;
  private work: Promise<void> = Promise.resolve();
  private timer?: NodeJS.Timeout; private soon?: NodeJS.Timeout; private watcher?: fs.FSWatcher;
  private on = false; private personAt = 0; private personText = ''; private broken?: string;
  private readonly starts = new Set<string>();

  constructor(private readonly session: TogetherSession, private readonly options: { now(): number; every: number }) { this.folder = session.link.folder!; }
  private file(name: string) { return path.join(this.folder, name); }
  private get self() { return this.session.link.self; }

  async open() {
    this.on = true;
    await this.turn();
    if (!this.on) return;
    try { this.watcher = fs.watch(this.folder, () => this.wake(150)); this.watcher.on('error', () => { this.watcher?.close(); this.watcher = undefined; }); } catch { /* a network share may not say what changed: the timer does */ }
  }
  /** One round: what is missing there is written, what is new there is read. */
  private turn(): Promise<void> {
    clearTimeout(this.timer); clearTimeout(this.soon); this.soon = undefined;
    this.work = this.work.then(async () => {
      try { await this.push(); await this.pull(); await this.writePerson(); this.session.lineIs('on'); }
      catch (error) { this.known = false; this.session.lineIs('off', (error as { statusCode?: number }).statusCode ? (error as Error).message : words(error)); }
    });
    return this.work.then(() => { if (this.broken) { void this.session.end(this.broken); return; } if (!this.on) return; const others = [...this.session.people.values()].some(person => person.here); this.timer = setTimeout(() => { void this.turn(); }, others ? this.options.every : this.options.every * 3); this.timer.unref(); });
  }
  private wake(after: number) { if (this.on) this.soon ??= setTimeout(() => { void this.turn(); }, after); }

  publish(_steps: readonly Step[], from?: string) { if (from === undefined) this.wake(Math.min(400, this.options.every)); }
  /** Told with one of the next rounds. */
  standing() {}

  /** What I wrote before; read once, and again after the folder was away. */
  private async look() {
    const about = await readAbout(this.folder);
    if (!about) { await fs.promises.access(this.folder); throw failure('The shared document is not in its folder now.', 404); }
    if (about.session !== this.session.link.session) throw failure('Another shared document is in this folder now.', 409);
    this.own.clear(); this.sent = {}; this.segment = 1; this.size = 0;
    for (const name of await fs.promises.readdir(this.folder)) {
      const at = STEPS.exec(name);
      if (at?.[1] !== this.self) continue;
      const bytes = await readPlain(this.file(name)), n = Number(at[2]), have: SeenSteps = {};
      for (const step of stepsInLines(bytes?.toString('utf8') ?? '')) { have[step.by] = Math.max(have[step.by] ?? 0, step.n); this.sent[step.by] = Math.max(this.sent[step.by] ?? 0, step.n); }
      this.own.set(n, have);
      // The last one goes on, except when a crash cut its last line short: nothing whole may stand behind that.
      if (n < this.segment) continue;
      const goesOn = bytes && bytes.at(-1) === 10 && bytes.length < SEGMENT;
      this.segment = goesOn ? n : n + 1; this.size = goesOn ? bytes.length : 0;
    }
    this.known = true;
  }
  private async push() {
    if (!this.known) await this.look();
    const steps = this.session.link.names.flatMap(by => this.session.steps.stepsOf(by, (this.sent[by] ?? 0) + 1));
    for (let at = 0; at < steps.length;) {
      let end = at, bytes = 0; while (end < steps.length && (end === at || bytes < SEGMENT)) bytes += JSON.stringify(steps[end++]).length;
      if (this.size && this.size + bytes > SEGMENT) { this.segment++; this.size = 0; }
      const part = steps.slice(at, end), line = stepLines(part);
      await fs.promises.access(this.folder);
      await fs.promises.appendFile(this.file(`${this.self}.steps-${this.segment}.jsonl`), line);
      const have = this.own.get(this.segment) ?? {}; for (const step of part) { have[step.by] = Math.max(have[step.by] ?? 0, step.n); this.sent[step.by] = Math.max(this.sent[step.by] ?? 0, step.n); }
      this.own.set(this.segment, have); this.size += line.length; at = end;
    }
  }
  private async pull() {
    const names = (await fs.promises.readdir(this.folder)).slice(0, FILES), { session } = this;
    for (const { name } of startsIn(names, session.steps.start.floor?.t)) {
      if (this.starts.has(name)) continue;
      // One that is not whole yet is on its way: it is read in a later round.
      const bytes = await readPlain(this.file(name));
      if (!bytes || !unpackStart(bytes)) continue;
      this.starts.add(name);
      if (await session.newStart(bytes)) { await this.tidy(); await this.push(); }
    }
    const persons: string[] = [];
    for (const name of names) {
      const at = STEPS.exec(name);
      if (PERSON.test(name)) persons.push(name);
      if (!at || at[1] === this.self) continue;
      const change = await this.changed(name);
      if (!change) continue;
      const bytes = await readPlain(this.file(name), change.at), whole = bytes ? bytes.lastIndexOf(10) + 1 : 0;
      if (!session.arrived(stepsInLines(bytes?.subarray(0, whole).toString('utf8') ?? ''), at[1])) { this.broken = 'Changes in the shared folder cannot be read by this version of the app. This document stays here with everything up to now.'; return; }
      this.read.set(name, { size: change.size, mtimeMs: change.mtimeMs, at: change.at + whole });
      session.heard(at[1]);
    }
    for (const name of persons) await this.readPerson(name, PERSON.exec(name)![1]);
    const now = this.options.now();
    for (const person of session.people.values()) if (person.here && now - person.seenAt > HERE) session.heardNot(person.id);
  }
  /** Where to go on reading a file, when it is not as it was. */
  private async changed(name: string): Promise<{ size: number; mtimeMs: number; at: number } | null> {
    const stat = await fs.promises.lstat(this.file(name)).catch(() => null), was = this.read.get(name);
    if (!stat?.isFile() || (was && was.size === stat.size && was.mtimeMs === stat.mtimeMs)) return null;
    return { size: stat.size, mtimeMs: stat.mtimeMs, at: was && stat.size >= was.at ? was.at : 0 };
  }
  private async readPerson(name: string, id: string) {
    if (id === this.self) return;
    const first = !this.read.has(name), change = await this.changed(name);
    if (!change || change.size > 1024 * 1024) return;
    this.read.set(name, { size: change.size, mtimeMs: change.mtimeMs, at: 0 });
    let value: Record<string, unknown>; try { value = JSON.parse((await readPlain(this.file(name)))?.toString('utf8') ?? '') as Record<string, unknown>; } catch { return; }
    // Their clock may be wrong: a file that changes is heard now.
    const now = this.options.now(), seenAt = first ? Math.min(now, Number(value.at) || 0) : now;
    this.session.person({ ...readPerson(id, value), seenAt, here: value.open === true && value.bye !== true && now - seenAt < HERE });
  }
  /** Who I am, what I have and where I am: when it changed, and as a sign that I am here. */
  private async writePerson(last?: 'pause' | 'leave') {
    const { seenAt: _seenAt, here: _here, id: _id, ...me } = this.session.me, now = this.options.now();
    const about = { ...me, open: !last, ...(last === 'leave' ? { bye: true } : {}) }, text = JSON.stringify(about);
    if (!last && now - this.personAt < (text === this.personText ? SIGN : Math.min(PERSON_EVERY, this.options.every * 5))) return;
    await fs.promises.access(this.folder);
    await writeWhole(this.file(`${this.self}.person.json`), JSON.stringify({ ...about, at: now }));
    this.personAt = now; this.personText = text;
  }
  /** My files that the start holds are not needed any more. */
  private async tidy() {
    const { have } = this.session.steps.start;
    this.segment++; this.size = 0;
    for (const [n, own] of this.own) if (Object.entries(own).every(([by, count]) => (have[by] ?? 0) >= count)) { await fs.promises.unlink(this.file(`${this.self}.steps-${n}.jsonl`)).catch(() => undefined); this.own.delete(n); }
  }
  async cut(start: Buffer, mark: StartMark) {
    this.work = this.work.then(async () => {
      try {
        await writeWhole(this.file(startName(mark, this.self)), start);
        for (const name of await fs.promises.readdir(this.folder)) { const at = START.exec(name); if (at && name !== startName(mark, this.self) && Number(at[1]) <= mark.floor!.t) await fs.promises.unlink(this.file(name)).catch(() => undefined); }
        await this.tidy();
      } catch (error) { this.session.lineIs('off', words(error)); }
    });
    await this.work; this.wake(200);
  }
  async close(how: 'pause' | 'leave') {
    this.on = false; this.watcher?.close(); this.watcher = undefined; clearTimeout(this.timer); clearTimeout(this.soon); this.soon = undefined;
    this.work = this.work.then(async () => { try { await this.push(); await this.writePerson(how); } catch (error) { if (how === 'leave') console.warn('[together] the shared folder was not told:', words(error)); } });
    await this.work; this.known = false;
  }
}
export const newAbout = (session: string, kind: OriginalKind, title: string, by: string, at: number): About => ({ app: 'together', version: 1, session, kind, title: cleanWords(title, 200) || 'Untitled', by, at });
