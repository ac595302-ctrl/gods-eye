import type { DatasetCell } from './datasetVocabulary';

/**
 * A view of one revision of a live dataset (F-407 A4): the rows a report table shows, or the points a report chart draws.
 * A report block, an answer or a dashboard names columns, a filter, a sort and a chart; the server reads the sealed rows
 * slice by slice and feeds them here. Nothing is guessed: a column that is not in the dataset is named as a problem, a
 * filter on a missing column matches nothing, and a chart over too many series or points says what it left out.
 * Pure and zod-free, so the server route and the tests share it.
 */
export type DatasetViewColumn = { id: string; name: string; type: string; role: string; unit?: string };
export type DatasetViewSpec = {
  /** Names or IDs, in the order to show; all columns when absent. */
  columns?: string[];
  where?: { column: string; equals: string[] };
  /** Keeps rows whose number in `column` is within min..max; rows outside, or with no number there, are counted as left out. */
  range?: { column: string; min?: number; max?: number };
  sort?: { column: string; order: 'asc' | 'desc' };
  /** Table rows to show, at most VIEW_LIMITS.tableRows. */
  rows?: number;
  chart?: { kind: 'line' | 'bar'; x: string; y: string; series?: string; aggregate: 'sum' | 'mean' | 'last' };
  /** Each group's latest figure against its own earlier rows (Phase B): the average of the `days` before it, or the row
   * a year (52 weeks) earlier. The answer is a table, so every renderer and export shows it as one. */
  compare?: DatasetCompareSpec;
  /** One figure from the rows (C1d-2d): a number column summed, averaged, or its lowest or highest value. */
  number?: DatasetNumberSpec;
};
export type DatasetNumberSpec = {
  value: string; aggregate: 'sum' | 'mean' | 'min' | 'max';
  /** The rows of the latest day or week of `time` only, or all the rows that pass the filter. */
  over?: 'all' | 'latest-day' | 'latest-week'; time?: string;
};
export type DatasetCompareSpec = {
  value: string; time: string; by?: string[]; days?: number; against?: 'average' | 'year-ago';
  /** Rows of a group in the same day or week are combined first (summed or averaged): a port's vessel classes, a
   * retailer's sites. Without it each row is its own point. */
  period?: 'day' | 'week'; aggregate?: 'sum' | 'mean';
};
export type DatasetChartPoint = { x: string | number; y: number; rows: number };
export type DatasetChartLine = { name: string; points: DatasetChartPoint[] };
export type DatasetViewResult = {
  columns: DatasetViewColumn[];
  /** Rows read, rows that passed the filter. */
  scanned: number;
  matched: number;
  /** Rows the range filter left out (outside it, or no number in its column). */
  outOfRange?: number;
  table?: { rows: Array<{ key: string; values: Record<string, DatasetCell> }> };
  chart?: {
    kind: 'line' | 'bar'; aggregate: 'sum' | 'mean' | 'last';
    x: DatasetViewColumn; y: DatasetViewColumn; series?: DatasetViewColumn;
    xKind: 'time' | 'number' | 'category';
    lines: DatasetChartLine[];
    /** Series and categories left out of the drawing, and rows whose y was blank or not a number. */
    hiddenSeries: number; hiddenCategories: number; skippedRows: number;
  };
  /** Set for a comparison: what was compared, how many groups there were and what was left out. */
  compare?: { value: DatasetViewColumn; time: DatasetViewColumn; by: DatasetViewColumn[]; days: number; against: 'average' | 'year-ago'; period?: 'day' | 'week'; aggregate?: 'sum' | 'mean'; groups: number; hiddenGroups: number; notCompared: number; skippedRows: number };
  /** Set for one figure: the figure (null when no row has a number), how many rows made it, and for the latest day or
   * week which one it is (its ISO date; a week by its Monday). Rows without a number, or without a time when one is
   * needed, are counted as skipped. */
  number?: { value: DatasetViewColumn; aggregate: 'sum' | 'mean' | 'min' | 'max'; over: 'all' | 'latest-day' | 'latest-week'; time?: DatasetViewColumn; figure: number | null; rows: number; period?: string; skippedRows: number };
  problems: string[];
};

/** The view as the server answers it: the result plus which dataset and version it came from, and whether every row was read. */
export type DatasetViewAnswer = DatasetViewResult & { datasetId: string; name: string; revision: number; latestRevision: number; total: number; complete: boolean; acceptedAt: string | null; status: string };

export const VIEW_LIMITS = { tableRows: 200, chartSeries: 6, trackedSeries: 200, pointsPerSeries: 2_000, barCategories: 30, compareGroups: 2_000, comparePoints: 500_000 } as const;
const DAY_MS = 86_400_000;
/** A year earlier is 52 weeks earlier, so a weekday meets the same weekday; the nearest row within 3 days of it counts. */
const YEAR_AGO_DAYS = 364, YEAR_AGO_SLACK_DAYS = 3;
/** Monday 00:00 UTC of the instant's ISO week. */
const weekStart = (at: number) => { const day = Math.floor(at / DAY_MS) * DAY_MS; return day - ((new Date(day).getUTCDay() + 6) % 7) * DAY_MS; };

const plain = (value: string) => value.trim().toLowerCase();
export function resolveViewColumn(columns: readonly DatasetViewColumn[], ref: string): DatasetViewColumn | undefined {
  return columns.find(column => column.id === ref) ?? columns.find(column => plain(column.name) === plain(ref));
}
const cellKey = (value: DatasetCell | undefined) => value === null || value === undefined ? '' : plain(String(value));
const compare = (a: DatasetCell | undefined, b: DatasetCell | undefined) => {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true });
};
const xKindOf = (column: DatasetViewColumn): 'time' | 'number' | 'category' => column.type === 'date' || column.type === 'datetime' ? 'time' : column.type === 'number' ? 'number' : 'category';

/** `removed` are columns the dataset had before this version; naming one says so instead of showing an empty column. */
export function createDatasetView(spec: DatasetViewSpec, columns: readonly DatasetViewColumn[], removed: readonly DatasetViewColumn[] = []) {
  const problems: string[] = [];
  const need = (ref: string, what: string) => {
    const found = resolveViewColumn(columns, ref);
    if (!found) { const gone = resolveViewColumn(removed, ref); problems.push(gone ? `${what}: “${gone.name}” is not in this version of the file.` : `${what}: there is no column named “${ref}”.`); }
    return found;
  };
  // A comparison makes its own columns: the block's column list and sort name those, not the dataset's.
  const comparing = Boolean(spec.compare && !spec.chart);
  const shown = !comparing && spec.columns?.length ? spec.columns.map(ref => need(ref, 'Column')).filter((column): column is DatasetViewColumn => Boolean(column)) : [...columns];
  const whereColumn = spec.where ? need(spec.where.column, 'Filter') : undefined;
  const allowed = spec.where ? new Set(spec.where.equals.map(plain)) : null;
  // A filter on a column that is not there matches nothing: an unfiltered table under a filtered title would mislead.
  const rangeColumn = spec.range ? need(spec.range.column, 'Range') : undefined;
  if (rangeColumn && rangeColumn.type !== 'number') problems.push(`Range: “${rangeColumn.name}” is not a number column.`);
  const filterBroken = Boolean((spec.where && !whereColumn) || (spec.range && (!rangeColumn || rangeColumn.type !== 'number')));
  let outOfRange = 0;
  const sortColumn = spec.sort && !comparing ? need(spec.sort.column, 'Sort') : undefined;
  const limit = Math.min(Math.max(1, spec.rows ?? 20), VIEW_LIMITS.tableRows);

  const chartSpec = spec.chart;
  const x = chartSpec ? need(chartSpec.x, 'Chart x') : undefined;
  const y = chartSpec ? need(chartSpec.y, 'Chart y') : undefined;
  const series = chartSpec?.series ? need(chartSpec.series, 'Chart series') : undefined;
  if (y && y.type !== 'number') problems.push(`Chart y: “${y.name}” is not a number column.`);
  const chartReady = Boolean(chartSpec && x && y && y.type === 'number' && (!chartSpec.series || series));

  const compareSpec = chartSpec ? undefined : spec.compare;
  if (chartSpec && spec.compare) problems.push('A block shows a chart or a comparison, not both.');
  const cValue = compareSpec ? need(compareSpec.value, 'Compare') : undefined;
  const cTime = compareSpec ? need(compareSpec.time, 'Compare time') : undefined;
  const cBy = (compareSpec?.by ?? []).map(ref => need(ref, 'Compare by')).filter((column): column is DatasetViewColumn => Boolean(column));
  if (cValue && cValue.type !== 'number') problems.push(`Compare: “${cValue.name}” is not a number column.`);
  if (cTime && cTime.type !== 'date' && cTime.type !== 'datetime') problems.push(`Compare time: “${cTime.name}” is not a date column.`);
  const days = Math.min(366, Math.max(2, Math.round(compareSpec?.days ?? 28)));
  const against = compareSpec?.against ?? 'average';
  const compareReady = Boolean(compareSpec && cValue?.type === 'number' && cTime && (cTime.type === 'date' || cTime.type === 'datetime') && cBy.length === (compareSpec.by?.length ?? 0));
  const numberSpec = chartSpec || compareSpec ? undefined : spec.number;
  if (spec.number && (chartSpec || compareSpec)) problems.push('A block shows one view: a chart, a comparison or one figure.');
  const nValue = numberSpec ? need(numberSpec.value, 'Figure') : undefined;
  const nOver = numberSpec?.over ?? 'all';
  const nTime = numberSpec && nOver !== 'all' ? (numberSpec.time ? need(numberSpec.time, 'Figure time') : undefined) : undefined;
  if (nValue && nValue.type !== 'number') problems.push(`Figure: “${nValue.name}” is not a number column.`);
  if (numberSpec && nOver !== 'all' && !numberSpec.time) problems.push(`Figure: the latest ${nOver === 'latest-week' ? 'week' : 'day'} needs a time column.`);
  if (nTime && nTime.type !== 'date' && nTime.type !== 'datetime') problems.push(`Figure time: “${nTime.name}” is not a date column.`);
  const numberReady = Boolean(numberSpec && nValue?.type === 'number' && (nOver === 'all' || (nTime && (nTime.type === 'date' || nTime.type === 'datetime'))));
  /** The running figure: for the latest day or week, only the rows of the latest one seen so far. */
  const figure = { at: -Infinity, sum: 0, count: 0, min: Infinity, max: -Infinity, skipped: 0 };
  const count = (row: { values: Record<string, DatasetCell> }) => {
    const raw = row.values[nValue!.id];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) { figure.skipped++; return; }
    if (nOver !== 'all') {
      const rawTime = row.values[nTime!.id];
      const time = typeof rawTime === 'string' ? Date.parse(rawTime) : NaN;
      if (!Number.isFinite(time)) { figure.skipped++; return; }
      const at = nOver === 'latest-week' ? weekStart(time) : Math.floor(time / DAY_MS) * DAY_MS;
      if (at < figure.at) return;
      if (at > figure.at) Object.assign(figure, { at, sum: 0, count: 0, min: Infinity, max: -Infinity });
    }
    figure.sum += raw; figure.count++;
    if (raw < figure.min) figure.min = raw;
    if (raw > figure.max) figure.max = raw;
  };
  type Group = { values: Record<string, DatasetCell>; points: Array<{ at: number; value: number; time: string; rows?: number }> };
  const groups = new Map<string, Group>();
  let hiddenGroups = 0, comparePoints = 0, compareSkipped = 0;
  const gather = (row: { values: Record<string, DatasetCell> }) => {
    const rawTime = row.values[cTime!.id], rawValue = row.values[cValue!.id];
    const at = typeof rawTime === 'string' ? Date.parse(rawTime) : NaN;
    if (!Number.isFinite(at) || typeof rawValue !== 'number' || !Number.isFinite(rawValue)) { compareSkipped++; return; }
    const name = cBy.map(column => String(row.values[column.id] ?? '').trim()).join(' · ');
    let group = groups.get(name);
    if (!group) {
      if (groups.size >= VIEW_LIMITS.compareGroups) { hiddenGroups++; return; }
      group = { values: Object.fromEntries(cBy.map(column => [column.id, row.values[column.id] ?? null])), points: [] };
      groups.set(name, group);
    }
    if (comparePoints >= VIEW_LIMITS.comparePoints) { compareSkipped++; return; }
    group.points.push({ at, value: rawValue, time: rawTime as string });
    comparePoints++;
  };

  let scanned = 0, matched = 0, skippedRows = 0;
  const table: Array<{ key: string; values: Record<string, DatasetCell>; sortValue: DatasetCell }> = [];
  type Bucket = { sum: number; count: number; last: number; x: string | number };
  const buckets = new Map<string, { total: number; points: Map<string, Bucket> }>();
  let droppedSeries = 0, droppedPoints = false;

  const blank = (value: DatasetCell | undefined) => value === null || value === undefined || value === '';
  const direction = spec.sort?.order === 'desc' ? -1 : 1;
  /** Negative when a comes first. Blanks stay last in either direction; ties keep dataset order. */
  const order = (a: DatasetCell | undefined, b: DatasetCell | undefined) => blank(a) || blank(b) ? (blank(a) === blank(b) ? 0 : blank(a) ? 1 : -1) : compare(a, b) * direction;
  const keep = (row: { key: string; values: Record<string, DatasetCell> }) => {
    const entry = { key: row.key, values: Object.fromEntries(shown.map(column => [column.id, row.values[column.id] ?? null])), sortValue: sortColumn ? row.values[sortColumn.id] ?? null : null };
    if (!sortColumn) { if (table.length < limit) table.push(entry); return; }
    if (table.length >= limit && order(entry.sortValue, table[table.length - 1].sortValue) >= 0) return;
    let index = table.findIndex(other => order(entry.sortValue, other.sortValue) < 0);
    if (index < 0) index = table.length;
    table.splice(index, 0, entry);
    if (table.length > limit) table.pop();
  };
  const plot = (row: { values: Record<string, DatasetCell> }) => {
    const rawX = row.values[x!.id], rawY = row.values[y!.id];
    if (rawX === null || rawX === undefined || rawX === '' || typeof rawY !== 'number' || !Number.isFinite(rawY)) { skippedRows++; return; }
    const name = series ? String(row.values[series.id] ?? '').trim() || 'Blank' : y!.name;
    let line = buckets.get(name);
    if (!line) {
      if (buckets.size >= VIEW_LIMITS.trackedSeries) { droppedSeries++; return; }
      line = { total: 0, points: new Map() };
      buckets.set(name, line);
    }
    const xKey = String(rawX);
    let bucket = line.points.get(xKey);
    if (!bucket) {
      if (line.points.size >= VIEW_LIMITS.pointsPerSeries) { droppedPoints = true; return; }
      bucket = { sum: 0, count: 0, last: rawY, x: typeof rawX === 'number' ? rawX : xKey };
      line.points.set(xKey, bucket);
    }
    bucket.sum += rawY; bucket.count++; bucket.last = rawY;
    line.total += Math.abs(rawY);
  };

  /** One row per group: its latest figure, what it is compared with, the change in percent and how many rows that took.
   * A group with nothing to compare with keeps blank cells (never zero); a zero baseline gives no percentage. */
  const compareResult = (base: { columns: DatasetViewColumn[]; scanned: number; matched: number; outOfRange?: number; problems: string[] }): DatasetViewResult => {
    if (!compareReady) return { ...base, columns: [] };
    const period = compareSpec!.period, combine = compareSpec!.aggregate ?? (period ? 'sum' : undefined);
    // Combine a group's rows of one day or week (or of one moment, when only an aggregate is asked for) into one point.
    if (combine) for (const group of groups.values()) {
      const buckets = new Map<number, { at: number; time: string; sum: number; count: number }>();
      for (const point of group.points) {
        const at = period === 'week' ? weekStart(point.at) : period === 'day' ? Math.floor(point.at / DAY_MS) * DAY_MS : point.at;
        const bucket = buckets.get(at) ?? { at, time: period ? new Date(at).toISOString().slice(0, 10) : point.time, sum: 0, count: 0 };
        bucket.sum += point.value; bucket.count++;
        buckets.set(at, bucket);
      }
      group.points = [...buckets.values()].map(bucket => ({ at: bucket.at, time: bucket.time, value: combine === 'mean' ? bucket.sum / bucket.count : bucket.sum, rows: bucket.count }));
    }
    const step = period === 'week' ? 'Weeks' : period === 'day' ? 'Days' : 'Rows';
    const unit = cValue!.unit ? { unit: cValue!.unit } : {};
    const output: DatasetViewColumn[] = [
      ...cBy,
      { id: 'cmp-time', name: cTime!.name, type: cTime!.type, role: 'time' },
      { id: 'cmp-latest', name: cValue!.name, type: 'number', role: 'measure', ...unit },
      against === 'average'
        ? { id: 'cmp-base', name: `${days}-day average`, type: 'number', role: 'measure', ...unit }
        : { id: 'cmp-base', name: 'A year earlier', type: 'number', role: 'measure', ...unit },
      { id: 'cmp-change', name: 'Change', type: 'number', role: 'measure', unit: '%' },
      against === 'average'
        ? { id: 'cmp-rows', name: `${step} averaged`, type: 'number', role: 'measure' }
        : { id: 'cmp-base-time', name: `${period === 'week' ? 'Week' : cTime!.name} a year earlier`, type: period ? 'date' : cTime!.type, role: 'time' },
      ...(combine ? [{ id: 'cmp-count', name: 'Rows in the latest', type: 'number', role: 'measure' }] : []),
    ];
    if (period) output[cBy.length] = { id: 'cmp-time', name: period === 'week' ? 'Week of' : 'Day', type: 'date', role: 'time' };
    let notCompared = 0;
    const rows = [...groups.entries()].map(([name, group]) => {
      let latest = group.points[0];
      for (const point of group.points) if (point.at >= latest.at) latest = point;
      let base: number | null = null, extra: DatasetCell = null;
      if (against === 'average') {
        let sum = 0, count = 0;
        for (const point of group.points) if (point.at < latest.at && point.at >= latest.at - days * DAY_MS) { sum += point.value; count++; }
        if (count) base = sum / count;
        extra = count;
      } else {
        const target = latest.at - YEAR_AGO_DAYS * DAY_MS;
        let best: Group['points'][number] | null = null;
        for (const point of group.points) if (Math.abs(point.at - target) <= YEAR_AGO_SLACK_DAYS * DAY_MS && (!best || Math.abs(point.at - target) < Math.abs(best.at - target))) best = point;
        if (best) { base = best.value; extra = best.time; }
      }
      const change = base !== null && base !== 0 ? ((latest.value - base) / Math.abs(base)) * 100 : null;
      if (change === null) notCompared++;
      return { key: name || 'All rows', values: { ...group.values, 'cmp-time': latest.time, 'cmp-latest': latest.value, 'cmp-base': base, 'cmp-change': change, [against === 'average' ? 'cmp-rows' : 'cmp-base-time']: extra, ...(combine ? { 'cmp-count': latest.rows ?? 1 } : {}) } as Record<string, DatasetCell> };
    });
    const sortColumn = spec.sort ? resolveViewColumn(output, spec.sort.column) : output.find(column => column.id === 'cmp-change')!;
    if (spec.sort && !sortColumn) base.problems.push(`Sort: there is no column named “${spec.sort.column}” in the comparison.`);
    const way = spec.sort ? (spec.sort.order === 'desc' ? -1 : 1) : 1;
    const empty = (value: DatasetCell | undefined) => value === null || value === undefined || value === '';
    if (sortColumn) rows.sort((a, b) => {
      const left = a.values[sortColumn.id], right = b.values[sortColumn.id];
      if (empty(left) || empty(right)) return empty(left) === empty(right) ? a.key.localeCompare(b.key) : empty(left) ? 1 : -1;
      return compare(left, right) * way || a.key.localeCompare(b.key);
    });
    if (hiddenGroups) base.problems.push(`More than ${VIEW_LIMITS.compareGroups.toLocaleString('en-US')} groups: ${hiddenGroups.toLocaleString('en-US')} rows of further groups were not compared. Filter the block to narrow it.`);
    return {
      ...base, columns: output, table: { rows: rows.slice(0, limit) },
      compare: { value: cValue!, time: cTime!, by: cBy, days, against, ...(period ? { period } : {}), ...(combine ? { aggregate: combine } : {}), groups: groups.size, hiddenGroups, notCompared, skippedRows: compareSkipped },
    };
  };

  return {
    problems,
    add(rows: Iterable<{ key: string; values: Record<string, DatasetCell> }>) {
      for (const row of rows) {
        scanned++;
        if (filterBroken) continue;
        if (whereColumn && !allowed!.has(cellKey(row.values[whereColumn.id]))) continue;
        if (rangeColumn) {
          const value = row.values[rangeColumn.id];
          if (typeof value !== 'number' || !Number.isFinite(value) || (spec.range!.min !== undefined && value < spec.range!.min) || (spec.range!.max !== undefined && value > spec.range!.max)) { outOfRange++; continue; }
        }
        matched++;
        if (chartSpec) { if (chartReady) plot(row); } else if (compareSpec) { if (compareReady) gather(row); } else if (numberSpec) { if (numberReady) count(row); } else keep(row);
      }
    },
    result(): DatasetViewResult {
      const base = { columns: shown, scanned, matched, ...(spec.range ? { outOfRange } : {}), problems: [...problems] };
      if (compareSpec) return compareResult(base);
      if (numberSpec) {
        if (!numberReady) return { ...base, columns: [] };
        const aggregate = numberSpec.aggregate;
        const value = !figure.count ? null : aggregate === 'mean' ? figure.sum / figure.count : aggregate === 'min' ? figure.min : aggregate === 'max' ? figure.max : figure.sum;
        const period = nOver !== 'all' && figure.count ? new Date(figure.at).toISOString().slice(0, 10) : undefined;
        return { ...base, columns: [nValue!], number: { value: nValue!, aggregate, over: nOver, ...(nTime ? { time: nTime } : {}), figure: value, rows: figure.count, ...(period ? { period } : {}), skippedRows: figure.skipped } };
      }
      if (!chartSpec) return { ...base, table: { rows: table.map(({ key, values }) => ({ key, values })) } };
      if (!chartReady) return base;
      const kind = chartSpec.kind, aggregate = chartSpec.aggregate, xKind = xKindOf(x!);
      const value = (bucket: Bucket) => aggregate === 'mean' ? bucket.sum / bucket.count : aggregate === 'last' ? bucket.last : bucket.sum;
      const order = (a: DatasetChartPoint, b: DatasetChartPoint) => xKind === 'time' ? Date.parse(String(a.x)) - Date.parse(String(b.x)) || String(a.x).localeCompare(String(b.x)) : xKind === 'number' ? Number(a.x) - Number(b.x) : 0;
      const ranked = [...buckets.entries()].sort((a, b) => b[1].total - a[1].total);
      const drawn = ranked.slice(0, VIEW_LIMITS.chartSeries);
      let lines: DatasetChartLine[] = drawn.map(([name, line]) => ({ name, points: [...line.points.values()].map(bucket => ({ x: bucket.x, y: value(bucket), rows: bucket.count })) }));
      let hiddenCategories = 0;
      if (kind === 'bar' && xKind === 'category') {
        // Categories by size, the same order for every series; the long tail is counted, not drawn.
        const totals = new Map<string, number>();
        for (const line of lines) for (const point of line.points) totals.set(String(point.x), (totals.get(String(point.x)) ?? 0) + Math.abs(point.y));
        const categories = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([category]) => category);
        const kept = new Set(categories.slice(0, VIEW_LIMITS.barCategories));
        hiddenCategories = Math.max(0, categories.length - kept.size);
        const rank = new Map(categories.map((category, index) => [category, index]));
        lines = lines.map(line => ({ ...line, points: line.points.filter(point => kept.has(String(point.x))).sort((a, b) => rank.get(String(a.x))! - rank.get(String(b.x))!) }));
      } else lines = lines.map(line => ({ ...line, points: [...line.points].sort(order) }));
      if (droppedPoints) base.problems.push(`A series has more than ${VIEW_LIMITS.pointsPerSeries.toLocaleString('en-US')} points; the rest are not drawn. Filter the block to narrow it.`);
      return { ...base, chart: { kind, aggregate, x: x!, y: y!, ...(series ? { series } : {}), xKind, lines, hiddenSeries: Math.max(0, ranked.length - drawn.length) + droppedSeries, hiddenCategories, skippedRows } };
    },
  };
}
