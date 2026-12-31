import { createDatasetView, type DatasetViewAnswer, type DatasetViewSpec } from '../shared/datasetView';
import type { LiveDatasetStore } from './datasetStore';

/**
 * Reads one revision of a dataset into a view (F-407 A4): keyset slices of 2,000 rows, a yield to the event loop between
 * slices so other requests are served, and a deadline. A read that runs out of time says so (complete: false) and shows
 * what it read, never a silent partial table.
 */
const SLICE = 2_000;
const DEADLINE_MS = 8_000;

export async function readDatasetView(store: LiveDatasetStore, datasetId: string, spec: DatasetViewSpec & { revision?: number }, signal?: AbortSignal): Promise<DatasetViewAnswer> {
  const dataset = store.get(datasetId);
  const revision = spec.revision ?? dataset.acceptedRevision;
  const base = { datasetId, name: dataset.name, revision, latestRevision: dataset.acceptedRevision, status: dataset.status };
  if (dataset.status === 'withdrawn') {
    // A withdrawn dataset is no longer used anywhere: its blocks show nothing rather than its last rows.
    const view = createDatasetView(spec, dataset.columns);
    return { ...view.result(), ...base, total: 0, complete: true, acceptedAt: null, problems: [...view.problems, 'This dataset was withdrawn.'] };
  }
  const record = revision ? store.revision(datasetId, revision) : undefined;
  if (!revision || !record || record.status !== 'accepted') {
    const view = createDatasetView(spec, dataset.columns);
    return { ...view.result(), ...base, total: 0, complete: true, acceptedAt: null, problems: [...view.problems, revision ? `Version ${revision} has no accepted rows.` : 'This dataset has no accepted version yet.'] };
  }
  // A column the file lost in this version or before it is not shown as an empty column; naming it is a problem.
  const present = dataset.columns.filter(column => column.missingSince === undefined || column.missingSince > revision);
  const view = createDatasetView(spec, present, dataset.columns.filter(column => !present.includes(column)));
  const started = Date.now();
  let after = 0, complete = true;
  for (;;) {
    if (signal?.aborted) throw Object.assign(new Error('Request closed.'), { statusCode: 499 });
    const slice = store.rowSlice(datasetId, revision, after, SLICE);
    view.add(slice.rows);
    if (slice.last === null || slice.rows.length < SLICE) break;
    after = slice.last;
    if (Date.now() - started > DEADLINE_MS) { complete = false; break; }
    await new Promise<void>(resolve => setImmediate(resolve));
  }
  const result = view.result();
  if (!complete) result.problems.push(`Only the first ${result.scanned.toLocaleString('en-US')} of ${record.rows.toLocaleString('en-US')} rows were read in time; filter the block to narrow it.`);
  return { ...result, ...base, total: record.rows, complete, acceptedAt: record.decidedAt ?? record.receivedAt };
}
