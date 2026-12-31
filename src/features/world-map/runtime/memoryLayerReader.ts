/** A bounded, cancellable read of one current Memory catalog. Each completed record can be
 * displayed on the next frame. Invalidating the catalog immediately retires that projection;
 * a late response can never enter the replacement generation. */
export type MemoryLayerReadState<T> = {
  rows: readonly T[];
  loading: boolean;
  unavailable: number;
  failed: boolean;
};

type MemoryLayerReadDependencies<Ref, T> = {
  list(signal: AbortSignal): Promise<readonly Ref[]>;
  receive(ref: Ref, signal: AbortSignal): Promise<T | null>;
  publish(state: MemoryLayerReadState<T>): void;
  requestFrame(callback: () => void): number;
  cancelFrame(handle: number): void;
};

export class MemoryLayerReader<Ref, T> {
  private generation = 0;
  private owner: AbortController | null = null;
  private startFrame: number | null = null;
  private publishFrame: number | null = null;
  private closed = false;
  private published = false;
  private state: MemoryLayerReadState<T> = { rows: [], loading: true, unavailable: 0, failed: false };

  constructor(private readonly deps: MemoryLayerReadDependencies<Ref, T>) {}

  /** Call after an unscoped or relevant Memory change, including withdrawal or restore. */
  refresh(start = true) {
    if (this.closed) return;
    this.generation++;
    this.owner?.abort();
    this.owner = null;
    if (this.publishFrame !== null) this.deps.cancelFrame(this.publishFrame);
    this.publishFrame = null;
    // Never keep a previously authorized result on screen while its source is being rechecked.
    if (!this.published || this.state.rows.length || !this.state.loading || this.state.unavailable || this.state.failed) {
      this.state = { rows: [], loading: true, unavailable: 0, failed: false };
      this.published = true;
      this.deps.publish(this.state);
    }
    if (!start) {
      if (this.startFrame !== null) this.deps.cancelFrame(this.startFrame);
      this.startFrame = null;
      return;
    }
    // Many changes in one frame start one catalog read, without waiting for a quiet period.
    if (this.startFrame === null) this.startFrame = this.deps.requestFrame(() => {
      this.startFrame = null;
      void this.read(this.generation);
    });
  }

  stop() {
    this.closed = true;
    this.generation++;
    this.owner?.abort();
    this.owner = null;
    if (this.startFrame !== null) this.deps.cancelFrame(this.startFrame);
    if (this.publishFrame !== null) this.deps.cancelFrame(this.publishFrame);
    this.startFrame = this.publishFrame = null;
  }

  private schedulePublish(generation: number) {
    if (this.publishFrame !== null) return;
    this.publishFrame = this.deps.requestFrame(() => {
      this.publishFrame = null;
      if (!this.closed && generation === this.generation) this.deps.publish(this.state);
    });
  }

  private async read(generation: number) {
    const owner = this.owner = new AbortController();
    const current = () => !this.closed && !owner.signal.aborted && generation === this.generation;
    try {
      const refs = await this.deps.list(owner.signal);
      if (!current()) return;
      const rows: Array<T | undefined> = new Array(refs.length);
      let next = 0, unavailable = 0;
      const work = async () => {
        while (current() && next < refs.length) {
          const index = next++;
          let row: T | null = null;
          try { row = await this.deps.receive(refs[index], owner.signal); } catch { /* one record does not hide the rest */ }
          if (!current()) return;
          if (row === null) unavailable++; else rows[index] = row;
          this.state = { rows: rows.filter((value): value is T => value !== undefined), loading: true, unavailable, failed: false };
          this.schedulePublish(generation);
        }
      };
      await Promise.all(Array.from({ length: Math.min(2, refs.length) }, work));
      if (!current()) return;
      this.state = { ...this.state, loading: false };
      this.schedulePublish(generation);
    } catch {
      if (!current()) return;
      this.state = { rows: [], loading: false, unavailable: 0, failed: true };
      this.schedulePublish(generation);
    }
  }
}
