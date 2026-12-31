import assert from 'node:assert/strict';

// A Sheet table as a live dataset (F-407 C1d-2b, plan section 12). Expected rows are worked out by hand from the cells:
// serial 46000 is 9 December 2025 (1 January 2024 is 45292; 2024 has 366 days), a percentage is sent as shown (0.25 is
// 25), an error is sent blank and counted, the header, totals and blank rows are not rows.
type Scope = { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (data: unknown) => void };
const scope = globalThis as unknown as Scope;
scope.onmessage = null; scope.postMessage = () => undefined;
(globalThis as unknown as { self: Scope }).self = scope;
await import('../src/platform/sheets/client/sheetEngine.worker');
const { SheetEngine } = await import('../src/platform/sheets/client/sheetEngine');
const { SheetSession } = await import('../src/platform/sheets/client/sheetSession');
const { SheetController } = await import('../src/platform/sheets/client/sheetController');
const { emptySheetDocument, parseArea, tableId } = await import('../src/platform/sheets/shared/sheetDocument');
const { styleAt } = await import('../src/platform/sheets/shared/sheetOps');
const { findTableById } = await import('../src/platform/sheets/shared/sheetTables');
const data = await import('../src/platform/sheets/shared/sheetTableData');
const { outcomeNote, rowsSha256 } = await import('../src/platform/sheets/client/sheetLiveTables');
const { liveStatus, datasetUseText } = await import('../src/platform/sheets/ui/liveTableText');
type Deps = import('../src/platform/sheets/client/sheetLiveTables').SheetDatasetDeps;
type Link = import('../src/platform/datasets/shared/datasetContract').SheetDatasetLink;
type Column = import('../src/platform/datasets/shared/datasetContract').DatasetColumn;
type Create = import('../src/platform/datasets/shared/datasetContract').DatasetCreateInput;
type Edit = import('../src/platform/datasets/shared/datasetContract').ColumnEdit;

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const fakeWorker = () => {
  const worker = { onmessage: null as ((event: { data: unknown }) => void) | null, onerror: null, postMessage(message: unknown) { setTimeout(() => scope.onmessage!({ data: structuredClone(message) }), 0); }, terminate() {} };
  scope.postMessage = reply => setTimeout(() => worker.onmessage!({ data: structuredClone(reply) }), 0);
  return worker as unknown as Worker;
};
const settle = () => new Promise(resolve => setTimeout(resolve, 10));

// ---------- a fake dataset store: what the sheet sends, and the links it reads back ----------
const links: Link[] = [];
const calls = { links: 0, stage: [] as string[], create: [] as Create[], edits: [] as Array<{ id: string; edits: Edit[] }>, send: [] as Array<{ id: string; text: string; from: unknown }>, stops: [] as Array<{ id: string; use: unknown }> };
let failSend: string | null = null;
let failLinks = false;
let revision = 0;
const outcome = (id: string, sha256: string, rows: number, diff = { added: rows, removed: 0, changed: 0, unchanged: 0, rows, examples: [] as never[] }) => {
  revision++;
  const link = links.find(entry => entry.dataset.id === id);
  if (link) link.latest = { revision, status: 'accepted', sha256, rows, added: diff.added, removed: diff.removed, changed: diff.changed, passed: 0, warned: 0, failed: 0, heldReasons: [], receivedAt: new Date().toISOString() };
  if (link) { link.dataset.acceptedRevision = revision; link.dataset.latestRevision = revision; link.dataset.rows = rows; }
  return { dataset: { id } as never, revision: { revision, status: 'accepted', rows, diff, heldReasons: [] } as never };
};
const deps: Deps = {
  async links() { calls.links++; if (failLinks) throw Error('offline'); return structuredClone(links); },
  async stage(rows) { const text = await rows.text(); calls.stage.push(text); return { sha256: await rowsSha256(text) }; },
  async create(input) {
    calls.create.push(input);
    const id = `ds-${calls.create.length}`;
    const source = input.source as { table: string };
    links.push({ table: source.table, dataset: { id, name: input.name, status: 'active', latestRevision: 0, acceptedRevision: 0, key: input.key, columns: structuredClone(input.columns), held: 0, rows: 0, keyNames: [], grants: { sensitivity: input.sensitivity, agentsMayRead: false }, mapReady: false } as never, uses: [] });
    return outcome(id, input.original, 3);
  },
  async editColumns(id, edits) {
    calls.edits.push({ id, edits });
    const link = links.find(entry => entry.dataset.id === id)!;
    for (const edit of edits) {
      const column = link.dataset.columns.find(entry => entry.id === edit.id)!;
      Object.assign(column, { role: edit.role, type: edit.type, confirmed: edit.confirmed });
      for (const field of ['unit', 'direction', 'place', 'entity'] as const) { const value = edit[field]; if (value === null) delete column[field]; else if (value !== undefined) (column as Record<string, unknown>)[field] = value; }
    }
    return {};
  },
  async send(id, rows, from) {
    if (failSend) throw new Error(failSend);
    const text = await rows.text();
    calls.send.push({ id, text, from });
    return outcome(id, await rowsSha256(text), JSON.parse(text).length - 1, { added: 0, removed: 0, changed: 1, unchanged: 2, rows: 3, examples: [] });
  },
  async stopUse(id, use) {
    calls.stops.push({ id, use });
    const link = links.find(entry => entry.dataset.id === id)!;
    link.uses = link.uses.filter(entry => entry.id !== use.id);
    return {};
  },
};

// ---------- the sheet ----------
const doc = emptySheetDocument('live-sheet', 'Port calls');
const date = styleAt(doc, { numFmt: 'yyyy-mm-dd' });
const percent = styleAt(doc, { numFmt: '0.0%' });
const instant = styleAt(doc, { numFmt: 'yyyy-mm-dd hh:mm' });
doc.sheets[0].cells = {
  A1: { v: 'Port' }, B1: { v: 'Date' }, C1: { v: 'Calls' }, D1: { v: 'Share' }, E1: { v: 'Arrived' },
  A2: { v: 'NLRTM' }, B2: { v: 46000, s: date }, C2: { v: 12 }, D2: { v: 0.25, s: percent }, E2: { v: 46000.5, s: instant },
  A3: { v: 'SGSIN' }, B3: { v: 46001, s: date }, C3: { f: 'C2*2' }, D3: { v: 0.5, s: percent }, E3: { v: 46001, s: instant },
  A5: { v: 'USLAX' }, B5: { v: 46003, s: date }, C5: { f: '1/0' }, D5: { v: 0.125, s: percent }, E5: { v: 46003.25, s: instant },
  G1: { v: 'Item' }, H1: { v: 'Qty' }, G2: { v: 'a' }, H2: { v: 1 },
};
const session = new SheetSession(doc, { engine: new SheetEngine(fakeWorker), drafts: null, datasets: deps });
const c = new SheetController(session);
const sheet = () => doc.sheets[0];
const go = (address: string) => { const at = parseArea(address)!; c.select({ row: at.top, column: at.left }); };
const type = (address: string, raw: string) => { go(address); c.beginEdit({ text: raw }); return c.commitEdit('down'); };
const valueAt = (row: number, column: number) => session.value(sheet().id, row, column);
await settle();

go('A1');
same(c.makeTable(parseArea('A1:E5')!, true, 'Calls'), true, 'the table is made');
go('B2');
c.setTotalsRow(true);
await session.engine.whenIdle();
const calls0 = sheet().tables![0];
same(calls0.ref, 'A1:E6', 'its totals row is below the data');

// ---------- the rows a version sends ----------
const read = data.tableRows(doc, sheet(), calls0, valueAt);
if ('problem' in read) failures.push(`the rows are read: ${read.problem}`);
else {
  same(read.headers, ['Port', 'Date', 'Calls', 'Share', 'Arrived'], 'the column names');
  same(read.rows, [
    ['NLRTM', '2025-12-09', 12, 25, '2025-12-09T12:00:00Z'],
    ['SGSIN', '2025-12-10', 24, 50, '2025-12-10T00:00:00Z'],
    ['USLAX', '2025-12-12', null, 12.5, '2025-12-12T06:00:00Z'],
  ], 'formulas send results, dates and instants as ISO, percentages as shown, an error blank; no header, blank or totals row');
  same([read.errors, read.blankRows], [1, 1], 'the error and the blank row are counted');
  same(read.percent, [false, false, false, true, false], 'the Share column is shown as percentages');
  same(data.tableRowsJson(read), JSON.stringify([read.headers, ...read.rows]), 'the file is the names, then the rows');
  // In steps: the same rows; given up when the sheet changes while they are read.
  same(await data.tableRowsInSteps(doc, sheet(), calls0, valueAt, { stale: () => false }), read, 'read in steps, the same rows');
  let pauses = 0;
  const wideRows = Array.from({ length: 30_000 }, () => 1);
  same(await data.tableRowsInSteps(doc, sheet(), { ...calls0, ref: 'A1:A30001', columns: ['Port'] }, row => (row === 0 ? 'Port' : wideRows[row - 1]), { stale: () => pauses > 0, pause: async () => { pauses++; } }), null, 'a large table read while the sheet changes is given up');

  // The dataset's columns: Share's unit is %, meanings kept in the table are confirmed, suggestions are not.
  c.setColumnMeanings('Calls', { Port: { role: 'dimension' } });
  const meanings = c.tableMeanings('Calls');
  const columns = data.tableDatasetColumns(read, meanings);
  same(columns.map(column => column.name), read.headers, 'one dataset column per table column');
  same([columns[0].role, columns[0].confirmed], ['dimension', true], 'a kept meaning is the column’s, confirmed');
  same(columns.slice(1).map(column => column.confirmed), [false, false, false, false], 'a suggestion stays a suggestion');
  same(columns[3].role === 'measure' ? columns[3].unit : '%', '%', 'a percentage column’s unit is %');
  same(data.tableDatasetReadiness(read, columns), { ready: true }, 'the table can be a live dataset');
  same(data.tableDatasetReadiness(read, columns.map(column => ({ ...column, role: 'measure' as const }))).ready, false, 'not when no column identifies a row');
  same((data.tableDatasetReadiness(read, columns.map(column => ({ ...column, role: 'note' as const }))) as { fix?: string }).fix, 'meanings', 'and the fix is a column’s meaning');
  same(data.tableDatasetReadiness({ ...read, rows: [] }, columns).ready, false, 'nor without rows');
  const port = columns[0].id;
  same(data.measureKey(read, columns, [port]), { columns: [port], unique: 3, blank: 0, repeated: 0, rows: 3 }, 'Port identifies every row');
  same(data.canIdentify(columns[0]) && !data.canIdentify({ role: 'measure' }) && !data.canIdentify({ role: 'latitude' }), true, 'numbers and coordinates do not identify a row');

  // Meaning edits: only kept meanings, only when the dataset differs.
  const datasetColumns: Column[] = columns.map(column => ({ ...column, role: column.name === 'Port' ? 'entity' : column.role, confirmed: false }));
  const edits = data.meaningEdits(datasetColumns, meanings, read.percent);
  same(edits.map(edit => [edit.id, edit.role, edit.confirmed]), [[port, 'dimension', true]], 'the kept Port meaning replaces the dataset’s');
  same(data.meaningEdits(columns.map(column => ({ ...column })), meanings, read.percent), [], 'nothing when the dataset already has it');
}
const wide = { name: 'Wide', ref: 'A1:GS2', header: true, columns: Array.from({ length: 201 }, (_, index) => `C${index}`) };
same('problem' in data.tableRows(doc, sheet(), wide, valueAt), true, 'a table wider than a dataset is refused with a reason');

// ---------- table identity: a rename keeps it, a new table of the old name gets another ----------
same(tableId(sheet().tables![0]), 'n:calls', 'a table’s identity comes from its first name');
same(c.renameTable('Calls', 'Visits'), null, 'the table is renamed');
same([sheet().tables![0].name, tableId(sheet().tables![0])], ['Visits', 'n:calls'], 'and keeps its identity');
go('G1');
same(c.makeTable(parseArea('G1:H2')!, true, 'Calls'), true, 'a new table takes the old name');
same(tableId(sheet().tables![1]), 'n:calls~2', 'with an identity of its own');
same(findTableById(doc, 'n:calls')?.table.name, 'Visits', 'the identity finds the renamed table');
const copy = c.duplicateSheet(sheet().id);
const copied = doc.sheets.find(entry => entry.id === copy)?.tables ?? [];
same(copied.length, 2, 'a copy of the sheet copies its tables');
same(new Set([...sheet().tables!, ...copied].map(tableId)).size, 4, 'each copy has an identity of its own');
// The copy is shown after it is made; the rest works on the first sheet.
c.showSheet(sheet().id);

// ---------- the live tables: make, then each send ----------
const visits = () => sheet().tables!.find(entry => entry.name === 'Visits')!;
await session.live.load();
same([session.live.state.phase, session.live.linkFor(visits())], ['ready', undefined], 'no table is a live dataset yet');
const rows = data.tableRows(doc, sheet(), visits(), valueAt) as import('../src/platform/sheets/shared/sheetTableData').TableRows;
const made = data.tableDatasetColumns(rows, c.tableMeanings('Visits').map(item => ({ ...item, confirmed: true })));
await session.live.make(visits(), rows, made, { name: 'Port calls', key: [made[0].id], sensitivity: 'private' });
const created = calls.create[0];
same(created?.source, { kind: 'sheet', document: 'live-sheet', table: 'n:calls', name: 'Visits', title: 'Port calls' }, 'the dataset follows the table by its identity');
same([created?.read, created?.transaction, created?.key, created?.sensitivity, created?.checks], [{ format: 'json', headerRow: 1 }, 'snapshot', [made[0].id], 'private', []], 'read as JSON with names in row 1; each version replaces the rows');
same(calls.stage[0], data.tableRowsJson(rows), 'the first version is the rows shown in the dialog');
same(session.live.linkFor(visits())?.dataset.name, 'Port calls', 'the table is now a live dataset');
same(session.live.notes.get('n:calls')?.text, 'Version 1 sent: 3 rows.', 'and says so');

await session.live.send();
same([calls.send.length, calls.edits.length], [0, 0], 'unchanged rows and meanings send nothing');
type('C2', '=5*3');
await session.live.send();
same(calls.send.length, 1, 'a changed cell sends a version (after the formulas are computed)');
same(JSON.parse(calls.send[0]?.text ?? '[]')[1]?.[2], 15, 'with the formula’s result');
same(calls.send[0]?.from, { document: 'live-sheet', table: 'n:calls', tableName: 'Visits', title: 'Port calls' }, 'naming the sheet and the table');
same(session.live.notes.get('n:calls')?.text, 'Version 2 sent: 1 row changed.', 'and says what changed');
await session.live.send();
same(calls.send.length, 1, 'no change since: nothing is read or sent');
go('A2'); c.toggleFont('bold');
await session.live.send();
same(calls.send.length, 1, 'a change that leaves the rows as they were sends nothing');

c.setColumnMeanings('Visits', { Calls: { role: 'measure', unit: '{call}' } });
await session.live.send();
same([calls.send.length, calls.edits.at(-1)?.edits.map(edit => [edit.role, edit.unit])], [1, [['measure', '{call}']]], 'a meaning changed alone is sent alone');
same(session.live.notes.get('n:calls')?.text, 'A column’s meaning was sent to its dataset.', 'and says so');

failSend = 'The server is not reachable';
type('C2', '7');
await session.live.send();
same(session.live.notes.get('n:calls')?.kind, 'failed', 'a failed send is said');
failSend = null;
await session.live.send();
same(calls.send.length, 2, 'and the next checkpoint sends it again');

// Two checkpoints at once: one run, then one more for the second.
type('C2', '8');
const sends = calls.send.length;
await Promise.all([session.live.send(), session.live.send(), session.live.send()]);
same(calls.send.length, sends + 1, 'checkpoints during a run are served by one more run');

go('B2');
c.convertTableToRange();
await session.live.send();
same(session.live.notes.get('n:calls')?.kind, 'not-sent', 'a table that is gone sends nothing and says so');

// ---------- words ----------
const done = { dataset: {} as never, revision: { revision: 4, status: 'held', diff: { added: 0, removed: 9, changed: 0 }, heldReasons: ['It drops 9 of 12 rows.'] } as never };
same(outcomeNote(done, 1).text, 'Version 4 waits for your review: It drops 9 of 12 rows.', 'a held version');
same(outcomeNote({ pending: true }, 1).text, 'The new version is being saved.', 'a large version still being saved');
same(outcomeNote({ dataset: {} as never, unchanged: true }, 1).text, 'Its dataset already has these rows.', 'the same file again');
const link = (over: Partial<Link['dataset']>, latest?: Partial<NonNullable<Link['latest']>>): Link => ({
  table: 'n:t', dataset: { id: 'd', name: 'D', status: 'active', latestRevision: 3, acceptedRevision: 3, key: [], columns: [], held: 0, rows: 40, keyNames: [], ...over } as never,
  ...(latest ? { latest: { revision: 3, status: 'accepted', sha256: '', rows: 40, added: 1, removed: 0, changed: 2, passed: 4, warned: 0, failed: 0, heldReasons: [], receivedAt: '', ...latest } } : {}), uses: [],
});
same(liveStatus(link({}, {})), { tone: 'live', text: 'Live · version 3 · 3 rows changed · checks pass' }, 'a live dataset');
same(liveStatus(link({ held: 1, latestRevision: 4 }, { revision: 4, status: 'held' })).text, 'Version 4 waits for your review', 'a held one');
same(liveStatus(link({ status: 'paused' })).tone, 'off', 'a paused one');
same(liveStatus(link({}, { failed: 2 })).text, 'Live · version 3 · 3 rows changed · 2 checks fail', 'failing checks');
same(datasetUseText({ id: 'b', mode: 'pinned', pinnedRevision: 2, feature: 'world-map', consumer: 'computed-layer', label: 'Ports layer' }), 'World Map: Ports layer · stays on version 2', 'a use that stays on one version');
same([datasetUseText({ id: 'c', mode: 'latest', feature: 'alerts', consumer: 'rule-1', label: 'Alert: Calls fall' }), datasetUseText({ id: 'd', mode: 'latest', feature: 'neural-map', consumer: 'graph', label: 'Neural Map graph' })],
  ['Alert: Calls fall · follows each version', 'Neural Map graph · follows each version'], 'a label that says where is not given the feature again');

// ---------- stopping a use where it is listed ----------
{
  const linked = links[0];
  linked.uses = [{ id: 'u1', feature: 'alerts', consumer: 'rule-1', label: 'Alert: Calls drop', mode: 'latest' }];
  await session.live.load();
  const before = calls.links;
  await session.live.stopUse(session.live.all[0], session.live.all[0].uses[0]);
  same(calls.stops, [{ id: linked.dataset.id, use: { id: 'u1', feature: 'alerts', consumer: 'rule-1' } }], 'a stop names the dataset and the use');
  same([calls.links - before, session.live.all[0].uses.length], [1, 0], 'and the links are read again: the use is gone');
}

// ---------- uses added elsewhere while the sheet is open ----------
{
  links[0].uses = [{ id: 'u2', feature: 'alerts', consumer: 'rule-2', label: 'Alert: Calls rise', mode: 'latest' }];
  const before = calls.links;
  await Promise.all([session.live.refresh(), session.live.refresh()]);
  same([calls.links - before, session.live.all[0].uses.map(use => use.id)], [1, ['u2']], 'Use in and the dialog read the uses again, once at a time');
  failLinks = true;
  await session.live.refresh();
  failLinks = false;
  same([session.live.state.phase, session.live.all[0].uses.map(use => use.id)], ['ready', ['u2']], 'a failed read keeps what was read before');
}

session.dispose();
if (failures.length) { console.error(failures.join('\n')); console.error(`${failures.length} checks failed`); process.exit(1); }
console.log('sheet live tables: rows as shown, columns and meanings, keys, readiness, table identity, make, versions only on change, meanings alone, a failed send again, one more run, a table gone, and the words pass');
process.exit(0);
