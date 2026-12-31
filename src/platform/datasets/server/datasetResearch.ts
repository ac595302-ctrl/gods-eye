import { z } from 'zod';
import { datasetCellText } from '../shared/datasetBlock';
import { graphRowKey } from '../shared/datasetGraph';
import type { DatasetViewAnswer, DatasetViewSpec } from '../shared/datasetView';
import type { DatasetCell } from '../shared/datasetVocabulary';
import { columnMeaningLabel } from '../shared/datasetVocabulary';
import type { LiveDatasetStore } from './datasetStore';
import { readDatasetView } from './datasetViewRead';

/**
 * Live datasets as research evidence (F-407 A4, plan section 8: "answers cite dataset + revision + row keys"). A research
 * turn that found a dataset's Memory record may read its rows: the latest accepted version, or the version accepted by
 * the turn's as-of date. The read is the same deterministic view a report block uses (no model, no writes); the answer
 * cites the version it read. The dataset's own grants decide, at read time, whether research models may see its rows.
 */
export const DATASET_READ_ROWS = 50;

const columnRef = z.string().trim().min(1).max(120);
export const datasetReadSchema = z.object({
  dataset: z.string().trim().min(1).max(256),
  columns: z.array(columnRef).min(1).max(24).optional(),
  where: z.object({ column: columnRef, equals: z.array(z.string().max(200)).min(1).max(50) }).strict().optional(),
  sort: z.object({ column: columnRef, order: z.enum(['asc', 'desc']).default('asc') }).strict().optional(),
  rows: z.number().int().min(1).max(DATASET_READ_ROWS).optional(),
  version: z.number().int().min(1).optional(),
}).strict();
export type DatasetReadInput = z.infer<typeof datasetReadSchema>;

export type DatasetResearchSource = {
  /** The dataset whose Memory record has this canonical ID. */
  forRecord(objectId: string): string | undefined;
  /** Why research models may not read this dataset's rows now, or null. */
  refusal(datasetId: string): string | null;
  /** The latest version accepted by this time (ms), or null when none was. */
  versionAsOf(datasetId: string, endMs: number): number | null;
  read(datasetId: string, spec: DatasetViewSpec & { revision?: number }, signal?: AbortSignal): Promise<DatasetViewAnswer>;
};

export function createDatasetResearchSource(store: () => LiveDatasetStore, modelsMayRead: (featureId: string) => boolean): DatasetResearchSource {
  return {
    forRecord: objectId => store().datasetForRecord(objectId),
    refusal(datasetId) {
      let dataset;
      try { dataset = store().get(datasetId); } catch { return 'This live dataset no longer exists.'; }
      if (dataset.status === 'withdrawn') return 'This live dataset was withdrawn; its rows are not research evidence any more.';
      if (dataset.grants.sensitivity !== 'normal' || !dataset.grants.agentsMayRead) return 'This dataset is kept from research models (Who may read it, in its Settings).';
      if (!modelsMayRead('analytics')) return 'Research models may not read Analytics data (Memory settings).';
      return null;
    },
    versionAsOf(datasetId, endMs) {
      for (let before: number | undefined; ;) {
        const page = store().revisions(datasetId, 200, before);
        for (const revision of page) {
          const at = Date.parse(revision.decidedAt ?? revision.receivedAt);
          if (revision.status === 'accepted' && Number.isFinite(at) && at <= endMs) return revision.revision;
        }
        if (page.length < 200) return null;
        before = page[page.length - 1].revision;
      }
    },
    read: (datasetId, spec, signal) => readDatasetView(store(), datasetId, spec, signal),
  };
}

/** The newest rows of a live table as plain lines, for a prediction that was given the table. Under the same grants as
 * research; empty when the record is no table, when its rows are kept from models, or when it has none. */
export function newestRowsText(store: () => LiveDatasetStore, modelsMayRead: (featureId: string) => boolean, objectId: string, limit = 60): string {
  const source = createDatasetResearchSource(store, modelsMayRead), id = source.forRecord(objectId);
  if (!id || source.refusal(id)) return '';
  const revision = store().get(id).acceptedRevision, rows = store().revision(id, revision)?.rows || 0;
  if (!rows) return '';
  const page = store().rowsPage(id, revision, Math.max(0, rows - limit), limit);
  const heads = page.columns.map(column => column.unit && !column.name.includes(`(${column.unit})`) ? `${column.name} (${column.unit})` : column.name);
  return [`Rows ${rows - page.rows.length + 1} to ${rows} of ${rows}: ${heads.join(' | ')}`, ...page.rows.map(row => page.columns.map(column => String(cellValue(row.values[column.id]) ?? '')).join(' | '))].join('\n');
}

/** What the model reads: column names with units and meanings, rows keyed as the operator reads them, the counts that
 * say what was left out, and the problems the view found (a column that is not there, a version with no rows). */
export function datasetReadResult(answer: DatasetViewAnswer, citationId: string) {
  const columns = answer.columns.map(column => ({ name: column.name, ...(column.unit ? { unit: column.unit } : {}), meaning: columnMeaningLabel(column as never) }));
  const rows = (answer.table?.rows ?? []).map(row => ({ key: graphRowKey(row.key),
    values: Object.fromEntries(answer.columns.map(column => [column.name, cellValue(row.values[column.id])])) }));
  const shown = rows.length;
  return {
    citationId, dataset: answer.name, version: answer.revision, latestVersion: answer.latestRevision, acceptedAt: answer.acceptedAt,
    columns, rows, rowsShown: shown, rowsMatched: answer.matched, rowsInVersion: answer.total, complete: answer.complete,
    ...(answer.problems.length ? { problems: answer.problems } : {}),
    note: `Rows of version ${answer.revision}${answer.revision !== answer.latestRevision ? ` (the latest is ${answer.latestRevision})` : ''}, read by the app without a model. Cite [${citationId}] for figures from them and name the version. ${shown < answer.matched ? `Only ${shown} of ${answer.matched} matching rows are shown: never total or average rows you did not read; filter or sort to read the ones you need.` : 'Every matching row is shown.'} A blank value is missing, not zero.`,
  };
}

function cellValue(value: DatasetCell | undefined): string | number | boolean | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value;
  return datasetCellText(value).slice(0, 400);
}
