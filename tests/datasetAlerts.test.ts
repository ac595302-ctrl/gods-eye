import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Data rules on live datasets (F-407 A4): a figure below a line, a fall against the same port's recent average, and a
// version that waits for review raise alerts in the shared alert list; each rule is a use of its dataset. SYNTHETIC
// ports and figures; isolated stores; no model, no network.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-dataset-alerts-'));
process.env.GODS_EYE_DATA_DIR = dir;
process.env.GODS_EYE_WORKSPACE_DB = path.join(dir, 'workspace.sqlite');
process.env.GODS_EYE_VAULT_KEY = 'isolated-dataset-alerts-key';

const { liveDatasets } = await import('../src/platform/datasets/server/datasetStore');
const { LiveDatasetIngest } = await import('../src/platform/datasets/server/datasetIngest');
const { createAlertEngine } = await import('../src/features/alerts/server/alertEngine');
const { createDatasetAlertWatcher } = await import('../src/features/alerts/server/datasetAlertWatcher');
const { evaluateDatasetRule, datasetRuleShape } = await import('../src/features/alerts/server/datasetAlertRules');
const { alertMessage, webhookRequest } = await import('../src/features/alerts/server/alertDelivery');
const { alertRecordContent } = await import('../src/features/alerts/server/alertMemory');
const { datasetConditionSentence, datasetRowSentence } = await import('../src/features/alerts/shared/datasetAlertText');
type RuleInput = import('../src/features/alerts/shared/alertTypes').DatasetAlertRuleInput;

const store = liveDatasets(), ingest = new LiveDatasetIngest(store);
const header = 'Port code,Date,Calls\n';
const day = (n: number) => new Date(Date.UTC(2026, 10, 20 + n)).toISOString().slice(0, 10);
const nlrtm = [60, 62, 58, 61, 59, 63, 60, 62, 61, 60], sgsin = [90, 91, 89, 92, 90, 88, 91, 90, 89, 90];
const rows = (extra: string[] = []) => header + nlrtm.map((calls, n) => `NLRTM,${day(n)},${calls}`).join('\n') + '\n' + sgsin.map((calls, n) => `SGSIN,${day(n)},${calls}`).join('\n') + '\n' + extra.join('\n') + (extra.length ? '\n' : '');
const waitFor = async (check: () => boolean, what: string) => { for (let wait = 0; wait < 300 && !check(); wait++) await new Promise(resolve => setTimeout(resolve, 20)); assert.ok(check(), what); };

const create = async (name: string, text: string, sensitivity = 'normal') => {
  const staged = await ingest.stage(Buffer.from(text), 'ports.csv', 'text/csv');
  const preview = await ingest.preview({ original: staged.sha256 });
  const columns = preview.columns.map(column => ({ ...column, confirmed: true,
    ...(column.name === 'Port code' ? { role: 'place' as const, place: { match: 'un-locode' as const } } : {}),
    ...(column.name === 'Date' ? { role: 'time' as const } : {}), ...(column.name === 'Calls' ? { role: 'measure' as const } : {}) }));
  const { dataset } = ingest.create({ name, original: staged.sha256, read: preview.read, transaction: 'snapshot', columns,
    key: [columns.find(c => c.name === 'Port code')!.id, columns.find(c => c.name === 'Date')!.id], source: { kind: 'upload' }, checks: [], sensitivity } as never);
  await waitFor(() => store.get(dataset.id).acceptedRevision === 1, 'version 1 accepted');
  return store.get(dataset.id);
};
const revise = async (id: string, text: string) => {
  const staged = await ingest.stage(Buffer.from(text), 'ports.csv', 'text/csv');
  await ingest.revise(id, staged.sha256, { actor: 'source', observedAt: new Date().toISOString(), background: true });
};

const dataset = await create('Port calls (synthetic)', rows());
const calls = dataset.columns.find(column => column.name === 'Calls')!.id;
assert.equal(dataset.columns.find(column => column.name === 'Date')!.type, 'date', 'the date column is read as dates');

// ---- The rule's reading of the dataset.
assert.deepEqual('problem' in datasetRuleShape(dataset, { kind: 'change', column: calls, direction: 'falls', percent: 30, days: 7 }) ? 'problem' : 'ok', 'ok');
assert.match((datasetRuleShape(dataset, { kind: 'threshold', column: dataset.columns.find(c => c.name === 'Port code')!.id, op: 'below', value: 1 }) as { problem: string }).problem, /not a number column/);
assert.equal(datasetConditionSentence({ kind: 'change', column: calls, direction: 'falls', percent: 30, days: 7 }, { name: 'Calls' }, 'a Port code'), 'When “Calls” for a Port code falls more than 30 % below its 7-day average');

const file = path.join(dir, 'alerts', 'alerts.json'), datasetFile = path.join(dir, 'alerts', 'dataset-rules.json');
let clock = Date.now();
const seal = (plain: string) => Buffer.from(plain).toString('base64'), open = (sealed: string) => Buffer.from(sealed, 'base64').toString();
let watcher: ReturnType<typeof createDatasetAlertWatcher>;
const engine = createAlertEngine({ file, datasetFile, now: () => clock, writeDelayMs: 0, story: () => null, seal, open, describeDatasetRule: rule => watcher.describe(rule) });
// A read of the rows can fail (a busy disk): `unread` says how many of the next reads do.
let unread = 0;
const reads = new Proxy(store, { get: (target, name) => { const value = Reflect.get(target, name); return typeof value !== 'function' ? value
  : name === 'rowSlice' ? (...input: unknown[]) => { if (unread > 0) { unread -= 1; throw new Error('SYNTHETIC: the rows could not be read'); } return value.apply(target, input); } : value.bind(target); } });
watcher = createDatasetAlertWatcher({ engine, store: () => reads, now: () => clock, retryDelaysMs: [5, 5, 5] });
const stop = watcher.start();
const events: string[] = [];
engine.onEvent(event => events.push(`${event.type}:${event.alert.title}`));
const save = (input: RuleInput) => { watcher.check(input); const rule = engine.putDatasetRule(null, input); watcher.bind(rule); return rule; };
const base = { datasetId: dataset.id, enabled: true, notifyAt: 'interrupt' as const, sendTo: [] };

const fall = save({ ...base, name: 'Port calls fall', condition: { kind: 'change', column: calls, direction: 'falls', percent: 30, days: 7 }, importance: 'interrupt' });
const low = save({ ...base, name: 'Very few calls', condition: { kind: 'threshold', column: calls, op: 'below', value: 20 }, importance: 'digest' });
const health = save({ ...base, name: 'Port data health', condition: { kind: 'health', events: ['held', 'check-failed'] }, importance: 'digest' });
assert.deepEqual(engine.datasetRule(fall.id), fall, 'the save must return the data rule that the watcher binds');
assert.equal(engine.rule(fall.id), undefined, 'data rules and news rules use separate collections');
const changed = engine.putDatasetRule(fall.id, { ...base, name: fall.name, condition: fall.condition, importance: fall.importance, notifyAt: 'digest' });
assert.equal(changed.id, fall.id);
assert.equal(changed.notifyAt, 'digest');
assert.equal(engine.datasetRule(fall.id)?.notifyAt, 'digest');
changed.name = 'A local edit';
assert.equal(engine.datasetRule(fall.id)?.name, fall.name, 'saved rules do not share their mutable return value');
watcher.bind(engine.putDatasetRule(fall.id, { ...base, name: fall.name, condition: fall.condition, importance: fall.importance }));
const uses = store.bindings(dataset.id).filter(binding => binding.consumer.feature === 'alerts');
assert.deepEqual(uses.map(use => use.consumer.label).sort(), ['Alert: Port calls fall', 'Alert: Port data health', 'Alert: Very few calls']);
assert.ok(uses.find(use => use.consumer.id === fall.id)!.columns!.includes(calls), 'the use lists the columns the rule reads');
assert.deepEqual(engine.snapshot().datasetRules.map(rule => [rule.name, rule.datasetName, rule.problem]).sort(), [['Port calls fall', 'Port calls (synthetic)', null], ['Port data health', 'Port calls (synthetic)', null], ['Very few calls', 'Port calls (synthetic)', null]]);

// ---- Preview: version 1 is steady, so the fall rule would not have fired.
const quiet = await watcher.preview({ ...base, name: 'x', condition: { kind: 'change', column: calls, direction: 'falls', percent: 30, days: 7 }, importance: 'interrupt' });
assert.equal(quiet.fired, 0); assert.equal(quiet.rowsRead, 20); assert.equal(quiet.revision, 1);
assert.ok(quiet.notCompared >= 4, 'the first days of each port have too little earlier data to compare');

// ---- Version 2: Rotterdam falls to 40 (about a third below its week), Singapore holds.
await revise(dataset.id, rows([`NLRTM,${day(10)},40`, `SGSIN,${day(10)},89`]));
await waitFor(() => store.get(dataset.id).acceptedRevision === 2, 'version 2 accepted');
await waitFor(() => engine.alerts().some(alert => alert.ruleId === fall.id), 'the fall rule raised an alert');
await watcher.settled();
let fallen = engine.alerts().filter(alert => alert.ruleId === fall.id);
assert.equal(fallen.length, 1, 'one alert: only Rotterdam fell');
assert.equal(fallen[0].kind, 'dataset'); assert.equal(fallen[0].tier, 'interrupt');
assert.equal(fallen[0].title, 'NLRTM: Calls 34.3 % below its 7-day average', '40 against the mean of 61, 59, 63, 60, 62, 61 and 60');
assert.equal(fallen[0].dataset!.revision, 2); assert.equal(fallen[0].dataset!.group, 'NLRTM');
assert.deepEqual(fallen[0].dataset!.rows[0], { key: `NLRTM · ${day(10)}`, group: 'NLRTM', time: day(10), value: 40, baseline: 60.86, baselineRows: 7, change: -34.3 });
assert.equal(fallen[0].signals[0].text, 'When “Calls” for a Port code falls more than 30 % below its 7-day average. Version 2 of Port calls (synthetic): 1 row of NLRTM met it.');
assert.ok(!engine.alerts().some(alert => alert.ruleId === low.id), 'nothing is below 20 yet');

// ---- Version 3: Rotterdam at 15: the line is crossed, and the fall alert gains the new row without a new announcement.
await revise(dataset.id, rows([`NLRTM,${day(10)},40`, `SGSIN,${day(10)},89`, `NLRTM,${day(11)},15`, `SGSIN,${day(11)},90`]));
await waitFor(() => store.get(dataset.id).acceptedRevision === 3, 'version 3 accepted');
await waitFor(() => engine.alerts().some(alert => alert.ruleId === low.id), 'the line rule raised an alert');
await watcher.settled();
const below = engine.alerts().filter(alert => alert.ruleId === low.id);
assert.equal(below.length, 1); assert.equal(below[0].tier, 'digest'); assert.equal(below[0].title, 'NLRTM: Calls 15, below 20');
assert.deepEqual(below[0].dataset!.rows.map(row => row.value), [15], 'only the row version 3 added is reported');
fallen = engine.alerts().filter(alert => alert.ruleId === fall.id);
assert.equal(fallen.length, 1, 'a later version joins the same alert');
assert.deepEqual(fallen[0].dataset!.rows.map(row => row.value), [15, 40]);
assert.equal(fallen[0].dataset!.revision, 3);
assert.equal(events.filter(event => event.startsWith('created:NLRTM: Calls') && event.includes('average')).length, 1, 'announced once');
assert.ok(events.some(event => event.startsWith('updated:')), 'the join is an update');

// The same version checked again (a restart replaying its event) changes nothing.
const before = JSON.stringify(engine.alerts());
assert.equal(engine.raiseDataset(engine.datasetRule(fall.id)!, { group: 'NLRTM', title: fallen[0].title, why: 'again', ref: fallen[0].dataset! }), null);
assert.equal(JSON.stringify(engine.alerts()), before);

// ---- Preview of the line rule over the latest version: one row in the last 90 days of data.
const line = await watcher.preview({ ...base, name: 'x', condition: { kind: 'threshold', column: calls, op: 'below', value: 20 }, importance: 'digest' });
assert.equal(line.fired, 1); assert.equal(line.groups, 1); assert.equal(line.examples[0].value, 15);
assert.match(line.note!, /up to 2026-12-01, the latest date in the data/);

// ---- Messages carry the rows; the Memory record links nothing else and names the dataset and version.
const message = alertMessage(fallen[0]);
assert.match(message, /Dataset: Port calls \(synthetic\), version 3 · column “Calls”/);
assert.match(message, /- NLRTM on 2026-12-01: 15, \d+(\.\d+)? % below the 7-day average/);
assert.match(message, /Data rule: Port calls fall/); assert.doesNotMatch(message, /score/);
const json = JSON.parse(String(webhookRequest('json', 'https://hooks.example.test/x', fallen[0]).init.body));
assert.equal(json.alert.dataset.revision, 3); assert.equal(json.alert.dataset.rows[0].value, 15);
const content = alertRecordContent(fallen[0], []);
assert.match(content.description, /from the data rule “Port calls fall”/); assert.equal((content.data as any).dataset.datasetId, dataset.id);

// ---- Version 4 renames Calls: a column the rules read is gone, so the version waits, and the health rule says so.
await revise(dataset.id, rows().replace('Port code,Date,Calls', 'Port code,Date,Port calls'));
await waitFor(() => engine.alerts().some(alert => alert.ruleId === health.id), 'the health rule raised an alert');
const held = engine.alerts().find(alert => alert.ruleId === health.id)!;
assert.equal(held.dataset!.event, 'held'); assert.equal(held.title, 'Port calls (synthetic): a new version waits for review');
assert.equal(store.get(dataset.id).acceptedRevision, 3, 'the bound column kept version 3 current');

// ---- Grants: a dataset kept on this computer sends its alerts to no webhook; a private one hands them to no agent.
engine.addChannel({ kind: 'webhook', label: 'Ops room', format: 'json', url: 'https://hooks.example.test/ops' } as never);
const hook = engine.settings().channels.find(channel => channel.label === 'Ops room')!;
const local = await create('Local port calls (synthetic)', rows(), 'local_only');
assert.throws(() => watcher.check({ ...base, datasetId: local.id, name: 'Local', condition: { kind: 'health', events: ['held'] }, importance: 'digest', sendTo: [{ channelId: hook.id, minTier: 'digest' }] }), /kept on this computer/);
const kept = await create('Private port calls (synthetic)', rows(), 'private');
assert.throws(() => watcher.check({ ...base, datasetId: kept.id, name: 'Private', condition: { kind: 'health', events: ['held'] }, importance: 'digest', sendTo: [{ channelId: 'codex', minTier: 'digest' }] }), /kept from models/);
assert.doesNotThrow(() => watcher.check({ ...base, datasetId: kept.id, name: 'Private', condition: { kind: 'health', events: ['held'] }, importance: 'digest', sendTo: [{ channelId: hook.id, minTier: 'digest' }] }));
// Every delivery applies the same grants, so an alert on the local dataset is never sent, even by hand: nothing is fetched.
const localRule = save({ ...base, datasetId: local.id, name: 'Local held', condition: { kind: 'health', events: ['held'] }, importance: 'interrupt' });
const localAlert = engine.raiseDataset(localRule, { group: 'health:held', title: 'Local port calls (synthetic): a new version waits for review', why: 'A new version waits for review.',
  ref: { datasetId: local.id, name: 'Local port calls (synthetic)', revision: 1, group: '', event: 'held', sensitivity: 'local_only', rows: [] } })!.alert;
let fetched = 0;
const { createAlertDelivery } = await import('../src/features/alerts/server/alertDelivery');
const delivery = createAlertDelivery({ engine, fetch: (async () => { fetched++; throw Error('no network in tests'); }) as never });
const refusedSend = await delivery.deliver(localAlert.id, hook.id, 'operator');
assert.equal(fetched, 0, 'nothing left the computer');
assert.deepEqual(refusedSend!.deliveries.map(item => [item.outcome, item.detail]), [['failed', 'This dataset is kept on this computer: its alerts stay in the app.']]);
assert.equal((await delivery.deliver(localAlert.id, 'codex'))!.deliveries.at(-1)!.outcome, 'failed', 'no agent either');
delivery.stop();
watcher.unbind(localRule); engine.deleteDatasetRule(localRule.id);

// ---- Stopping the use in Analytics stops the rule and says why; deleting the rule removes its use.
store.unbind(dataset.id, store.bindings(dataset.id).find(binding => binding.consumer.id === low.id)!.id);
assert.match(engine.snapshot().datasetRules.find(rule => rule.id === low.id)!.problem!, /use was stopped in Analytics/);
watcher.unbind(fall); engine.deleteDatasetRule(fall.id);
assert.ok(!store.bindings(dataset.id).some(binding => binding.consumer.id === fall.id));
assert.ok(!engine.alerts().some(alert => alert.ruleId === fall.id), 'a deleted rule takes its alerts with it');

// ---- Restart: the rules, the alerts and the last handled event come back from their own file.
engine.flushNow();
const saved = JSON.parse(fs.readFileSync(datasetFile, 'utf8'));
assert.equal(saved.schema, 'gods-eye.dataset-alert-rules.v1'); assert.ok(saved.checkpoint > 0);
const again = createAlertEngine({ file, datasetFile, now: () => clock, writeDelayMs: 0, story: () => null });
assert.deepEqual(again.datasetRules().map(rule => rule.name).sort(), ['Port data health', 'Very few calls']);
assert.equal(again.datasetCheckpoint(), saved.checkpoint);
assert.ok(again.alerts().some(alert => alert.ruleId === low.id && alert.kind === 'dataset'));
// An unreadable data-rule file is never written over; the news rules keep working.
fs.writeFileSync(datasetFile, '{ broken');
const broken = createAlertEngine({ file, datasetFile, now: () => clock, writeDelayMs: 0, story: () => null });
assert.match(String(broken.datasetRulesPaused()), /could not be read/);
assert.throws(() => broken.putDatasetRule(null, { ...base, name: 'x', condition: { kind: 'health', events: ['held'] }, importance: 'digest' }), /could not be read/);
broken.putRule(null, { name: 'Port strikes', keywords: ['port strike'], topics: [], publishers: [], match: 'any', agent: 'codex', instructions: '', enabled: true, notifyAt: 'interrupt', sendTo: [] });
broken.flushNow();
assert.equal(fs.readFileSync(datasetFile, 'utf8'), '{ broken');

// ---- Withdrawn: the rule says why and reads nothing.
store.withdraw(dataset.id);
assert.match(engine.snapshot().datasetRules.find(rule => rule.id === health.id)!.problem!, /withdrawn/);

// The evaluator alone: a blank figure is missing, never zero; fewer than two earlier rows are not compared.
const shape = datasetRuleShape(store.get(local.id), { kind: 'change', column: local.columns.find(c => c.name === 'Calls')!.id, direction: 'falls', percent: 10, days: 3 }) as any;
const reader = (rowsIn: Array<{ key: string; values: Record<string, unknown>; since: number }>) => () => ({ rows: rowsIn as any, last: null });
const t = shape.time.id, c = shape.column.id, g = shape.groups[0].id;
const sparse = await evaluateDatasetRule(reader([
  { key: 'A\u001f2026-12-01', values: { [g]: 'A', [t]: '2026-12-01', [c]: 10 }, since: 1 },
  { key: 'A\u001f2026-12-02', values: { [g]: 'A', [t]: '2026-12-02', [c]: null }, since: 1 },
  { key: 'A\u001f2026-12-03', values: { [g]: 'A', [t]: '2026-12-03', [c]: 1 }, since: 2 },
]), shape, { kind: 'change', column: c, direction: 'falls', percent: 10, days: 3 }, row => row.since === 2);
assert.equal(sparse.hits.length, 0); assert.equal(sparse.notCompared, 1, 'one earlier figure (the blank is not one) is too few');

// ---- A check that fails runs again beside the next events; after the last try the rule's own alert says it (24 Dec 2026).
{
  const more = await create('Port calls two (synthetic)', rows()), column = more.columns.find(item => item.name === 'Calls')!.id;
  const rule = save({ ...base, datasetId: more.id, name: 'Few calls two', condition: { kind: 'threshold', column, op: 'below', value: 20 }, importance: 'digest' });
  const raised = () => engine.alerts().filter(alert => alert.ruleId === rule.id).map(alert => alert.title);
  unread = 2; await revise(more.id, rows([`NLRTM,${day(10)},12`]));
  await waitFor(() => raised().length === 1, 'the third try finds the row'); assert.deepEqual(raised(), ['NLRTM: Calls 12, below 20']); assert.equal(unread, 0);
  unread = 4; await revise(more.id, rows([`NLRTM,${day(10)},12`, `SGSIN,${day(10)},11`]));
  await waitFor(() => raised().length === 2, 'after four failures the rule says so'); assert.ok(raised().includes('Port calls two (synthetic): a check did not run'));
  assert.match(engine.alerts().find(alert => alert.ruleId === rule.id && /did not run/.test(alert.title))!.signals[0].text, /could not read version 3/); assert.equal(unread, 0);
}

// ---- Revised rules (F-407 B3b) on SYNTHETIC estimates: the figure is the key without its edition and order columns.
const est = (id: string, name: string, type: string) => ({ id, name, type, role: 'dimension', confirmed: true }) as never;
const estimates = { status: 'active', key: ['m', 'p', 'a'], columns: [est('m', 'Metric', 'text'), est('p', 'Period', 'text'), est('a', 'As of', 'date'), est('v', 'Estimate', 'number'), est('n', 'Note', 'text')] } as never;
const moves = { kind: 'revised' as const, column: 'v', edition: 'a', order: 'a', percent: 5 };
const revisedShape = datasetRuleShape(estimates, moves) as any;
assert.deepEqual(revisedShape.groups.map((column: { id: string }) => column.id), ['m', 'p'], 'the as-of date is the edition and the order, not part of the figure');
assert.match((datasetRuleShape(estimates, { ...moves, edition: 'n' }) as { problem: string }).problem, /“Note” is not in the dataset’s key/);
assert.match((datasetRuleShape(estimates, { ...moves, order: 'm' }) as { problem: string }).problem, /“Metric” is not a date column/);
assert.match((datasetRuleShape({ ...(estimates as object), key: ['a'] } as never, moves) as { problem: string }).problem, /no column besides “As of”/);
assert.equal(datasetConditionSentence(moves, { name: 'Estimate' }, 'a Metric and Period', { edition: 'As of', order: 'As of' }), 'When “Estimate” for a Metric and Period changes by more than 5 % from one “As of” to the next');
const estimate = (metric: string, asOf: string, value: number | null, since = 1) => ({ key: `${metric}\u001f2026 Q4\u001f${asOf}`, values: { m: metric, p: '2026 Q4', a: asOf, v: value }, since });
const series = [
  estimate('EPS', '2026-11-01', 1.40), estimate('EPS', '2026-11-08', 1.42), estimate('EPS', '2026-11-15', 1.52),
  estimate('EPS', '2026-11-22', null), estimate('EPS', '2026-11-29', 1.53),
  estimate('Margin', '2026-11-01', 0), estimate('Margin', '2026-11-08', 0.1),
];
const everything = await evaluateDatasetRule(reader(series), revisedShape, moves, () => true);
// 1.42 is 1.4 % from 1.40; 1.52 is 7.0 % from 1.42; the blank is skipped, so 1.53 is 0.7 % from 1.52; from zero is any change.
assert.deepEqual(everything.hits.map(hit => [hit.group, hit.count, hit.rows.map(row => [row.group, row.value, row.previous?.value, row.change])]), [
  ['2026-11-15', 1, [['EPS · 2026 Q4', 1.52, 1.42, 7.04]]],
  ['2026-11-08', 1, [['Margin · 2026 Q4', 0.1, 0, undefined]]],
]);
assert.equal(datasetRowSentence(everything.hits[1].rows[0], { column: { id: 'v', name: 'Estimate' } }), 'Margin · 2026 Q4: 0.1, was 0 · 2026-11-08, after 2026-11-01', 'an edition that is its date is not dated twice');
// Any change (0 %) also finds the small moves; the same value again is never a change.
const anyMove = await evaluateDatasetRule(reader([...series, estimate('EPS', '2026-12-06', 1.53)]), revisedShape, { ...moves, percent: 0 }, () => true);
assert.deepEqual(anyMove.hits.flatMap(hit => hit.rows.map(row => row.time)).sort(), ['2026-11-08', '2026-11-08', '2026-11-15', '2026-11-29']);
// A version reports only its new rows, compared with reports of any age.
const latestOnly = await evaluateDatasetRule(reader([...series, estimate('EPS', '2026-12-06', 1.70, 2)]), revisedShape, moves, row => row.since === 2);
assert.deepEqual(latestOnly.hits.map(hit => [hit.group, hit.rows[0].previous]), [['2026-12-06', { value: 1.53, edition: '2026-11-29', time: '2026-11-29' }]]);
// Two filings on one day are ordered by their edition's text; a row without an order date is counted, not compared.
const filings = { status: 'active', key: ['c', 'x'], columns: [est('c', 'Concept', 'text'), est('x', 'Accession', 'text'), est('f', 'Filed', 'date'), est('v', 'Value', 'number')] } as never;
const restates = { kind: 'revised' as const, column: 'v', edition: 'x', order: 'f', percent: 0 };
const filed = (accession: string, day: string | null, value: number) => ({ key: `Revenues\u001f${accession}`, values: { c: 'Revenues', x: accession, f: day, v: value }, since: 1 });
const sameDay = await evaluateDatasetRule(reader([filed('A-2', '2026-11-20', 272), filed('A-1', '2026-11-20', 270), filed('A-0', null, 260)]), datasetRuleShape(filings, restates) as any, restates, () => true);
assert.deepEqual(sameDay.hits.map(hit => [hit.group, hit.rows[0].previous?.edition]), [['A-2', 'A-1']]);
assert.equal(sameDay.notCompared, 1);

stop();
console.log('Data rules: change and line rules raise one alert per port, revised rules compare each figure with its report before, later versions join it, held versions raise health alerts, uses are listed, grants are kept, restart and broken files are safe.');
