import { z } from 'zod';
import type { DatasetCell } from './datasetVocabulary';
import type { DatasetViewAnswer, DatasetViewColumn, DatasetViewSpec } from './datasetView';

/**
 * The live dataset block (F-407 A4): a fenced `godseye-dataset` JSON object in a research answer or a report. It names a
 * live dataset (its Memory record's citation ID or canonical ID, or the dataset ID) and how to show it: a table or a line
 * or bar chart, with chosen columns, a filter and a sort. The app reads the rows from the dataset and redraws the block
 * when a new version is accepted, unless the block is pinned to a version. The block never carries values, so a model
 * cannot put invented figures into it. Opening a block only reads.
 */
const columnRef = z.string().trim().min(1).max(120);
export const datasetBlockSchema = z.object({
  version: z.literal(1),
  dataset: z.string().trim().regex(/^[A-Za-z0-9:_.-]{2,200}$/, 'Name the dataset by its citation ID or canonical ID.'),
  view: z.enum(['table', 'chart', 'compare', 'number']).default('table'),
  title: z.string().trim().max(160).optional(),
  note: z.string().trim().max(400).optional(),
  columns: z.array(columnRef).max(24).optional(),
  where: z.object({ column: columnRef, equals: z.array(z.string().max(200)).min(1).max(50) }).strict().optional(),
  /** Keeps rows whose number in a column is within min..max (cloud cover at most 30 %); the rest are counted as left out. */
  range: z.object({ column: columnRef, min: z.number().finite().optional(), max: z.number().finite().optional() }).strict()
    .refine(value => value.min !== undefined || value.max !== undefined, 'A range names a lowest or a highest value.').optional(),
  sort: z.object({ column: columnRef, order: z.enum(['asc', 'desc']).default('asc') }).strict().optional(),
  rows: z.number().int().min(1).max(200).optional(),
  chart: z.object({ kind: z.enum(['line', 'bar']).default('line'), x: columnRef, y: columnRef, series: columnRef.optional(), aggregate: z.enum(['sum', 'mean', 'last']).default('sum') }).strict().optional(),
  /** Each group's latest figure against its own earlier rows; the app computes it from the rows. */
  compare: z.object({
    value: columnRef, time: columnRef, by: z.array(columnRef).max(3).optional(), days: z.number().int().min(2).max(366).default(28), against: z.enum(['average', 'year-ago']).default('average'),
    period: z.enum(['day', 'week']).optional(), aggregate: z.enum(['sum', 'mean']).optional(),
  }).strict().optional(),
  /** One figure from the rows; the app computes it. Over the latest day or week of `time`, or over all rows. */
  number: z.object({
    value: columnRef, aggregate: z.enum(['sum', 'mean', 'min', 'max']).default('sum'),
    over: z.enum(['all', 'latest-day', 'latest-week']).default('all'), time: columnRef.optional(),
  }).strict().optional(),
  /** Keeps the block on one accepted version instead of following the latest. */
  pin: z.number().int().min(1).optional(),
}).strict().superRefine((block, context) => {
  if (block.view === 'chart' && !block.chart) context.addIssue({ code: 'custom', path: ['chart'], message: 'A chart names its x and y columns.' });
  if (block.view !== 'chart' && block.chart) context.addIssue({ code: 'custom', path: ['chart'], message: 'Only a chart block has a chart; use "view":"chart".' });
  if (block.view === 'compare' && !block.compare) context.addIssue({ code: 'custom', path: ['compare'], message: 'A comparison names its value and time columns.' });
  if (block.view !== 'compare' && block.compare) context.addIssue({ code: 'custom', path: ['compare'], message: 'Only a comparison block compares; use "view":"compare".' });
  if (block.view === 'number' && !block.number) context.addIssue({ code: 'custom', path: ['number'], message: 'A figure names its value column.' });
  if (block.view !== 'number' && block.number) context.addIssue({ code: 'custom', path: ['number'], message: 'Only a figure block has a figure; use "view":"number".' });
  if (block.number && block.number.over !== 'all' && !block.number.time) context.addIssue({ code: 'custom', path: ['number', 'time'], message: 'The latest day or week needs a time column.' });
});
export type DatasetBlock = z.infer<typeof datasetBlockSchema>;

/** Throws one short, readable reason (the reader sees it), never the validator's full issue list. */
export function parseDatasetBlock(code: string): DatasetBlock {
  if (code.length > 4_000) throw Error('The live dataset block is too long.');
  let value: unknown;
  try { value = JSON.parse(code); } catch { throw Error('The live dataset block is not valid JSON.'); }
  const parsed = datasetBlockSchema.safeParse(value);
  if (!parsed.success) { const issue = parsed.error.issues[0]; throw Error(issue?.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue?.message || 'Invalid live dataset block.'); }
  return parsed.data;
}

export function datasetBlockSpec(block: DatasetBlock): DatasetViewSpec & { revision?: number } {
  return {
    ...(block.columns ? { columns: block.columns } : {}), ...(block.where ? { where: block.where } : {}), ...(block.range ? { range: block.range } : {}), ...(block.sort ? { sort: block.sort } : {}),
    ...(block.rows ? { rows: block.rows } : {}), ...(block.view === 'chart' && block.chart ? { chart: block.chart } : {}),
    ...(block.view === 'compare' && block.compare ? { compare: block.compare } : {}), ...(block.view === 'number' && block.number ? { number: block.number } : {}),
    ...(block.pin ? { revision: block.pin } : {}),
  };
}

/** The dataset columns a block reads, as it names them: a report records them, so a version that removes one waits for
 * review. A comparison's sort names one of the columns it makes, so it is not among them. */
export function datasetBlockColumns(block: DatasetBlock): string[] {
  const table = block.view === 'table' ? [...(block.columns ?? []), ...(block.sort ? [block.sort.column] : [])] : [];
  const chart = block.view === 'chart' && block.chart ? [block.chart.x, block.chart.y, ...(block.chart.series ? [block.chart.series] : [])] : [];
  const compare = block.view === 'compare' && block.compare ? [block.compare.value, block.compare.time, ...(block.compare.by ?? [])] : [];
  const number = block.view === 'number' && block.number ? [block.number.value, ...(block.number.time && block.number.over !== 'all' ? [block.number.time] : [])] : [];
  return [...new Set([...table, ...(block.where ? [block.where.column] : []), ...(block.range ? [block.range.column] : []), ...chart, ...compare, ...number])];
}

/** Every block in a text, in order (for report bindings and exports). */
export function datasetBlocksIn(text: string): Array<{ code: string; block: DatasetBlock | null }> {
  return [...text.matchAll(/(?:^|\n)[ \t]*```godseye-dataset[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```/g)].map(match => {
    try { return { code: match[1], block: parseDatasetBlock(match[1]) }; } catch { return { code: match[1], block: null }; }
  });
}

export const DATASET_BLOCK_CONTRACT = 'LIVE DATASETS: when a retrieved Memory record is a live dataset (its text begins "Live dataset:") and its rows matter to the answer, you may include a fenced godseye-dataset JSON object that shows them as a live table or chart, for example {"version":1,"dataset":"C3","view":"chart","chart":{"kind":"line","x":"Date","y":"Calls","series":"Port code"}} or {"version":1,"dataset":"C3","view":"table","columns":["Port code","Date","Calls"],"sort":{"column":"Date","order":"desc"},"rows":20}. For one figure the app computes from the rows, use {"version":1,"dataset":"C3","view":"number","number":{"value":"Calls","aggregate":"sum","over":"latest-day","time":"Date"}} (aggregate sum, mean, min or max; over all, latest-day or latest-week). To compare each group\'s latest figure with its own past, use {"version":1,"dataset":"C3","view":"compare","compare":{"value":"Calls","time":"Date","by":["Port code"],"days":28}} (against its 28-day average) or add "against":"year-ago" (52 weeks earlier); "period":"week" with "aggregate":"sum" or "mean" combines a group\'s rows of one week first. The app computes the comparison from the rows. dataset is that record\'s citation ID or canonical ID. Use only column names the record lists. Optional: where {"column":"Port code","equals":["NLRTM"]}, range {"column":"Cloud cover","max":30}, chart.aggregate sum, mean or last, title, short note, pin (a version number) to keep one version. The app reads the rows itself and keeps the block current. Never write row values, totals, dates or trends into the block. To state a figure from the rows, read them first with dataset_read (when it is offered) and cite the citation ID it returns with the version; never total, average or describe a trend over rows you did not read.';

// ---------- the same view as plain text, for Word, PowerPoint and PDF ----------

const NUMBER = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
export function datasetCellText(value: DatasetCell | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number') return Number.isFinite(value) ? NUMBER.format(value) : '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}
const heading = (column: DatasetViewColumn) => column.unit && !column.name.includes(`(${column.unit})`) ? `${column.name} (${column.unit})` : column.name;
const AGGREGATE_WORDS = { sum: 'summed', mean: 'averaged', last: 'latest value' } as const;
const FIGURE_WORDS = { sum: 'Total', mean: 'Average', min: 'Lowest', max: 'Highest' } as const;

/** One figure in words: "Total Calls on 7 Dec 2026", "412", "from 9 rows". The renderer and every export share it. */
export function datasetFigureText(number: NonNullable<DatasetViewAnswer['number']>, asOf: (iso: string) => string = iso => iso.slice(0, 10)): { label: string; value: string; rows: string } {
  const what = `${FIGURE_WORDS[number.aggregate]} ${number.value.name}`;
  // The period is a calendar date: given at noon UTC, it reads as the same day in every time zone a person is likely in.
  const day = number.period && number.over !== 'all' ? asOf(`${number.period}T12:00:00.000Z`) : '';
  const when = day ? number.over === 'latest-week' ? ` in the week of ${day}` : ` on ${day}` : '';
  const unit = number.value.unit && !number.value.name.includes(`(${number.value.unit})`) ? number.value.unit : '';
  const value = number.figure === null ? 'No value' : `${datasetCellText(number.figure)}${unit ? unit === '%' ? ' %' : ` ${unit}` : ''}`;
  const rows = `from ${number.rows.toLocaleString('en-US')} ${number.rows === 1 ? 'row' : 'rows'}${number.over === 'latest-day' ? ' of the latest day' : number.over === 'latest-week' ? ' of the latest week' : ''}${number.skippedRows ? `; ${number.skippedRows.toLocaleString('en-US')} without a ${number.over === 'all' ? 'number' : 'number or a date'} left out` : ''}`;
  return { label: `${what}${when}`, value, rows };
}

/** Title, a caption that names the dataset, version and coverage, and the table (a chart becomes the values it plots). */
export function datasetBlockText(block: DatasetBlock, view: DatasetViewAnswer, asOf: (iso: string) => string = iso => iso.slice(0, 10)): { title: string; caption: string; headings: string[]; rows: string[][] } {
  const range = block.range ? `${block.range.column} ${block.range.min !== undefined && block.range.max !== undefined ? `from ${block.range.min} to ${block.range.max}` : block.range.min !== undefined ? `at least ${block.range.min}` : `at most ${block.range.max}`}` : '';
  const filter = (block.where ? ` where ${block.where.column} is ${block.where.equals.join(' or ')}` : '') + (range ? `${block.where ? ' and' : ' where'} ${range}` : '');
  const leftOut = view.outOfRange ? ` ${view.outOfRange.toLocaleString('en-US')} ${view.outOfRange === 1 ? 'row' : 'rows'} outside ${range} left out.` : '';
  const version = `${block.pin ? 'pinned to version' : 'version'} ${view.revision}${view.acceptedAt ? `, accepted ${asOf(view.acceptedAt)}` : ''}`;
  const coverage = `${view.matched.toLocaleString('en-US')} of ${view.total.toLocaleString('en-US')} rows${filter}${view.complete ? '' : ' (not every row was read in time)'}`;
  if (view.number) {
    const figure = datasetFigureText(view.number, asOf);
    return {
      title: block.title || figure.label,
      caption: `One figure from the live dataset “${view.name}”, ${version}, computed by the app ${figure.rows}. ${coverage}.${leftOut}`,
      headings: [figure.label], rows: [[figure.value]],
    };
  }
  if (view.chart) {
    const { x, y, series, lines, aggregate } = view.chart;
    const xs = [...new Set(lines.flatMap(line => line.points.map(point => String(point.x))))];
    if (view.chart.xKind === 'time') xs.sort((a, b) => Date.parse(a) - Date.parse(b));
    else if (view.chart.xKind === 'number') xs.sort((a, b) => Number(a) - Number(b));
    const value = new Map(lines.map(line => [line.name, new Map(line.points.map(point => [String(point.x), point.y]))]));
    const hidden = [view.chart.hiddenSeries ? `${view.chart.hiddenSeries} more series not shown` : '', view.chart.hiddenCategories ? `${view.chart.hiddenCategories} smaller categories not shown` : ''].filter(Boolean).join('; ');
    return {
      title: block.title || `${y.name} by ${x.name}${series ? ` and ${series.name}` : ''}`,
      caption: `Chart from the live dataset “${view.name}”, ${version}: ${heading(y)}, ${AGGREGATE_WORDS[aggregate]} by ${x.name}. ${coverage}.${leftOut}${hidden ? ` ${hidden}.` : ''} The values it plots:`,
      headings: [x.name, ...lines.map(line => series ? line.name : heading(y))],
      rows: xs.map(at => [at, ...lines.map(line => { const found = value.get(line.name)?.get(at); return found === undefined ? '' : datasetCellText(found); })]),
    };
  }
  const columns = view.columns;
  if (view.compare) {
    const { value, by, days, against, groups, notCompared, period, aggregate } = view.compare;
    const latest = period ? `the latest ${period}'s ${aggregate === 'mean' ? 'average' : 'total'} ${heading(value)}` : `the latest ${heading(value)}`;
    const base = against === 'average' ? `the average of the ${days} days before it` : period === 'week' ? 'the same week 52 weeks earlier' : period === 'day' ? 'the same weekday 52 weeks earlier' : 'the row 52 weeks earlier';
    const each = by.length ? `each ${by.map(column => column.name).join(' and ')}` : 'the dataset';
    const shown = view.table?.rows.length ?? 0;
    return {
      title: block.title || view.name,
      caption: `Live dataset “${view.name}”, ${version}. For ${each}: ${latest} against ${base}, computed by the app from ${coverage}.${leftOut} ${shown < groups ? `${shown} of ${groups} groups shown` : `${groups} ${groups === 1 ? 'group' : 'groups'}`}${block.sort ? `, by ${block.sort.column}${block.sort.order === 'desc' ? ' (highest first)' : ''}` : ', largest fall first'}.${notCompared ? ` ${notCompared} had nothing to compare with.` : ''}`,
      headings: columns.map(heading),
      rows: (view.table?.rows ?? []).map(row => columns.map(column => datasetCellText(row.values[column.id]))),
    };
  }
  return {
    title: block.title || view.name,
    caption: `Live dataset “${view.name}”, ${version}. ${(view.table?.rows.length ?? 0) < view.matched ? `First ${view.table?.rows.length ?? 0} of ` : ''}${coverage}${block.sort ? `, by ${block.sort.column}${block.sort.order === 'desc' ? ' (highest first)' : ''}` : ''}.${leftOut}`,
    headings: columns.map(heading),
    rows: (view.table?.rows ?? []).map(row => columns.map(column => datasetCellText(row.values[column.id]))),
  };
}

export function datasetBlockMarkdown(block: DatasetBlock, view: DatasetViewAnswer, asOf?: (iso: string) => string): string {
  const text = datasetBlockText(block, view, asOf);
  const cell = (value: string) => value.replace(/\|/g, '/').replace(/\s*\n\s*/g, ' ').trim();
  const lines = [`### ${text.title}`, ...(block.note ? [block.note] : []), `*${text.caption}*`];
  if (text.rows.length) lines.push('', `| ${text.headings.map(cell).join(' | ')} |`, `|${text.headings.map(() => '---').join('|')}|`, ...text.rows.map(row => `| ${row.map(cell).join(' | ')} |`));
  else lines.push('', '*No rows match.*');
  if (view.problems.length) lines.push('', ...view.problems.map(problem => `- ${problem}`));
  return lines.join('\n');
}
