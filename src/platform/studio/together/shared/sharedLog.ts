import { NewNames } from './sequence';

/** The one core for editing together (21 Dec 2026), for sheets, documents and decks. Each person writes only their own
 * list of steps. All steps have one order (a clock that never runs behind what was seen, then the person's name), and
 * what is shown is the common start with every known step applied in that order. So everyone who has the same steps
 * sees the same document, whatever order they arrived in, how late, or how often. A step that arrives late is put in
 * its place: the later steps are taken back, and applied again after it. Undo is a new step that takes back one's own. */

export type SeenSteps = Record<string, number>;
export type Step<Op = unknown> = {
  by: string;
  /** This person's own count, from 1, without gaps. */
  n: number;
  t: number;
  /** When it was made, for people to read; never used for the order. */
  at: number;
  /** The name the letters in it were made under, when it was made again under a new one (`adopt`). */
  as?: string;
  /** What the step did, in a few words, for the list of recent changes. */
  what?: string;
  ops: Op[];
};
/** `by`: who made the letters in it. `own`: a new step of the person here, whose undo is asked for. */
export type StepContext = { by: string; own?: true };
/** What applying a step gave: how to take it back (when a late step must go before it), and its author's undo. */
export type Applied<Undo> = { revert(): void; undo: Undo[] };
export interface SharedAdapter<State, Op, Undo> {
  apply(state: State, ops: readonly Op[], context: StepContext): Applied<Undo>;
  /** The ops that take back what these describe, for the state as it is now; what others changed since stays. */
  undo(state: State, undo: readonly Undo[], context: { by: string; next(count: number): number; names: NewNames }): Op[];
  /** What the letters of a step that waits for Undo or Redo are called now (`names` of the step just taken back). */
  rename?(undo: Undo, names: NewNames): Undo;
  /** Everything needed to go on from here, as JSON: also what is gone, for steps on their way still name it. */
  save(state: State): unknown;
  load(saved: any): State;
  /** Everyone has every step: nobody can name what is gone any more. */
  settle?(state: State): void;
}
/** `floor`: the last step a start holds. A step that comes before it, and that the start does not hold, has no place any
 * more: its author makes the change again (`adopt`). */
export type SharedStart = { saved: unknown; t: number; have: SeenSteps; floor?: Floor };
export type Floor = { t: number; by: string };
/** What a person tells the others: the steps they have and their clock. A later step of theirs is after both. */
export type Standing = { by: string; have: SeenSteps; t: number };

export const isAfter = (a: { t: number; by: string }, b: { t: number; by: string }) => a.t > b.t || (a.t === b.t && a.by > b.by);
const WAITING = 20_000, UNDO = 200;

export class SharedLog<State, Op, Undo> {
  state: State;
  me: string;
  private floor?: Floor;
  private steps: Array<{ step: Step<Op>; applied: Applied<Undo> }> = [];
  private t: number;
  private have: SeenSteps;
  /** How many items (letters, lines) I made: a name is never used twice. `me` is new at each start of the app. */
  private made = 0;
  private readonly waiting = new Map<string, Map<number, Step<Op>>>();
  private readonly lastT = new Map<string, number>();
  private undos: Array<{ undo: Undo[]; at: number; n: number; group?: string; what?: string }> = [];
  private redos: Array<{ undo: Undo[]; what?: string }> = [];

  constructor(private readonly adapter: SharedAdapter<State, Op, Undo>, start: SharedStart, me: string, private readonly now: () => number = Date.now) {
    this.me = me; this.state = adapter.load(start.saved);
    this.t = start.t; this.have = { ...start.have }; this.floor = start.floor;
  }
  get clock() { return this.t; }
  get standing(): Standing { return { by: this.me, have: { ...this.have }, t: this.t }; }
  get count() { return this.steps.length; }
  get canUndo() { return this.undos.length > 0; }
  get canRedo() { return this.redos.length > 0; }
  /** What Undo would take back, and Redo do again, in the words of the step. */
  get undoWhat() { return this.undos[this.undos.length - 1]?.what; }
  get redoWhat() { return this.redos[this.redos.length - 1]?.what; }
  /** Names for `count` new items of mine; the first one's number. */
  next = (count: number) => { const from = this.made; this.made += count; return from; };

  /** My own change, already described as ops: applied, and returned to be sent. */
  local(ops: Op[], options: { group?: string; what?: string; as?: string } = {}): Step<Op> | null {
    if (!ops.length) return null;
    const { step, undo } = this.make(ops, options), last = this.undos[this.undos.length - 1];
    // Typing in one place within a moment is one step to undo.
    if (options.group && last?.group === options.group && step.at - last.at < 1_500) { last.undo = [...undo, ...last.undo]; last.at = step.at; last.n = step.n; }
    else { this.undos.push({ undo, at: step.at, n: step.n, ...(options.group ? { group: options.group } : {}), ...(options.what ? { what: options.what } : {}) }); if (this.undos.length > UNDO) this.undos.shift(); }
    this.redos = [];
    return step;
  }
  private make(ops: Op[], { what, as }: { what?: string; as?: string } = {}): { step: Step<Op>; undo: Undo[] } {
    const n = (this.have[this.me] ?? 0) + 1;
    const step: Step<Op> = { by: this.me, n, t: ++this.t, at: this.now(), ...(as && as !== this.me ? { as } : {}), ...(what ? { what } : {}), ops };
    this.have[this.me] = n;
    const applied = this.adapter.apply(this.state, ops, { by: as ?? this.me, own: true });
    this.steps.push({ step, applied });
    return { step, undo: applied.undo };
  }
  undo(): Step<Op> | null { return this.back('Undo', () => this.undos.pop(), item => this.redos.push(item)); }
  redo(): Step<Op> | null { return this.back('Redo', () => this.redos.pop(), (item, n) => this.undos.push({ ...item, at: 0, n })); }
  /** The change just taken back is not offered again. */
  dropRedo() { this.redos.pop(); }
  /** Goes on to the next one when nothing of it is left to take back. */
  private back(what: string, take: () => { undo: Undo[]; what?: string } | undefined, keep: (item: { undo: Undo[]; what?: string }, n: number) => void): Step<Op> | null {
    for (;;) {
      const item = take();
      if (!item) return null;
      const names = new NewNames(), ops = this.adapter.undo(this.state, item.undo, { by: this.me, next: this.next, names });
      if (!ops.length) continue;
      if (this.adapter.rename) for (const step of [...this.undos, ...this.redos]) step.undo = step.undo.map(one => this.adapter.rename!(one, names));
      const made = this.make(ops, { what: item.what ? `${what}: ${item.what}` : what });
      keep({ undo: made.undo, ...(item.what ? { what: item.what } : {}) }, made.step.n);
      return made.step;
    }
  }

  /** Steps from others. Doubles are dropped, gaps wait. True when something changed; 'behind' when a step belongs before
   * what was forgotten here: then the log starts again from what is kept outside it (`adopt`). */
  receive(arrived: readonly Step<Op>[]): boolean | 'behind' {
    if (this.floor && arrived.some(step => step.n > (this.have[step.by] ?? 0) && !isAfter(step, this.floor!))) return 'behind';
    const ready: Step<Op>[] = [];
    const take = (step: Step<Op>) => {
      this.have[step.by] = step.n;
      this.t = Math.max(this.t, step.t); this.lastT.set(step.by, step.t);
      ready.push(step);
    };
    for (const step of arrived) {
      const had = this.have[step.by] ?? 0;
      if (step.n <= had) continue;
      if (step.n > had + 1) {
        let wait = this.waiting.get(step.by);
        if (!wait) this.waiting.set(step.by, wait = new Map());
        if (wait.size < WAITING) wait.set(step.n, step);
        continue;
      }
      take(step);
      const wait = this.waiting.get(step.by);
      for (let next = wait?.get(step.n + 1); wait && next; next = wait.get(next.n + 1)) { wait.delete(next.n); take(next); }
      if (wait && !wait.size) this.waiting.delete(step.by);
    }
    if (!ready.length) return false;
    ready.sort((a, b) => (isAfter(a, b) ? 1 : -1));
    // Back to the first place a step goes in, then forward with all of them.
    let place = this.steps.length;
    while (place > 0 && isAfter(this.steps[place - 1].step, ready[0])) place--;
    const later = this.steps.splice(place);
    for (let n = later.length - 1; n >= 0; n--) later[n].applied.revert();
    let next = 0;
    for (const step of ready) {
      while (next < later.length && isAfter(step, later[next].step)) this.again(later[next++].step);
      this.again(step);
    }
    while (next < later.length) this.again(later[next++].step);
    return true;
  }
  private again(step: Step<Op>) { this.steps.push({ step, applied: this.adapter.apply(this.state, step.ops, { by: step.as ?? step.by }) }); }
  /** The last steps, the newest first. */
  recent(most: number) { return this.steps.slice(-most).reverse().map(({ step: { by, as, at, what } }) => ({ by: as ?? by, at, what })); }
  /** The first step of `by` that is missing although a later one arrived. */
  gap(by: string): number | null { return this.waiting.has(by) ? (this.have[by] ?? 0) + 1 : null; }
  /** The steps of `by` from `from` on that are still kept. */
  stepsOf(by: string, from = 1): Step<Op>[] { return this.steps.filter(item => item.step.by === by && item.step.n >= from).map(item => item.step); }
  /** The steps someone who stands there does not have; null when some of them are no longer kept (they need a start). */
  missing(standing: SeenSteps): Step<Op>[] | null {
    const kept: SeenSteps = {};
    for (const { step } of this.steps) kept[step.by] = Math.min(kept[step.by] ?? Infinity, step.n);
    for (const [by, count] of Object.entries(this.have)) if ((standing[by] ?? 0) < Math.min(count, (kept[by] ?? count + 1) - 1)) return null;
    return this.steps.filter(({ step }) => step.n > (standing[step.by] ?? 0)).map(({ step }) => step);
  }

  private hasAll(other: Standing) { return Object.entries(other.have).every(([by, count]) => (this.have[by] ?? 0) >= count); }
  /** How many of the first steps everyone has, so that nothing can come before them any more. */
  private settledCount(others: readonly Standing[]): number {
    let t = this.t;
    // Someone whose newest steps are still on their way can only be trusted as far as the last one that arrived.
    for (const other of others) t = Math.min(t, this.hasAll(other) ? other.t : this.lastT.get(other.by) ?? 0);
    let count = 0;
    while (count < this.steps.length) {
      const { step } = this.steps[count];
      if (step.t > t || others.some(other => (other.have[step.by] ?? 0) < step.n)) break;
      count++;
    }
    return count;
  }
  /** A start for someone new: the document as everyone settled it, and the steps after it. `clean`: nothing of anyone is
   * on its way, so what is gone is left out when everyone has every step. */
  start(others: readonly Standing[], clean = false): { start: SharedStart; steps: Step<Op>[] } {
    const count = this.settledCount(others), later = this.steps.splice(count);
    for (let n = later.length - 1; n >= 0; n--) later[n].applied.revert();
    const have: SeenSteps = { ...this.have };
    for (const { step } of later) have[step.by] = Math.min(have[step.by] ?? Infinity, step.n - 1);
    for (const by of Object.keys(have)) if (!have[by]) delete have[by];
    // The clock goes with it: others may have settled steps up to mine, so a newcomer's first step must come after.
    const last = count ? this.steps[count - 1].step : this.floor;
    if (clean && !later.length) this.adapter.settle?.(this.state);
    const start: SharedStart = { saved: this.adapter.save(this.state), t: this.t, have, ...(last ? { floor: { t: last.t, by: last.by } } : {}) };
    const steps = later.map(({ step }) => step);
    for (const step of steps) this.again(step);
    return { start, steps };
  }
  /** Goes on from another start, with the steps that count after it. My changes after the first `got`, the ones that never
   * left this window, are made again as steps of the new name `me`; what they put in keeps its names, so later changes to
   * it still fit. What is gone meanwhile is skipped. Returned to be sent. */
  adopt(start: SharedStart, steps: readonly Step<Op>[], me: string, got: number): Step<Op>[] {
    const was = this.me;
    const again = this.steps.filter(({ step }) => step.by === was && step.n > got).map(({ step }) => step);
    this.state = this.adapter.load(start.saved); this.me = me;
    this.t = Math.max(this.t, start.t); this.have = { ...start.have }; this.floor = start.floor;
    this.steps = []; this.undos = this.undos.filter(item => item.n <= got).map(item => ({ ...item, n: 0 })); this.redos = []; this.waiting.clear(); this.lastT.clear();
    this.receive(steps);
    return again.flatMap(step => this.local(step.ops, { as: step.as ?? was, what: step.what }) ?? []);
  }
  /** Forgets how to take back the steps everyone has. */
  forget(others: readonly Standing[]): number {
    const count = this.settledCount(others);
    if (count) { const { t, by } = this.steps[count - 1].step; this.floor = { t, by }; }
    this.steps.splice(0, count);
    // Nobody can name what is gone only when nothing is on its way: a step may have been made before its author knew.
    if (count && !this.steps.length && others.every(other => this.hasAll(other))) this.adapter.settle?.(this.state);
    return count;
  }
}

/** Checked at the boundary: anything that is not a step ends the list there. What a step does is checked by `checkOps`. */
export function readSteps<Op>(value: unknown): Step<Op>[] {
  const out: Step<Op>[] = [];
  for (const item of Array.isArray(value) ? value : []) {
    if (!item || !isName(item.by) || (item.as !== undefined && !isName(item.as)) || !whole(item.n) || !whole(item.t) || !Array.isArray(item.ops) || !item.ops.length || item.ops.length > 200_000) break;
    out.push({ by: item.by, n: item.n, t: item.t, at: Number(item.at) || 0, ...(item.as ? { as: item.as } : {}), ...(typeof item.what === 'string' && item.what ? { what: item.what.slice(0, 120) } : {}), ops: item.ops });
  }
  return out;
}
const isName = (value: unknown) => typeof value === 'string' && value.length > 0 && value.length <= 80;
const whole = (value: unknown) => Number.isSafeInteger(value) && (value as number) > 0;
