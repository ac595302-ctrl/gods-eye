import { isAfter, type Floor, type SeenSteps, type Step } from './sharedLog';

/** What is kept of a document edited together, outside the window that shows it (21 Dec 2026): how far the present start
 * goes, and every step after it. It knows nothing of what a step does. The start's own content is kept by the owner of
 * this store, in a file. A window can always begin again from here.
 * Owner: TogetherSession, one for each document edited together. Bound: `cut` moves the start forward (the session asks
 * for one at COMPACT_STEPS, or when the steps are larger than the start itself), and `add` refuses more at MAX_STEPS or
 * MAX_BYTES. Recovery: the session's own file of steps, or the other people. */
export type StartMark = { t: number; have: SeenSteps; floor?: Floor;
  /** Who made it: of two starts with the same end, everyone takes the same one. */
  made?: string };
const isLater = (a: StartMark, b: StartMark) => Boolean(a.floor) && (!b.floor || isAfter(a.floor!, b.floor) || (a.floor!.t === b.floor.t && a.floor!.by === b.floor.by && (a.made ?? '') < (b.made ?? '')));
export const COMPACT_STEPS = 10_000, COMPACT_BYTES = 2 * 1024 * 1024, MAX_STEPS = 60_000, MAX_BYTES = 48 * 1024 * 1024, WAIT = 5_000;
export const sizeOf = (step: Step) => JSON.stringify(step.ops).length + 60;

export class StepStore {
  private people = new Map<string, Array<{ step: Step; size: number }>>();
  private waiting = new Map<string, Map<number, Step>>();
  bytes = 0; count = 0;
  /** The latest clock seen: a step made here comes after it. */
  t: number;
  constructor(public start: StartMark) { this.t = start.t; }

  /** How many steps of each person are here, with the ones the start holds. */
  get have(): SeenSteps {
    const have = { ...this.start.have };
    for (const [by, list] of this.people) if (list.length) have[by] = list[list.length - 1].step.n;
    return have;
  }
  last(by: string) { const list = this.people.get(by); return list?.length ? list[list.length - 1].step.n : this.start.have[by] ?? 0; }
  /** The start does not hold it, and it would belong before the start's end. */
  private late(step: Step) { return Boolean(this.start.floor && !isAfter(step, this.start.floor)); }

  /** Takes new steps in; doubles are dropped and gaps wait. `late`: steps with no place any more, whose author has to go
   * on from the present start. */
  add(steps: readonly Step[]): { added: Step[]; late: Step[]; full: boolean } {
    const added: Step[] = [], late: Step[] = [];
    for (const step of steps) {
      const last = this.last(step.by);
      if (step.n <= last) continue;
      if (this.late(step)) { late.push(step); continue; }
      let wait = this.waiting.get(step.by);
      if (step.n > last + 1) { if (!wait) this.waiting.set(step.by, wait = new Map()); if (wait.size < WAIT) wait.set(step.n, step); continue; }
      if (this.count >= MAX_STEPS || this.bytes >= MAX_BYTES) return { added, late, full: true };
      this.keep(step, added);
      for (let next = wait?.get(step.n + 1); wait && next; next = wait.get(next.n + 1)) { wait.delete(next.n); this.keep(next, added); }
      if (wait && !wait.size) this.waiting.delete(step.by);
    }
    return { added, late, full: false };
  }
  private keep(step: Step, added: Step[]) {
    const size = sizeOf(step), list = this.people.get(step.by);
    if (list) list.push({ step, size }); else this.people.set(step.by, [{ step, size }]);
    this.bytes += size; this.count++; this.t = Math.max(this.t, step.t); added.push(step);
  }
  /** The steps someone with `have` does not have; null when the start went past them. */
  missing(have: SeenSteps): Step[] | null {
    for (const [by, count] of Object.entries(this.start.have)) if ((have[by] ?? 0) < count) return null;
    return this.all().filter(step => step.n > (have[step.by] ?? 0));
  }
  /** Every step after the start, in the order they count. */
  all(): Step[] { return [...this.people.values()].flatMap(list => list.map(item => item.step)).sort((a, b) => (isAfter(a, b) ? 1 : -1)); }
  /** The names that have steps after the start. */
  get authors() { return [...this.people].filter(([, list]) => list.length).map(([by]) => by); }
  stepsOf(by: string, from = 1): Step[] { return (this.people.get(by) ?? []).filter(item => item.step.n >= from).map(item => item.step); }

  /** Goes on from a later start; null for one that is not later. `dropped`: steps from here that it does not hold and
   * that would belong before its end; they count for nobody any more. */
  cut(start: StartMark): { dropped: Step[] } | null {
    if (!isLater(start, this.start)) return null;
    const kept = [...this.people.values()].flatMap(list => list.map(item => item.step)).filter(step => step.n > (start.have[step.by] ?? 0));
    const waited = [...this.waiting.values()].flatMap(list => [...list.values()]);
    this.start = start; this.t = Math.max(this.t, start.t);
    this.people = new Map(); this.waiting = new Map(); this.bytes = 0; this.count = 0;
    const { added, late } = this.add([...kept, ...waited].sort((a, b) => a.n - b.n)), stays = new Set(added), behind = new Set(late);
    // A later step of someone whose earlier one was dropped has nothing to follow, so it goes with it.
    const dropped = kept.filter(step => !stays.has(step) || behind.has(step));
    for (const { by } of dropped) this.waiting.delete(by);
    return { dropped };
  }
}
