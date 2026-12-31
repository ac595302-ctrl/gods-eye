import type { OriginalKind } from '../../originals/shared/originalKinds';
import { goodStart } from '../shared/checkOps';
import { SharedLog, type SeenSteps, type SharedAdapter, type SharedStart, type Standing, type Step } from '../shared/sharedLog';
import type { StartMark } from '../shared/stepStore';
import type { TogetherEvent, TogetherPlace } from '../shared/togetherContract';

/** The copy of a document edited together that one window shows (22 Dec 2026). What the person does is shown at once and
 * sent to this app's own keeper a moment later; what the others did comes from there. When the keeper cannot be asked,
 * the changes stay here and are sent again. */
export interface TogetherCalls {
  content(docId: string, me: string, was?: string): Promise<{ mark: StartMark; got: number; steps: Step[]; saved: unknown }>;
  sync(docId: string, me: string, sent: { steps: Step[]; have: SeenSteps; t: number; place?: TogetherPlace | null }): Promise<{ again: true } | { got: number; steps: Step[] }>;
  start(docId: string, mark: StartMark, saved: unknown): Promise<unknown>;
}
export type CopyHooks = {
  /** Others' changes come in next. */
  before?(): void;
  /** Others changed the document, or it begins anew from a later start (`again`). */
  changed(again: boolean): void;
  /** The document was gone through once and is as it was. */
  still?(): void;
  /** This app's own keeper does not answer (true), or answers again. */
  waiting?(waits: boolean, reason?: string): void;
  /** Changes that could not be sent before the window closed: kept until the document is opened again. */
  left?: { read(): LeftSteps | null; write(left: LeftSteps | null): void };
};
export type LeftSteps = { me: string; steps: Step[] };
const SOON = 120, SEEN = 3_000, WAITS = [1_000, 2_000, 5_000, 10_000];
const newMe = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => byte.toString(16).padStart(2, '0')).join('');

export class SharedCopy<State, Op, Undo> {
  log!: SharedLog<State, Op, Undo>;
  private me = newMe();
  /** How many of my steps the keeper has. */
  private kept = 0;
  private timer?: ReturnType<typeof setTimeout>; private due = Infinity;
  private busy: Promise<void> | null = null;
  private failed = 0; private closed = false;
  private place?: TogetherPlace | null;
  /** While letters are being composed the text field must not change: what comes in waits. */
  private held: Step[] | null = null;

  constructor(private readonly calls: TogetherCalls, readonly kind: OriginalKind, readonly docId: string, private readonly adapter: SharedAdapter<State, Op, Undo>, private readonly hooks: CopyHooks, private readonly now: () => number = Date.now) {}
  /** Begins with a document that is shared this moment: the keeper gets it on the way. */
  begins(start: SharedStart) { this.log = new SharedLog(this.adapter, start, this.me, this.now); }
  /** The keeper has the document: it learns this window's name, and gets what was done meanwhile. */
  async begun() { await this.calls.content(this.docId, this.me); this.send(0); }
  private checked(saved: unknown) { if (!goodStart(this.kind, saved)) throw new Error('The shared document cannot be read by this version of the app.'); return saved; }
  async open(): Promise<void> {
    const left = this.hooks.left?.read() ?? null, { mark, got, steps, saved } = await this.calls.content(this.docId, this.me, left?.me);
    this.checked(saved);
    this.log = new SharedLog(this.adapter, { ...mark, saved }, this.me, this.now);
    this.log.receive(steps as Step<Op>[]);
    const again = left?.steps.filter(step => step.n > got) ?? [];
    for (const step of again) this.log.local(step.ops as Op[], { as: step.as ?? left!.me, what: step.what });
    if (left) { if (again.length) await this.exchange(); if (!this.unsent) this.hooks.left!.write(null); else this.keepLeft(); }
  }
  /** What the keeper does not have yet, to go on with after this window is gone. */
  private get waiting(): LeftSteps | null { const steps = this.log?.stepsOf(this.me, this.kept + 1) ?? []; return steps.length ? { me: this.me, steps } : null; }
  /** The page goes away now, or nobody answers: the changes are written down here. */
  keepLeft() { const left = this.waiting; if (left) this.hooks.left?.write(left); }
  change(ops: Op[], options?: { group?: string; what?: string }): Step<Op> | null { return this.made(this.log.local(ops, options)); }
  undo() { return this.made(this.log.undo()); }
  redo() { return this.made(this.log.redo()); }
  private made(step: Step<Op> | null) { if (step) this.send(SOON); return step; }
  /** Where the person is in the document, for the others. */
  at(place: TogetherPlace | null) { this.place = place; this.send(400); }
  /** Something is not with the keeper yet. */
  get unsent() { return (this.log.standing.have[this.me] ?? 0) > this.kept; }

  event(event: TogetherEvent) {
    if (this.closed || !this.log) return;
    if (event.type === 'steps') { if (this.take(event.steps)) this.send(SEEN); else this.send(0); }
    else if (event.type === 'again') this.send(0);
    else if (event.type === 'compact') this.compact(event.others, event.clean);
  }
  /** Shows what others did. False when it belongs before what is kept here: then the copy begins anew. */
  private take(steps: Step[]): boolean {
    if (this.held) { this.held.push(...steps); return true; }
    if (!steps.length) return true;
    this.hooks.before?.();
    const got = this.log.receive(steps as Step<Op>[]);
    if (got === true) this.hooks.changed(false);
    return got !== 'behind';
  }
  /** `true` while letters are being composed in a field of the document. */
  hold(on: boolean) { if (on) this.held ??= []; else if (this.held) { const steps = this.held; this.held = null; if (!this.take(steps)) this.send(0); } }
  /** The last changes, the newest first, for people to read. */
  recent(most: number) { return this.log.recent(most); }
  private compact(others: Standing[], clean: boolean) {
    if (this.unsent || this.held) return;
    const { start: { saved, ...mark } } = this.log.start(others, clean);
    this.hooks.still?.();
    if (mark.floor) void this.calls.start(this.docId, mark, saved).catch(() => undefined); // asked for again later
  }
  /** The line to the keeper was away: whatever is missing on either side goes over now. */
  again() { if (this.log) this.send(0); }
  send(after: number) {
    const at = Date.now() + after;
    if (this.closed || at >= this.due) return;
    clearTimeout(this.timer); this.due = at;
    this.timer = setTimeout(() => { this.due = Infinity; void this.exchange(); }, after);
  }
  /** Sends and fetches what is missing; one at a time. */
  exchange(): Promise<void> { return (this.busy ??= this.turn().finally(() => { this.busy = null; if (!this.failed && this.unsent) this.send(SOON); })); }
  private async turn() {
    const { me, place } = this;
    try {
      const { have, t } = this.log.standing, answer = await this.calls.sync(this.docId, me, { steps: this.log.stepsOf(me, this.kept + 1), have, t, ...(place !== undefined ? { place } : {}) });
      if (this.closed) return;
      if (this.place === place) this.place = undefined;
      if ('again' in answer) await this.begin();
      else { this.kept = Math.max(this.kept, answer.got); if (!this.take(answer.steps)) await this.begin(); }
      if (this.failed) { this.failed = 0; if (!this.unsent) this.hooks.left?.write(null); this.hooks.waiting?.(false); }
    } catch (error) {
      if (this.closed) return;
      this.keepLeft(); this.hooks.waiting?.(true, (error as Error).message);
      this.send(WAITS[Math.min(this.failed++, WAITS.length - 1)]);
    }
  }
  private async begin() {
    const was = this.me, me = newMe(), { mark, got, steps, saved } = await this.calls.content(this.docId, me, was);
    if (this.closed) return;
    this.checked(saved); this.held &&= []; this.hooks.before?.();
    this.log.adopt({ ...mark, saved }, steps as Step<Op>[], me, got);
    this.me = me; this.kept = 0; this.hooks.changed(true);
  }
  keepNow() { if (this.log && this.unsent) this.keepLeft(); }
  /** The last changes go out before the window lets go of the document. */
  async close() { clearTimeout(this.timer); this.due = Infinity; if (this.log && this.unsent) { await this.busy; await this.exchange(); if (this.unsent) this.keepLeft(); else this.hooks.left?.write(null); } this.closed = true; clearTimeout(this.timer); }
}
