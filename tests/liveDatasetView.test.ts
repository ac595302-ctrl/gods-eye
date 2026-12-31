import assert from 'node:assert/strict';
import { createDatasetView, type DatasetViewAnswer, type DatasetViewColumn } from '../src/platform/datasets/shared/datasetView';
import { datasetBlockColumns, datasetBlockMarkdown, datasetBlockSpec, datasetBlockText, datasetBlocksIn, datasetFigureText, parseDatasetBlock } from '../src/platform/datasets/shared/datasetBlock';

// Live dataset views and report blocks (F-407 A4), on SYNTHETIC port rows. Expected values are worked out by hand below.
const columns: DatasetViewColumn[] = [
  { id: 'c1', name: 'Port code', type: 'text', role: 'place' },
  { id: 'c2', name: 'Date', type: 'date', role: 'time' },
  { id: 'c3', name: 'Calls', type: 'number', role: 'measure' },
  { id: 'c4', name: 'Operator', type: 'text', role: 'entity' },
  { id: 'c5', name: 'Volume (t)', type: 'number', role: 'measure', unit: 't' },
];
const rows = [
  ['NLRTM', '2026-12-02', 39, 'Synthetic Terminals', 1150],
  ['NLRTM', '2026-12-01', 41, 'Synthetic Terminals', 1200],
  ['SGSIN', '2026-12-01', 88, 'Example Port Group', 3400],
  ['SGSIN', '2026-12-02', 90, 'Example Port Group', 3500],
  ['DEHAM', '2026-12-01', null, 'Example Port Group', 800],
  ['DEHAM', '2026-12-02', 12, 'Example Port Group', 810],
].map(([port, date, calls, operator, volume], index) => ({ key: `k${index}`, values: { c1: port, c2: date, c3: calls, c4: operator, c5: volume } as Record<string, string | number | null> }));
const run = (spec: Parameters<typeof createDatasetView>[0]) => { const view = createDatasetView(spec, columns); view.add(rows.slice(0, 3)); view.add(rows.slice(3)); return view.result(); };

// Table: columns by name (any case) or ID, a filter, a sort with blanks last, a row cap.
{
  const view = run({ columns: ['port code', 'c3'], sort: { column: 'Calls', order: 'desc' }, rows: 4 });
  assert.deepEqual(view.columns.map(column => column.id), ['c1', 'c3']);
  assert.deepEqual(view.table!.rows.map(row => row.values.c3), [90, 88, 41, 39], 'highest first, capped at four');
  assert.equal(view.matched, 6);
  const ascending = run({ columns: ['Calls'], sort: { column: 'Calls', order: 'asc' }, rows: 6 });
  assert.deepEqual(ascending.table!.rows.map(row => row.values.c3), [12, 39, 41, 88, 90, null], 'a blank sorts last in either direction');
  const filtered = run({ where: { column: 'Port code', equals: ['nlrtm'] } });
  assert.equal(filtered.matched, 2, 'the filter ignores case');
  assert.deepEqual(filtered.table!.rows.map(row => row.key), ['k0', 'k1'], 'without a sort, dataset order');
  assert.equal(Object.keys(filtered.table!.rows[0].values).length, 5, 'all columns when none are named');
}
// Problems are named, never guessed around.
{
  const missing = run({ columns: ['Port code', 'Berths'] });
  assert.deepEqual(missing.problems, ['Column: there is no column named “Berths”.']);
  assert.deepEqual(missing.columns.map(column => column.id), ['c1']);
  const brokenFilter = run({ where: { column: 'Country', equals: ['NL'] } });
  assert.equal(brokenFilter.matched, 0, 'a filter on a missing column matches nothing, not everything');
  assert.equal(brokenFilter.scanned, 6);
  const textY = run({ chart: { kind: 'line', x: 'Date', y: 'Operator', aggregate: 'sum' } });
  assert.ok(textY.problems.includes('Chart y: “Operator” is not a number column.'));
  assert.equal(textY.chart, undefined, 'no chart from a text column');
}
// Line chart: one line per port, points in time order, a blank y skipped and counted.
{
  const view = run({ chart: { kind: 'line', x: 'Date', y: 'Calls', series: 'Port code', aggregate: 'sum' } });
  const chart = view.chart!;
  assert.equal(chart.xKind, 'time');
  assert.deepEqual(chart.lines.map(line => line.name), ['SGSIN', 'NLRTM', 'DEHAM'], 'largest series first');
  assert.deepEqual(chart.lines[1].points.map(point => [point.x, point.y]), [['2026-12-01', 41], ['2026-12-02', 39]], 'sorted by date although the file had 12-02 first');
  assert.deepEqual(chart.lines[2].points.map(point => point.y), [12]);
  assert.equal(chart.skippedRows, 1);
  // Without a series the rows of one date are summed, or averaged.
  const total = run({ chart: { kind: 'line', x: 'Date', y: 'Calls', aggregate: 'sum' } }).chart!;
  assert.deepEqual(total.lines[0].points.map(point => [point.x, point.y, point.rows]), [['2026-12-01', 129, 2], ['2026-12-02', 141, 3]]);
  const mean = run({ chart: { kind: 'line', x: 'Date', y: 'Calls', aggregate: 'mean' } }).chart!;
  assert.deepEqual(mean.lines[0].points.map(point => point.y), [64.5, 47]);
}
// Bar chart over categories: biggest first; the long tail is counted, not drawn.
{
  const view = run({ chart: { kind: 'bar', x: 'Operator', y: 'Volume (t)', aggregate: 'sum' } });
  assert.deepEqual(view.chart!.lines[0].points.map(point => [point.x, point.y]), [['Example Port Group', 8510], ['Synthetic Terminals', 2350]]);
  const many = createDatasetView({ chart: { kind: 'bar', x: 'Port code', y: 'Calls', aggregate: 'sum' } }, columns);
  many.add(Array.from({ length: 40 }, (_, index) => ({ key: `m${index}`, values: { c1: `P${index}`, c3: index + 1 } })));
  const result = many.result().chart!;
  assert.equal(result.lines[0].points.length, 30);
  assert.equal(result.hiddenCategories, 10);
  assert.equal(result.lines[0].points[0].x, 'P39');
  // More series than colours: six drawn, the rest counted.
  const series = createDatasetView({ chart: { kind: 'line', x: 'Date', y: 'Calls', series: 'Port code', aggregate: 'sum' } }, columns);
  series.add(Array.from({ length: 9 }, (_, index) => ({ key: `s${index}`, values: { c1: `P${index}`, c2: '2026-12-01', c3: index + 1 } })));
  assert.equal(series.result().chart!.lines.length, 6);
  assert.equal(series.result().chart!.hiddenSeries, 3);
}
// The block: parsed with short reasons, turned into a view spec, found in report text and written as a captioned table.
{
  assert.throws(() => parseDatasetBlock('{nope'), /not valid JSON/);
  assert.throws(() => parseDatasetBlock('{"version":1,"dataset":"C3","view":"chart"}'), /chart: A chart names its x and y columns/);
  assert.throws(() => parseDatasetBlock('{"version":1,"dataset":"C3","rows":5,"values":[1,2]}'), /Unrecognized key/);
  const block = parseDatasetBlock('{"version":1,"dataset":"C3","view":"chart","chart":{"x":"Date","y":"Calls","series":"Port code"},"pin":2}');
  assert.deepEqual(datasetBlockSpec(block), { chart: { kind: 'line', x: 'Date', y: 'Calls', series: 'Port code', aggregate: 'sum' }, revision: 2 });
  const text = 'Intro\n```godseye-dataset\n{"version":1,"dataset":"C3","columns":["Port code","Calls"]}\n```\nMore\n```godseye-dataset\nbroken\n```';
  assert.deepEqual(datasetBlocksIn(text).map(entry => Boolean(entry.block)), [true, false]);

  const answer = (result: ReturnType<typeof run>): DatasetViewAnswer => ({ ...result, datasetId: 'ds_x', name: 'Port calls (synthetic)', revision: 2, latestRevision: 3, total: 6, complete: true, acceptedAt: '2026-12-05T10:00:00.000Z', status: 'active' });
  const chartText = datasetBlockText(block, answer(run(datasetBlockSpec(block))), iso => iso.slice(0, 10));
  assert.equal(chartText.title, 'Calls by Date and Port code');
  assert.match(chartText.caption, /^Chart from the live dataset “Port calls \(synthetic\)”, pinned to version 2, accepted 2026-12-05: Calls, summed by Date\. 6 of 6 rows\./);
  assert.deepEqual(chartText.headings, ['Date', 'SGSIN', 'NLRTM', 'DEHAM']);
  assert.deepEqual(chartText.rows, [['2026-12-01', '88', '41', ''], ['2026-12-02', '90', '39', '12']]);

  const table = parseDatasetBlock('{"version":1,"dataset":"C3","columns":["Port code","Volume (t)"],"where":{"column":"Port code","equals":["SGSIN"]},"rows":1}');
  const markdown = datasetBlockMarkdown(table, answer(run(datasetBlockSpec(table))), iso => iso.slice(0, 10));
  assert.equal(markdown, ['### Port calls (synthetic)', '*Live dataset “Port calls (synthetic)”, version 2, accepted 2026-12-05. First 1 of 2 of 6 rows where Port code is SGSIN.*', '', '| Port code | Volume (t) |', '|---|---|', '| SGSIN | 3,400 |'].join('\n'));
}
// Comparison (Phase B): each group's latest figure against the average of its 28 days before, or the row 52 weeks
// earlier. Worked by hand: NLRTM 40 against (60 + 62 + 58) / 3 = 60 → −33.33 %; SGSIN 99 against 90 → +10 %; DEHAM has
// no earlier row; USLAX has a zero baseline (no percentage). A blank value and a blank date are skipped, not zero.
{
  const compareRows = [
    ['NLRTM', '2026-10-01', 100], ['NLRTM', '2026-11-20', 60], ['NLRTM', '2026-11-25', 62], ['NLRTM', '2026-11-28', 58], ['NLRTM', '2026-12-01', 40],
    ['NLRTM', '2025-12-03', 50], ['NLRTM', '2025-12-07', 70],
    ['SGSIN', '2026-11-30', 90], ['SGSIN', '2026-12-01', 99], ['DEHAM', '2026-12-01', 12], ['USLAX', '2026-11-30', 0], ['USLAX', '2026-12-01', 5],
    ['DEHAM', '2026-11-30', null], ['DEHAM', null, 7],
  ].map(([port, date, calls], index) => ({ key: `r${index}`, values: { c1: port, c2: date, c3: calls, c4: 'Synthetic', c5: 1 } as Record<string, string | number | null> }));
  const compareRun = (spec: Parameters<typeof createDatasetView>[0]) => { const view = createDatasetView(spec, columns); view.add(compareRows); return view.result(); };
  const view = compareRun({ compare: { value: 'Calls', time: 'Date', by: ['Port code'], days: 28 } });
  assert.deepEqual(view.problems, []);
  assert.deepEqual(view.columns.map(column => column.name), ['Port code', 'Date', 'Calls', '28-day average', 'Change', 'Rows averaged']);
  const table = view.table!.rows.map(row => [row.values.c1, row.values['cmp-time'], row.values['cmp-latest'], row.values['cmp-base'], row.values['cmp-change'] === null ? null : Math.round((row.values['cmp-change'] as number) * 100) / 100, row.values['cmp-rows']]);
  assert.deepEqual(table, [
    ['NLRTM', '2026-12-01', 40, 60, -33.33, 3],
    ['SGSIN', '2026-12-01', 99, 90, 10, 1],
    ['DEHAM', '2026-12-01', 12, null, null, 0],
    ['USLAX', '2026-12-01', 5, 0, null, 1],
  ], 'largest fall first; nothing to compare and a zero baseline stay blank, last');
  assert.deepEqual({ groups: view.compare!.groups, notCompared: view.compare!.notCompared, skipped: view.compare!.skippedRows }, { groups: 4, notCompared: 2, skipped: 2 });
  const yearAgo = compareRun({ compare: { value: 'Calls', time: 'Date', by: ['Port code'], against: 'year-ago' }, where: { column: 'Port code', equals: ['NLRTM'] } });
  assert.deepEqual(yearAgo.table!.rows.map(row => [row.values['cmp-base'], row.values['cmp-change'], row.values['cmp-base-time']]), [[50, -20, '2025-12-03']], '52 weeks earlier, within 3 days; the row 5 days off is not used');
  assert.equal(yearAgo.columns.at(-1)!.name, 'Date a year earlier');
  const byName = compareRun({ compare: { value: 'Calls', time: 'Date', by: ['Port code'] }, sort: { column: 'Port code', order: 'asc' }, rows: 2 });
  assert.deepEqual(byName.table!.rows.map(row => row.values.c1), ['DEHAM', 'NLRTM'], 'a sort names a column of the comparison');
  assert.deepEqual(compareRun({ compare: { value: 'Operator', time: 'Date' } }).problems, ['Compare: “Operator” is not a number column.']);
  assert.deepEqual(compareRun({ compare: { value: 'Calls', time: 'Date' }, sort: { column: 'Volume', order: 'asc' } }).problems, ['Sort: there is no column named “Volume” in the comparison.']);
  // Rows of one group and week are combined first: the mean of a retailer's sites, the sum of a port's vessel classes.
  // Week of Mon 2026-11-30: (0.5 + 0.7) / 2 = 0.6 from two sites; 52 weeks earlier, week of Mon 2025-12-01: 0.4 → +50 %.
  {
    const sites = [
      ['Synthetic Retail', '2026-12-01', 0.5], ['Synthetic Retail', '2026-12-03', 0.7], ['Synthetic Retail', '2026-11-24', 0.9],
      ['Synthetic Retail', '2025-12-02', 0.3], ['Synthetic Retail', '2025-12-05', 0.5],
    ].map(([retailer, date, fill], index) => ({ key: `s${index}`, values: { c1: retailer, c2: date, c3: fill, c4: 'Synthetic', c5: index * 10 } as Record<string, string | number | null> }));
    const weekly = createDatasetView({ compare: { value: 'Calls', time: 'Date', by: ['Port code'], against: 'year-ago', period: 'week', aggregate: 'mean' } }, columns);
    weekly.add(sites);
    const result = weekly.result();
    assert.deepEqual(result.columns.map(column => column.name), ['Port code', 'Week of', 'Calls', 'A year earlier', 'Change', 'Week a year earlier', 'Rows in the latest']);
    const row = result.table!.rows[0].values;
    assert.deepEqual([row['cmp-time'], Math.round((row['cmp-latest'] as number) * 100) / 100, row['cmp-base'], Math.round(row['cmp-change'] as number), row['cmp-base-time'], row['cmp-count']], ['2026-11-30', 0.6, 0.4, 50, '2025-12-01', 2]);
    // A range keeps rows within it and counts the rest (Volume 10..30 keeps rows 1-3; rows 0 and 4 are left out).
    const ranged = createDatasetView({ columns: ['Date'], range: { column: 'Volume (t)', min: 10, max: 30 } }, columns);
    ranged.add(sites);
    const kept = ranged.result();
    assert.deepEqual([kept.matched, kept.outOfRange, kept.table!.rows.map(item => item.values.c2)], [3, 2, ['2026-12-03', '2026-11-24', '2025-12-02']]);
    const wrong = createDatasetView({ range: { column: 'Operator', max: 3 } }, columns);
    wrong.add(sites);
    assert.deepEqual([wrong.result().problems, wrong.result().matched], [['Range: “Operator” is not a number column.'], 0]);
  }
  const block = parseDatasetBlock('{"version":1,"dataset":"C3","view":"compare","title":"Watched ports","compare":{"value":"Calls","time":"Date","by":["Port code"]},"rows":2}');
  assert.equal(block.compare!.days, 28);
  const answered: DatasetViewAnswer = { ...compareRun(datasetBlockSpec(block)), datasetId: 'ds_x', name: 'Port calls (synthetic)', revision: 2, latestRevision: 2, total: 14, complete: true, acceptedAt: '2026-12-05T10:00:00.000Z', status: 'active' };
  const text = datasetBlockText(block, answered, iso => iso.slice(0, 10));
  assert.equal(text.caption, 'Live dataset “Port calls (synthetic)”, version 2, accepted 2026-12-05. For each Port code: the latest Calls against the average of the 28 days before it, computed by the app from 14 of 14 rows. 2 of 4 groups shown, largest fall first. 2 had nothing to compare with.');
  assert.deepEqual(text.headings, ['Port code', 'Date', 'Calls', '28-day average', 'Change (%)', 'Rows averaged']);
  assert.deepEqual(text.rows[0], ['NLRTM', '2026-12-01', '40', '60', '-33.33', '3']);
  assert.throws(() => parseDatasetBlock('{"version":1,"dataset":"C3","view":"compare"}'), /comparison names its value/);
  assert.throws(() => parseDatasetBlock('{"version":1,"dataset":"C3","view":"table","compare":{"value":"Calls","time":"Date"}}'), /Only a comparison block/);
}
// One figure (C1d-2d). Worked by hand from the six rows: Calls are 39, 41, 88, 90, blank, 12. All rows: total 270 from 5
// rows (the blank is skipped, not zero), average 54, lowest 12, highest 90. The latest day, 2 Dec: 39 + 90 + 12 = 141 from
// 3 rows. 1 and 2 Dec 2026 are a Tuesday and a Wednesday, so the latest week (from Monday 30 Nov) holds all five.
{
  const figure = (number: NonNullable<Parameters<typeof createDatasetView>[0]['number']>, more: Partial<Parameters<typeof createDatasetView>[0]> = {}) => run({ number, ...more }).number;
  const all = figure({ value: 'Calls', aggregate: 'sum' })!;
  assert.deepEqual([all.figure, all.rows, all.skippedRows, all.over, all.period], [270, 5, 1, 'all', undefined]);
  assert.deepEqual(['mean', 'min', 'max'].map(aggregate => figure({ value: 'Calls', aggregate: aggregate as 'mean' })!.figure), [54, 12, 90]);
  const day = figure({ value: 'Calls', aggregate: 'sum', over: 'latest-day', time: 'Date' })!;
  assert.deepEqual([day.figure, day.rows, day.period, day.skippedRows], [141, 3, '2026-12-02', 1]);
  const week = figure({ value: 'Calls', aggregate: 'sum', over: 'latest-week', time: 'Date' })!;
  assert.deepEqual([week.figure, week.rows, week.period], [270, 5, '2026-11-30']);
  assert.equal(figure({ value: 'Calls', aggregate: 'max', over: 'latest-day', time: 'Date' }, { where: { column: 'Port code', equals: ['NLRTM'] } })!.figure, 39, 'the filter first, then the latest day');
  assert.equal(figure({ value: 'Calls', aggregate: 'sum' }, { where: { column: 'Port code', equals: ['USLAX'] } })!.figure, null, 'no row: no figure, never zero');
  assert.deepEqual(run({ number: { value: 'Port code', aggregate: 'sum' } }).problems, ['Figure: “Port code” is not a number column.']);
  assert.deepEqual(run({ number: { value: 'Calls', aggregate: 'sum', over: 'latest-day' } }).problems, ['Figure: the latest day needs a time column.']);
  assert.deepEqual(run({ number: { value: 'Calls', aggregate: 'sum', over: 'latest-week', time: 'Calls' } }).problems, ['Figure time: “Calls” is not a date column.']);
  assert.equal(run({ number: { value: 'Port code', aggregate: 'sum' } }).number, undefined, 'a figure it cannot make is not shown');
  assert.deepEqual(run({ chart: { kind: 'line', x: 'Date', y: 'Calls', aggregate: 'sum' }, number: { value: 'Calls', aggregate: 'sum' } }).problems, ['A block shows one view: a chart, a comparison or one figure.']);

  const block = parseDatasetBlock('{"version":1,"dataset":"C3","view":"number","number":{"value":"Volume (t)","over":"latest-day","time":"Date"}}');
  assert.deepEqual(datasetBlockSpec(block), { number: { value: 'Volume (t)', aggregate: 'sum', over: 'latest-day', time: 'Date' } });
  const answered: DatasetViewAnswer = { ...run(datasetBlockSpec(block)), datasetId: 'ds_x', name: 'Port calls (synthetic)', revision: 2, latestRevision: 2, total: 6, complete: true, acceptedAt: '2026-12-05T10:00:00.000Z', status: 'active' };
  const text = datasetBlockText(block, answered, iso => iso.slice(0, 10));
  // 1,150 + 3,500 + 810 = 5,460 t; the unit is in the name, so it is not said twice.
  assert.deepEqual([text.title, text.headings, text.rows], ['Total Volume (t) on 2026-12-02', ['Total Volume (t) on 2026-12-02'], [['5,460']]]);
  assert.equal(text.caption, 'One figure from the live dataset “Port calls (synthetic)”, version 2, accepted 2026-12-05, computed by the app from 3 rows of the latest day. 6 of 6 rows.');
  const unit = datasetFigureText({ ...answered.number!, value: { id: 'c9', name: 'Share', type: 'number', role: 'measure', unit: '%' }, figure: 12.5, aggregate: 'mean', over: 'all', rows: 4, skippedRows: 2 });
  assert.deepEqual(unit, { label: 'Average Share', value: '12.5 %', rows: 'from 4 rows; 2 without a number left out' });
  // The day is a calendar date: it reads the same in a time zone behind UTC.
  const behind = datasetFigureText(answered.number!, iso => new Date(iso).toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles', day: 'numeric', month: 'long' }));
  assert.equal(behind.label, 'Total Volume (t) on December 2');
  assert.throws(() => parseDatasetBlock('{"version":1,"dataset":"C3","view":"number"}'), /figure names its value/);
  assert.throws(() => parseDatasetBlock('{"version":1,"dataset":"C3","view":"number","number":{"value":"Calls","over":"latest-week"}}'), /latest day or week needs a time/);
  assert.throws(() => parseDatasetBlock('{"version":1,"dataset":"C3","view":"table","number":{"value":"Calls"}}'), /Only a figure block/);
}
// The columns a block reads (recorded on the dataset with the report's use): a comparison's and a figure's too, never the
// columns a comparison makes.
{
  const read = (code: string) => datasetBlockColumns(parseDatasetBlock(code));
  assert.deepEqual(read('{"version":1,"dataset":"C3","view":"compare","compare":{"value":"Calls","time":"Date","by":["Port code"]},"sort":{"column":"Change","order":"asc"},"range":{"column":"Volume (t)","min":1}}'), ['Volume (t)', 'Calls', 'Date', 'Port code']);
  assert.deepEqual(read('{"version":1,"dataset":"C3","view":"number","number":{"value":"Calls","over":"latest-day","time":"Date"},"where":{"column":"Port code","equals":["NLRTM"]}}'), ['Port code', 'Calls', 'Date']);
  assert.deepEqual(read('{"version":1,"dataset":"C3","view":"number","number":{"value":"Calls","time":"Date"}}'), ['Calls'], 'a time the figure does not use is not read');
  assert.deepEqual(read('{"version":1,"dataset":"C3","columns":["Port code","Calls"],"sort":{"column":"Calls","order":"desc"}}'), ['Port code', 'Calls']);
  assert.deepEqual(read('{"version":1,"dataset":"C3","view":"chart","chart":{"x":"Date","y":"Calls","series":"Port code"}}'), ['Date', 'Calls', 'Port code']);
}
console.log('live dataset view: table columns/filter/sort/cap, named problems, line and bar charts with limits, block parse/spec/text/markdown, comparison against an average and a year earlier, one figure over all rows or the latest day or week, the columns a block reads');
