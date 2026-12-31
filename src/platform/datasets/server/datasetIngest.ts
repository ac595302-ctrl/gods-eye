import { graphColumns, graphMappingProblem, graphOwnColumns, graphUsesPlaces } from '../shared/datasetGraph';
import { yieldToForeground } from '../../../server/foregroundPriority';
import { SliceSizer } from '../../memory/server/sliceSizer';
import {
  DATASET_LIMITS,
  type DatasetColumn, type DatasetCreateInput, type DatasetPreview, type DatasetPreviewInput, type DatasetRevision, type DatasetSourceState, type DatasetUpdateInput,
  type LiveDataset, type RevisionActor, type RevisionDecision,
} from '../shared/datasetContract';
import { DATASET_TEMPLATES, templateKey } from '../shared/datasetTemplates';
import { placesColumnProblem, placesColumns, placesConsumerId, placesGraphColumns, placesProblem, type DatasetPlaces } from '../shared/datasetPlaces';
import { liveDatasets, type LiveDatasetStore, type StoredOriginal } from './datasetStore';
import { unpackRows } from './datasetRowCrypto';
import { runDatasetWorker, type WorkerIngestPlan } from './datasetWorker';

/**
 * Live dataset revisions (F-407 Phase A). One revision at a time per dataset. A file is read and planned in the worker;
 * a revision that passes is written in slices as invisible row versions, then made visible in one step by moving
 * `acceptedRevision`. A revision that needs the operator (a bound column removed or renamed, the key missing, a type
 * change, a failed hold check, many blank keys) is held with plain reasons; nothing a consumer reads changes until the
 * operator accepts it. The same file again is not a new revision.
 */

const failure = (message: string, statusCode = 400) => Object.assign(new Error(message), { statusCode });

export type RevisionOutcome = { dataset: LiveDataset; revision?: DatasetRevision; unchanged?: boolean };
type RunOptions = { actor: RevisionActor; observedAt: string; renames?: Record<string, string>; deciding?: DatasetRevision; force?: boolean; background: boolean;
  /** Columns to read the file with (a type change); saved only when the revision is accepted. */
  columns?: DatasetColumn[];
  /** Source bookkeeping saved with the outcome (file size and time, ETag). */
  sourceState?: Partial<DatasetSourceState> };

export class LiveDatasetIngest {
  private readonly chains = new Map<string, Promise<unknown>>();
  private readonly accepted = new Set<(dataset: LiveDataset, revision: DatasetRevision) => void>();
  constructor(private readonly store: LiveDatasetStore = liveDatasets()) {}

  /** Called after a revision becomes visible (Memory record, alert rules, consumers). Must only queue. */
  onAccepted(listener: (dataset: LiveDataset, revision: DatasetRevision) => void) { this.accepted.add(listener); return () => { this.accepted.delete(listener); }; }

  stage(bytes: Buffer, name: string, mediaType: string): Promise<StoredOriginal> {
    return this.store.retainOriginal(bytes, name, mediaType);
  }

  async preview(input: DatasetPreviewInput, signal?: AbortSignal): Promise<DatasetPreview> {
    const { info, bytes } = await this.store.original(input.original);
    return runDatasetWorker({ operation: 'preview', bytes, name: info.name, read: input.read ?? {}, sha256: info.sha256, key: input.key }, signal);
  }

  /** Creates the dataset at once and starts its first revision; `work` settles when the rows are saved or held. */
  create(input: DatasetCreateInput, options: { sourceState?: Partial<DatasetSourceState> } = {}): { dataset: LiveDataset; work: Promise<RevisionOutcome> } {
    const info = this.store.originalInfo(input.original);
    if (!info) throw failure('Upload the file again; it is no longer staged.', 410);
    validateColumns(input.columns, input.key);
    if (input.template && !DATASET_TEMPLATES.some(template => templateKey(template) === input.template)) throw failure('That template is not one God\'s Eye knows.', 400);
    if (input.places) {
      const problem = placesProblem({ id: '', name: input.name, status: 'active', key: input.key, columns: input.columns, grants: { sensitivity: input.sensitivity } }, this.find(input.places.from), input.places);
      if (problem) throw failure(problem, 409);
    }
    const dataset = this.store.create({
      name: input.name, ...(input.description ? { description: input.description } : {}), transaction: input.transaction, read: input.read,
      source: input.source, columns: input.columns, key: input.key, ...(input.cadence ? { cadence: input.cadence } : {}), checks: input.checks,
      grants: { sensitivity: input.sensitivity, agentsMayRead: input.sensitivity === 'normal' }, ...(input.template ? { template: input.template } : {}),
      ...(input.places ? { places: input.places } : {}),
    });
    if (dataset.places) this.recordPlacesUse(dataset, dataset.places);
    this.store.emit('dataset-created', dataset.id);
    return { dataset, work: this.revise(dataset.id, input.original, { actor: 'operator', observedAt: info.createdAt, background: false, ...(options.sourceState ? { sourceState: options.sourceState } : {}) }) };
  }

  /** A new file for a dataset (an upload, a watched file, a web address). */
  revise(datasetId: string, sha256: string, options: RunOptions): Promise<RevisionOutcome> {
    return this.serialize(datasetId, () => this.run(datasetId, sha256, options));
  }

  async decide(datasetId: string, revisionNumber: number, decision: RevisionDecision): Promise<RevisionOutcome> {
    return this.serialize(datasetId, async () => {
      const held = this.store.revision(datasetId, revisionNumber);
      if (!held || held.status !== 'held') throw failure('That revision is not waiting for a decision.', 409);
      if (decision.decision === 'reject') {
        const revision: DatasetRevision = { ...held, status: 'rejected', actor: 'operator', decidedAt: new Date().toISOString(), ...(decision.note ? { note: decision.note } : {}) };
        this.store.putRevision(revision);
        this.store.emit('revision-rejected', datasetId, { revision: revisionNumber });
        return { dataset: this.store.get(datasetId), revision };
      }
      // Accepting a type change reads the values as the new type; the new type is saved with the accepted revision.
      const dataset = this.store.get(datasetId);
      const retyped = new Map(held.diff.schemaChanges.flatMap(change => change.kind === 'retyped' ? [[change.column, change.to] as const] : []));
      const columns = retyped.size ? dataset.columns.map(column => retyped.has(column.id) ? { ...column, type: retyped.get(column.id)! } : column) : undefined;
      return this.run(datasetId, held.sha256, { actor: 'operator', observedAt: held.observedAt, renames: decision.renames, deciding: { ...held, ...(decision.note ? { note: decision.note } : {}) }, background: false, ...(columns ? { columns } : {}) });
    });
  }

  /** Edits from the dataset view. A type change re-reads the latest file, so stored values follow the new type. */
  async update(datasetId: string, patch: DatasetUpdateInput): Promise<RevisionOutcome> {
    return this.serialize(datasetId, async () => {
      let dataset = this.store.get(datasetId);
      if (dataset.status === 'withdrawn') throw failure('This dataset was withdrawn.', 409);
      let retype = false;
      const columns = dataset.columns.map(column => {
        const edit = patch.columns?.find(entry => entry.id === column.id);
        if (!edit) return column;
        if (edit.type && edit.type !== column.type) retype = true;
        const next: DatasetColumn = { ...column };
        if (edit.name !== undefined) next.name = edit.name;
        if (edit.type !== undefined) next.type = edit.type;
        if (edit.role !== undefined) next.role = edit.role;
        if (edit.confirmed !== undefined) next.confirmed = edit.confirmed;
        for (const field of ['unit', 'direction', 'place', 'entity'] as const) {
          if (edit[field] === null) delete next[field];
          else if (edit[field] !== undefined) (next as Record<string, unknown>)[field] = edit[field];
        }
        if (next.role !== 'place') delete next.place;
        if (next.role !== 'entity') delete next.entity;
        return next;
      });
      if (patch.columns?.some(edit => !dataset.columns.some(column => column.id === edit.id))) throw failure('A column in the edit is not in this dataset.');
      validateColumns(columns, dataset.key);
      // The Neural Map graph reads column meanings: an edit that breaks it, or a graph these columns cannot carry, is refused.
      // A graph may also read the places list's columns (B2b), which then must stay chosen.
      const graph = patch.graph === undefined ? dataset.graph : patch.graph ?? undefined;
      const placesAfter = patch.places === undefined ? dataset.places : patch.places ?? undefined;
      const listAfter = placesAfter ? this.find(placesAfter.from) : undefined;
      // Column IDs belong to one list: a graph that reads them is not carried over to another list by ID.
      if (patch.graph === undefined && dataset.graph && graphUsesPlaces(dataset.graph) && placesAfter && dataset.places && (placesAfter.from !== dataset.places.from)) throw failure(`Its Neural Map graph reads columns of “${this.find(dataset.places.from)?.name ?? 'its places list'}”: take them off the graph before choosing another list.`, 409);
      if (graph && graphUsesPlaces(graph) && !placesAfter) throw failure(patch.graph ? 'This graph reads columns of a places list: choose the places list in Columns first.' : 'Its Neural Map graph reads columns of this places list: take them off the graph first.', 409);
      const graphProblem = graph ? graphMappingProblem(graphUsesPlaces(graph) && listAfter ? [...columns, ...placesGraphColumns(listAfter)] : columns, graph) : null;
      if (graphProblem) throw failure(patch.graph ? graphProblem : `${graphProblem} It is used by this dataset’s Neural Map graph: change the graph first.`, 409);
      // Places from another dataset read this dataset's code column: an edit that breaks them, or a list it cannot use, is refused.
      if (patch.places) {
        const problem = placesProblem({ ...dataset, columns }, this.find(patch.places.from), patch.places);
        if (problem) throw failure(problem, 409);
      } else if (patch.places === undefined && dataset.places && patch.columns) {
        const problem = placesColumnProblem(columns, dataset.places);
        if (problem) throw failure(`${problem} Its rows are placed with “${this.find(dataset.places.from)?.name ?? 'a places list'}”: change the places first.`, 409);
      }
      if (retype && dataset.acceptedRevision) {
        const latest = this.store.revision(datasetId, dataset.acceptedRevision)!;
        if (!this.store.originalInfo(latest.sha256)) throw failure('The latest file is no longer kept, so values cannot be read as the new type. Upload the file again first.', 409);
      }
      // A type change is saved with the re-read revision; until then the stored type stays.
      const placesBefore = dataset.places;
      const saved = retype && dataset.acceptedRevision ? columns.map(column => ({ ...column, type: dataset.columns.find(entry => entry.id === column.id)!.type })) : columns;
      dataset = this.store.save({
        ...dataset, columns: saved,
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        ...(patch.checks !== undefined ? { checks: patch.checks } : {}),
        ...(patch.source !== undefined ? { source: patch.source, sourceState: {} } : {}),
        ...(patch.cadence !== undefined ? (patch.cadence === null ? { cadence: undefined } : { cadence: patch.cadence }) : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        // Link words are kept with single spaces, so the same words read the same everywhere.
        ...(patch.graph !== undefined ? { graph: patch.graph ? { ...patch.graph, links: patch.graph.links.map(link => ({ ...link, label: link.label.replace(/\s+/g, ' ').trim() })) } : undefined } : {}),
        ...(patch.places !== undefined ? { places: patch.places ?? undefined } : {}),
      });
      if (patch.places !== undefined || (dataset.places && (patch.name !== undefined || patch.graph !== undefined))) {
        // The list records this dataset as a use under World Map; a moved or stopped use leaves the old list.
        if (placesBefore && placesBefore.from !== dataset.places?.from) this.forgetPlacesUse(datasetId, placesBefore.from);
        if (dataset.places) this.recordPlacesUse(dataset, dataset.places);
      }
      if (patch.graph !== undefined) {
        // While the graph is on, Neural Map is listed under Used in and a version that removes a column it reads waits.
        const use = this.store.bindings(datasetId).find(binding => binding.consumer.feature === 'neural-map' && binding.consumer.id === 'graph');
        if (patch.graph) this.store.bind(datasetId, { consumer: { feature: 'neural-map', id: 'graph', label: 'Neural Map graph' }, mode: 'latest', columns: graphOwnColumns(patch.graph) });
        else if (use) this.store.unbind(datasetId, use.id);
      }
      this.store.emit('dataset-updated', datasetId);
      if (!retype || !dataset.acceptedRevision) return { dataset };
      const latest = this.store.revision(datasetId, dataset.acceptedRevision)!;
      return this.run(datasetId, latest.sha256, { actor: 'operator', observedAt: latest.observedAt, force: true, background: false, columns });
    });
  }

  withdraw(datasetId: string): LiveDataset {
    const dataset = this.store.withdraw(datasetId);
    if (dataset.places) this.forgetPlacesUse(datasetId, dataset.places.from);
    this.store.emit('dataset-withdrawn', datasetId);
    return dataset;
  }

  private find(datasetId: string): LiveDataset | undefined {
    try { return this.store.get(datasetId); } catch { return undefined; }
  }

  /** The places list lists the dataset under Used in, with the columns it reads, so a version that drops one waits. */
  private recordPlacesUse(dataset: LiveDataset, places: DatasetPlaces) {
    const list = this.find(places.from);
    if (!list || list.status === 'withdrawn') return;
    // The columns its Neural Map graph reads from the list are part of the use, so a list version that drops one waits too.
    const graphReads = Boolean(dataset.graph && graphUsesPlaces(dataset.graph));
    this.store.bind(places.from, { consumer: { feature: 'world-map', id: placesConsumerId(dataset.id), label: `${graphReads ? 'Places and Neural Map nodes' : 'Places'} for “${dataset.name}”` }, mode: 'latest', columns: placesColumns(list, places, dataset.graph ? graphColumns(dataset.graph) : []) });
  }

  private forgetPlacesUse(datasetId: string, listId: string) {
    const use = this.store.bindings(listId).find(binding => binding.consumer.feature === 'world-map' && binding.consumer.id === placesConsumerId(datasetId));
    if (use) this.store.unbind(listId, use.id);
  }

  private serialize<T>(datasetId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.chains.get(datasetId) ?? Promise.resolve();
    const next = previous.then(task, task);
    const settled = next.catch(() => undefined);
    this.chains.set(datasetId, settled);
    void settled.then(() => { if (this.chains.get(datasetId) === settled) this.chains.delete(datasetId); });
    return next;
  }

  private async run(datasetId: string, sha256: string, options: RunOptions): Promise<RevisionOutcome> {
    let dataset = this.store.get(datasetId);
    if (dataset.status === 'withdrawn') throw failure('This dataset was withdrawn.', 409);
    const acceptedRecord = dataset.acceptedRevision ? this.store.revision(datasetId, dataset.acceptedRevision) : undefined;
    const receivedAt = new Date().toISOString();
    if (!options.deciding && !options.force && acceptedRecord?.sha256 === sha256) {
      dataset = this.store.save({ ...dataset, sourceState: { ...dataset.sourceState, ...options.sourceState, lastCheckedAt: receivedAt } });
      return { dataset, revision: acceptedRecord, unchanged: true };
    }
    const { info, bytes } = await this.store.original(sha256);
    const number = options.deciding?.revision ?? dataset.latestRevision + 1;
    const bound = new Set<string>();
    for (const binding of this.store.bindings(datasetId)) for (const column of binding.columns ?? []) bound.add(column);
    for (const check of dataset.checks) for (const column of checkColumns(check)) bound.add(column);
    const plan = await runDatasetWorker({
      operation: 'ingest', bytes, databasePath: this.store.databasePath, datasetId, acceptedRevision: dataset.acceptedRevision,
      dataKey: this.store.dataKey(datasetId), seal: options.deciding || options.force ? 'always' : 'unless-held',
      input: {
        name: info.name, read: dataset.read, columns: options.columns ?? dataset.columns, key: dataset.key, renames: options.renames ?? {}, transaction: dataset.transaction,
        checks: dataset.checks, bound: [...bound], previousRows: acceptedRecord?.rows ?? 0, nextRevision: number, now: Date.now(),
      },
    });
    // The plan was made against the accepted revision of that moment; nothing else writes rows while this chain runs.
    dataset = this.store.get(datasetId);
    if (dataset.status === 'withdrawn') throw failure('This dataset was withdrawn while the file was read.', 409);
    const record: DatasetRevision = {
      datasetId, revision: number, status: 'writing', actor: options.actor, transaction: dataset.transaction,
      sha256, originalName: info.name, originalBytes: info.bytes, originalKept: true, observedAt: options.observedAt, receivedAt,
      schemaVersion: dataset.schemaVersion, rows: plan.acceptedRows,
      diff: plan.diff, checks: plan.checks, heldReasons: plan.heldReasons, notes: plan.notes, ...(plan.sheet ? { sheet: plan.sheet } : {}),
      examples: plan.examples, profile: plan.profile, ...(options.deciding?.note ? { note: options.deciding.note } : {}),
    };

    if (plan.heldReasons.length && !options.deciding && !options.force) {
      for (const earlier of this.store.heldRevisions(datasetId)) this.store.putRevision({ ...earlier, status: 'superseded', decidedAt: receivedAt });
      const held: DatasetRevision = { ...record, status: 'held' };
      this.store.putRevision(held);
      dataset = this.store.save({ ...dataset, latestRevision: Math.max(dataset.latestRevision, number), sourceState: { ...dataset.sourceState, ...options.sourceState, lastCheckedAt: receivedAt } });
      this.store.emit('revision-held', datasetId, { revision: number, message: plan.heldReasons[0] });
      return { dataset, revision: held };
    }

    this.store.putRevision(record);
    dataset = this.store.save({ ...dataset, latestRevision: Math.max(dataset.latestRevision, number) });
    try {
      await this.writePlan(datasetId, number, plan, options.background);
    } catch (error) {
      this.store.undoRows(datasetId, number);
      const rejected: DatasetRevision = { ...record, status: 'rejected', decidedAt: new Date().toISOString(), note: `Not saved: ${error instanceof Error ? error.message : String(error)}` };
      this.store.putRevision(rejected);
      this.store.emit('source-error', datasetId, { revision: number, message: 'A revision could not be saved; nothing from it was kept.' });
      throw error;
    }
    const schemaChanged = plan.diff.schemaChanges.length > 0 || columnsDiffer(dataset.columns, plan.columns);
    const acceptedRevision: DatasetRevision = { ...record, status: 'accepted', schemaVersion: dataset.schemaVersion + (schemaChanged ? 1 : 0), decidedAt: new Date().toISOString() };
    this.store.putRevision(acceptedRevision);
    for (const earlier of this.store.heldRevisions(datasetId)) if (earlier.revision < number) this.store.putRevision({ ...earlier, status: 'superseded', decidedAt: acceptedRevision.decidedAt });
    dataset = this.store.save({
      ...dataset, columns: plan.columns, schemaVersion: acceptedRevision.schemaVersion, acceptedRevision: number,
      sourceState: { ...dataset.sourceState, ...options.sourceState, lastCheckedAt: receivedAt, lastChangedAt: options.observedAt, lastError: undefined, lastErrorAt: undefined, errorCount: undefined, staleSince: undefined },
    });
    this.store.emit('revision-accepted', datasetId, { revision: number, diff: { added: plan.diff.added, removed: plan.diff.removed, changed: plan.diff.changed } });
    for (const listener of this.accepted) { try { listener(dataset, acceptedRevision); } catch { /* a listener only queues */ } }
    return { dataset, revision: acceptedRevision };
  }

  /** Writes new row versions and closes replaced ones in slices sized to ~25 ms (a 250,000-row revision measured 7 Dec: longest server block 63 ms at a 40 ms target). Background refreshes wait for view
   * requests between slices; an operator's own upload yields to the event loop only. */
  private async writePlan(datasetId: string, revision: number, plan: WorkerIngestPlan, background: boolean) {
    const open = unpackRows(plan.packed);
    if (open.length !== plan.openCount) throw failure('The planned rows do not match their count.', 500);
    const sizer = new SliceSizer({ start: 300, min: 50, max: 5000, targetMs: 25 });
    let openAt = 0, closeAt = 0;
    while (openAt < open.length || closeAt < plan.close.length) {
      const size = sizer.current;
      const openSlice = open.slice(openAt, openAt + size);
      const closeSlice = plan.close.slice(closeAt, closeAt + Math.max(0, size - openSlice.length));
      const began = performance.now();
      this.store.writeRows(datasetId, revision, openSlice, closeSlice);
      sizer.record(performance.now() - began);
      openAt += openSlice.length; closeAt += closeSlice.length;
      if (background) await yieldToForeground({ maxWaitMs: 1_000 });
      else await new Promise<void>(resolve => setImmediate(resolve));
      if (this.store.get(datasetId).status === 'withdrawn') throw failure('This dataset was withdrawn while it was saved.', 409);
    }
  }
}

function checkColumns(check: LiveDataset['checks'][number]): string[] {
  switch (check.kind) {
    case 'required-columns': return check.columns;
    case 'range': case 'allowed-values': case 'not-blank': case 'not-future': return [check.column];
    case 'compare': return [check.left, check.right];
    case 'row-drop': return [];
  }
}

function columnsDiffer(before: readonly DatasetColumn[], after: readonly DatasetColumn[]) {
  if (before.length !== after.length) return true;
  return before.some((column, index) => column.id !== after[index].id || column.type !== after[index].type || column.sourceHeader !== after[index].sourceHeader || column.missingSince !== after[index].missingSince);
}

function validateColumns(columns: readonly DatasetColumn[], key: readonly string[]) {
  const ids = new Set<string>(), names = new Set<string>();
  for (const column of columns) {
    if (ids.has(column.id)) throw failure('Two columns share an ID.');
    if (names.has(column.name.toLowerCase())) throw failure(`Two columns are called “${column.name}”.`);
    ids.add(column.id); names.add(column.name.toLowerCase());
    if (column.role === 'place' && !column.place) throw failure(`Say what kind of place “${column.name}” holds.`);
    if (column.role === 'entity' && !column.entity) throw failure(`Say what kind of thing “${column.name}” names.`);
  }
  if (!key.length || key.length > DATASET_LIMITS.keyColumns) throw failure('Choose one to four key columns.');
  for (const id of key) {
    const column = columns.find(entry => entry.id === id);
    if (!column) throw failure('A key column is not in the dataset.');
    if (column.role === 'measure' || column.role === 'note') throw failure(`“${column.name}” is a ${column.role === 'measure' ? 'number to measure' : 'note'}; it cannot identify a row.`);
  }
}

let shared: LiveDatasetIngest | null = null;
export function liveDatasetIngest(): LiveDatasetIngest { return (shared ??= new LiveDatasetIngest()); }
export function resetLiveDatasetIngestForTests() { shared = null; }
