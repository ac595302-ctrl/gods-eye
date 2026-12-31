import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

// Filed facts from SEC filings (F-407 B3), on SYNTHETIC company facts with real isolated stores and a stub transport:
// the filings owner turns company facts into one table (one row per filed figure, its filing kept; a 10-Q's 3-month and
// 9-month figures apart; a restatement a new row), the Equity model template matches it with the period key, a dataset
// whose source is the filer checks it on a schedule (unchanged facts make no version, a new filing makes one), the
// shared copy is read from SEC once per six hours (a forced check at most once a minute), and the route finds a filer by
// ticker or CIK. A restatement rule (F-407 B3b) finds the year restated in a later 10-K's comparatives, passes a
// comparative with the same value, and raises one alert for an amended 10-Q that changes two figures. Nothing here
// reaches the network or runs a model.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-dataset-filings-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
process.env.GODS_EYE_DATA_DIR = dir;
process.env.GODS_EYE_WORKSPACE_DB = path.join(dir, 'workspace.sqlite');
process.env.GODS_EYE_VAULT_KEY = 'isolated-dataset-filings-key';

const F = await import('../src/features/stock-desk/server/market/filedFactsTable');
const { compactCompanyFacts } = await import('../src/features/stock-desk/server/market/financials');
const T = await import('../src/platform/datasets/shared/datasetTemplates');
const { datasetSourceSchema } = await import('../src/platform/datasets/shared/datasetContract');
const { liveDatasets } = await import('../src/platform/datasets/server/datasetStore');
const { liveDatasetIngest } = await import('../src/platform/datasets/server/datasetIngest');
const { startDatasetSources } = await import('../src/platform/datasets/server/datasetSources');
const { registerDatasetRoutes } = await import('../src/platform/datasets/server/datasetRoutes');
const { getWorkspaceDb } = await import('../src/platform/workspace/server/workspaceStore');
const { createAlertEngine } = await import('../src/features/alerts/server/alertEngine');
const { createDatasetAlertWatcher } = await import('../src/features/alerts/server/datasetAlertWatcher');
const { datasetAlertLines, datasetRowSentence } = await import('../src/features/alerts/shared/datasetAlertText');

const fixtures = path.resolve('tests/fixtures/sec');
const v1 = JSON.parse(fs.readFileSync(path.join(fixtures, 'CIK0000000001.json'), 'utf8'));
const v2 = JSON.parse(fs.readFileSync(path.join(fixtures, 'CIK0000000001.v2.json'), 'utf8'));
const parse = (bytes: Buffer) => bytes.toString('utf8').trim().split('\n').map(line => line.split(','));

// ---------- the table ----------
const table = F.filedFactsTable(compactCompanyFacts(v1));
const lines = parse(table.bytes);
assert.deepEqual(lines[0], [...F.FILED_FACTS_HEADER]);
assert.equal(table.rows, 14, 'the statement lines only: 7 revenue, 3 net income, 1 EPS, 3 assets; dei and other concepts are not read');
assert.equal(lines.length, 15);
assert.equal(table.cik, '0000000001');
assert.equal(table.name, 'sec-company-facts-0000000001.csv');
assert.deepEqual([table.newestAccession, table.newestFiled], ['0000000001-26-000030', '2026-10-30']);
const col = (name: string) => F.FILED_FACTS_HEADER.indexOf(name as never);
const revenue = lines.slice(1).filter(line => line[col('concept')] === 'Revenues');
// One 10-Q's quarter and year to date share the end date; the period keeps them apart.
const q3 = revenue.filter(line => line[col('end')] === '2026-09-30');
assert.deepEqual(q3.map(line => [line[col('interval')], line[col('months')], line[col('value')]]), [['2026-01-01/2026-09-30', '9', '780000000'], ['2026-07-01/2026-09-30', '3', '270000000']]);
// The restated year is two rows, each with its own filing, sorted by filed date.
assert.deepEqual(revenue.filter(line => line[col('end')] === '2024-12-31').map(line => [line[col('value')], line[col('accn')], line[col('filed')], line[col('form')], line[col('fy')], line[col('fp')], line[col('frame')]]),
  [['905000000', '0000000001-25-000010', '2025-02-21', '10-K', '2024', 'FY', ''], ['900000000', '0000000001-26-000010', '2026-02-20', '10-K', '2025', 'FY', 'CY2024']]);
assert.ok(revenue.every(line => line[col('line')] === 'Revenue' && line[col('unit')] === 'USD' && line[col('cik')] === '0000000001'));
// A balance has no start and no length; its period is its date.
const assets = lines.slice(1).filter(line => line[col('concept')] === 'Assets');
assert.deepEqual(assets.map(line => [line[col('start')], line[col('interval')], line[col('months')]]), [['', '2025-12-31', ''], ['', '2025-12-31', ''], ['', '2026-09-30', '']]);
assert.equal(F.periodMonths('2024-12-29', '2025-12-27'), 12, 'a 52-week year reads 12 months');
assert.ok(F.filedFactsTable(compactCompanyFacts(v1)).bytes.equals(table.bytes), 'the same facts are the same file');
// The entity name has a comma-free form here; a quoted cell would keep its comma.
assert.equal(parse(F.filedFactsTable({ ...compactCompanyFacts(v1), entityName: 'Synthetic, Corp' }).bytes)[1].slice(1, 3).join(','), '"Synthetic, Corp"');

// ---------- the provider: shared copy, forced reads, resolve ----------
let clock = Date.parse('2026-12-08T00:00:00Z');
let current = v1, secReads = 0;
const fetcher = (async (url: string) => {
  secReads += 1;
  if (/companyfacts\/CIK0000000001\.json$/.test(String(url))) return new Response(JSON.stringify(current), { status: 200 });
  return new Response('{}', { status: 404 });
}) as typeof fetch;
const provider = F.createFiledFactsProvider({ fetcher, now: () => clock });
assert.equal((await provider.read('1')).rows, 14);
assert.equal((await provider.read('0000000001')).rows, 14);
assert.equal(secReads, 1, 'one SEC read serves both');
assert.equal((await provider.read('1', { force: true })).rows, 14);
assert.equal(secReads, 1, 'a forced read within a minute reuses the copy');
clock += 2 * 60_000;
await provider.read('1', { force: true });
assert.equal(secReads, 2, 'a forced read after a minute reads SEC again');
await provider.read('1');
assert.equal(secReads, 2, 'an ordinary read within six hours reuses the copy');
await assert.rejects(provider.read('2'), /no XBRL financial data/);
assert.deepEqual(await provider.resolve('0000000001'), { cik: '0000000001', name: 'Synthetic Corp (synthetic)' });
await assert.rejects(provider.resolve('not a ticker!'), /Write a ticker/);
const fixtureProvider = F.createFiledFactsProvider({ fixtureDir: fixtures });
assert.deepEqual(await fixtureProvider.resolve('synth'), { cik: '0000000001', name: 'Synthetic Corp (synthetic)' });
await assert.rejects(fixtureProvider.resolve('NOPE'), /lists no registrant with the ticker NOPE/);

// ---------- the template matches it ----------
const equity = T.datasetTemplate('equity-model')!;
const facts = T.templateTable(equity, 'facts')!;
assert.equal(facts.feeds, 'sec-company-facts');
const ingest = liveDatasetIngest();
const staged = await ingest.stage(table.bytes, table.name, 'text/csv');
const preview = await ingest.preview({ original: staged.sha256 });
const match = T.matchTemplateTable(facts, preview.columns);
assert.ok(T.tableMatchReady(match), JSON.stringify(match));
const columnName = (id: string | null) => preview.columns.find(column => column.id === id)?.sourceHeader;
assert.deepEqual(match.key!.map(columnName), ['concept', 'unit', 'interval', 'accn'], 'the period key keeps quarter and year to date apart');
assert.deepEqual(['cik', 'company', 'line', 'interval', 'months', 'fy', 'fp', 'form', 'filed', 'accession'].map(slot => columnName(match.mapping[slot] ?? null)),
  ['cik', 'entity name', 'line', 'interval', 'months', 'fy', 'fp', 'form', 'filed', 'accn']);
// The source contract: a 10-digit CIK, a name, never faster than six hours.
assert.throws(() => datasetSourceSchema.parse({ kind: 'filings', cik: '1', name: 'x', everyMinutes: 720 }));
assert.throws(() => datasetSourceSchema.parse({ kind: 'filings', cik: '0000000001', name: 'x', everyMinutes: 60 }));
const source = datasetSourceSchema.parse({ kind: 'filings', cik: '0000000001', name: 'Synthetic Corp (synthetic)', everyMinutes: 720 });

// ---------- a dataset that follows the filer ----------
const sources = startDatasetSources({ store: liveDatasets, ingest: liveDatasetIngest, fetch: (() => { throw new Error('no web reads here'); }) as never, filings: provider, tickMs: 3_600_000, firstTickMs: 3_600_000 });
const app = express();
app.use(express.json({ limit: '1mb' }));
const allow: express.RequestHandler = (_req, _res, next) => next();
registerDatasetRoutes(app, { read: allow, mutate: allow, store: liveDatasets, ingest: liveDatasetIngest, sources: () => sources, assertSafeUrl: () => undefined });
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
try {
  // Staging by ticker in the test server reads the fixtures; here a CIK goes through the stub transport.
  const staging = await fetch(`${base}/api/datasets/originals/from-filings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company: '0000000001' }) });
  assert.equal(staging.status, 201, await staging.clone().text());
  const body = await staging.json() as { original: { sha256: string }; filer: { cik: string; name: string }; rows: number; newestFiled: string };
  assert.deepEqual([body.filer, body.rows, body.newestFiled, body.original.sha256], [{ cik: '0000000001', name: 'Synthetic Corp (synthetic)' }, 14, '2026-10-30', staged.sha256]);
  const refused = await fetch(`${base}/api/datasets/originals/from-filings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company: '' }) });
  assert.equal(refused.status, 400);

  const input = T.templateCreateInput(equity, facts, { original: staged.sha256, read: preview.read, columns: preview.columns }, match, { name: 'Filed facts · Synthetic Corp (synthetic)', sensitivity: 'normal', source });
  // Made through the route, as Analytics does: it starts with the staging read's newest filing, without reading SEC again.
  const secBefore = secReads;
  const creating = await fetch(`${base}/api/datasets`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  assert.ok([201, 202].includes(creating.status), await creating.clone().text());
  const id = (await creating.json() as { dataset: { id: string } }).dataset.id;
  for (let wait = 0; wait < 100 && liveDatasets().get(id).acceptedRevision !== 1; wait++) await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(liveDatasets().get(id).acceptedRevision, 1);
  assert.deepEqual([liveDatasets().get(id).sourceState.newestAccession, liveDatasets().get(id).sourceState.newestFiled], ['0000000001-26-000030', '2026-10-30']);
  assert.equal(secReads, secBefore, 'creating reads nothing from SEC');
  // Another filer's CIK on the same staged file starts with nothing recorded.
  assert.equal(sources.stagedState(staged.sha256, { kind: 'filings', cik: '0000000002', name: 'Other filer (synthetic)', everyMinutes: 720 }), undefined);
  assert.equal(liveDatasets().list().find(item => item.id === id)?.source, 'filings');

  // Unchanged facts: a check is no new version, only its time.
  clock += 2 * 60_000;
  await sources.checkNow(id);
  const unchanged = liveDatasets().get(id);
  assert.equal(unchanged.acceptedRevision, 1);
  assert.ok(unchanged.sourceState.lastCheckedAt);
  assert.equal(unchanged.sourceState.newestAccession, '0000000001-26-000030');
  assert.equal(unchanged.sourceState.lastError, undefined);

  // ---------- restatements (B3b): the template's rule, its preview, then a new filing ----------
  const setUp = { facts: { datasetId: id, name: unchanged.name, mapping: match.mapping, columnNames: Object.fromEntries(facts.columns.flatMap(column => match.mapping[column.slot] ? [[column.slot, column.name]] : [])) } };
  const offered = T.templateAlertRules(equity, setUp);
  assert.deepEqual(offered.map(rule => [rule.name, rule.condition.kind]), [['Filed facts need attention · Filed facts · Synthetic Corp (synthetic)', 'health'], ['A filed figure is restated · Filed facts · Synthetic Corp (synthetic)', 'revised']],
    'the estimate rule waits for an estimates table');
  const restated = offered[1];
  assert.deepEqual(restated.condition, { kind: 'revised', column: match.mapping.value, edition: match.mapping.accession, order: match.mapping.filed, percent: 0 });
  let watcher: ReturnType<typeof createDatasetAlertWatcher>;
  const engine = createAlertEngine({ file: path.join(dir, 'alerts', 'alerts.json'), datasetFile: path.join(dir, 'alerts', 'dataset-rules.json'), writeDelayMs: 0, story: () => null, describeDatasetRule: rule => watcher.describe(rule) });
  watcher = createDatasetAlertWatcher({ engine, store: liveDatasets });
  watcher.check(restated as never);
  const rule = engine.putDatasetRule(null, restated as never);
  watcher.bind(rule);
  assert.deepEqual(liveDatasets().bindings(id).find(binding => binding.consumer.id === rule.id)!.columns!.sort(),
    [match.mapping.value, match.mapping.filed, match.mapping.accession, match.mapping.concept, match.mapping.unit, match.mapping.interval].map(String).sort(), 'the rule reads the figure, its filing, its date and what the figure is');
  // A year of filings before the newest: FY2024 revenue was filed as 905 and again as 900 in the next 10-K; the year-end
  // assets repeated with the same value in a 10-Q are no change. The 905 filing is older than the year and still compared.
  const year = await watcher.preview(restated as never);
  assert.deepEqual([year.fired, year.groups, year.days, year.notCompared], [1, 1, 365, 0]);
  assert.deepEqual(year.examples, [{ key: 'Revenues · USD · 2024-01-01/2024-12-31 · 0000000001-26-000010', group: 'Revenues · USD · 2024-01-01/2024-12-31', time: '2026-02-20', value: 900000000,
    edition: '0000000001-26-000010', previous: { value: 905000000, edition: '0000000001-25-000010', time: '2025-02-21' }, change: -0.55 }]);
  assert.match(year.note!, /^Figures with a “Filed” date in the 365 days up to 2026-10-30, the latest date in the data\.$/);
  assert.equal(datasetRowSentence(year.examples[0], { column: { id: 'v', name: 'Value' } }), 'Revenues · USD · 2024-01-01/2024-12-31: 900,000,000, was 905,000,000 (−0.55 %) · 0000000001-26-000010 on 2026-02-20, after 0000000001-25-000010 on 2025-02-21');
  // Over 1 % only: the 0.55 % restatement is not counted.
  assert.equal((await watcher.preview({ ...restated, condition: { ...restated.condition, percent: 1 } } as never)).fired, 0);
  const stopWatching = watcher.start();

  // A new filing (an amended 10-Q restating the quarter): a new version, with the restatement as new rows.
  current = v2;
  clock += 2 * 60_000;
  await sources.checkNow(id);
  const revised = liveDatasets().get(id);
  assert.equal(revised.acceptedRevision, 2, JSON.stringify(revised.sourceState));
  assert.deepEqual([revised.sourceState.newestAccession, revised.sourceState.newestFiled], ['0000000001-26-000040', '2026-11-20']);
  const rows: Array<Record<string, unknown>> = [];
  for (let after = 0; ;) { const slice = liveDatasets().rowSlice(id, 2, after, 2_000); rows.push(...slice.rows.map(row => row.values)); if (slice.last === null || slice.rows.length < 2_000) break; after = slice.last; }
  assert.equal(rows.length, 16);
  const byName = (name: string) => revised.columns.find(column => column.name === name)!.id;
  const quarter = rows.filter(row => row[byName('Concept')] === 'Revenues' && row[byName('Period')] === '2026-07-01/2026-09-30');
  assert.deepEqual(quarter.map(row => [row[byName('Value')], row[byName('Form')], row[byName('Accession number')]]).sort(),
    [[270000000, '10-Q', '0000000001-26-000030'], [272000000, '10-Q/A', '0000000001-26-000040']], 'the first filing and the restatement are both kept');
  assert.equal(revised.columns.find(column => column.name === 'CIK')!.type, 'text', 'the CIK keeps its leading zeros');
  // The amendment changes the quarter (270 to 272) and the nine months (780 to 782): one alert for that filing, both listed.
  for (let wait = 0; wait < 100 && !engine.alerts().some(alert => alert.ruleId === rule.id); wait++) await new Promise(resolve => setTimeout(resolve, 20));
  await watcher.settled();
  const raised = engine.alerts().filter(alert => alert.ruleId === rule.id);
  assert.equal(raised.length, 1);
  assert.equal(raised[0].title, 'Filed facts · Synthetic Corp (synthetic): 2 figures reported again with a different value in Accession number 0000000001-26-000040');
  assert.deepEqual([raised[0].tier, raised[0].dataset!.revision, raised[0].dataset!.group, raised[0].dataset!.edition], ['interrupt', 2, '0000000001-26-000040', { id: match.mapping.accession, name: 'Accession number' }]);
  assert.deepEqual(raised[0].dataset!.rows.map(row => [row.group, row.value, row.previous?.value, row.change, row.time, row.previous?.edition]), [
    ['Revenues · USD · 2026-01-01/2026-09-30', 782000000, 780000000, 0.26, '2026-11-20', '0000000001-26-000030'],
    ['Revenues · USD · 2026-07-01/2026-09-30', 272000000, 270000000, 0.74, '2026-11-20', '0000000001-26-000030'],
  ]);
  assert.equal(raised[0].signals[0].text, 'When “Value” for a Concept and Unit and Period changes from one “Accession number” to the next, in order of “Filed”. Version 2 of Filed facts · Synthetic Corp (synthetic): 2 figures of Accession number 0000000001-26-000040 differ from the report before.');
  assert.equal(datasetAlertLines(raised[0])[0], 'Dataset: Filed facts · Synthetic Corp (synthetic), version 2 · column “Value” · Accession number 0000000001-26-000040');
  stopWatching();

  // A failed read is reported once and backs off; the next good read clears it.
  const failing = startDatasetSources({ store: liveDatasets, ingest: liveDatasetIngest, fetch: (() => { throw new Error('no'); }) as never, tickMs: 3_600_000, firstTickMs: 3_600_000 });
  await failing.checkNow(id);
  assert.match(liveDatasets().get(id).sourceState.lastError ?? '', /Filings are not available in this build/);
  failing.stop();
  clock += 2 * 60_000;
  await sources.checkNow(id);
  assert.equal(liveDatasets().get(id).sourceState.lastError, undefined);

  // ---------- the report charts years and quarters apart when the table has the period length ----------
  const setups = { facts: { datasetId: id, name: revised.name, mapping: match.mapping, columnNames: Object.fromEntries(facts.columns.flatMap(column => match.mapping[column.slot] ? [[column.slot, column.name]] : [])) } };
  const report = T.templateReport(equity, setups, '8 December 2026').markdown;
  assert.match(report, /"title":"Revenue by year".*"range":\{"column":"Months","min":11,"max":13\}/);
  assert.match(report, /"title":"Revenue by quarter".*"range":\{"column":"Months","min":2,"max":4\}/);
  assert.doesNotMatch(report, /Revenue by period/);
  const { months: _months, ...withoutMonths } = setups.facts.columnNames;
  const plain = T.templateReport(equity, { facts: { ...setups.facts, mapping: { ...match.mapping, months: null }, columnNames: withoutMonths } }, '8 December 2026').markdown;
  assert.match(plain, /Revenue by period/);
  assert.doesNotMatch(plain, /Revenue by year|Revenue by quarter/);
  // The latest filings table shows the period as its interval, or its end date when the file has no interval.
  const latestColumns = (markdown: string) => (JSON.parse(markdown.split('\n').find(line => line.includes('"Most recently filed figures"'))!) as { columns: string[] }).columns;
  assert.deepEqual(latestColumns(report), ['Concept', 'Value', 'Unit', 'Period', 'Form', 'Filed', 'Accession number']);
  const { interval: _interval, ...withoutInterval } = setups.facts.columnNames;
  const noInterval = T.templateReport(equity, { facts: { ...setups.facts, mapping: { ...match.mapping, interval: null }, columnNames: withoutInterval } }, '8 December 2026').markdown;
  assert.deepEqual(latestColumns(noInterval), ['Concept', 'Value', 'Unit', 'Period end', 'Form', 'Filed', 'Accession number']);
} finally {
  sources.stop();
  server.close();
  getWorkspaceDb().close();
}
console.log('live dataset filings: company facts become one table (statement lines, filing kept, quarter and year to date apart, restatement a new row, stable bytes), shared copy read once per six hours and forced at most once a minute, ticker/CIK resolve, template matched with the period key, dataset follows the filer (unchanged = no version, new filing = new version with the restatement), failures reported and cleared, a restatement rule finds restated figures and raises one alert per filing, report charts years and quarters apart, latest filings show the interval or the period end');
