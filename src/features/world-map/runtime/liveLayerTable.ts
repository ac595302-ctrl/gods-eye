import { datasetLayerCsv, type DatasetLayerAnswer, type DatasetLayerColumns } from '../../../platform/datasets/shared/datasetLayer';
import { defaultLayerRule, type LayerColumns, type LayerRule, type LayerTable } from './computedLayer';

/** A live dataset's layer answer as the computed layer's table (F-407 A4). The kept input is the version's rows as CSV. */
export function liveLayerTable(answer: DatasetLayerAnswer, columns: DatasetLayerColumns, pinned: boolean): LayerTable {
  return {
    name: answer.name, headers: answer.headers, rows: answer.rows, truncated: answer.truncated, sample: false,
    inputText: datasetLayerCsv(answer.headers, answer.rows),
    liveDataset: { datasetId: answer.datasetId, revision: answer.revision, latestRevision: answer.latestRevision, acceptedAt: answer.acceptedAt, pinned, total: answer.total, columnIds: answer.columnIds, columns, ...(answer.placed ? { placed: answer.placed } : {}) },
  };
}

/**
 * The operator's rule carried to a new version by column ID, because a new version can add, remove or reorder columns.
 * A measure that is gone falls back to the layer's first measure and says so; a filter on a column that is gone is
 * removed and named. Nothing else in the rule changes.
 */
export function carryLayerRule(rule: LayerRule, from: LayerTable, to: LayerTable, fallback: LayerRule): { rule: LayerRule; dropped: string[] } {
  const fromIds = from.liveDataset?.columnIds ?? [], toIds = to.liveDataset?.columnIds ?? [];
  const at = (column: number) => toIds.indexOf(fromIds[column]);
  const dropped: string[] = [];
  const measure = at(rule.measure);
  const mode = measure >= 0 && to.liveDataset?.columns.dates.includes(measure) ? 'age' : 'value';
  // A column that changed between dates and numbers keeps its place in the rule, but its limits no longer apply.
  const next: LayerRule = measure < 0 ? { ...fallback, filters: [] } : mode === rule.mode ? { ...rule, measure, filters: [] } : { ...rule, measure, mode, min: undefined, max: undefined, filters: [] };
  if (measure < 0) dropped.push(`${from.headers[rule.measure] ?? 'The measured column'} is not in this version, so the layer measures ${to.headers[fallback.measure] ?? 'another column'}.`);
  for (const filter of rule.filters) {
    const column = at(filter.column);
    if (column >= 0) next.filters.push({ ...filter, column });
    else dropped.push(`The filter “${filter.value}” was removed: ${from.headers[filter.column] ?? 'its column'} is not in this version.`);
  }
  return { rule: next, dropped };
}

/** A live dataset opens on its first measure (the operator marked it), not on the age of its date column. */
export const liveLayerDefaultRule = (columns: LayerColumns): LayerRule => columns.numeric.length ? { measure: columns.numeric[0], mode: 'value', filters: [], order: 'desc' } : defaultLayerRule(columns);
