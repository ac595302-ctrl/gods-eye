import { randomBytes } from 'node:crypto';
import { goodOps } from '../shared/checkOps';
import { isAfter, type SeenSteps, type Standing, type Step } from '../shared/sharedLog';
import { COMPACT_BYTES, COMPACT_STEPS, StepStore, type StartMark } from '../shared/stepStore';
import { cleanWords, isPersonId, readHave, TOGETHER_NAME, type TogetherEvent, type TogetherPerson, type TogetherPlace, type TogetherView } from '../shared/togetherContract';
import { packStart, unpackStart, type KnownPerson, type TogetherLink, type TogetherStore } from './togetherStore';

/** One document edited together, on this computer (22 Dec 2026). It keeps the changes and passes them on: from the
 * windows here to the others (over a shared folder or the network, the `Wire`), and back. It never knows what a change
 * does; the windows apply them. The wire is open only while a window shows the document. */
export interface Wire {
  open(): Promise<void>;
  /** New steps to pass on; `from`: who they came from, when not from here. */
  publish(steps: readonly Step[], from?: string): void;
  /** What others should know about me changed. */
  standing(): void;
  /** The steps begin anew from this start, which was made here. */
  cut(start: Buffer, mark: StartMark): Promise<void>;
  /** `pause`: no window shows the document any more. `leave`: I go for good. */
  close(how: 'pause' | 'leave'): Promise<void>;
  invite?(): Promise<{ code: string; until: number }>;
  endInvite?(): void;
  /** Someone may not come back. */
  remove?(id: string): Promise<void>;
}
export type Person = KnownPerson & { place?: TogetherPlace; here: boolean };
export type SessionDeps = { store: TogetherStore; now(): number; tell(line: string, event: TogetherEvent): void; wire(session: TogetherSession): Wire;
  /** Nobody here looks at the document any more, and everything is written: nothing of it stays in memory. */
  over(session: TogetherSession): void; pauseAfter: number; large?: { steps: number; bytes: number } };
type Watcher = { me: string; t: number };

export const failure = (message: string, statusCode = 400) => Object.assign(new Error(message), { statusCode });
export const newName = () => randomBytes(8).toString('hex');
/** What another app says about a person, as this app keeps and shows it. */
export function readPerson(id: string, value: Record<string, unknown>): Omit<Person, 'seenAt' | 'here'> {
  const place = value.place as TogetherPlace | undefined;
  return { id, name: cleanWords(value.name, TOGETHER_NAME) || 'Someone', names: Array.isArray(value.names) ? value.names.filter(isPersonId).slice(-NAMES) : [], have: readHave(value.have), t: Number.isSafeInteger(value.t) ? value.t as number : 0,
    ...(value.bye === true ? { bye: true as const } : {}), ...(place && typeof place === 'object' ? { place: { text: cleanWords(place.text, 120), at: cleanWords(place.at, 200) } } : {}) };
}
/** A session that no window has open, as its link says it. */
export const closedView = (link: TogetherLink): TogetherView => ({ docId: link.docId, kind: link.kind, title: link.title, way: link.way, role: link.role, me: [], name: link.name, ...(link.folder ? { folder: link.folder } : {}), line: link.ended !== undefined ? 'ended' : 'off', ...(link.ended !== undefined ? { reason: link.ended } : {}), people: link.people.filter(person => !person.bye).map(({ id, name, names, seenAt }) => ({ id, name, names, seenAt, here: false })) });
const AWAY = 14 * 24 * 60 * 60_000, NAMES = 200, PEOPLE = 64;

export class TogetherSession {
  readonly people = new Map<string, Person>();
  private readonly watchers = new Map<string, Watcher>();
  private readonly owners = new Map<string, string>();
  private readonly wire: Wire;
  private work: Promise<unknown> = Promise.resolve();
  private running: Promise<void> | null = null; private closing: Promise<void> = Promise.resolve();
  private pause?: NodeJS.Timeout; private viewing?: NodeJS.Timeout;
  private lineNow: 'on' | 'off' = 'off'; private reason?: string;
  private askedAt = 0; private startSize = 0;
  private place?: TogetherPlace;
  private code?: { code: string; until: number };
  private gone = false;

  private constructor(readonly link: TogetherLink, readonly steps: StepStore, private readonly deps: SessionDeps) {
    for (const person of link.people) { this.people.set(person.id, { ...person, here: false }); for (const name of person.names) this.owners.set(name, person.id); }
    this.wire = deps.wire(this);
  }
  static async load(link: TogetherLink, deps: SessionDeps): Promise<TogetherSession> {
    const start = await deps.store.start(link.docId), read = start && unpackStart(start);
    if (!read) throw failure('What this app kept of the shared session cannot be read. Leave it and join again; your document stays.', 422);
    const steps = new StepStore(read.mark), session = new TogetherSession(link, steps, deps);
    session.startSize = read.saved.length;
    // Steps of mine from before the start (the app ended while it changed): they are made again.
    const { late } = steps.add(await deps.store.steps(link.docId)), again = session.remake(late);
    if (again.length) { await deps.store.put(link); await deps.store.cut(link.docId, start, steps.all()); }
    session.rest(); // it goes again when no window opens it
    return session;
  }

  // ---------- who I am ----------
  isMine(by: string) { return this.link.names.includes(by); }
  /** What the others need to know of me. A window's next step can come right after what it has seen. */
  get me(): Person {
    const t = [...this.watchers.values()].reduce((low, watcher) => Math.min(low, watcher.t), this.steps.t), kept = new Set(this.steps.authors), live = new Set([...this.watchers.values()].map(watcher => watcher.me));
    return { id: this.link.self, name: this.link.name, names: this.link.names.filter(name => kept.has(name) || live.has(name)).slice(-NAMES), have: this.steps.have, t, seenAt: this.deps.now(), here: this.watchers.size > 0, ...(this.place ? { place: this.place } : {}) };
  }
  get view(): TogetherView {
    const { link } = this, code = this.code && this.code.until > this.deps.now() ? this.code : undefined;
    const people = [...this.people.values()].filter(person => !person.bye).sort((a, b) => Number(b.here) - Number(a.here) || a.name.localeCompare(b.name));
    return { docId: link.docId, kind: link.kind, title: link.title, way: link.way, role: link.role, me: link.names.slice(-NAMES), name: link.name, ...(link.folder ? { folder: link.folder } : {}), line: link.ended !== undefined ? 'ended' : this.lineNow, ...(link.ended ?? this.reason ? { reason: link.ended ?? this.reason } : {}), people: people.map(({ id, name, names, place, seenAt, here }): TogetherPerson => ({ id, name, names, seenAt, here, ...(place ? { place } : {}) })), ...(code ? { invite: code } : {}) };
  }

  // ---------- the windows here ----------
  /** A window opens the document: everything it needs, and a new name for what it will change. `was`: the name it had
   * before; what it sent under that one is counted, the rest it makes again under the new name. */
  async content(line: string, me: string, was?: string): Promise<{ mark: StartMark; got: number; steps: Step[]; saved: Buffer }> {
    if (this.link.names.includes(me) || this.owners.has(me) || this.steps.last(me)) throw failure('This window needs another name.', 409);
    const { link } = this, got = was && this.isMine(was) ? link.got[was] ?? this.steps.last(was) : 0;
    if (was && this.isMine(was)) link.got[was] = got;
    link.names.push(me); link.usedAt = this.deps.now(); this.trim();
    clearTimeout(this.pause); this.pause = undefined;
    this.watchers.set(line, { me, t: this.steps.t });
    await this.inTurn(() => this.deps.store.put(link));
    // Read in one go with the steps: a new start in between would not fit them.
    const answer = await this.inTurn(async () => { const { start: mark } = this.steps, steps = this.steps.all(), bytes = await this.deps.store.start(link.docId), read = bytes && unpackStart(bytes); if (!read) throw failure('The shared document cannot be read on this computer.', 422); return { mark, got, steps, saved: read.saved }; });
    this.run(); this.wire.standing();
    return answer;
  }
  /** A window sends its new steps and says what it has; the answer is what it does not have. */
  async sync(line: string, me: string, sent: { steps: Step[]; have: SeenSteps; t: number; place?: TogetherPlace | null }): Promise<{ again: true } | { got: number; steps: Step[] }> {
    const watcher = this.watchers.get(line);
    if (!watcher || watcher.me !== me || me in this.link.got) return { again: true };
    if (this.link.ended !== undefined) return { got: this.steps.last(me), steps: [] };
    if (sent.steps.some(step => step.by !== me || step.as !== undefined && !this.isMine(step.as))) throw failure('These changes have another name than this window.');
    const { added, late, full } = this.steps.add(sent.steps);
    if (full) throw failure('This shared document holds more changes than can be kept. Leave the session and share it anew.', 413);
    watcher.t = Math.max(watcher.t, Math.min(sent.t, this.steps.t));
    if (sent.place !== undefined) this.place = sent.place ?? undefined;
    if (added.length) { await this.keep(added); this.wire.publish(added); this.pass(added, line); }
    if (added.length || sent.place !== undefined) this.wire.standing();
    const steps = late.length ? null : this.steps.missing({ ...sent.have, [me]: Math.max(sent.have[me] ?? 0, this.steps.last(me)) });
    if (!steps) return { again: true };
    this.tidyIfLarge();
    return { got: this.steps.last(me), steps };
  }
  /** A window made a new start of what everyone has. */
  async start(line: string, mark: StartMark, saved: Buffer): Promise<boolean> {
    const known = this.steps.have;
    if (!this.watchers.has(line) || !mark.floor || Object.entries(mark.have).some(([by, count]) => (known[by] ?? 0) < count)) return false;
    const own = { ...mark, made: this.link.self }, bytes = packStart(own, saved);
    if (!await this.cut(own, bytes)) return false;
    await this.wire.cut(bytes, own);
    return true;
  }
  /** A copy in a window is closed; `whole`: every copy of that window is. */
  unwatch(line: string, whole = false) {
    let gone = false;
    for (const own of [...this.watchers.keys()]) if (own === line || (whole && own.startsWith(`${line}.`))) { this.watchers.delete(own); gone = true; }
    if (!gone) return;
    this.askedAt = 0;
    if (!this.watchers.size) this.rest();
    this.wire.standing();
  }
  /** No window shows it: a moment later the line to the others closes and the session leaves the memory. */
  private rest() {
    clearTimeout(this.pause);
    this.pause = setTimeout(() => { void this.stop('pause').finally(() => { if (!this.watchers.size) this.deps.over(this); }); }, this.deps.pauseAfter);
    this.pause.unref();
  }

  // ---------- from the others ----------
  /** Steps of someone else: checked, kept and shown. False when they are not what this app can read. */
  arrived(steps: readonly Step[], from: string): boolean {
    const own = steps.filter(step => !this.isMine(step.by)), good = own.every(step => goodOps(this.link.kind, step.ops) && this.claim(step.by, from));
    if (!good) return false;
    const { added, full } = this.steps.add(own);
    if (full) { this.lineIs('off', 'The shared session holds more changes than can be kept here.'); return true; }
    if (added.length) { void this.keep(added); this.pass(added); this.wire.publish(added, from); this.tidyIfLarge(); }
    return true;
  }
  /** A name belongs to who used it first. `hub`: the host passes on what others made. */
  claim(by: string, id: string) { const owner = this.owners.get(by); if (owner === undefined && id !== 'hub') this.owners.set(by, id); return !this.isMine(by) && (id === 'hub' || owner === undefined || owner === id); }
  /** `passed`: the host tells about another guest. */
  person(person: Person, passed = false) {
    if (person.id === this.link.self || (!this.people.has(person.id) && this.people.size >= PEOPLE)) return;
    const names = person.names.filter(name => (passed ? !this.isMine(name) : this.claim(name, person.id))), old = this.people.get(person.id), next = { ...person, names: [...new Set([...old?.names ?? [], ...names])].slice(-NAMES) };
    this.people.set(person.id, next);
    this.look(); this.tidyIfLarge();
  }
  heard(id: string) { const person = this.people.get(id); if (person) { person.seenAt = this.deps.now(); person.here = true; this.look(); } }
  heardNot(id: string) { const person = this.people.get(id); if (person?.here) { person.here = false; delete person.place; this.look(); } }
  /** Someone made a start: everything goes on from there, when it is later than the one here. */
  async newStart(bytes: Buffer): Promise<boolean> {
    const read = unpackStart(bytes);
    return read ? this.cut(read.mark, bytes) : false;
  }
  lineIs(line: 'on' | 'off', reason?: string) { if (this.lineNow === line && this.reason === reason) return; this.lineNow = line; this.reason = reason; this.look(); }
  /** The session cannot go on here. The document stays, with everything in it. */
  async end(reason: string) {
    if (this.link.ended !== undefined) return;
    this.link.ended = reason; this.look();
    await this.stop('pause'); await this.inTurn(() => this.deps.store.put(this.link));
  }

  // ---------- keeping ----------
  /** One piece of work after another on this document's files. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> { const next = this.work.then(work); this.work = next.catch(() => undefined); return next; }
  private keep(steps: readonly Step[]) {
    return this.inTurn(() => this.deps.store.append(this.link.docId, steps)).catch(error => { this.lineIs('off', `Changes cannot be kept on this computer: ${(error as Error).message}`); throw failure('The change could not be kept on this computer. Is the disk full?', 507); });
  }
  save() { return this.inTurn(() => { this.link.people = [...this.people.values()].map(({ place: _place, here: _here, ...person }) => person); return this.gone ? Promise.resolve() : this.deps.store.put(this.link); }); }
  startBytes() { return this.inTurn(() => this.deps.store.start(this.link.docId)); }
  /** Goes on from a later start. My steps that have no place before it are made again after it, and the windows begin
   * anew from it: so everyone's copy is made of the same start and the same steps. */
  private async cut(mark: StartMark, bytes: Buffer): Promise<boolean> {
    const before = new Map(this.link.names.map(name => [name, this.steps.last(name)])), done = this.steps.cut(mark);
    if (!done) return false;
    for (const [name, count] of before) this.link.got[name] ??= count;
    const again = this.remake(done.dropped), all = this.steps.all();
    this.startSize = bytes.length; this.askedAt = 0;
    await this.inTurn(async () => { if (this.gone) return; await this.deps.store.put(this.link); await this.deps.store.cut(this.link.docId, bytes, all); });
    if (again.length) this.wire.publish(again);
    for (const line of this.watchers.keys()) this.deps.tell(line, { type: 'again', docId: this.link.docId });
    return true;
  }
  private remake(steps: readonly Step[]): Step[] {
    const mine = steps.filter(step => this.isMine(step.by)).sort((a, b) => (isAfter(a, b) ? 1 : -1));
    if (!mine.length) return [];
    const by = newName(); let { t } = this.steps;
    this.link.names.push(by); this.link.got[by] = mine.length;
    const again = mine.map((step, at): Step => ({ ...step, by, as: step.as ?? step.by, n: at + 1, t: ++t }));
    this.steps.add(again);
    return again;
  }
  private trim() {
    const { link } = this;
    if (link.names.length <= NAMES * 2) return;
    const kept = new Set(this.steps.authors), live = new Set([...this.watchers.values()].map(watcher => watcher.me));
    link.names = link.names.filter((name, at) => at >= link.names.length - NAMES || kept.has(name) || live.has(name));
    link.got = Object.fromEntries(Object.entries(link.got).filter(([name]) => link.names.includes(name)));
  }
  /** Asks a window for a new start when there is much to go through at each opening. One person does it: the host, or in a
   * folder the first by name of those who are here. */
  private tidyIfLarge() {
    const { steps, bytes } = this.deps.large ?? { steps: COMPACT_STEPS, bytes: Math.max(COMPACT_BYTES, this.startSize) };
    if (this.steps.count < steps && this.steps.bytes < bytes) return;
    const now = this.deps.now(), line = this.watchers.keys().next().value;
    if (!line || now - this.askedAt < this.deps.pauseAfter * 2 || (this.link.way === 'network' ? this.link.role !== 'host' : [...this.people.values()].some(person => person.here && person.id < this.link.self))) return;
    this.askedAt = now;
    this.deps.tell(line, { type: 'compact', docId: this.link.docId, ...this.others() });
  }
  /** Where the others stand. A step of someone is trusted only as far as their last one that arrived here. */
  private others(): { others: Standing[]; clean: boolean } {
    const now = this.deps.now(), have = this.steps.have;
    let clean = this.watchers.size === 1;
    const others = [...this.people.values()].filter(person => !person.bye && now - person.seenAt < (this.link.way === 'network' && !person.here ? 10 * 60_000 : AWAY)).map(person => {
      const missing = Object.entries(person.have).filter(([by, count]) => count > (have[by] ?? 0)).map(([by]) => this.steps.stepsOf(by).at(-1)?.t ?? this.steps.start.floor?.t ?? 0);
      if (missing.length || Object.entries(have).some(([by, count]) => (person.have[by] ?? 0) < count)) clean = false;
      return { by: person.id, have: Object.fromEntries(Object.entries(person.have).map(([by, count]) => [by, Math.min(count, have[by] ?? 0)]).filter(([, count]) => count)), t: Math.min(person.t, ...missing) };
    });
    return { others, clean };
  }

  // ---------- telling the windows ----------
  private pass(steps: Step[], except?: string) { for (const line of this.watchers.keys()) if (line !== except) this.deps.tell(line, { type: 'steps', docId: this.link.docId, steps }); }
  /** Who is here and where changes often: told at most ten times a second. */
  look() { this.viewing ??= setTimeout(() => { this.viewing = undefined; for (const line of this.watchers.keys()) this.deps.tell(line, { type: 'view', docId: this.link.docId, view: this.view }); }, 100); }

  // ---------- the wire ----------
  private run() {
    if (this.running || this.link.ended !== undefined) return;
    this.running = this.closing.then(() => this.wire.open()).catch(error => { this.lineIs('off', (error as Error).message); });
  }
  async stop(how: 'pause' | 'leave') {
    clearTimeout(this.pause); this.pause = undefined;
    const was = this.running; this.running = null; this.code = undefined;
    // A folder on a share that is gone can keep an answer back for minutes: leaving does not wait for it.
    if (was || how === 'leave') { this.closing = Promise.race([was?.then(() => this.wire.close(how)) ?? this.wire.close(how), new Promise<void>(done => setTimeout(done, 5_000).unref())]).catch(error => { console.warn('[together]', (error as Error).message); }); await this.closing; }
    // A window may have opened it again meanwhile.
    if (!this.running) { for (const person of this.people.values()) person.here = false; this.lineNow = 'off'; this.reason = undefined; }
    if (how === 'leave') { this.gone = true; clearTimeout(this.viewing); this.watchers.clear(); await this.inTurn(() => this.deps.store.remove(this.link.docId)); } else await this.save();
  }
  async invite() {
    if (!this.wire.invite) throw failure('In a shared folder nobody needs a code: the other person opens the same folder.');
    if (!this.running) throw failure('Open the document first.', 409);
    await this.running; this.code = await this.wire.invite(); this.look(); return this.view;
  }
  endInvite() { this.wire.endInvite?.(); this.code = undefined; this.look(); return this.view; }
  codeUsed() { this.code = undefined; this.look(); }
  /** The owner takes someone out: that person's app cannot come back without a new code. */
  async take(id: string) {
    if (!this.wire.remove || this.link.role !== 'host') throw failure('Only the person who shared this document can take someone out.', 403);
    const person = this.people.get(id); if (person) { person.here = false; person.bye = true; delete person.place; }
    await this.wire.remove(id); await this.save(); this.look(); return this.view;
  }
  /** The host is found at another place, or by another key. */
  async moved(host: NonNullable<TogetherLink['host']>) { const open = Boolean(this.running); if (open) await this.stop('pause'); this.link.host = host; delete this.link.ended; await this.save(); if (open || this.watchers.size) this.run(); }
  rename(name: string) { this.link.name = name; this.wire.standing(); this.look(); return this.save(); }
}
