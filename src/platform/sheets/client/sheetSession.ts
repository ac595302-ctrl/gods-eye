import {keepsDeskWorksheets} from '../../../shared/deskWithdrawal';
import { SheetGeometry } from '../shared/sheetGeometry';
import { applyPatch, sheetById, type SheetPatch } from '../shared/sheetOps';
import { parseAddress, type SheetDocument, type StoredScalar } from '../shared/sheetDocument';
import { fitRows, fittingMatters, rowFollowsText, rowsToFit, type Measure } from '../shared/sheetText';
import { SheetEngine } from './sheetEngine';
import type { SharedSheet } from '../../studio/together/client/sharedSheet';
import { SheetLiveTables, type SheetDatasetDeps } from './sheetLiveTables';
import {
  SHEET_CHECKPOINT_MS, commitSheet, defaultLeaveStorage, dropLeaveStash, indexedDbDrafts, keepDraft, sheetBody, stashOnLeave, type CommitResult, type LeaveStorage, type SheetDraftStore,
  type SheetIndexEntry, type SheetMemoryDeps,
} from './sheetStorage';

/** One open workbook (F-407 C1c): the document (the source of truth, changed only through patches), its undo and redo,
 * the engine that computes it, and where it is kept. A change is shown at once, kept on this device within a second,
 * and sent to Memory at checkpoints. React reads it through subscribe() and version. */

export type SaveState =
  | { phase: 'new' }
  | { phase: 'draft'; at: number; overBound?: number }
  | { phase: 'saving' }
  | { phase: 'saved'; at: number; confirmed: boolean }
  | { phase: 'failed'; message: string; draftKept: boolean };

const UNDO_LIMIT = 500;
/** Undo keeps at most this many changed cells in all; the oldest steps go first. One cell holds about 120 bytes (measured,
 * tests/studioLargeFiles.test.ts), so this is about 35 MB. The last step stays, however large it is. */
const UNDO_CELL_LIMIT = 300_000;
const DRAFT_DELAY_MS = 800;
/** A steady run of changes is kept too: at most this long after the first change not yet kept on this device. */
const DRAFT_MAX_WAIT_MS = 3000;

export type SessionOptions = {
  engine?: SheetEngine;
  drafts?: SheetDraftStore | null;
  memory?: SheetMemoryDeps;
  /** The checksum Memory already has (a sheet read back from Memory starts saved). */
  committedSha256?: string;
  committedAt?: number;
  /** The content is not in Memory yet (a file just opened, a draft newer than Memory): the first checkpoint sends it. */
  unsavedAtStart?: boolean;
  /** Text widths in pixels for a CSS font, as the grid draws them (rows are fitted to wrapped text with it). */
  measure?: Measure;
  /** Where the last changes are written as the page goes away (localStorage by default; null: nowhere). */
  leave?: LeaveStorage | null;
  /** The live dataset store, for the tables that are live datasets (the app's by default). */
  datasets?: SheetDatasetDeps;
};

type SheetChange = NonNullable<SheetPatch['sheets']>[number];
/** Adds fitted row heights to a change, so one undo takes both back. */
function withRows(patch: SheetPatch, fitted: SheetChange) {
  const sheets = patch.sheets ?? (patch.sheets = []);
  const known = sheets.find(change => change.sheet === fitted.sheet);
  if (!known) { sheets.push(fitted); return; }
  if (!('rows' in known.before)) known.before = { ...known.before, rows: fitted.before.rows };
  known.after = { ...known.after, rows: fitted.after.rows };
}

/** Text widths from a canvas where there is one; elsewhere (tests, a server) an estimate from the font size. */
export function canvasMeasure(): Measure {
  let context: { font: string; measureText(text: string): { width: number } } | null = null;
  try {
    if (typeof OffscreenCanvas !== 'undefined') context = new OffscreenCanvas(1, 1).getContext('2d');
    else if (typeof document !== 'undefined') context = document.createElement('canvas').getContext('2d');
  } catch { context = null; }
  const cache = new Map<string, number>();
  let current = '';
  return (font, text) => {
    if (!context) return text.length * Number(/([\d.]+)px/.exec(font)?.[1] ?? 12) * 0.55;
    const key = `${font}\u0000${text}`;
    let width = cache.get(key);
    if (width === undefined) {
      if (current !== font) { context.font = font; current = font; }
      width = context.measureText(text).width;
      if (cache.size > 20_000) cache.clear();
      cache.set(key, width);
    }
    return width;
  };
}

export class SheetSession {
  readonly engine: SheetEngine;
  private readonly undoStack: SheetPatch[] = [];
  private readonly redoStack: SheetPatch[] = [];
  private undoCells = 0;
  private readonly listeners = new Set<() => void>();
  private readonly geometries = new Map<string, { key: unknown[]; geometry: SheetGeometry }>();
  /** Text widths as the grid draws them: rows are fitted with it, and a split widens its new number columns with it. */
  readonly measure: Measure;
  /** The furthest column holding a cell on each sheet (it only grows): fitting a row reads its cells up to it. */
  private readonly lastColumns = new Map<string, number>();
  private draftTimer: ReturnType<typeof setTimeout> | null = null;
  private checkpointTimer: ReturnType<typeof setTimeout> | null = null;
  private committedSha256?: string;
  private committedAt?: number;
  /** When the first change not yet written to this device was made (null: no write is waiting). */
  private draftSince: number | null = null;
  /** Changes made, and how many of them a finished draft write holds. */
  private changes = 0;
  private keptChanges = 0;
  /** Counts the changes made: rows read while it moved mix two versions of the sheet. */
  get changeCount() { return this.changes; }
  private committing: Promise<CommitResult | null> | null = null;
  private disposed = false;
  private readonly drafts: SheetDraftStore | null;
  private readonly leave: LeaveStorage | null;
  /** A stash written as the page went away is waiting for the next draft. */
  private stashed = false;
  private readonly memory?: SheetMemoryDeps;
  /** Changes since the last checkpoint reached Memory. */
  private changedSinceCommit = false;
  version = 0;
  save: SaveState;
  /** The tables that are live datasets: each checkpoint sends the rows of those that changed (F-407 C1d-2b). */
  readonly live: SheetLiveTables;

  constructor(public doc: SheetDocument, options: SessionOptions = {}) {
    this.engine = options.engine ?? new SheetEngine();
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the host's getters read the session as it is now.
    const session = this;
    this.live = new SheetLiveTables({
      get doc() { return session.doc; },
      value: (sheetId, row, column) => this.value(sheetId, row, column),
      get changeCount() { return session.changes; },
      whenComputed: async () => { await this.engine.whenIdle(); return this.engine.state.phase === 'ready' || this.engine.state.phase === 'idle'; },
    }, options.datasets);
    this.drafts = options.drafts === undefined ? (typeof indexedDB === 'undefined' ? null : indexedDbDrafts) : options.drafts;
    this.memory = options.memory;
    this.leave = options.leave === undefined ? defaultLeaveStorage() : options.leave;
    // A sheet opened from its stash keeps the stash until its first draft is written.
    this.stashed = options.unsavedAtStart === true;
    this.measure = options.measure ?? canvasMeasure();
    this.committedSha256 = options.committedSha256;
    this.committedAt = options.committedAt;
    this.changedSinceCommit = options.unsavedAtStart === true;
    this.save = options.unsavedAtStart ? { phase: 'draft', at: Date.now() } : options.committedSha256 ? { phase: 'saved', at: options.committedAt ?? Date.now(), confirmed: true } : { phase: 'new' };
    if (options.unsavedAtStart) { this.changes = 1; this.scheduleDraft(); }
    void this.drafts?.ready?.().catch(() => undefined);
    this.engine.subscribe(() => this.notify());
    void this.engine.load(doc).catch(() => undefined);
  }

  private notify() { this.version++; for (const listener of this.listeners) listener(); }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  getVersion = () => this.version;

  // ---------- edited together ----------
  /** While the sheet is edited together every change goes through this copy, and Undo takes back only one's own. */
  shared: SharedSheet | null = null;
  /** The change made last here, while the sheet is shared. */
  private lastShared: SheetPatch | null = null;
  /** The screen keeps its cells by name while others put rows in: called before their changes, what it gives after. */
  readonly keepers = new Set<() => () => void>();
  private kept: Array<() => void> = [];
  share(shared: SharedSheet | null) {
    this.shared = shared; this.undoStack.length = 0; this.redoStack.length = 0; this.undoCells = 0; this.lastShared = null;
    if (shared) { this.doc = shared.take(this.doc); this.lastColumns.clear(); void this.engine.load(this.doc).catch(() => undefined); this.changed(); } else this.notify();
  }
  othersCome() { this.kept = [...this.keepers].map(keep => keep()); }
  othersCame(done: Array<{ patch: SheetPatch; back: boolean }> | 'anew') {
    if (!this.shared || this.disposed) return;
    this.lastShared = null; this.doc = this.shared.doc; this.lastColumns.clear();
    if (done === 'anew') void this.engine.load(this.doc).catch(() => undefined); else void this.compute(done).catch(() => undefined);
    for (const put of this.kept) put();
    this.kept = [];
    this.changed();
  }
  private async compute(done: Array<{ patch: SheetPatch; back: boolean }>) {
    if (done.some(({ patch }) => patch.reload)) await this.engine.load(this.doc);
    else await Promise.all(done.map(({ patch, back }) => this.engine.applyPatch(this.doc, patch, back)));
  }
  private applyShared(patch: SheetPatch, more = false): boolean {
    applyPatch(this.doc, patch);
    for (const fitted of this.fit(patch)) withRows(patch, fitted);
    const done = this.shared!.change(patch, more);
    if (!done) { this.notify(); return false; }
    this.lastShared = patch;
    void this.compute(done).then(() => this.fitResults(patch)).catch(() => undefined);
    this.changed();
    return true;
  }
  private backShared(step: () => Array<{ patch: SheetPatch; back: boolean }> | null): SheetPatch | null {
    const done = step();
    if (!done) return null;
    this.lastShared = null; this.lastColumns.clear();
    void this.compute(done).catch(() => undefined);
    this.changed();
    return done[0]?.patch ?? { label: 'Undo', cells: [] };
  }

  /** Applies a change: shown now, computed by the engine, kept as a draft soon, undoable. False when there was none. */
  apply(patch: SheetPatch | null): boolean {
    if (!patch || this.disposed) return false;
    if(!keepsDeskWorksheets(this.doc.sheets,patch.doc?.after.sheets)||
       patch.sheets?.some(item=>Object.hasOwn(item.after,'graphReference')||Object.hasOwn(item.before,'graphReference')))return false;
    if(patch.cells.some(change=>this.doc.sheets.some(sheet=>sheet.id===change.sheet&&!!sheet.graphReference)))return false;
    if(this.shared&&(patch.doc?.after.sheets?.some(sheet=>sheet.graphReference)||
      patch.sheets?.some(change=>change.after.graphReference)))return false;
    if (this.shared) return this.applyShared(patch);
    applyPatch(this.doc, patch);
    // Rows follow their text: a larger font or wrapped text makes a row taller, in the same step to undo.
    for (const fitted of this.fit(patch)) withRows(patch, fitted);
    void this.engine.applyPatch(this.doc, patch).then(() => this.fitResults(patch)).catch(() => undefined);
    this.push(this.undoStack, patch);
    this.redoStack.length = 0;
    this.changed();
    return true;
  }
  private lastColumn(sheetId: string, patch?: SheetPatch): number {
    let last = this.lastColumns.get(sheetId);
    if (last === undefined) {
      last = 0;
      for (const address of Object.keys(sheetById(this.doc, sheetId).cells)) last = Math.max(last, parseAddress(address)?.column ?? 0);
    } else if (patch) {
      for (const change of patch.cells) if (change.sheet === sheetId && change.after) last = Math.max(last, parseAddress(change.address)?.column ?? 0);
    }
    this.lastColumns.set(sheetId, last);
    return last;
  }
  /** Fits the rows a change touched, applying each sheet's new row heights; returns them to add to the change. */
  private fit(patch: SheetPatch, only?: Map<string, Set<number>>): SheetChange[] {
    const out: SheetChange[] = [];
    for (const [sheetId, rows] of only ?? rowsToFit(this.doc, patch)) {
      const sheet = this.doc.sheets.find(item => item.id === sheetId);
      if (!sheet || !fittingMatters(this.doc, sheet, rows)) continue;
      const geometry = this.geometry(sheetId);
      const change = fitRows(this.doc, sheetId, rows, (row, column) => this.value(sheetId, row, column), this.measure,
        this.lastColumn(sheetId, patch), (row, column) => geometry.mergeAt(row, column) !== null);
      if (!change) continue;
      applyPatch(this.doc, change);
      out.push(...change.sheets!);
    }
    return out;
  }
  /** Fits rows to their text now (a double-click on a row's edge), as one step to undo; false when none changes. */
  fitRowsNow(sheetId: string, rows: number[]): boolean {
    const geometry = this.geometry(sheetId);
    return this.apply(fitRows(this.doc, sheetId, rows, (row, column) => this.value(sheetId, row, column), this.measure,
      this.lastColumn(sheetId), (row, column) => geometry.mergeAt(row, column) !== null));
  }
  /** Formulas show their results only once computed: their rows are fitted again then, while the change is still the
   * last one (a later change fits its own rows). */
  private fitResults(patch: SheetPatch) {
    if (this.disposed || this.lastChange !== patch) return;
    const rows = new Map<string, Set<number>>();
    for (const change of patch.cells) {
      if (change.after?.f === undefined) continue;
      const at = parseAddress(change.address);
      const sheet = this.doc.sheets.find(item => item.id === change.sheet);
      if (!at || !sheet || !rowFollowsText(sheet.rows?.[String(at.row)])) continue;
      let set = rows.get(change.sheet);
      if (!set) { set = new Set(); rows.set(change.sheet, set); }
      if (set.size < 5_000) set.add(at.row);
    }
    if (!rows.size) return;
    const fitted = this.fit(patch, rows);
    if (!fitted.length) return;
    if (this.shared) {
      // The rows fitted now belong to the change that made them, for Undo too.
      const done = this.shared.change({ label: patch.label, cells: [], sheets: fitted }, true);
      if (done) void this.compute(done).catch(() => undefined);
      this.changed();
      return;
    }
    for (const change of fitted) withRows(patch, change);
    this.changed();
  }
  private push(stack: SheetPatch[], patch: SheetPatch) {
    stack.push(patch);
    if (stack !== this.undoStack) return;
    this.undoCells += patch.cells.length;
    while (this.undoStack.length > UNDO_LIMIT || (this.undoCells > UNDO_CELL_LIMIT && this.undoStack.length > 1)) this.undoCells -= this.undoStack.shift()!.cells.length;
  }
  /** The change undo would take back next. */
  get lastChange(): SheetPatch | undefined { return this.shared ? this.lastShared ?? undefined : this.undoStack.at(-1); }
  /** Takes back the last change when it is `patch` (a value its cell's rule refused once the engine computed it); it
   * cannot be redone. False when other changes came after it. */
  retract(patch: SheetPatch): boolean {
    if (this.lastChange !== patch) return false;
    if(this.shared)this.undo();
    else this.undoLocal(true);
    if (this.shared) this.shared.copy.log.dropRedo(); else this.redoStack.pop();
    this.changed();
    return true;
  }
  get canUndo() { return this.shared ? this.shared.canUndo : this.undoStack.length > 0 && keepsDeskWorksheets(this.doc.sheets,this.undoStack.at(-1)?.doc?.before.sheets); }
  get canRedo() { return this.shared ? this.shared.canRedo : this.redoStack.length > 0 && keepsDeskWorksheets(this.doc.sheets,this.redoStack.at(-1)?.doc?.after.sheets); }
  get undoLabel() { return this.shared ? this.shared.undoLabel : this.undoStack.at(-1)?.label; }
  get redoLabel() { return this.shared ? this.shared.redoLabel : this.redoStack.at(-1)?.label; }
  undo(): SheetPatch | null {
    if (this.shared) return this.backShared(() => this.shared!.undo());
    return this.undoLocal(false);
  }
  // Only retracting the immediate failed insertion can bypass this UI
  // interlock. A pending permit cannot reveal a never-saved worksheet.
  private undoLocal(failed:boolean):SheetPatch|null {
    if(!failed&&!this.canUndo)return null;
    const patch = this.undoStack.pop();
    if (!patch) return null;
    this.undoCells -= patch.cells.length;
    applyPatch(this.doc, patch, true);
    void this.engine.applyPatch(this.doc, patch, true).catch(() => undefined);
    this.redoStack.push(patch);
    this.changed();
    return patch;
  }
  redo(): SheetPatch | null {
    if (this.shared) return this.backShared(() => this.shared!.redo());
    if(!this.canRedo)return null;
    const patch = this.redoStack.pop();
    if (!patch) return null;
    applyPatch(this.doc, patch);
    void this.engine.applyPatch(this.doc, patch).catch(() => undefined);
    this.push(this.undoStack, patch);
    this.changed();
    return patch;
  }

  private changed() {
    this.changes++;
    this.changedSinceCommit = true;
    // From this moment the newest change is not in Memory, also before the draft is written.
    if (this.save.phase === 'saved') this.save = this.drafts ? { phase: 'draft', at: Date.now() } : { phase: 'new' };
    this.notify();
    this.scheduleDraft();
    if (!this.checkpointTimer) this.checkpointTimer = setTimeout(() => { this.checkpointTimer = null; void this.checkpoint(); }, SHEET_CHECKPOINT_MS);
  }
  /** The draft is kept a moment after the last change, and no later than DRAFT_MAX_WAIT_MS after the first one. */
  private scheduleDraft(now = Date.now()) {
    if (!this.drafts) return;
    this.draftSince ??= now;
    if (this.draftTimer) clearTimeout(this.draftTimer);
    const wait = Math.max(0, Math.min(DRAFT_DELAY_MS, this.draftSince + DRAFT_MAX_WAIT_MS - now));
    this.draftTimer = setTimeout(() => { this.draftTimer = null; void this.keepDraftNow(); }, wait);
  }
  /** Keeps the document on this device now (also before a checkpoint). */
  get hasDurableDraft():boolean { return !!this.drafts && this.keptChanges >= this.changes; }
  async keepDraftNow(): Promise<void> {
    if (!this.drafts) return;
    if (this.draftTimer) { clearTimeout(this.draftTimer); this.draftTimer = null; }
    this.draftSince = null;
    const upTo = this.changes;
    try {
      const body = await sheetBody(this.doc);
      // A change made while the checksum was worked out has its own write coming: this body is out of date.
      if (this.changes !== upTo) return;
      const { overBound } = await keepDraft(this.drafts, this.doc, body, Date.now(), ()=>this.changes===upTo);
      this.keptChanges = Math.max(this.keptChanges, upTo);
      if (this.stashed && this.keptChanges >= this.changes) { this.stashed = false; dropLeaveStash(this.doc.id, this.leave); }
      if (this.save.phase !== 'saving' && this.changedSinceCommit) { this.save = { phase: 'draft', at: Date.now(), ...(overBound ? { overBound } : {}) }; this.notify(); }
    } catch (problem) {
      if(this.changes!==upTo)return;
      this.save = { phase: 'failed', message: `This device could not keep the changes: ${(problem as Error).message}`, draftKept: false };
      this.notify();
    }
  }

  /** Keeps changes not yet on this device as the page goes away (a reload, the window closing). A browser stops an
   * IndexedDB write when the page unloads, so they are written to the leaving stash at once (sheetStorage.ts); a sheet
   * too large for it gets an IndexedDB write that may not finish (its draft is at most three seconds behind). */
  keepDraftOnLeave() {
    if (!this.drafts || this.keptChanges >= this.changes) return;
    if (this.draftTimer) { clearTimeout(this.draftTimer); this.draftTimer = null; }
    this.draftSince = null;
    const now = Date.now();
    if (stashOnLeave(this.doc, this.leave, now)) { this.stashed = true; return; }
    const upTo = this.changes;
    const entry: SheetIndexEntry = {
      id: this.doc.id, title: this.doc.title, updatedAt: now, draftSha256: '', sheets: this.doc.sheets.length,
      ...(this.committedSha256 ? { committedSha256: this.committedSha256, ...(this.committedAt ? { committedAt: this.committedAt } : {}) } : {}),
    };
    void this.drafts.put({ id: this.doc.id, doc: this.doc, savedAt: now, sha256: '' }, entry)
      .then(() => { this.keptChanges = Math.max(this.keptChanges, upTo); }, () => undefined);
  }

  /** Sends the workbook to Memory when it changed since the last checkpoint. One at a time; a change made while one is
   * running is sent by the next. */
  async checkpoint(): Promise<CommitResult | null> {
    // Tables that are live datasets send their rows when they differ from the dataset's latest version, whether or not
    // the workbook itself has changes for Memory (a version that failed earlier is sent again).
    void this.live.send().catch(() => undefined);
    if (this.committing) { await this.committing; if (!this.changedSinceCommit) return null; }
    // A blank sheet nobody changed makes no Memory record.
    if (!this.changedSinceCommit) return null;
    if (this.checkpointTimer) { clearTimeout(this.checkpointTimer); this.checkpointTimer = null; }
    const run = (async () => {
      this.changedSinceCommit = false;
      await this.keepDraftNow();
      this.save = { phase: 'saving' }; this.notify();
      try {
        const result = await commitSheet(this.doc, { sha256: this.committedSha256 }, this.memory);
        if(result.status==='queued'&&!result.queuedOnDevice&&this.doc.sheets.some(sheet=>sheet.graphReference)){
          // A session-only outbox may still deliver. Keep the exact edit for retry
          // and never use its digest to skip a later durable save.
          this.changedSinceCommit=true;
          this.save={phase:'failed',message:'Memory has not confirmed this workbook. Save again before closing.',draftKept:this.hasDurableDraft};
          this.notify();
          return result;
        }
        this.committedSha256 = result.sha256;
        this.committedAt = result.at;
        if (this.drafts) {
          const entry = await this.drafts.entry(this.doc.id).catch(() => undefined);
          if (entry) await this.drafts.setEntry({ ...entry, committedSha256: result.sha256, committedAt: result.at }).catch(() => undefined);
        }
        this.save = this.changedSinceCommit ? { phase: 'draft', at: Date.now() } : { phase: 'saved', at: result.at, confirmed: result.status !== 'queued' };
        this.notify();
        return result;
      } catch (problem) {
        this.changedSinceCommit = true;
        this.save = { phase: 'failed', message: `Not saved to Memory: ${(problem as Error).message}`, draftKept: Boolean(this.drafts) };
        this.notify();
        return null;
      }
    })();
    this.committing = run;
    try { return await run; } finally { if (this.committing === run) this.committing = null; }
  }
  get unsaved() { return this.changedSinceCommit || this.save.phase === 'failed'; }

  /** Commit the reviewed worksheet once. A later edit or Undo owns its own
   * state. Never pop that edit or put a failed insertion on Redo. */
  async acceptGraphWorksheet(patch:SheetPatch):Promise<'retained'|'session-only'>{
    if(this.shared||!patch.doc?.after.sheets?.some(sheet=>sheet.graphReference)||!this.apply(patch))
      throw Error('The graph worksheet could not be added.');
    const version=this.changeCount;
    // Checkpoint already includes the immediate draft write.
    const outcome=await this.checkpoint();
    if(this.shared||this.changeCount!==version||this.lastChange!==patch)
      throw Error('The workbook changed. Check its current sheets before adding another graph.');
    if(this.hasDurableDraft||outcome?.status==='confirmed'||outcome?.queuedOnDevice)return 'retained';
    if(outcome)return 'session-only';
    if(this.retract(patch))await this.keepDraftNow();
    throw Error('The graph worksheet could not be saved. Try again.');
  }

  /** What a cell holds now: the engine's result for a formula or spill, else the stored value. */
  value(sheetId: string, row: number, column: number): StoredScalar | undefined {
    const result = this.engine.result(sheetId, row, column);
    if (result) return result.v;
    const cell = sheetById(this.doc, sheetId).cells[`${columnLetters(column)}${row + 1}`];
    return cell?.v;
  }
  /** The geometry of a sheet, made again only when its sizes or merges changed. scale is a zoom factor for drawing
   * (1 = 100 %, the sizes every rule works in); one zoomed geometry is kept per sheet beside the 100 % one. */
  geometry(sheetId: string, scale = 1): SheetGeometry {
    const sheet = sheetById(this.doc, sheetId);
    const key = [sheet.columns, sheet.rows, sheet.merges, sheet.defaultColumnWidth, sheet.defaultRowHeight, scale];
    const slot = scale === 1 ? sheetId : `${sheetId}\u0000zoomed`;
    const cached = this.geometries.get(slot);
    if (cached && cached.key.every((part, index) => part === key[index])) return cached.geometry;
    const geometry = new SheetGeometry(sheet, { scale });
    this.geometries.set(slot, { key, geometry });
    return geometry;
  }

  /** Closing is a checkpoint: changes go to Memory (the draft keeps them if that fails). A session that was never shown
   * (its tab closed while it opened) is dropped with checkpoint false: nobody changed it. */
  dispose(options: { checkpoint?: boolean } = {}) {
    if (this.disposed) return;
    if (this.changedSinceCommit && options.checkpoint !== false) void this.checkpoint();
    else if (options.checkpoint !== false) void this.live.send().catch(() => undefined);
    this.disposed = true;
    if (this.draftTimer) { clearTimeout(this.draftTimer); this.draftTimer = null; void this.keepDraftNow(); }
    if (this.checkpointTimer) { clearTimeout(this.checkpointTimer); this.checkpointTimer = null; }
    this.engine.dispose();
    this.listeners.clear();
  }
}

const letters: string[] = [];
function columnLetters(column: number): string {
  if (column < 702 && letters[column]) return letters[column];
  let n = column + 1, out = '';
  while (n > 0) { const r = (n - 1) % 26; out = String.fromCharCode(65 + r) + out; n = Math.floor((n - 1) / 26); }
  if (column < 702) letters[column] = out;
  return out;
}
export const addressOf = (row: number, column: number) => `${columnLetters(column)}${row + 1}`;
export { parseAddress };
