import assert from 'node:assert/strict';
import { afterMakeText, datasetUseRequest, openDatasetUseRequest, reportBlockDraft, reportDraftBlock, reportViewChoices, tableUseLines, type UseLine } from '../src/platform/sheets/shared/sheetUseIn';
import { datasetBlockSchema } from '../src/platform/datasets/shared/datasetBlock';
import { placesDependent, stopConfirmText, stopWhereText, stopsWhereListed } from '../src/platform/datasets/shared/datasetUses';
import type { TableColumnMeaning } from '../src/platform/sheets/shared/sheetMeanings';
import type { ColumnMeaning } from '../src/platform/datasets/shared/datasetMeanings';
import type { SheetDatasetLink } from '../src/platform/datasets/shared/datasetContract';

// F-407 C1d-2c: Use in for a Sheet table. Expected words and choices come from plan section 12 (item 3: each line says
// it is ready or what it needs, and a line that is not ready opens what fixes it; item 5: no use is left unlisted).

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const column = (name: string, meaning: ColumnMeaning, at = 0): TableColumnMeaning => ({ name, column: at, meaning, confirmed: true });
const port = column('Port', { role: 'place', place: { match: 'un-locode' } });
const calls = column('Calls', { role: 'measure' });
const arrived = column('Arrived', { role: 'time' });
const lat = column('Lat', { role: 'latitude' }), lng = column('Lng', { role: 'longitude' });
const line = (lines: UseLine[], to: UseLine['to']) => lines.find(item => item.to === to)!;
type LinkDataset = SheetDatasetLink['dataset'];
const linked = (over: Partial<LinkDataset> = {}): Pick<SheetDatasetLink, 'dataset'> => ({ dataset: {
  id: 'ds_1', name: 'Port calls', status: 'active', latestRevision: 1, acceptedRevision: 1, key: [], columns: [], held: 0, rows: 4, keyNames: [],
  grants: { sensitivity: 'normal', agentsMayRead: false }, mapReady: false, ...over } });

// ---------- World Map ----------
same(line(tableUseLines([lat, lng, calls]), 'world-map'), { to: 'world-map', label: 'World Map…', ready: true, hint: 'Each row at its latitude and longitude, on a layer that follows each version.' }, 'a latitude and a longitude are ready');
same(line(tableUseLines([lat, calls]), 'world-map'), { to: 'world-map', label: 'World Map…', ready: false, fix: 'meanings', hint: 'Needs both a latitude and a longitude column; Lat is the latitude.' }, 'a latitude alone needs its longitude');
same(line(tableUseLines([port, calls]), 'world-map'), { to: 'world-map', label: 'World Map…', ready: false, fix: 'places', hint: 'Port holds port or location codes: choose a places list that gives each code a point, in Analytics.' }, 'port codes need a places list');
same(line(tableUseLines([port, calls], linked({ mapReady: true, places: { from: 'ds_2', column: 'c1', key: 'c1' } })), 'world-map').ready, true, 'port codes with a places list that gives points are ready');
same(line(tableUseLines([port], linked({ places: { from: 'ds_2', column: 'c1', key: 'c1' } })), 'world-map'), { to: 'world-map', label: 'World Map…', ready: false, fix: 'places', hint: 'Its places list gives no points now: check it in Analytics.' }, 'a places list that gives no points now');
same(line(tableUseLines([column('City', { role: 'place', place: { match: 'name' } })]), 'world-map').fix, 'meanings', 'place names are never matched to points');
same(line(tableUseLines([calls]), 'world-map'), { to: 'world-map', label: 'World Map…', ready: false, fix: 'meanings', hint: 'Needs a column that says where each row is: a port, airport or country code, or a latitude and a longitude.' }, 'no place at all');
same(line(tableUseLines([column('Airport', { role: 'place', place: { match: 'iata' } })]), 'world-map').hint.startsWith('Airport holds airport codes'), true, 'airport codes are named as such');

// ---------- Neural Map ----------
same(line(tableUseLines([port, calls]), 'neural-map'), { to: 'neural-map', label: 'Neural Map…', ready: true, hint: 'Port can become nodes. Choose the links and see a preview before anything is added, in Analytics.' }, 'a place column can become nodes');
const things = ['Carrier', 'Vessel', 'Terminal', 'Agent'].map(name => column(name, { role: 'entity', entity: { kind: 'organization', scheme: 'name' } }));
same(line(tableUseLines([...things, port]), 'neural-map').hint.startsWith('Carrier, Vessel and 3 more can become nodes.'), true, 'many node columns are counted, not all listed');
same(line(tableUseLines([things[0], port]), 'neural-map').hint.startsWith('Carrier and Port can'), true, 'two node columns');
same(line(tableUseLines([calls, arrived]), 'neural-map'), { to: 'neural-map', label: 'Neural Map…', ready: false, fix: 'meanings', hint: 'Needs a column of things or places, such as a company, a vessel or a port.' }, 'no things or places');

// ---------- Alert ----------
same(line(tableUseLines([port, calls, arrived]), 'alert').hint, 'Fill in a sentence, such as when Calls falls 30 % below its 28-day average, and see how often it would have fired.', 'a number and a time');
same(line(tableUseLines([port, calls]), 'alert').hint, 'Fill in a sentence, such as when Calls goes above a value, and see how often it would have fired.', 'a number without a time');
same(line(tableUseLines([port]), 'alert'), { to: 'alert', label: 'Alert…', ready: true, hint: 'Tells you when a version waits for review or new data stops arriving. Mark a column as a number for alerts on its values.' }, 'no number: the data’s health only');

// ---------- Ask ----------
same(line(tableUseLines([port]), 'ask').ready, true, 'Ask before the dataset exists');
same(line(tableUseLines([port], linked({ grants: { sensitivity: 'private', agentsMayRead: false } })), 'ask'), { to: 'ask', label: 'Ask…', ready: false, hint: 'Models do not read this dataset: it was made for you only.' }, 'a dataset only the person may read cannot be asked about');
same(line(tableUseLines([port], linked({ grants: { sensitivity: 'local_only', agentsMayRead: false } })), 'ask').fix, undefined, 'and nothing fixes that here');
same(line(tableUseLines([port], linked({ grants: { sensitivity: 'normal', agentsMayRead: true }, modelsReadRows: false })), 'ask'), { to: 'ask', label: 'Ask…', ready: true, hint: 'Opens Intel Search with this dataset as evidence. Models read its summary, not its rows, until you let research models read what Analytics saves, in Memory.' }, 'the operator’s switch keeps rows from models: the line says so');
same(line(tableUseLines([port], linked({ grants: { sensitivity: 'normal', agentsMayRead: true }, modelsReadRows: true })), 'ask').hint, 'Opens Intel Search with this dataset as evidence. Nothing runs until you ask.', 'models read the rows');
same(tableUseLines([port]).map(item => item.to), ['world-map', 'neural-map', 'report', 'alert', 'ask'], 'the lines in their order (plan section 12, item 3)');

// ---------- Report (C1d-2d) ----------
same(line(tableUseLines([port, calls, arrived]), 'report'), { to: 'report', label: 'Report…', ready: true, hint: 'A live table, chart, figure or comparison in a new or saved report. You see it before it is added.' }, 'a table with a number');
same(line(tableUseLines([port]), 'report').hint, 'A live table in a new or saved report. Mark a column as a number for a chart or a figure.', 'without a number, a table only');
same(afterMakeText(line(tableUseLines([port]), 'report')), 'Then you choose the report and how it shows the rows.', 'Make, then the report');
const views = (meanings: TableColumnMeaning[]) => reportViewChoices(meanings).map(choice => [choice.view, choice.ready, choice.hint]);
same(views([port, calls, arrived]), [
  ['table', true, 'The rows, latest Arrived first.'],
  ['chart', true, 'Calls over Arrived, a line for each Port.'],
  ['number', true, 'Total Calls on the latest day.'],
  ['compare', true, 'Each Port’s latest Calls against its 28-day average.'],
], 'a port, a number and a time give every view');
same(views([port, calls]).map(([view, ready, hint]) => [view, ready, hint]), [
  ['table', true, 'The rows, in the table’s order.'], ['chart', true, 'Calls for each Port.'], ['number', true, 'Total Calls.'], ['compare', false, 'Needs a time column.'],
], 'no time: no comparison, a bar for each port');
same(views([calls]).map(([view, ready]) => [view, ready]), [['table', true], ['chart', false], ['number', true], ['compare', false]], 'a number alone: nothing to plot across');
same(views([port, arrived]).map(([view, ready]) => [view, ready]), [['table', true], ['chart', false], ['number', false], ['compare', false]], 'no number: a table only');
const share = column('Share', { role: 'measure', unit: '%' });
same(views([share, arrived])[2][2], 'Average Share on the latest day.', 'a percentage is averaged, not added up');

const draft = reportBlockDraft([port, calls, arrived]);
same([draft.view, draft.chart, draft.number, draft.compare, draft.table], ['chart',
  { kind: 'line', x: 'Arrived', y: 'Calls', series: 'Port', aggregate: 'sum' },
  { value: 'Calls', aggregate: 'sum', over: 'latest-day', time: 'Arrived' },
  { value: 'Calls', time: 'Arrived', by: 'Port', against: 'average' },
  { sort: 'Arrived', order: 'desc', rows: 20 }], 'the first draft starts on the chart, each view ready');
same(reportBlockDraft([port, arrived]).view, 'table', 'no number: the draft is a table');
same(reportBlockDraft([port, calls, arrived], 'compare').view, 'compare', 'a view asked for and ready');
same(reportBlockDraft([port, calls], 'compare').view, 'chart', 'a view asked for but not ready is not taken');
same(reportBlockDraft([share, arrived]).number.aggregate, 'mean', 'a percentage figure is an average');
// With the choices the person made, each line says what its view shows now, not what it showed first.
const changed = { ...draft, table: { sort: 'Port', order: 'asc' as const, rows: 20 }, chart: { ...draft.chart, kind: 'bar' as const, aggregate: 'mean' as const },
  number: { ...draft.number, aggregate: 'max' as const, over: 'all' as const }, compare: { ...draft.compare, by: '', against: 'year-ago' as const } };
same(reportViewChoices([port, calls, arrived], changed).map(choice => choice.hint), [
  'The rows by Port, A to Z.',
  'Average Calls over Arrived, a bar for each Port.',
  'Highest Calls.',
  'The latest Calls against its level 52 weeks earlier.',
], 'the lines follow the choices');
const other = reportViewChoices([port, calls, arrived], { ...changed, table: { sort: 'Calls', order: 'desc', rows: 20 }, number: { ...draft.number, aggregate: 'min', over: 'latest-week' } });
same([other[0].hint, other[2].hint], ['The rows, largest Calls first.', 'Lowest Calls in the latest week.'], 'a number sorted largest first; the latest week');
// Each draft's block is valid as the report reads it, names the dataset by its ID and holds no values.
const blocks = (['table', 'chart', 'number', 'compare'] as const).map(view => reportDraftBlock({ ...draft, view }, 'ds_1'));
for (const block of blocks) same(datasetBlockSchema.safeParse(block).success, true, `the ${block.view} block is valid`);
same(blocks, [
  { version: 1, dataset: 'ds_1', view: 'table', sort: { column: 'Arrived', order: 'desc' }, rows: 20 },
  { version: 1, dataset: 'ds_1', view: 'chart', chart: { kind: 'line', x: 'Arrived', y: 'Calls', series: 'Port', aggregate: 'sum' } },
  { version: 1, dataset: 'ds_1', view: 'number', number: { value: 'Calls', aggregate: 'sum', over: 'latest-day', time: 'Arrived' } },
  { version: 1, dataset: 'ds_1', view: 'compare', compare: { value: 'Calls', time: 'Arrived', by: ['Port'], days: 28, against: 'average' }, rows: 20 },
], 'each view keeps only what it reads');
same(reportDraftBlock({ ...draft, view: 'number', title: '  Calls today  ', pin: 3, number: { ...draft.number, over: 'all' } }, 'ds_1'),
  { version: 1, dataset: 'ds_1', title: 'Calls today', pin: 3, view: 'number', number: { value: 'Calls', aggregate: 'sum', over: 'all' } }, 'a title, a pin, and no time for all rows');
same(reportDraftBlock({ ...draft, view: 'table', table: { sort: '', order: 'desc', rows: 50 } }, 'ds_1'), { version: 1, dataset: 'ds_1', view: 'table', rows: 50 }, 'no sort: the table’s order');
same(reportDraftBlock({ ...draft, chart: { ...draft.chart, series: 'Arrived' } }, 'ds_1').chart, { kind: 'line', x: 'Arrived', y: 'Calls', aggregate: 'sum' }, 'a series that is the x is dropped');

// ---------- requests ----------
const link = linked();
same(datasetUseRequest('world-map', link), { to: 'world-map', datasetId: 'ds_1', name: 'Port calls' }, 'World Map opens the dataset as a layer');
same(datasetUseRequest('neural-map', link), { to: 'analytics', datasetId: 'ds_1', tab: 'graph' }, 'Neural Map opens the graph preview in Analytics');
same(datasetUseRequest('alert', link), { to: 'alerts', datasetId: 'ds_1' }, 'Alert opens a new rule');
same(datasetUseRequest('ask', link), { to: 'ask', datasetId: 'ds_1', name: 'Port calls' }, 'Ask opens Intel Search');
same(openDatasetUseRequest({ feature: 'report-studio', consumer: 'r-9' }, link), { to: 'report', reportId: 'r-9' }, 'a report use opens the report');
same(openDatasetUseRequest({ feature: 'alerts', consumer: 'rule-3' }, link), { to: 'alerts', datasetId: 'ds_1', ruleId: 'rule-3' }, 'an alert use opens its rule');
same(openDatasetUseRequest({ feature: 'world-map', consumer: 'places:ds_7' }, link), { to: 'analytics', datasetId: 'ds_7', tab: 'columns' }, 'a places use opens the dependent’s places');
same(openDatasetUseRequest({ feature: 'world-map', consumer: 'computed-layer' }, link), { to: 'world-map', datasetId: 'ds_1', name: 'Port calls' }, 'a layer use opens the map');
same(openDatasetUseRequest({ feature: 'neural-map', consumer: 'graph' }, link), { to: 'analytics', datasetId: 'ds_1', tab: 'graph' }, 'a graph use opens the graph');
same(openDatasetUseRequest({ feature: 'intel-search', consumer: 'x' }, link), { to: 'analytics', datasetId: 'ds_1', tab: 'uses' }, 'another use opens Used in');

// ---------- where a use stops (found 8 Dec 2026: an unlisted report block kept reading the dataset) ----------
same([stopsWhereListed({ feature: 'alerts', consumer: 'rule-1' }), stopsWhereListed({ feature: 'world-map', consumer: 'places:ds_7' })], [true, true], 'a rule’s watch and a places list stop where listed');
same(['report-studio', 'world-map', 'neural-map'].map(feature => stopsWhereListed({ feature: feature as 'report-studio', consumer: feature === 'world-map' ? 'computed-layer' : 'x' })), [false, false, false], 'a report, a layer and a graph stop where they are');
same(stopWhereText({ feature: 'report-studio', consumer: 'r' }), 'To stop it, remove its live data from the report.', 'how a report use stops');
same(stopWhereText({ feature: 'alerts', consumer: 'r' }), '', 'a use stopped where listed needs no words');
same([stopConfirmText({ feature: 'alerts', consumer: 'r' }), stopConfirmText({ feature: 'world-map', consumer: 'places:ds_7' })], ['The rule stops watching it.', 'That dataset’s rows lose their points.'], 'what a stop does');
same([placesDependent({ feature: 'world-map', consumer: 'places:ds_7' }), placesDependent({ feature: 'world-map', consumer: 'computed-layer' })], ['ds_7', null], 'the dependent of a places use');

// ---------- what follows Make ----------
same(afterMakeText(line(tableUseLines([lat, lng]), 'world-map')), 'Then World Map opens with its rows on a layer.', 'Make, then World Map');
same(afterMakeText(line(tableUseLines([port]), 'world-map')), 'Then Analytics opens on its places, to give its codes points.', 'Make, then the places');
same(afterMakeText(line(tableUseLines([calls]), 'world-map')), 'World Map needs a column that says where each row is: a port, airport or country code, or a latitude and a longitude.', 'Make cannot go on to World Map');
same(afterMakeText(line(tableUseLines([column('City', { role: 'place', place: { match: 'name' } })]), 'world-map')), 'World Map: place names are not matched to points: mark a column of codes, or a latitude and a longitude.', 'nor with names only');
same(afterMakeText(line(tableUseLines([port]), 'ask')), 'Then Intel Search opens with it as evidence. Nothing runs until you ask.', 'Make, then Ask');

if (failures.length) { console.error(failures.join('\n')); console.error(`${failures.length} checks failed`); process.exit(1); }
console.log('sheet Use in: World Map, Neural Map, Report, Alert and Ask lines say ready or what they need, open the right place, and each use stops where it really stops; Report offers each view the table is ready for and makes a valid block for it');
