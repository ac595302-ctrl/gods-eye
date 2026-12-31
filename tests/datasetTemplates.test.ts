import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Dataset templates (F-407 Phase B). SYNTHETIC port files in a temporary workspace: a file laid out like the public
// PortWatch daily ports table (its own port IDs, n_total…) and a file with UN/LOCODEs and coordinates. The file is matched
// to the template, the dataset is made from the reviewed match, and the first report's live blocks are read back through
// the same view reader Report Studio uses, so a block that names a wrong column fails here.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-dataset-templates-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
process.env.GODS_EYE_DATA_DIR = dir;
process.env.GODS_EYE_WORKSPACE_DB = path.join(dir, 'workspace.sqlite');
process.env.GODS_EYE_VAULT_KEY = 'isolated-dataset-template-test-key';

const T = await import('../src/platform/datasets/shared/datasetTemplates');
const { datasetCreateSchema } = await import('../src/platform/datasets/shared/datasetContract');
const { parseDatasetBlock, datasetBlocksIn, datasetBlockSpec } = await import('../src/platform/datasets/shared/datasetBlock');
const { graphMappingProblem } = await import('../src/platform/datasets/shared/datasetGraph');
const { liveDatasets } = await import('../src/platform/datasets/server/datasetStore');
const { LiveDatasetIngest } = await import('../src/platform/datasets/server/datasetIngest');
const { readDatasetView } = await import('../src/platform/datasets/server/datasetViewRead');
const { getWorkspaceDb } = await import('../src/platform/workspace/server/workspaceStore');
const { datasetAlertRuleInputSchema } = await import('../src/features/alerts/server/datasetAlertRules');

// ---------- the registry is consistent: every slot a template names exists in its table ----------
const keys = new Set<string>();
for (const template of T.DATASET_TEMPLATES) {
  assert.ok(!keys.has(T.templateKey(template)), `${template.id} is listed once`);
  keys.add(T.templateKey(template));
  assert.match(T.templateKey(template), /^[a-z0-9-]{1,40}\.v\d{1,3}$/, 'the key fits the create schema');
  const tableOf = (slot: string) => { const table = T.templateTable(template, slot); assert.ok(table, `${template.id}: table ${slot} exists`); return table!; };
  const has = (table: ReturnType<typeof tableOf>, slot: string, where: string) => assert.ok(table.columns.some(column => column.slot === slot), `${template.id}.${table.slot}: ${where} names “${slot}”, which is a column`);
  for (const declared of template.tables) {
    const table = tableOf(declared.slot);
    assert.ok(table.columns.length, `${template.id}.${table.slot} has columns`);
    const slots = table.columns.map(column => column.slot);
    assert.equal(new Set(slots).size, slots.length, `${template.id}.${table.slot}: slots are unique`);
    const names = table.columns.map(column => column.name.toLowerCase());
    assert.equal(new Set(names).size, names.length, `${template.id}.${table.slot}: column names are unique`);
    for (const column of table.columns) {
      if (column.role === 'place') assert.ok(column.place, `${column.slot} says what kind of place`);
      if (column.role === 'entity') assert.ok(column.entity, `${column.slot} says what kind of thing`);
      const example = column.example;
      if (column.type === 'number') assert.equal(typeof example, 'number', `${column.slot}: the example is a number`);
      if (column.type === 'date') assert.match(String(example), /^\d{4}-\d{2}-\d{2}$/, `${column.slot}: the example is a date`);
      if (column.type === 'datetime') assert.ok(Number.isFinite(Date.parse(String(example))), `${column.slot}: the example is a time`);
    }
    for (const key of table.keys) for (const slot of key) {
      has(table, slot, 'a key');
      const column = table.columns.find(item => item.slot === slot)!;
      assert.ok(column.role !== 'measure' && column.role !== 'note', `${template.id}.${table.slot}: key column ${slot} can identify a row`);
    }
    for (const group of table.oneOf ?? []) for (const slot of group) has(table, slot, 'oneOf');
    for (const check of table.checks) {
      if (check.kind === 'required-columns') check.columns.forEach(slot => has(table, slot, 'a check'));
      else if (check.kind === 'compare') { has(table, check.left, 'a check'); has(table, check.right, 'a check'); }
      else if (check.kind !== 'row-drop') has(table, check.column, 'a check');
    }
    for (const node of table.graph?.nodes ?? []) { has(table, node.column, 'the graph'); if (node.label) has(table, node.label, 'the graph'); }
    for (const slot of table.graph?.numbers ?? []) has(table, slot, 'the graph');
  }
  for (const section of template.report.sections) {
    for (const need of section.needs ?? []) {
      const [table, slot] = need.includes('.') ? need.split('.') : [template.tables[0].slot, need];
      has(tableOf(table), slot, `section “${section.heading}”`);
    }
    for (const block of section.blocks ?? []) {
      const table = tableOf(block.table);
      const named = [...(block.columns ?? []), ...(block.where ? [block.where.column] : []), ...(block.range ? [block.range.column] : []), ...(block.sort ? [block.sort.column] : []),
        ...(block.chart ? [block.chart.x, block.chart.y, ...(block.chart.series ? [block.chart.series] : [])] : []),
        ...(block.compare ? [block.compare.value, block.compare.time, ...(block.compare.by ?? [])] : [])];
      named.forEach(slot => has(table, slot, `block “${block.title}”`));
    }
  }
  for (const alert of template.alerts) {
    const table = tableOf(alert.table);
    if (alert.condition.kind !== 'health') has(table, alert.condition.column, `alert “${alert.name}”`);
    // A restatement rule: its edition tells reports apart in every key the table may get, and its order is a date.
    if (alert.condition.kind === 'revised') {
      const { edition, order, column } = alert.condition;
      has(table, edition, `alert “${alert.name}”`); has(table, order, `alert “${alert.name}”`);
      assert.ok(table.keys.every(key => key.includes(edition) && key.some(slot => slot !== edition && slot !== order)), `${template.id}: “${alert.name}” edition ${edition} is in every key, beside the figure's own columns`);
      assert.ok(['date', 'datetime'].includes(table.columns.find(item => item.slot === order)!.type), `${template.id}: “${alert.name}” orders by a date`);
      assert.equal(table.columns.find(item => item.slot === column)!.type, 'number', `${template.id}: “${alert.name}” reads a number`);
    }
  }
  for (const slot of [...template.graph, ...template.map]) tableOf(slot);
}
assert.equal(T.datasetTemplate('port-activity.v1')?.id, 'port-activity');
assert.equal(T.datasetTemplate('nothing'), undefined);
const ports = T.datasetTemplate('port-activity')!;
const portCalls = T.templateTable(ports, 'port_calls')!;

// The disruption brief's port table is the port template's table, under the brief's own title.
const brief = T.datasetTemplate('disruption-brief')!;
const briefPorts = T.templateTable(brief, 'port_calls')!;
assert.equal(briefPorts.title, 'Daily port calls');
assert.deepEqual(briefPorts.columns.map(column => column.slot), portCalls.columns.map(column => column.slot));
assert.deepEqual(briefPorts.keys, portCalls.keys);

// ---------- matching ----------
const fileColumn = (id: string, header: string, type: 'number' | 'text' | 'date' | 'datetime' | 'boolean') => ({ id, name: header, sourceHeader: header, type });
const portwatch = [fileColumn('c1', 'date', 'date'), fileColumn('c2', 'portid', 'text'), fileColumn('c3', 'portname', 'text'), fileColumn('c4', 'country', 'text'),
  fileColumn('c5', 'n_container', 'number'), fileColumn('c6', 'n_tanker', 'number'), fileColumn('c7', 'n_dry_bulk', 'number'), fileColumn('c8', 'n_total', 'number'),
  fileColumn('c9', 'import', 'number'), fileColumn('c10', 'export', 'number'), fileColumn('c11', 'ObjectId', 'number')];
const pw = T.matchTemplateTable(portCalls, portwatch);
assert.deepEqual(pw.mapping, { port_code: null, port_id: 'c2', port_name: 'c3', date: 'c1', calls: 'c8', calls_container: 'c5', calls_tanker: 'c6', calls_dry_bulk: 'c7', import_t: 'c9', export_t: 'c10', lat: null, lng: null });
assert.deepEqual(pw.key, ['c2', 'c1'], 'a file without UN/LOCODEs is keyed by the source’s port ID and the date');
assert.deepEqual(pw.missing, []);
assert.deepEqual(pw.missingOneOf, []);
assert.deepEqual(pw.unused, ['c4', 'c11']);
assert.ok(T.tableMatchReady(pw));

// Header words are compared without case, spaces, punctuation or a unit in brackets.
const locode = [fileColumn('a', 'Port code', 'text'), fileColumn('b', 'Date (UTC)', 'date'), fileColumn('c', 'Port calls', 'number'), fileColumn('d', 'Latitude', 'number'), fileColumn('e', 'Longitude', 'number'), fileColumn('f', 'Port name', 'text')];
const lc = T.matchTemplateTable(portCalls, locode);
assert.equal(lc.mapping.port_code, 'a');
assert.equal(lc.mapping.date, 'b');
assert.equal(lc.mapping.calls, 'c');
assert.deepEqual([lc.mapping.lat, lc.mapping.lng], ['d', 'e']);
assert.deepEqual(lc.key, ['a', 'b'], 'UN/LOCODE is the preferred key');

// Nothing matched for a required column, no port identifier at all, and a wrong type the operator chose.
const bare = T.matchTemplateTable(portCalls, [fileColumn('x', 'Calls', 'number'), fileColumn('y', 'Notes', 'text')]);
assert.deepEqual(bare.missing, ['date']);
assert.deepEqual(bare.missingOneOf, [['port_code', 'port_id', 'port_name']]);
assert.equal(bare.key, null);
assert.ok(!T.tableMatchReady(bare));
const wrong = T.matchTemplateTable(portCalls, portwatch, { date: 'c3' });
assert.equal(wrong.problems.date, '“portname” reads as text; Date needs dates.');
assert.ok(!T.tableMatchReady(wrong));
// The operator's “none” is kept; the column it would have taken stays free.
const none = T.matchTemplateTable(portCalls, portwatch, { import_t: null });
assert.equal(none.mapping.import_t, null);
assert.ok(none.unused.includes('c9'));
// A column the operator chose for one slot is not suggested for another.
const chosen = T.matchTemplateTable(portCalls, portwatch, { calls: 'c5' });
assert.equal(chosen.mapping.calls, 'c5');
assert.equal(chosen.mapping.calls_container, null);

// ---------- uses ----------
const pwUses = T.templateUses(ports, portCalls, pw.mapping);
assert.equal(pwUses.graph, null, 'a port known only by the source’s ID is not a Neural Map node');
assert.equal(pwUses.graphNeeds, 'Neural Map needs a Port code column, or a Port locations table that gives it.');
assert.equal(pwUses.map, false);
assert.equal(pwUses.mapNeeds, 'World Map needs a latitude and a longitude column, or a Port locations table that gives them.');
assert.equal(T.templateUses(ports, portCalls, pw.mapping, true).map, true, 'a table placed by its places list can open on World Map');
const lcUses = T.templateUses(ports, portCalls, lc.mapping);
assert.deepEqual(lcUses.graph, { nodes: [{ column: 'a', label: 'f' }], links: [], numbers: ['c'] });
assert.equal(lcUses.map, true);
assert.equal(lcUses.mapNeeds, null);
const codedOnly = T.templateUses(ports, portCalls, { ...lc.mapping, lat: null, lng: null });
assert.equal(codedOnly.mapNeeds, 'World Map needs a latitude and a longitude column, or a Port locations table that gives them.');

// ---------- places: port calls take their points from Port locations (B2) ----------
const portPlaces = T.templateTable(ports, 'port_places')!;
assert.ok(portPlaces, 'the port activity template has a Port locations table');
assert.equal(portPlaces.required, false);
assert.deepEqual(ports.map, ['port_calls', 'port_places']);
const listMapping = { port_id: 'L1', port_code: 'L2', port_name: 'L3', country: null, lat: 'L5', lng: 'L6' };
// Neural Map through the list (B2b): a placed port-ID table takes its node column from the list, named by the list's
// port name; its figures stay its own. Not placed, or a list without the code, gives no node.
const viaList = T.templateUses(ports, portCalls, pw.mapping, true, listMapping);
assert.deepEqual(viaList.graph!.nodes, [{ column: 'p.L2', label: 'p.L3' }]);
assert.ok(viaList.graph!.numbers.length > 0 && viaList.graph!.numbers.every(id => !id.startsWith('p.')), 'numbers come from the table itself');
assert.equal(viaList.graphNeeds, null);
assert.equal(T.templateUses(ports, portCalls, pw.mapping, false, listMapping).graph, null, 'an unplaced table does not read the list');
assert.equal(T.templateUses(ports, portCalls, pw.mapping, true, { ...listMapping, port_code: null }).graphNeeds, 'Neural Map needs a Port code column, or a Port locations table that gives it.');
assert.deepEqual(T.templateUses(ports, portCalls, pw.mapping, true, { ...listMapping, port_name: null }).graph!.nodes, [{ column: 'p.L2', label: pw.mapping.port_name }], 'its own name names the node when the list has none');
assert.deepEqual(T.templateUses(ports, portCalls, lc.mapping, true, listMapping).graph!.nodes, [{ column: 'a', label: 'f' }], 'its own code comes first');
// Matched by the source's own port ID when both sides have it.
assert.deepEqual(T.templatePlacesLink(ports, 'port_calls', { port_calls: pw.mapping, port_places: listMapping }), { from: 'port_places', column: 'port_id', key: 'port_id' });
// By UN/LOCODE when the calls table has only that code.
assert.deepEqual(T.templatePlacesLink(ports, 'port_calls', { port_calls: { ...lc.mapping, lat: null, lng: null }, port_places: { ...listMapping, port_id: null } }), { from: 'port_places', column: 'port_code', key: 'port_code' });
// Never by a name, and never when the codes do not meet.
assert.equal(T.templatePlacesLink(ports, 'port_calls', { port_calls: pw.mapping, port_places: { ...listMapping, port_id: null } }), null, 'a port ID cannot be looked up in a list that has only UN/LOCODEs');
// Its own latitude and longitude come first; a list without points places nothing; no list, no link.
assert.equal(T.templatePlacesLink(ports, 'port_calls', { port_calls: lc.mapping, port_places: listMapping }), null);
assert.equal(T.templatePlacesLink(ports, 'port_calls', { port_calls: pw.mapping, port_places: { ...listMapping, lat: null } }), null);
assert.equal(T.templatePlacesLink(ports, 'port_calls', { port_calls: pw.mapping }), null);
assert.equal(T.templatePlacesLink(ports, 'port_places', { port_calls: pw.mapping, port_places: listMapping }), null, 'the list itself has no places link'); 

// ---------- the dataset a reviewed match makes ----------
const store = liveDatasets();
const ingest = new LiveDatasetIngest(store);
const day = (n: number) => new Date(Date.UTC(2026, 9, 1) + n * 86_400_000).toISOString().slice(0, 10);
const rows = ['date,portid,portname,country,n_container,n_tanker,n_dry_bulk,n_total,import,export,ObjectId'];
let objectId = 0;
for (let n = 0; n < 35; n++) {
  // Synthetic: port A calls 40 a day and 20 on the last day (−50 % against its 28-day average); port B 50, then 55 (+10 %).
  const a = n === 34 ? 20 : 40, b = n === 34 ? 55 : 50;
  rows.push(`${day(n)},port9001,Example Harbour A,Testland,${a / 2},${a / 4},${a / 4},${a},1000,900,${++objectId}`);
  rows.push(`${day(n)},port9002,Example Harbour B,Testland,${b / 2},${b / 5},${(b * 3) / 10},${b},2000,1500,${++objectId}`);
}
const staged = await ingest.stage(Buffer.from(rows.join('\n') + '\n', 'utf8'), 'ports-daily.csv', 'text/csv');
const preview = await ingest.preview({ original: staged.sha256 });
const match = T.matchTemplateTable(portCalls, preview.columns);
assert.ok(T.tableMatchReady(match), JSON.stringify(match));
const input = T.templateCreateInput(ports, portCalls, { original: staged.sha256, read: preview.read, columns: preview.columns }, match,
  { name: 'Port calls (synthetic template)', sensitivity: 'normal', source: { kind: 'upload' } });
assert.doesNotThrow(() => datasetCreateSchema.parse(input), 'the input is what the create route accepts');
assert.equal(input.template, 'port-activity.v1');
assert.equal(input.transaction, 'snapshot');
assert.deepEqual(input.cadence, { expectedHours: 24, staleAfterHours: 72 });
const byHeader = Object.fromEntries(input.columns.map(column => [column.sourceHeader, column]));
assert.equal(byHeader.n_total.name, 'Port calls');
assert.equal(byHeader.n_total.confirmed, true);
assert.equal(byHeader.import.unit, 't');
assert.equal(byHeader.portid.name, 'Port ID');
assert.equal(byHeader.portid.role, 'dimension');
assert.equal(byHeader.date.role, 'time');
assert.equal(byHeader.country.name, 'country', 'a column the template does not know keeps the reader’s suggestion');
assert.equal(byHeader.country.confirmed, preview.columns.find(column => column.sourceHeader === 'country')!.confirmed);
assert.deepEqual(input.key, [byHeader.portid.id, byHeader.date.id]);
assert.ok(input.description!.startsWith('Port activity monitor: Daily port calls.'));
assert.ok(input.description!.includes('estimates'), 'the counting note travels with the dataset');
// Checks become the dataset's checks over column IDs; none names a column the file does not have.
const ids = new Set(input.columns.map(column => column.id));
assert.deepEqual(input.checks.map(check => check.kind), ['required-columns', 'range', 'not-future', 'not-blank', 'row-drop']);
assert.deepEqual(input.checks.map(check => check.id), ['k1', 'k2', 'k3', 'k4', 'k5']);
for (const check of input.checks) for (const id of 'columns' in check ? check.columns : 'column' in check ? [check.column] : []) assert.ok(ids.has(id));
assert.throws(() => T.templateCreateInput(ports, portCalls, { original: staged.sha256, read: preview.read, columns: preview.columns }, bare, { name: 'x', sensitivity: 'normal', source: { kind: 'upload' } }), /not complete/);

// A code the reader read as a number stays text, so leading zeros are not lost.
const numbered = T.templateCreateInput(ports, portCalls, { original: staged.sha256, read: preview.read, columns: [
  { id: 'n1', name: 'Port number', sourceHeader: 'Port number', type: 'number', role: 'measure', confirmed: false },
  { id: 'n2', name: 'Date', sourceHeader: 'Date', type: 'date', role: 'time', confirmed: false },
  { id: 'n3', name: 'Calls', sourceHeader: 'Calls', type: 'number', role: 'measure', confirmed: false },
] }, T.matchTemplateTable(portCalls, [fileColumn('n1', 'Port number', 'number'), fileColumn('n2', 'Date', 'date'), fileColumn('n3', 'Calls', 'number')]), { name: 'x', sensitivity: 'normal', source: { kind: 'upload' } });
assert.deepEqual(numbered.columns.map(column => [column.name, column.type, column.role]), [['Port ID', 'text', 'dimension'], ['Date', 'date', 'time'], ['Port calls', 'number', 'measure']]);

const created = await ingest.create(input).work;
assert.equal(created.revision?.status, 'accepted', JSON.stringify(created.revision?.checks));
const dataset = store.get(created.dataset.id);
assert.equal(dataset.template, 'port-activity.v1', 'the dataset says which template it came from');
assert.equal(store.list().find(item => item.id === dataset.id)?.template, 'port-activity.v1');
assert.throws(() => ingest.create({ ...input, template: 'made-up.v1' }), /not one God's Eye knows/);

// ---------- the first report ----------
const setup = { datasetId: dataset.id, name: dataset.name, mapping: match.mapping, columnNames: Object.fromEntries(Object.entries(match.mapping).flatMap(([slot, id]) => id ? [[slot, dataset.columns.find(column => column.id === id)!.name]] : [])) };
const report = T.templateReport(ports, { port_calls: setup }, '7 December 2026');
assert.equal(report.title, 'Port activity brief');
const headings = report.markdown.split('\n').filter(line => line.startsWith('## ')).map(line => line.slice(3));
assert.deepEqual(headings, ['What changed', 'Port calls over time', 'Against last year', 'Trade estimates', 'Sources and limits'], 'Chokepoints is left out: no transits table was set up');
assert.ok(report.markdown.includes('Cite as: “Sources: UN Global Platform; IMF PortWatch (portwatch.imf.org).”'));
assert.ok(report.markdown.includes('Live dataset “Port calls (synthetic template)” in Analytics'));
const prose = report.markdown.replace(/```godseye-dataset\n[^`]*```/g, '');
assert.doesNotMatch(prose, /\b(20|40|50|55|port9001|port9002)\b|Example Harbour/, 'the report text holds no figures or rows of its own');
const blocks = datasetBlocksIn(report.markdown);
assert.equal(blocks.length, 4);
const answers = [];
for (const { code, block } of blocks) {
  assert.ok(block, `block parses: ${code}`);
  assert.deepEqual(parseDatasetBlock(code), block);
  const answer = await readDatasetView(store, dataset.id, datasetBlockSpec(block!));
  assert.deepEqual(answer.problems, [], `${block!.title}: ${answer.problems.join(' ')}`);
  answers.push({ block: block!, answer });
}
// What changed: each port (by the source's ID and name, since the file has no UN/LOCODE) against its 28-day average.
const changed = answers[0];
assert.deepEqual(changed.block.compare?.by, ['Port ID', 'Port name']);
const change = Object.fromEntries(changed.answer.table!.rows.map(row => [row.values['Port ID'] ?? row.values[dataset.columns.find(column => column.name === 'Port ID')!.id], row.values['cmp-change']]));
assert.deepEqual(change, { port9001: -50, port9002: 10 });
assert.equal(answers[1].block.chart?.series, 'Port name', 'a chart line is labelled with the readable name');
assert.equal(answers[3].block.chart?.y, 'Import volume');

// With UN/LOCODEs the comparison is per port code, and a report without import columns leaves Trade estimates out.
const lcSetup = { datasetId: dataset.id, name: 'Ports by code', mapping: { ...lc.mapping }, columnNames: { port_code: 'Port code', date: 'Date', calls: 'Port calls', lat: 'Latitude', lng: 'Longitude', port_name: 'Port name' } };
const lcReport = T.templateReport(ports, { port_calls: lcSetup }, '7 December 2026');
assert.ok(!lcReport.markdown.includes('## Trade estimates'));
assert.deepEqual(datasetBlocksIn(lcReport.markdown)[0].block?.compare?.by, ['Port code']);

// ---------- alert rules ----------
const rules = T.templateAlertRules(ports, { port_calls: setup });
assert.deepEqual(rules.map(rule => rule.name), ['Port calls fall · Port calls (synthetic template)', 'Port data needs attention · Port calls (synthetic template)']);
for (const rule of rules) assert.doesNotThrow(() => datasetAlertRuleInputSchema.parse(rule), rule.name);
assert.deepEqual(rules[0].condition, { kind: 'change', column: match.mapping.calls, direction: 'falls', percent: 30, days: 28 });
assert.deepEqual(rules[0].sendTo, [], 'no channel is chosen for the operator');

// ---------- graph from a template ----------
const exposure = T.templateTable(brief, 'exposure')!;
const exposureMatch = T.matchTemplateTable(exposure, [fileColumn('e1', 'Company', 'text'), fileColumn('e2', 'Ticker', 'text'), fileColumn('e3', 'LOCODE', 'text'), fileColumn('e4', 'Share (%)', 'number'), fileColumn('e5', 'Evidence', 'text'), fileColumn('e6', 'As of', 'date')]);
assert.ok(T.tableMatchReady(exposureMatch));
const graph = T.templateGraph(exposure, exposureMatch.mapping)!;
assert.deepEqual(graph, { nodes: [{ column: 'e1' }, { column: 'e3' }, { column: 'e2' }], links: [{ from: 'e1', to: 'e3', label: 'ships through' }, { from: 'e1', to: 'e2', label: 'traded as' }], numbers: ['e4'] });
const exposureInput = T.templateCreateInput(brief, exposure, { original: staged.sha256, read: preview.read, columns: [
  { id: 'e1', name: 'Company', sourceHeader: 'Company', type: 'text', role: 'dimension', confirmed: false },
  { id: 'e2', name: 'Ticker', sourceHeader: 'Ticker', type: 'text', role: 'dimension', confirmed: false },
  { id: 'e3', name: 'LOCODE', sourceHeader: 'LOCODE', type: 'text', role: 'dimension', confirmed: false },
  { id: 'e4', name: 'Share (%)', sourceHeader: 'Share (%)', type: 'number', role: 'measure', confirmed: false },
  { id: 'e5', name: 'Evidence', sourceHeader: 'Evidence', type: 'text', role: 'dimension', confirmed: false },
  { id: 'e6', name: 'As of', sourceHeader: 'As of', type: 'date', role: 'dimension', confirmed: false },
] }, exposureMatch, { name: 'Exposure', sensitivity: 'private', source: { kind: 'upload' } });
assert.equal(graphMappingProblem(exposureInput.columns, graph), null, 'the suggested graph is one the dataset accepts');
assert.deepEqual(exposureInput.columns.find(column => column.id === 'e2')?.entity, { kind: 'instrument', scheme: 'ticker' }, 'the ticker is an instrument, kept apart from the company');

// ---------- the blank workbook ----------
// Each table's workbook, filled with its own example row, read back by the real reader, matches every column to itself.
const { templateWorkbookSheets, templateWorkbook, templateWorkbookName } = await import('../src/platform/datasets/shared/datasetTemplateWorkbook');
const { xlsxWorkbook } = await import('../src/platform/export/ooxml/xlsx');
for (const template of T.DATASET_TEMPLATES) for (const declared of template.tables) {
  if (declared.sameAs) continue;
  const table = T.templateTable(template, declared.slot)!;
  const sheets = templateWorkbookSheets(template, table);
  assert.deepEqual(sheets.map(sheet => sheet.name), ['Rows', 'About columns', 'Template']);
  assert.deepEqual(sheets[0].rows, [], `${template.id}.${table.slot}: the Rows sheet holds no made-up row`);
  assert.deepEqual(sheets[0].columns.map(column => column.name), table.columns.map(column => column.name));
  assert.equal(sheets[1].rows.length, table.columns.length);
  assert.ok(new Uint8Array(templateWorkbook(template, table)).length > 1000);
  const filled = xlsxWorkbook([{ ...sheets[0], rows: [table.columns.map(column => column.example)] }, sheets[1], sheets[2]], { title: 'filled' });
  const file = await ingest.stage(Buffer.from(filled), templateWorkbookName(template, table), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const read = await ingest.preview({ original: file.sha256 });
  assert.equal(read.read.format, 'xlsx');
  const back = T.matchTemplateTable(table, read.columns);
  for (const column of table.columns) assert.equal(read.columns.find(item => item.id === back.mapping[column.slot])?.sourceHeader, column.name, `${template.id}.${table.slot}: ${column.slot} matches its own header`);
  assert.ok(T.tableMatchReady(back), `${template.id}.${table.slot}: ${JSON.stringify(back.problems)} ${back.missing}`);
}
assert.equal(templateWorkbookName(ports, portCalls), 'Port activity monitor - Daily port calls (blank).xlsx');

getWorkspaceDb().close();
console.log('dataset templates: registry consistent, PortWatch-style and UN/LOCODE files matched, operator choices kept, uses and gaps, dataset made with its template, report blocks read back without problems (−50 % and +10 %), alert rules accepted, exposure graph valid, blank workbooks read back and match themselves');
