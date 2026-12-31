import { datasetCheckSentence, type DatasetCell } from '../../../../platform/datasets/shared/datasetVocabulary';
export {
  MEANING_GROUPS, SCHEMES_FOR, SCHEME_LABELS, TYPE_LABELS, UNIT_SUGGESTIONS, applyMeaning, meaningOf, meaningText, sameMeaning, typeFor,
} from '../../../../platform/datasets/shared/datasetMeanings';
export type { Meaning } from '../../../../platform/datasets/shared/datasetMeanings';
import type { DatasetColumn, DatasetCheck, DatasetRevision, DatasetSource, DatasetSummary, LiveDataset } from '../../../../platform/datasets/shared/datasetContract';
import { datasetSourceLabel } from '../../../../platform/datasets/client/datasetClient';

/** Words and number formats for the live data views (F-407). Values are shown as stored; nothing is rounded away. */
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 });
export const count = (value: number) => value.toLocaleString();
export const plural = (value: number, one: string, many = `${one}s`) => `${count(value)} ${value === 1 ? one : many}`;

export function cellText(value: DatasetCell | undefined, column?: Pick<DatasetColumn, 'type' | 'role'>): string {
  if (value === null || value === undefined || value === '') return '';
  // A year, code or identifier is not a quantity: digit grouping is for measures only.
  if (typeof value === 'number') return column?.role && column.role !== 'measure' ? String(value) : number.format(value);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (column?.type === 'datetime' && /^\d{4}-\d{2}-\d{2}T/.test(value)) return value.replace('T', ' ').replace(/:00(\.000)?Z$/, ' UTC').replace(/(\.\d+)?Z$/, ' UTC');
  return value;
}

export const TRANSACTION_TEXT = {
  snapshot: { label: 'Replace all rows', detail: 'Each new file is the whole table. Rows missing from it are removed.' },
  update: { label: 'Update rows by key', detail: 'Rows with a known key are updated, new keys are added, nothing is removed.' },
  append: { label: 'Only add new rows', detail: 'Rows with a new key are added; known rows never change.' },
} as const;

export function statusOf(dataset: Pick<DatasetSummary, 'status' | 'held' | 'stale' | 'lastError' | 'acceptedRevision'>): { tone: 'ok' | 'wait' | 'warn' | 'off'; text: string } {
  if (dataset.status === 'withdrawn') return { tone: 'off', text: 'Withdrawn' };
  if (dataset.held) return { tone: 'wait', text: dataset.held === 1 ? 'A new version waits for you' : `${dataset.held} new versions wait for you` };
  if (dataset.lastError) return { tone: 'warn', text: 'Last check failed' };
  if (!dataset.acceptedRevision) return { tone: 'wait', text: 'Saving rows' };
  if (dataset.stale) return { tone: 'warn', text: 'No new data on time' };
  if (dataset.status === 'paused') return { tone: 'off', text: 'Paused' };
  return { tone: 'ok', text: 'Up to date' };
}

export function revisionStatusText(revision: Pick<DatasetRevision, 'status' | 'actor'>): string {
  switch (revision.status) {
    case 'accepted': return revision.actor === 'operator' ? 'Accepted' : 'Accepted automatically';
    case 'held': return 'Waiting for you';
    case 'rejected': return 'Rejected';
    case 'superseded': return 'Replaced by a newer file';
    default: return 'Saving';
  }
}

/** Where a version came from. The app records a dataset's first version as the operator's even when it read it from a source. */
export function revisionOriginText(revision: Pick<DatasetRevision, 'actor' | 'revision'>, source: DatasetSource): string {
  if (revision.actor === 'operator') {
    if (source.kind === 'sheet') return 'Saved in the sheet';
    if (source.kind === 'upload' || revision.revision > 1) return 'Uploaded by you';
  }
  return datasetSourceLabel(source);
}

export function diffText(diff: Pick<DatasetRevision['diff'], 'added' | 'changed' | 'removed'> & { ignored?: number }): string {
  const parts = [diff.added && `${count(diff.added)} added`, diff.changed && `${count(diff.changed)} changed`, diff.removed && `${count(diff.removed)} removed`, diff.ignored && `${count(diff.ignored)} not applied`].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'No row changes';
}

export function checkText(check: DatasetCheck, columns: readonly DatasetColumn[]): string {
  return datasetCheckSentence(check, id => columns.find(column => column.id === id)?.name);
}

export const readyFor = (dataset: Pick<LiveDataset, 'columns' | 'acceptedRevision'>) => {
  const live = dataset.columns.filter(column => column.missingSince === undefined);
  return {
    rows: dataset.acceptedRevision > 0,
    place: live.some(column => column.role === 'place') || (live.some(column => column.role === 'latitude') && live.some(column => column.role === 'longitude')),
    entity: live.some(column => column.role === 'entity'),
    measure: live.some(column => column.role === 'measure'),
  };
};
