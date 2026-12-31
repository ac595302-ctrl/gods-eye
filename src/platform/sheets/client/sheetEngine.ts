import { MAX_COLUMNS } from '../shared/formula/values';
import type { SheetDocument, StoredScalar } from '../shared/sheetDocument';
import type { SheetPatch } from '../shared/sheetOps';
import type { CellResult, EngineEdit, EngineReply, EngineRequest } from './sheetEngineProtocol';

/** The window's side of the Sheet engine (F-407 C1c): sends the document and its edits to the worker in order, keeps the
 * results the grid draws, and says whether it is computing, ready or stopped. Edits are applied to the document at
 * once (the grid shows typed values without waiting); formula results follow from the worker. */

export type EngineState = { phase: 'idle' | 'loading' | 'computing' | 'ready' | 'failed'; message?: string; lastMs?: number; missing: Array<[string, number]>; truncated?: boolean };
type Pending = { resolve: (values?: StoredScalar[]) => void; reject: (error: Error) => void };

const key = (row: number, column: number) => row * MAX_COLUMNS + column;

export class SheetEngine {
  private worker: Worker | null = null;
  private seq = 0;
  private readonly pending = new Map<number, Pending>();
  private readonly results = new Map<string, Map<number, CellResult>>();
  private readonly listeners = new Set<() => void>();
  private idleWaiters: Array<() => void> = [];
  /** Requests sent since the last load; a reply to an older load is ignored. */
  private loadId = 0;
  state: EngineState = { phase: 'idle', missing: [] };
  version = 0;
  /** The functions the engine computes (from its first load), for the formula autocomplete. */
  functions: readonly string[] = [];

  constructor(private readonly create: () => Worker = () => new Worker(new URL('./sheetEngine.worker.ts', import.meta.url), { type: 'module' })) {}

  private ensure(): Worker {
    if (this.worker) return this.worker;
    const worker = this.create();
    worker.onmessage = (event: MessageEvent<EngineReply>) => this.receive(event.data);
    worker.onerror = event => this.fail(`The sheet engine stopped (${event.message || 'unknown error'}). Reload the sheet to compute again.`);
    this.worker = worker;
    return worker;
  }
  private send(request: EngineRequest): Promise<void> {
    return new Promise((resolve, reject) => {
      this.pending.set(request.id, { resolve: () => resolve(), reject });
      try { this.ensure().postMessage(request); } catch (problem) { this.pending.delete(request.id); reject(problem instanceof Error ? problem : new Error(String(problem))); }
    });
  }
  private receive(reply: EngineReply) {
    const waiting = this.pending.get(reply.id);
    this.pending.delete(reply.id);
    if (reply.kind === 'failed') {
      this.state = { ...this.state, phase: 'failed', message: `A formula could not be computed: ${reply.message}` };
      this.notify();
      waiting?.reject(new Error(reply.message));
      return;
    }
    if (reply.kind === 'probed') {
      waiting?.resolve(reply.values);
      if (!this.pending.size) this.settle();
      return;
    }
    if (reply.functions) this.functions = reply.functions;
    if (reply.id >= this.loadId) {
      if (reply.full) this.results.clear();
      for (const [sheet, row, column, result] of reply.results) {
        let map = this.results.get(sheet);
        if (!map) { map = new Map(); this.results.set(sheet, map); }
        if (result) map.set(key(row, column), result); else map.delete(key(row, column));
      }
      const busy = [...this.pending.keys()].some(id => id >= this.loadId);
      this.state = { phase: busy ? 'computing' : 'ready', lastMs: reply.ms, missing: reply.missing ?? this.state.missing, truncated: reply.truncated || undefined };
      this.version++;
      this.notify();
    }
    waiting?.resolve();
    if (!this.pending.size) this.settle();
  }
  private fail(message: string) {
    this.state = { ...this.state, phase: 'failed', message };
    for (const waiting of this.pending.values()) waiting.reject(new Error(message));
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
    this.notify();
    this.settle();
  }
  private settle() { const waiters = this.idleWaiters; this.idleWaiters = []; for (const resolve of waiters) resolve(); }
  /** Settles when every change sent so far has its results, or the engine stopped (state says which): what a value read
   * then shows is the computed sheet, not a result on its way. */
  whenIdle(): Promise<void> { return this.pending.size ? new Promise(resolve => { this.idleWaiters.push(resolve); }) : Promise.resolve(); }
  private notify() { for (const listener of this.listeners) listener(); }

  /** Loads (or reloads) the whole document; earlier results are replaced when it answers. */
  load(doc: SheetDocument): Promise<void> {
    const id = ++this.seq;
    this.loadId = id;
    this.state = { ...this.state, phase: 'loading', message: undefined };
    this.notify();
    return this.send({ id, kind: 'load', doc });
  }
  /** Sends a patch's cell changes (forward, or back for undo); a patch that changes sheets or names reloads. */
  applyPatch(doc: SheetDocument, patch: SheetPatch, back = false): Promise<void> {
    if (patch.reload) return this.load(doc);
    const edits: EngineEdit[] = [];
    for (const change of patch.cells) {
      const before = back ? change.after : change.before, after = back ? change.before : change.after;
      // A style alone changes no value (formats never feed formulas here), so the engine is not asked.
      if (before?.v === after?.v && before?.f === after?.f && before?.legacy === after?.legacy && JSON.stringify(before?.kept) === JSON.stringify(after?.kept)) continue;
      const numFmt = after?.s ? doc.styles[after.s]?.numFmt : undefined;
      edits.push({ sheet: change.sheet, address: change.address, cell: after, numFmt });
    }
    // Tables that moved, grew or were renamed go with the edits, so formulas naming them read their new cells.
    const tableSheets = (patch.sheets ?? []).filter(change => 'tables' in change.before || 'tables' in change.after).map(change => change.sheet);
    const tables = [...new Set(tableSheets)].flatMap(sheetId => {
      const sheet = doc.sheets.find(item => item.id === sheetId);
      return sheet ? [[sheetId, sheet.tables ?? []] as [string, typeof sheet.tables & object]] : [];
    });
    if (!edits.length && !tables.length) return Promise.resolve();
    const id = ++this.seq;
    this.state = { ...this.state, phase: 'computing' };
    this.notify();
    return this.send({ id, kind: 'cells', edits, ...(tables.length ? { tables } : {}) });
  }
  /** The value `formula` (written for the cell `anchor`, without "=") has in each cell, as a copy of it there would
   * compute, after every change sent before. The cells are not changed. Rejects when the engine stops. */
  probe(sheet: string, formula: string, anchor: [number, number], cells: Array<[number, number]>): Promise<StoredScalar[]> {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: values => resolve(values ?? []), reject });
      try { this.ensure().postMessage({ id, kind: 'probe', sheet, formula, anchor, cells } satisfies EngineRequest); } catch (problem) { this.pending.delete(id); reject(problem instanceof Error ? problem : new Error(String(problem))); }
    });
  }
  result(sheet: string, row: number, column: number): CellResult | undefined { return this.results.get(sheet)?.get(key(row, column)); }
  /** Every result on a sheet (for sorting and statistics). */
  sheetResults(sheet: string): ReadonlyMap<number, CellResult> { return this.results.get(sheet) ?? new Map(); }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  dispose() {
    for (const waiting of this.pending.values()) waiting.reject(new Error('The sheet was closed.'));
    this.pending.clear();
    this.settle();
    this.worker?.terminate();
    this.worker = null;
    this.listeners.clear();
  }
}
export const resultKey = key;
