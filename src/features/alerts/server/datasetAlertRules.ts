import { z } from 'zod';
import type { DatasetCell, DatasetColumn, DatasetRow, LiveDataset } from '../../../platform/datasets/shared/datasetContract';
import { graphRowKey } from '../../../platform/datasets/shared/datasetGraph';
import { DATASET_HEALTH_EVENTS, type DatasetAlertCondition, type DatasetAlertRow } from '../shared/alertTypes';

/** Data rules, validated and evaluated (F-407 A4). A value rule reads one number column of a live dataset's accepted
 * rows, grouped by the dataset's key without its time column ("a Port" when the key is Port code + Date):
 * - threshold: a row whose figure is above or below a line;
 * - change: a row whose figure is more than a percentage below or above the average of the same group's rows in the
 *   days before it (at least two earlier rows, and an average above zero; a blank figure is missing, never zero);
 * - revised (F-407 B3b): a row whose figure differs from the same figure's report just before it. The figure is the key
 *   without its edition column (an accession number, an as-of date) and order column; "before" is by the order column
 *   (the filed date), ties by the edition's text. A first report has nothing to differ from; a blank is never compared.
 * Evaluation reads rows slice by slice (the store's keyset pages) and yields between slices; it holds only the rows it
 * may report and, for a change rule, the earlier figures of the groups it reports on. No model, no writes. */

export const DATASET_ALERT_ROWS = 12;
const MAX_CANDIDATES = 20_000, MAX_GROUPS = 50;

const channelRef = z.object({ channelId: z.string().trim().min(1).max(60), minTier: z.enum(['interrupt', 'digest']) }).strict();
const columnId = z.string().trim().min(1).max(80);
export const datasetConditionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('threshold'), column: columnId, op: z.enum(['above', 'below']), value: z.number().finite() }).strict(),
  z.object({ kind: z.literal('change'), column: columnId, direction: z.enum(['falls', 'rises']), percent: z.number().finite().gt(0).max(1000), days: z.number().int().min(2).max(366) }).strict(),
  z.object({ kind: z.literal('revised'), column: columnId, edition: columnId, order: columnId, percent: z.number().finite().min(0).max(1000) }).strict(),
  z.object({ kind: z.literal('health'), events: z.array(z.enum(DATASET_HEALTH_EVENTS)).min(1, 'Choose at least one event.').max(DATASET_HEALTH_EVENTS.length) }).strict(),
]);
export const datasetAlertRuleInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  datasetId: z.string().trim().min(1).max(80),
  condition: datasetConditionSchema,
  importance: z.enum(['interrupt', 'digest']),
  enabled: z.boolean(),
  notifyAt: z.enum(['interrupt', 'digest', 'off']).default('interrupt'),
  sendTo: z.array(channelRef).max(8).default([]),
}).strict();

/** The columns a value rule reads, or why it cannot read them in this dataset now. A revised rule's time is its order
 * column, and its groups leave out the edition and order columns. */
export type DatasetRuleShape = { column: DatasetColumn; time: DatasetColumn | null; groups: DatasetColumn[]; edition?: DatasetColumn };
export function datasetRuleShape(dataset: Pick<LiveDataset, 'status' | 'columns' | 'key'>, condition: DatasetAlertCondition): DatasetRuleShape | { problem: string } {
  if (dataset.status === 'withdrawn') return { problem: 'The dataset was withdrawn.' };
  if (condition.kind === 'health') return { problem: 'A health rule reads no rows.' };
  const live = dataset.columns.filter(column => column.missingSince === undefined);
  const column = live.find(item => item.id === condition.column);
  if (!column) return { problem: `“${dataset.columns.find(item => item.id === condition.column)?.name ?? 'That column'}” is not in the latest version.` };
  if (column.type !== 'number') return { problem: `“${column.name}” is not a number column.` };
  if (condition.kind === 'revised') return revisedShape(dataset, live, column, condition);
  const time = live.find(item => item.role === 'time' && (item.type === 'date' || item.type === 'datetime')) ?? null;
  if (condition.kind === 'change' && !time) return { problem: 'A change rule compares rows over time: mark a date column as Time in Columns first.' };
  const groups = dataset.key.filter(id => id !== time?.id).map(id => live.find(item => item.id === id)).filter((item): item is DatasetColumn => Boolean(item));
  return { column, time, groups };
}
function revisedShape(dataset: Pick<LiveDataset, 'columns' | 'key'>, live: DatasetColumn[], column: DatasetColumn, condition: Extract<DatasetAlertCondition, { kind: 'revised' }>): DatasetRuleShape | { problem: string } {
  const named = (id: string, fallback: string) => dataset.columns.find(item => item.id === id)?.name ?? fallback;
  const edition = live.find(item => item.id === condition.edition);
  if (!edition) return { problem: `“${named(condition.edition, 'The edition column')}” is not in the latest version.` };
  if (edition.id === column.id) return { problem: 'The edition column cannot be the figure itself.' };
  if (!dataset.key.includes(edition.id)) return { problem: `“${edition.name}” is not in the dataset’s key, so it does not tell reports of the same figure apart. Choose a key column, or add it to the key in Columns.` };
  const order = live.find(item => item.id === condition.order);
  if (!order) return { problem: `“${named(condition.order, 'The order column')}” is not in the latest version.` };
  if (order.type !== 'date' && order.type !== 'datetime') return { problem: `“${order.name}” is not a date column, so it cannot say which report is newer.` };
  const groups = dataset.key.filter(id => id !== edition.id && id !== order.id).map(id => live.find(item => item.id === id)).filter((item): item is DatasetColumn => Boolean(item));
  if (!groups.length) return { problem: `The key has no column besides “${edition.name}” to say which figure a row is.` };
  return { column, time: order, groups, edition };
}

/** The columns a rule reads, for its use of the dataset ("Used in"): a new version that removes one waits for review. */
export function datasetRuleColumns(shape: DatasetRuleShape): string[] {
  return [...new Set([shape.column.id, ...(shape.time ? [shape.time.id] : []), ...(shape.edition ? [shape.edition.id] : []), ...shape.groups.map(column => column.id)])];
}

const cellText = (cell: DatasetCell | undefined) => cell === null || cell === undefined ? '' : String(cell).replace(/\s+/g, ' ').trim();
const timeOf = (cell: DatasetCell | undefined) => { const at = typeof cell === 'string' ? Date.parse(cell) : NaN; return Number.isFinite(at) ? at : null; };
const figureOf = (cell: DatasetCell | undefined) => typeof cell === 'number' && Number.isFinite(cell) ? cell : null;

type Candidate = { row: DatasetAlertRow; group: string; at: number | null };
/** For a revised rule each hit is one edition (a filing), `group` is its edition text and `count` how many of its figures
 * differ (its rows list the first DATASET_ALERT_ROWS). */
export type DatasetRuleHits = { hits: Array<{ group: string; rows: DatasetAlertRow[]; count?: number }>; groups: number; candidates: number; notCompared: number; rowsRead: number; capped: boolean };
export type RowReader = (after: number) => Promise<{ rows: DatasetRow[]; last: number | null }> | { rows: DatasetRow[]; last: number | null };

/** Which rows meet a value rule. `pick` chooses the rows that may be reported (the rows a new version added or changed, or
 * the rows of the preview's window); every row of the version counts towards a change rule's averages. */
export async function evaluateDatasetRule(read: RowReader, shape: DatasetRuleShape, condition: Exclude<DatasetAlertCondition, { kind: 'health' }>,
  pick: (row: DatasetRow, at: number | null) => boolean, pause: () => Promise<void> = async () => undefined): Promise<DatasetRuleHits> {
  if (condition.kind === 'revised') return evaluateRevisions(read, shape, condition, pick, pause);
  const groupOf = (row: DatasetRow) => shape.groups.map(column => cellText(row.values[column.id])).filter(Boolean).join(' · ');
  const candidates: Candidate[] = [];
  let rowsRead = 0, capped = false;
  // Pass 1: the rows that may be reported.
  for (let after = 0; ;) {
    const slice = await read(after);
    for (const row of slice.rows) {
      rowsRead++;
      const at = shape.time ? timeOf(row.values[shape.time.id]) : null;
      if (!pick(row, at)) continue;
      const value = figureOf(row.values[shape.column.id]);
      if (value === null) continue;
      if (condition.kind === 'threshold' && !(condition.op === 'above' ? value > condition.value : value < condition.value)) continue;
      if (candidates.length >= MAX_CANDIDATES) { capped = true; continue; }
      const time = shape.time ? cellText(row.values[shape.time.id]) || null : null;
      candidates.push({ row: { key: graphRowKey(row.key), group: groupOf(row), time, value }, group: groupOf(row), at });
    }
    if (slice.last === null) break;
    after = slice.last;
    await pause();
  }
  let notCompared = 0;
  let found = candidates;
  if (condition.kind === 'change') {
    // Pass 2: the earlier figures of the candidates' groups, within the window before the latest candidate of each group.
    const span = condition.days * 86_400_000;
    const windows = new Map<string, { from: number; to: number; points: Array<[number, number]> }>();
    for (const candidate of candidates) {
      if (candidate.at === null) continue;
      const window = windows.get(candidate.group) ?? { from: Infinity, to: -Infinity, points: [] };
      window.from = Math.min(window.from, candidate.at - span); window.to = Math.max(window.to, candidate.at);
      windows.set(candidate.group, window);
    }
    for (let after = 0; windows.size;) {
      const slice = await read(after);
      for (const row of slice.rows) {
        const window = windows.get(groupOf(row));
        const at = timeOf(row.values[shape.time!.id]), value = figureOf(row.values[shape.column.id]);
        if (!window || at === null || value === null || at < window.from || at >= window.to) continue;
        window.points.push([at, value]);
      }
      if (slice.last === null) break;
      after = slice.last;
      await pause();
    }
    for (const window of windows.values()) window.points.sort((a, b) => a[0] - b[0]);
    found = [];
    for (const candidate of candidates) {
      const window = windows.get(candidate.group);
      if (candidate.at === null || !window) { notCompared++; continue; }
      let sum = 0, count = 0;
      for (const [at, value] of window.points) { if (at >= candidate.at - span && at < candidate.at) { sum += value; count++; } }
      const baseline = count ? sum / count : 0;
      if (count < 2 || baseline <= 0) { notCompared++; continue; }
      const change = (candidate.row.value! - baseline) / baseline * 100;
      if (condition.direction === 'falls' ? change > -condition.percent : change < condition.percent) continue;
      found.push({ ...candidate, row: { ...candidate.row, baseline: Math.round(baseline * 100) / 100, baselineRows: count, change: Math.round(change * 10) / 10 } });
    }
  }
  // One alert per group, newest rows first; a version reports at most MAX_GROUPS groups.
  const byGroup = new Map<string, Candidate[]>();
  for (const candidate of found) byGroup.set(candidate.group, [...(byGroup.get(candidate.group) ?? []), candidate]);
  const hits = [...byGroup.entries()].map(([group, items]) => ({ group, latest: Math.max(...items.map(item => item.at ?? 0)),
    rows: items.sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || b.row.key.localeCompare(a.row.key)).slice(0, DATASET_ALERT_ROWS).map(item => item.row) }))
    .sort((a, b) => b.latest - a.latest || a.group.localeCompare(b.group)).slice(0, MAX_GROUPS).map(({ group, rows }) => ({ group, rows }));
  return { hits, groups: byGroup.size, candidates: found.length, notCompared, rowsRead, capped };
}

type Report = { at: number; edition: string; value: number; time: string | null };
const MAX_HELD = 100_000;
/** a before b: by the order date, then by the edition's text. */
const earlier = (a: Report, b: Report) => a.at < b.at || (a.at === b.at && a.edition < b.edition);

/** Which rows report a figure again with a different value (F-407 B3b). Pass 1 picks the rows that may be reported; pass 2
 * reads the same figures' other reports: for each figure, every report in the span of its picked rows and the latest one
 * before that span (nothing older can be "just before"). A figure whose span holds too many reports is left uncompared,
 * never compared with an older report. One hit per edition, newest first. */
async function evaluateRevisions(read: RowReader, shape: DatasetRuleShape, condition: Extract<DatasetAlertCondition, { kind: 'revised' }>,
  pick: (row: DatasetRow, at: number | null) => boolean, pause: () => Promise<void>): Promise<DatasetRuleHits> {
  const edition = shape.edition!, order = shape.time!;
  const groupOf = (row: DatasetRow) => shape.groups.map(column => cellText(row.values[column.id])).filter(Boolean).join(' · ');
  const reportOf = (row: DatasetRow): Report | null => {
    const at = timeOf(row.values[order.id]), value = figureOf(row.values[shape.column.id]);
    return at === null || value === null ? null : { at, edition: cellText(row.values[edition.id]), value, time: cellText(row.values[order.id]) || null };
  };
  const candidates: Array<{ key: string; group: string; report: Report }> = [];
  let rowsRead = 0, capped = false, notCompared = 0;
  for (let after = 0; ;) {
    const slice = await read(after);
    for (const row of slice.rows) {
      rowsRead++;
      const at = timeOf(row.values[order.id]);
      if (!pick(row, at) || figureOf(row.values[shape.column.id]) === null) continue;
      const report = reportOf(row);
      if (!report) { notCompared++; continue; }
      if (candidates.length >= MAX_CANDIDATES) { capped = true; continue; }
      candidates.push({ key: graphRowKey(row.key), group: groupOf(row), report });
    }
    if (slice.last === null) break;
    after = slice.last;
    await pause();
  }
  const figures = new Map<string, { from: number; to: number; before: Report | null; within: Report[]; overflow: boolean }>();
  for (const candidate of candidates) {
    const figure = figures.get(candidate.group) ?? { from: Infinity, to: -Infinity, before: null, within: [], overflow: false };
    figure.from = Math.min(figure.from, candidate.report.at); figure.to = Math.max(figure.to, candidate.report.at);
    figures.set(candidate.group, figure);
  }
  let held = 0;
  for (let after = 0; figures.size;) {
    const slice = await read(after);
    for (const row of slice.rows) {
      const figure = figures.get(groupOf(row));
      const report = figure && reportOf(row);
      if (!figure || !report || report.at > figure.to) continue;
      if (report.at < figure.from) { if (!figure.before || earlier(figure.before, report)) figure.before = report; continue; }
      if (held >= MAX_HELD) { figure.overflow = true; capped = true; continue; }
      figure.within.push(report); held++;
    }
    if (slice.last === null) break;
    after = slice.last;
    await pause();
  }
  // Each figure's reports in order; for every picked row, the latest earlier report of another edition.
  const found: Array<{ row: DatasetAlertRow; at: number; edition: string }> = [];
  const byGroup = new Map<string, typeof candidates>();
  for (const candidate of candidates) byGroup.set(candidate.group, [...(byGroup.get(candidate.group) ?? []), candidate]);
  for (const [group, items] of byGroup) {
    const figure = figures.get(group)!;
    if (figure.overflow) { notCompared += items.length; continue; }
    const reports = figure.within.sort((a, b) => earlier(a, b) ? -1 : earlier(b, a) ? 1 : 0);
    items.sort((a, b) => earlier(a.report, b.report) ? -1 : earlier(b.report, a.report) ? 1 : 0);
    let last = figure.before, other: Report | null = null, next = 0;
    for (const item of items) {
      while (next < reports.length && earlier(reports[next], item.report)) {
        const report = reports[next++];
        if (last && last.edition !== report.edition) other = last;
        last = report;
      }
      const previous = last && last.edition !== item.report.edition ? last : other;
      if (!previous) continue;
      const difference = item.report.value - previous.value;
      if (difference === 0) continue;
      const percent = previous.value === 0 ? Infinity : Math.abs(difference) / Math.abs(previous.value) * 100;
      if (condition.percent > 0 && percent <= condition.percent) continue;
      found.push({ at: item.report.at, edition: item.report.edition, row: { key: item.key, group, time: item.report.time, value: item.report.value, edition: item.report.edition,
        previous: { value: previous.value, edition: previous.edition, time: previous.time },
        ...(Number.isFinite(percent) ? { change: Math.round(difference / Math.abs(previous.value) * 10_000) / 100 } : {}) } });
    }
  }
  const byEdition = new Map<string, typeof found>();
  for (const item of found) byEdition.set(item.edition, [...(byEdition.get(item.edition) ?? []), item]);
  const hits = [...byEdition.entries()].map(([name, items]) => ({ group: name, latest: Math.max(...items.map(item => item.at)), count: items.length,
    rows: items.map(item => item.row).sort((a, b) => a.group.localeCompare(b.group) || a.key.localeCompare(b.key)).slice(0, DATASET_ALERT_ROWS) }))
    .sort((a, b) => b.latest - a.latest || b.group.localeCompare(a.group)).slice(0, MAX_GROUPS).map(({ group, rows, count }) => ({ group, rows, count }));
  return { hits, groups: byEdition.size, candidates: found.length, notCompared, rowsRead, capped };
}
