import type { ColumnEdit, DatasetColumn, DatasetCreateInput, SheetDatasetLink } from '../../datasets/shared/datasetContract';
import type { DatasetUse } from '../../datasets/shared/datasetUses';
import type { PendingOutcome, RevisionOutcome } from '../../datasets/client/datasetClient';
import { tableId, type SheetDocument, type SheetTable, type StoredScalar } from '../shared/sheetDocument';
import { tableMeanings } from '../shared/sheetMeanings';
import { findTableById } from '../shared/sheetTables';
import { meaningEdits, tableRowsInSteps, tableRowsJson, type TableRows } from '../shared/sheetTableData';

/**
 * A Sheet's tables that are live datasets (F-407 C1d-2b, plan section 12).
 *
 * Owner: the live dataset store. It keeps which table each dataset follows (source kind "sheet": the document's and the
 * table's IDs); the sheet reads that list when it opens and after each version it sends, and keeps no copy of its own
 * that could drift. At each checkpoint of the sheet (Save, closing the tab, leaving the window, the ten-minute
 * checkpoint), each linked table whose rows differ from its dataset's latest version sends them as a new version; the
 * dataset's checks and holds decide what consumers see. Bounds: one run at a time per sheet (a checkpoint during a run
 * is served by one more run after it); a table is read again only after the sheet changed; a large table is read in
 * steps and given up when the sheet changes meanwhile (the next checkpoint sends it). Nothing here runs a model.
 */

export interface SheetDatasetDeps {
  links(document: string, signal?: AbortSignal): Promise<SheetDatasetLink[]>;
  stage(rows: Blob, name: string, signal?: AbortSignal): Promise<{ sha256: string }>;
  create(input: DatasetCreateInput): Promise<RevisionOutcome | PendingOutcome>;
  editColumns(datasetId: string, edits: ColumnEdit[]): Promise<unknown>;
  send(datasetId: string, rows: Blob, from: { document: string; table: string; tableName: string; title: string }, signal?: AbortSignal): Promise<RevisionOutcome | PendingOutcome>;
  /** Stops a use that is stopped where the dataset is listed (an alert rule's watch, a dependent's places). */
  stopUse(datasetId: string, use: DatasetUse & { id: string }): Promise<unknown>;
}
const client = async () => (await import('../../datasets/client/datasetClient')).datasetClient;
const defaults: SheetDatasetDeps = {
  links: async (document, signal) => (await client()).sheetLinks(document, signal),
  stage: async (rows, name, signal) => (await client()).stageFile(new File([rows], name, { type: 'application/json' }), signal),
  create: async input => (await client()).create(input),
  editColumns: async (datasetId, edits) => (await client()).editColumns(datasetId, edits),
  send: async (datasetId, rows, from, signal) => (await client()).sendSheetVersion(datasetId, rows, from, signal),
  stopUse: async (datasetId, use) => (await client()).stopUse(datasetId, use),
};

/** What the last send did for a table, in words the sheet shows. */
export type LiveTableNote = { kind: 'sent' | 'held' | 'waiting' | 'failed' | 'not-sent'; text: string; at: number };

/** Preview of pending writeback changes between a Sheet table and its linked live dataset. */
export type WritebackPreview = {
  state: 'up-to-date' | 'pending' | 'problem';
  currentRevision: number;
  rowCount: number;
  columnChanges: number;
  reason?: string;
};

/** What the live tables need from the open sheet. */
export type LiveTablesHost = {
  readonly doc: SheetDocument;
  value(sheetId: string, row: number, column: number): StoredScalar | undefined;
  /** Counts the sheet's changes: rows read while it moved mix two versions. */
  readonly changeCount: number;
  /** Settles when the formulas have their results; false when they could not be computed. */
  whenComputed(): Promise<boolean>;
};

export type MakeChoice = { name: string; key: string[]; sensitivity: DatasetCreateInput['sensitivity']; description?: string };

const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('');
export async function rowsSha256(text: string): Promise<string> { return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))); }
const plural = (n: number, one: string) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;

/** A version's outcome in words: what the person sees beside the table. */
export function outcomeNote(outcome: RevisionOutcome | PendingOutcome, now = Date.now()): LiveTableNote {
  if ('pending' in outcome && outcome.pending) return { kind: 'waiting', text: 'The new version is being saved.', at: now };
  const done = outcome as RevisionOutcome;
  const revision = done.revision;
  if (done.unchanged || !revision) return { kind: 'sent', text: 'Its dataset already has these rows.', at: now };
  if (revision.status === 'held') return { kind: 'held', text: `Version ${revision.revision} waits for your review${revision.heldReasons[0] ? `: ${revision.heldReasons[0]}` : '.'}`, at: now };
  if (revision.revision === 1) return { kind: 'sent', text: `Version 1 sent: ${plural(revision.rows, 'row')}.`, at: now };
  const changed = revision.diff.added + revision.diff.removed + revision.diff.changed;
  return { kind: 'sent', text: `Version ${revision.revision} sent${changed ? `: ${plural(changed, 'row')} changed` : ''}.`, at: now };
}

export class SheetLiveTables {
  private readonly listeners = new Set<() => void>();
  private links: SheetDatasetLink[] = [];
  /** Per table: the sheet's change count and the SHA-256 of the rows last read, so an unchanged sheet is not read again. */
  private readonly read = new Map<string, { changes: number; sha256: string }>();
  private running: Promise<void> | null = null;
  private again = false;
  readonly notes = new Map<string, LiveTableNote>();
  state: { phase: 'idle' | 'loading' | 'ready' | 'failed'; problem?: string } = { phase: 'idle' };
  version = 0;

  constructor(private readonly host: LiveTablesHost, private readonly deps: SheetDatasetDeps = defaults) {}

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  getVersion = () => this.version;
  private notify() { this.version++; for (const listener of this.listeners) listener(); }
  private note(table: string, note: LiveTableNote) { this.notes.set(table, note); this.notify(); }

  /** The live dataset that follows a table, when it has one. */
  linkFor(table: Pick<SheetTable, 'id' | 'name'>): SheetDatasetLink | undefined { return this.links.find(link => link.table === tableId(table)); }
  get all(): readonly SheetDatasetLink[] { return this.links; }

  /** Reads which of the sheet's tables are live datasets, and where each stands. */
  async load(signal?: AbortSignal): Promise<void> {
    if (this.state.phase !== 'ready') { this.state = { phase: 'loading' }; this.notify(); }
    try {
      this.links = await this.deps.links(this.host.doc.id, signal);
      this.state = { phase: 'ready' };
    } catch (problem) {
      if ((problem as Error)?.name === 'AbortError') throw problem;
      this.state = { phase: 'failed', problem: `The live datasets of this sheet could not be read (${(problem as Error).message}).` };
    }
    this.notify();
  }

  private refreshing: Promise<void> | null = null;
  /**
   * Reads the links again when Use in or a live dialog opens: other features add and stop uses, and Analytics chooses
   * places, while the sheet is open. One read at a time; a failed read keeps what was read before.
   */
  refresh(): Promise<void> {
    if (this.state.phase !== 'ready') return this.load().catch(() => undefined);
    this.refreshing ??= this.deps.links(this.host.doc.id)
      .then(links => { this.links = links; this.notify(); }, () => undefined)
      .finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  /** Makes a table a live dataset from rows read a moment ago (what the preview showed), with the person's choices. */
  async make(table: SheetTable, rows: TableRows, columns: DatasetColumn[], choice: MakeChoice): Promise<RevisionOutcome | PendingOutcome> {
    const text = tableRowsJson(rows);
    const staged = await this.deps.stage(new Blob([text], { type: 'application/json' }), `${table.name}.json`);
    const outcome = await this.deps.create({
      name: choice.name, ...(choice.description ? { description: choice.description } : {}), original: staged.sha256,
      read: { format: 'json', headerRow: 1 }, transaction: 'snapshot', columns, key: choice.key, checks: [], sensitivity: choice.sensitivity,
      source: { kind: 'sheet', document: this.host.doc.id, table: tableId(table), name: table.name, title: this.host.doc.title.slice(0, 200) },
    });
    this.notes.set(tableId(table), outcomeNote(outcome));
    await this.load();
    return outcome;
  }

  /** Stops one use of a table's dataset where it is listed, then reads where the sheet's datasets stand again. */
  async stopUse(link: SheetDatasetLink, use: SheetDatasetLink['uses'][number]): Promise<void> {
    await this.deps.stopUse(link.dataset.id, { id: use.id, feature: use.feature, consumer: use.consumer });
    await this.load();
  }

  /** Computes whether a linked Sheet table has unsent row or column-meaning edits compared with its dataset's latest version. */
  async previewWriteback(table: SheetTable): Promise<WritebackPreview> {
    const id = tableId(table);
    const link = this.linkFor(table);
    if (!link) return { state: 'problem', currentRevision: 0, rowCount: 0, columnChanges: 0, reason: 'This table is not linked to a live dataset yet.' };
    const found = findTableById(this.host.doc, id);
    if (!found) return { state: 'problem', currentRevision: link.latest?.revision ?? 0, rowCount: 0, columnChanges: 0, reason: 'This table is no longer on the sheet.' };
    const computed = await this.host.whenComputed();
    if (!computed) return { state: 'problem', currentRevision: link.latest?.revision ?? 0, rowCount: 0, columnChanges: 0, reason: 'Formulas could not be computed yet.' };
    const valueAt = (row: number, column: number) => this.host.value(found.sheet.id, row, column);
    const rows = await tableRowsInSteps(this.host.doc, found.sheet, found.table, valueAt, { stale: () => false });
    if (!rows) return { state: 'problem', currentRevision: link.latest?.revision ?? 0, rowCount: 0, columnChanges: 0, reason: 'Could not read rows.' };
    if ('problem' in rows) return { state: 'problem', currentRevision: link.latest?.revision ?? 0, rowCount: 0, columnChanges: 0, reason: rows.problem };
    const text = tableRowsJson(rows);
    const sha256 = await rowsSha256(text);
    const edits = meaningEdits(link.dataset.columns, tableMeanings(this.host.doc, found.sheet, found.table, valueAt), rows.percent);
    const rowsChanged = sha256 !== link.latest?.sha256;
    return {
      state: rowsChanged || edits.length > 0 ? 'pending' : 'up-to-date',
      currentRevision: link.latest?.revision ?? 0,
      rowCount: rows.rows.length,
      columnChanges: edits.length,
    };
  }

  /** Sends pending writeback edits (actor: operator) now: for `table` only when it is named, else for every linked
   * table. Returns the note for `table`. */
  async sendNow(table?: SheetTable): Promise<LiveTableNote | null> {
    if (!table) {
      this.read.clear();
      await this.send();
      return null;
    }
    const id = tableId(table);
    this.read.delete(id);
    // A run already going may send this table too; one more read of it after that run sends only what is still new.
    if (this.running) await this.running.catch(() => undefined);
    await this.sendOnce(id);
    return this.notes.get(id) ?? null;
  }

  /** Sends each linked table whose rows differ from its dataset's latest version. A call during a run is served by one
   * more run after it. */
  send(): Promise<void> {
    if (this.running) { this.again = true; return this.running; }
    const run = (async () => {
      try {
        do { this.again = false; await this.sendOnce(); } while (this.again);
      } finally { this.running = null; }
    })();
    this.running = run;
    return run;
  }

  private async sendOnce(only?: string): Promise<void> {
    if (!this.links.length) return;
    const computed = await this.host.whenComputed();
    let sent = false;
    for (const link of this.links) {
      if (only && link.table !== only) continue;
      const found = findTableById(this.host.doc, link.table);
      if (!found) { this.note(link.table, { kind: 'not-sent', text: 'The table is no longer in this sheet; its dataset keeps its versions.', at: Date.now() }); continue; }
      if (!computed) { this.note(link.table, { kind: 'not-sent', text: 'The formulas could not be computed, so no version was sent.', at: Date.now() }); continue; }
      const startedAt = this.host.changeCount;
      if (this.read.get(link.table)?.changes === startedAt) continue;
      const { sheet, table } = found;
      const valueAt = (row: number, column: number) => this.host.value(sheet.id, row, column);
      try {
        const rows = await tableRowsInSteps(this.host.doc, sheet, table, valueAt, { stale: () => this.host.changeCount !== startedAt });
        if (!rows) { this.note(link.table, { kind: 'not-sent', text: 'The sheet changed while its rows were read; the next save sends them.', at: Date.now() }); continue; }
        if ('problem' in rows) { this.note(link.table, { kind: 'failed', text: rows.problem, at: Date.now() }); continue; }
        const text = tableRowsJson(rows);
        const sha256 = await rowsSha256(text);
        // The meanings kept with the table go first, so a version is read with them; a meaning changed alone goes too.
        const edits = meaningEdits(link.dataset.columns, tableMeanings(this.host.doc, sheet, table, valueAt), rows.percent);
        if (edits.length) { await this.deps.editColumns(link.dataset.id, edits); sent = true; }
        if (sha256 !== link.latest?.sha256) {
          const outcome = await this.deps.send(link.dataset.id, new Blob([text], { type: 'application/json' }), { document: this.host.doc.id, table: link.table, tableName: table.name, title: this.host.doc.title.slice(0, 200) });
          this.note(link.table, outcomeNote(outcome));
          sent = true;
        } else if (edits.length) {
          this.note(link.table, { kind: 'sent', text: edits.length === 1 ? 'A column’s meaning was sent to its dataset.' : `${edits.length.toLocaleString('en-US')} columns’ meanings were sent to its dataset.`, at: Date.now() });
        }
        this.read.set(link.table, { changes: startedAt, sha256 });
      } catch (problem) {
        // Not marked as read: the next checkpoint tries again.
        this.read.delete(link.table);
        this.note(link.table, { kind: 'failed', text: `No version was sent: ${(problem as Error).message}`, at: Date.now() });
      }
    }
    if (sent) await this.load().catch(() => undefined);
  }
}
