import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

// Live dataset routes and sources (F-407 Phase A): upload → preview → create → rows → new version → held → decision,
// a watched file, a web address with ETag, events with replay. SYNTHETIC files; the web address is a stub transport.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-dataset-routes-'));
process.env.GODS_EYE_DATA_DIR = dir;
process.env.GODS_EYE_WORKSPACE_DB = path.join(dir, 'workspace.sqlite');
process.env.GODS_EYE_VAULT_KEY = 'isolated-dataset-routes-key';
// Watched files live outside the app's data folder (files inside it are refused).
const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-watched-'));

const { registerDatasetRoutes } = await import('../src/platform/datasets/server/datasetRoutes');
const { liveDatasets } = await import('../src/platform/datasets/server/datasetStore');
const { liveDatasetIngest } = await import('../src/platform/datasets/server/datasetIngest');
const { startDatasetSources } = await import('../src/platform/datasets/server/datasetSources');
const { getWorkspaceDb } = await import('../src/platform/workspace/server/workspaceStore');

const web = { body: 'Port code,Date,Calls\nDEHAM,2026-12-01,12\n', etag: '"v1"', requests: [] as Array<Record<string, string>> };
const fetchStub = (async (_url: string, init: { headers?: Record<string, string> }) => {
  const headers = init.headers ?? {};
  web.requests.push(headers);
  if (headers['If-None-Match'] === web.etag) return { response: new Response(null, { status: 304 }) };
  return { response: new Response(web.body, { status: 200, headers: { ETag: web.etag, 'Content-Type': 'text/csv' } }) };
}) as never;

const sources = startDatasetSources({ store: liveDatasets, ingest: liveDatasetIngest, fetch: fetchStub, tickMs: 3_600_000 });
const app = express();
app.use(express.json({ limit: '1mb' }));
const allow: express.RequestHandler = (_req, _res, next) => next();
let analyticsResearch = false;
registerDatasetRoutes(app, { read: allow, mutate: allow, store: liveDatasets, ingest: liveDatasetIngest, sources: () => sources, modelsMayRead: feature => feature === 'analytics' && analyticsResearch, assertSafeUrl: (url: string) => { if (/localhost|127\.0\.0\.1/.test(url)) throw new Error('private'); } });
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const json = async (method: string, url: string, body?: unknown) => {
  const response = await fetch(base + url, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: await response.json() as any };
};
const upload = async (url: string, text: string, name = 'ports.csv') => {
  const response = await fetch(`${base}${url}?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: text });
  return { status: response.status, body: await response.json() as any };
};

try {
  // An agent key is refused.
  const agent = await fetch(`${base}/api/datasets`, { headers: { Authorization: 'Bearer gek_v1.example' } });
  assert.equal(agent.status, 403);

  const staged = await upload('/api/datasets/originals', 'Port code,Date,Calls\nNLRTM,2026-12-01,41\nSGSIN,2026-12-01,88\n');
  assert.equal(staged.status, 201);
  const preview = await json('POST', '/api/datasets/preview', { original: staged.body.original.sha256 });
  assert.equal(preview.status, 200);
  assert.deepEqual(preview.body.preview.keys[0].columns, ['c1']);
  const created = await json('POST', '/api/datasets', { name: 'Port calls (synthetic)', original: staged.body.original.sha256, read: preview.body.preview.read, columns: preview.body.preview.columns, key: ['c1', 'c2'] });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.dataset.id as string;
  assert.equal(created.body.revision.status, 'accepted');

  const rows = await json('GET', `/api/datasets/${id}/rows`);
  assert.equal(rows.body.page.rows.length, 2);
  assert.equal(rows.body.page.rows[1].values.c3, 88);

  // A new version by hand; invalid input is refused with a readable reason.
  const bad = await json('POST', '/api/datasets', { name: '', original: 'x' });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /Invalid request/);
  const v2 = await upload(`/api/datasets/${id}/revisions`, 'Port code,Date,Calls\nNLRTM,2026-12-01,40\nSGSIN,2026-12-01,88\n');
  assert.equal(v2.status, 200);
  assert.equal(v2.body.revision.diff.changed, 1);

  // A used column removed: held, then accepted by the operator with a note.
  const bound = await json('POST', `/api/datasets/${id}/bindings`, { consumer: { feature: 'world-map', id: 'layer-1', label: 'Port calls layer' }, mode: 'latest', columns: ['c3'] });
  assert.equal(bound.status, 201);
  const v3 = await upload(`/api/datasets/${id}/revisions`, 'Port code,Date\nNLRTM,2026-12-01\n');
  assert.equal(v3.body.revision.status, 'held');
  const detail = await json('GET', `/api/datasets/${id}`);
  assert.equal(detail.body.held.length, 1);
  assert.equal(detail.body.bindings.length, 1);
  const decided = await json('POST', `/api/datasets/${id}/revisions/3/decision`, { decision: 'accept', note: 'Calls were dropped on purpose' });
  assert.equal(decided.body.revision.status, 'accepted');
  assert.equal(decided.body.dataset.columns.find((column: { id: string }) => column.id === 'c3').missingSince, 3);
  const original = await fetch(`${base}/api/datasets/${id}/revisions/1/original`);
  assert.equal(await original.text(), 'Port code,Date,Calls\nNLRTM,2026-12-01,41\nSGSIN,2026-12-01,88\n');

  // Events replay from a sequence number.
  const events = await json('GET', '/api/datasets/events?after=0');
  assert.deepEqual(events.body.events.map((event: { kind: string }) => event.kind), ['dataset-created', 'revision-accepted', 'revision-accepted', 'revision-held', 'revision-accepted']);
  const later = await json('GET', `/api/datasets/events?after=${events.body.events[2].seq}`);
  assert.equal(later.body.events.length, 2);

  // A watched file: chosen by path, read again when it changes. Hidden folders, the app's own data folder and links
  // into them are refused.
  const hidden = path.join(outside, '.private');
  fs.mkdirSync(hidden);
  fs.writeFileSync(path.join(hidden, 'auth.json'), '{"token":"synthetic"}');
  const hiddenRefusal = await json('POST', '/api/datasets/originals/from-path', { path: path.join(hidden, 'auth.json') });
  assert.equal(hiddenRefusal.status, 403);
  assert.match(hiddenRefusal.body.error, /hidden folders/);
  fs.writeFileSync(path.join(dir, 'inside.csv'), 'a,b\n1,2\n');
  assert.equal((await json('POST', '/api/datasets/originals/from-path', { path: path.join(dir, 'inside.csv') })).status, 403, 'the app data folder is refused');
  fs.symlinkSync(path.join(hidden, 'auth.json'), path.join(outside, 'looks-fine.json'));
  assert.equal((await json('POST', '/api/datasets/originals/from-path', { path: path.join(outside, 'looks-fine.json') })).status, 403, 'a link into a hidden folder is refused');
  const file = path.join(outside, 'watched ports.csv');
  fs.writeFileSync(file, 'Port code,Date,Calls\nNLRTM,2026-12-01,41\n');
  const fromPath = await json('POST', '/api/datasets/originals/from-path', { path: file });
  assert.equal(fromPath.status, 201);
  const watchedPreview = await json('POST', '/api/datasets/preview', { original: fromPath.body.original.sha256 });
  const watched = await json('POST', '/api/datasets', { name: 'Watched ports (synthetic)', original: fromPath.body.original.sha256, read: watchedPreview.body.preview.read, columns: watchedPreview.body.preview.columns, key: ['c1', 'c2'], source: { kind: 'file', path: file } });
  assert.equal(watched.status, 201, JSON.stringify(watched.body));
  const watchedId = watched.body.dataset.id as string;
  fs.writeFileSync(file, 'Port code,Date,Calls\nNLRTM,2026-12-01,41\nNLRTM,2026-12-02,43\n');
  const checked = await json('POST', `/api/datasets/${watchedId}/check`);
  assert.equal(checked.status, 200);
  assert.equal(checked.body.dataset.acceptedRevision, 2);
  assert.equal(checked.body.dataset.sourceState.size, fs.statSync(file).size);
  const unsupported = await json('POST', '/api/datasets/originals/from-path', { path: path.join(dir, 'old.xls') });
  assert.match(unsupported.body.error, /old Excel file/);
  fs.rmSync(file);
  await json('POST', `/api/datasets/${watchedId}/check`);
  assert.match(liveDatasets().get(watchedId).sourceState.lastError ?? '', /not found/);

  // A web address: ETag makes an unchanged file one small request; a private address is refused.
  const refused = await json('POST', '/api/datasets/originals/from-url', { url: 'http://127.0.0.1/ports.csv' });
  assert.equal(refused.status, 400);
  const fromUrl = await json('POST', '/api/datasets/originals/from-url', { url: 'https://data.example.org/ports.csv' });
  assert.equal(fromUrl.status, 201);
  assert.equal(fromUrl.body.original.name, 'ports.csv');
  const urlPreview = await json('POST', '/api/datasets/preview', { original: fromUrl.body.original.sha256 });
  const remote = await json('POST', '/api/datasets', { name: 'Remote ports (synthetic)', original: fromUrl.body.original.sha256, read: urlPreview.body.preview.read, columns: urlPreview.body.preview.columns, key: ['c1', 'c2'], source: { kind: 'url', url: 'https://data.example.org/ports.csv', everyMinutes: 60 } });
  const remoteId = remote.body.dataset.id as string;
  await json('POST', `/api/datasets/${remoteId}/check`);
  // "Check now" asks without the ETag, so it reads the same bytes: not a new revision.
  assert.equal(liveDatasets().get(remoteId).acceptedRevision, 1);
  web.body = 'Port code,Date,Calls\nDEHAM,2026-12-01,12\nDEHAM,2026-12-02,14\n'; web.etag = '"v2"';
  await json('POST', `/api/datasets/${remoteId}/check`);
  assert.equal(liveDatasets().get(remoteId).acceptedRevision, 2);
  assert.equal(liveDatasets().get(remoteId).sourceState.etag, '"v2"');
  // The scheduled check (here two hours later) sends the ETag; a 304 answer is no revision.
  const later2h = startDatasetSources({ store: liveDatasets, ingest: liveDatasetIngest, fetch: fetchStub, now: () => Date.now() + 2 * 3600000, firstTickMs: 1, tickMs: 3_600_000 });
  const before = web.requests.length;
  for (let wait = 0; wait < 100 && web.requests.length === before; wait++) await new Promise(resolve => setTimeout(resolve, 20));
  later2h.stop();
  assert.equal(web.requests.at(-1)?.['If-None-Match'], '"v2"');
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(liveDatasets().get(remoteId).acceptedRevision, 2);

  // Views (A4): the server computes a report table or chart from the sealed rows of one version.
  const view = (datasetId: string, spec: unknown) => json('GET', `/api/datasets/${datasetId}/view?spec=${encodeURIComponent(typeof spec === 'string' ? spec : JSON.stringify(spec))}`);
  const latest = await view(id, { columns: ['Port code', 'Calls'] });
  assert.equal(latest.status, 200, JSON.stringify(latest.body));
  assert.equal(latest.body.view.revision, 3);
  assert.deepEqual(latest.body.view.columns.map((column: { id: string }) => column.id), ['c1'], 'version 3 has no Calls column');
  assert.deepEqual(latest.body.view.problems, ['Column: “Calls” is not in this version of the file.']);
  const pinned = await view(id, { chart: { kind: 'bar', x: 'Port code', y: 'Calls' }, revision: 2 });
  assert.equal(pinned.body.view.revision, 2);
  assert.equal(pinned.body.view.latestRevision, 3);
  assert.equal(pinned.body.view.total, 2);
  assert.deepEqual(pinned.body.view.chart.lines[0].points.map((point: { x: string; y: number }) => [point.x, point.y]), [['SGSIN', 88], ['NLRTM', 40]], 'version 2 values, biggest first');
  // One figure (C1d-2d), from version 2's rows (88 and 40): the server computes it; a figure without its time is refused.
  const highest = await view(id, { number: { value: 'Calls', aggregate: 'max' }, revision: 2 });
  assert.equal(highest.status, 200, JSON.stringify(highest.body));
  assert.deepEqual([highest.body.view.number.figure, highest.body.view.number.rows], [88, 2]);
  assert.equal((await view(id, { number: { value: 'Calls', over: 'latest-day' } })).status, 400, 'the latest day needs its time column');
  const unknownVersion = await view(id, { revision: 9 });
  assert.deepEqual(unknownVersion.body.view.problems, ['Version 9 has no accepted rows.']);
  assert.equal((await view(id, '{nope')).status, 400, 'a broken spec is refused');
  assert.equal((await view(id, { values: [1] })).status, 400, 'a spec cannot carry values');
  assert.equal((await view('ds_missing', {})).status, 404);
  // A Memory record finds its dataset, so a block can name the record a model cited.
  liveDatasets().setMemoryLink(id, { sourceId: 'source-x', objectId: 'obj-synthetic-1', revision: 3, sourceRevision: 1 });
  assert.deepEqual((await json('GET', '/api/datasets/by-record/obj-synthetic-1')).body, { datasetId: id });
  assert.equal((await json('GET', '/api/datasets/by-record/obj-unknown')).status, 404);

  // A World Map layer (A4): place and measure columns come from the confirmed meanings; a dataset without them says why.
  const noPlace = await json('GET', `/api/datasets/${id}/layer`);
  assert.match(noPlace.body.layer.problem, /^“Port code” holds port codes \(UN\/LOCODE\), which are not guessed into points\. In Analytics \(Live data, Columns\), choose a places list/);
  assert.deepEqual(noPlace.body.layer.rows, []);
  const placedFile = await upload('/api/datasets/originals', 'Port code,Lat,Lon,Calls\nNLRTM,51.95,4.14,41\nSGSIN,1.26,103.84,\n', 'placed.csv');
  const placedPreview = await json('POST', '/api/datasets/preview', { original: placedFile.body.original.sha256 });
  const placed = await json('POST', '/api/datasets', { name: 'Placed ports (synthetic)', original: placedFile.body.original.sha256, read: placedPreview.body.preview.read, columns: placedPreview.body.preview.columns, key: ['c1'] });
  const placedId = placed.body.dataset.id as string;
  const layer = await json('GET', `/api/datasets/${placedId}/layer`);
  assert.equal(layer.status, 200, JSON.stringify(layer.body));
  assert.deepEqual(layer.body.layer.columns, { lat: 1, lng: 2, label: 0, numeric: [3], dates: [], categories: [0] });
  assert.deepEqual(layer.body.layer.rows, [['NLRTM', '51.95', '4.14', '41'], ['SGSIN', '1.26', '103.84', '']], 'a blank stays blank');
  assert.equal(layer.body.layer.revision, 1);
  assert.equal((await json('GET', '/api/datasets')).body.datasets.find((item: { id: string }) => item.id === placedId).mapReady, true);
  assert.equal((await json('GET', '/api/datasets')).body.datasets.find((item: { id: string }) => item.id === id).mapReady, false);
  await upload(`/api/datasets/${placedId}/revisions`, 'Port code,Lat,Lon,Calls\nNLRTM,51.95,4.14,44\n', 'placed.csv');
  assert.deepEqual((await json('GET', `/api/datasets/${placedId}/layer?revision=1`)).body.layer.rows.length, 2, 'a pinned layer reads its version');
  assert.deepEqual((await json('GET', `/api/datasets/${placedId}/layer`)).body.layer.rows, [['NLRTM', '51.95', '4.14', '44']]);
  assert.equal((await json('GET', `/api/datasets/${placedId}/layer?revision=x`)).status, 404);

  // A Sheet table as a live dataset (C1d-2b): one dataset per table; versions only from the sheet and table it follows.
  const sheetRows = JSON.stringify([['Port', 'Calls'], ['NLRTM', 41], ['SGSIN', 88]]);
  const sheetStaged = await upload('/api/datasets/originals', sheetRows, 'Calls.json');
  const sheetRead = { format: 'json', headerRow: 1 };
  const sheetPreview = await json('POST', '/api/datasets/preview', { original: sheetStaged.body.original.sha256, read: sheetRead });
  assert.equal(sheetPreview.status, 200, JSON.stringify(sheetPreview.body));
  const sheetSource = { kind: 'sheet', document: 'sheet-doc-1', table: 'n:calls', name: 'Calls', title: 'Ports' };
  const sheetInput = { name: 'Calls from the sheet', original: sheetStaged.body.original.sha256, read: sheetRead, columns: sheetPreview.body.preview.columns, key: ['c1'], source: sheetSource, transaction: 'snapshot' };
  const sheetMade = await json('POST', '/api/datasets', sheetInput);
  assert.equal(sheetMade.status, 201, JSON.stringify(sheetMade.body));
  const sheetDataset = sheetMade.body.dataset.id as string;
  const twice = await json('POST', '/api/datasets', { ...sheetInput, name: 'Again' });
  assert.equal(twice.status, 409, 'a table has one live dataset');
  assert.equal(twice.body.datasetId, sheetDataset, 'and the refusal names it');
  const sheetLinks = await json('GET', '/api/datasets/from-sheet/sheet-doc-1');
  assert.equal(sheetLinks.body.links.length, 1);
  assert.equal(sheetLinks.body.links[0].table, 'n:calls');
  assert.equal(sheetLinks.body.links[0].dataset.rows, 2);
  assert.deepEqual(sheetLinks.body.links[0].dataset.keyNames, ['Port']);
  assert.equal(sheetLinks.body.links[0].latest.sha256, sheetStaged.body.original.sha256, 'the latest version names the file the sheet sent');
  // Use in (C1d-2c) reads who may read it, whether its rows have points and each use's own ID from the same list.
  assert.deepEqual(sheetLinks.body.links[0].dataset.grants, { sensitivity: 'normal', agentsMayRead: true }, 'who may read it');
  assert.equal(sheetLinks.body.links[0].dataset.mapReady, false, 'port codes without a places list have no points');
  assert.equal(sheetLinks.body.links[0].dataset.modelsReadRows, false, 'models read no rows while the operator keeps Analytics data from them');
  analyticsResearch = true;
  assert.equal((await json('GET', '/api/datasets/from-sheet/sheet-doc-1')).body.links[0].dataset.modelsReadRows, true, 'and read them once the switch allows it');
  analyticsResearch = false;
  const sheetUse = await json('POST', `/api/datasets/${sheetDataset}/bindings`, { consumer: { feature: 'alerts', id: 'rule-7', label: 'Alert: Calls drop' }, mode: 'latest', columns: ['c2'] });
  assert.equal(sheetUse.status, 201, JSON.stringify(sheetUse.body));
  const withUse = (await json('GET', '/api/datasets/from-sheet/sheet-doc-1')).body.links[0];
  assert.deepEqual(withUse.uses.map((use: { feature: string; consumer: string; label: string }) => [use.feature, use.consumer, use.label]), [['alerts', 'rule-7', 'Alert: Calls drop']], 'a use names its consumer');
  assert.equal((await json('DELETE', `/api/datasets/${sheetDataset}/bindings/${sheetUse.body.binding.id}`)).status, 200);
  assert.equal((await json('GET', '/api/datasets/from-sheet/another-doc')).body.links.length, 0);
  assert.equal((await json('GET', '/api/datasets/from-sheet/not%20an%20id')).status, 404);
  const sendSheet = async (query: string, text: string) => {
    const response = await fetch(`${base}/api/datasets/${sheetDataset}/revisions?name=Calls.json&mediaType=application/json&${query}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: text });
    return { status: response.status, body: await response.json() as any };
  };
  const nextRows = JSON.stringify([['Port', 'Calls'], ['NLRTM', 40], ['SGSIN', 88]]);
  assert.equal((await upload(`/api/datasets/${sheetDataset}/revisions`, nextRows, 'Calls.json')).status, 409, 'an upload by hand is refused');
  const wrongTable = await sendSheet('document=sheet-doc-1&table=n%3Aother&tableName=Other&title=Ports', nextRows);
  assert.equal(wrongTable.status, 409, 'another table is refused');
  assert.match(wrongTable.body.error, /the table Calls in the sheet Ports/);
  const renamed = await sendSheet('document=sheet-doc-1&table=n%3Acalls&tableName=Visits&title=Port%20book', nextRows);
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  assert.equal(renamed.body.revision.diff.changed, 1);
  assert.deepEqual((await json('GET', `/api/datasets/${sheetDataset}`)).body.dataset.source, { ...sheetSource, name: 'Visits', title: 'Port book' }, 'a renamed table or sheet renames the source');
  assert.equal((await sendSheet('document=sheet-doc-1&table=n%3Acalls&tableName=Visits&title=Port%20book', nextRows)).body.unchanged, true, 'the same rows again are not a new version');
  assert.equal((await json('POST', `/api/datasets/${sheetDataset}/check`)).status, 409, 'a sheet dataset is not checked by hand');
  assert.equal((await json('PATCH', `/api/datasets/${sheetDataset}`, { source: { kind: 'upload' } })).status, 409, 'it keeps following its table');
  assert.equal((await json('PATCH', `/api/datasets/${sheetDataset}`, { source: { ...sheetSource, table: 'n:other' } })).status, 409, 'and no other table');
  assert.equal((await json('PATCH', `/api/datasets/${id}`, { source: sheetSource })).status, 409, 'an upload dataset does not start following a table');
  const fromSheetToUpload = await fetch(`${base}/api/datasets/${id}/revisions?name=Calls.json&document=sheet-doc-1&table=n%3Acalls&tableName=Calls&title=Ports`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: nextRows });
  assert.equal(fromSheetToUpload.status, 409, 'a sheet sends versions only to its own dataset');
  await fromSheetToUpload.json();

  // Withdraw: the dataset stays listed as withdrawn and takes no new file.
  const withdrawn = await json('DELETE', `/api/datasets/${id}`);
  assert.equal(withdrawn.body.dataset.status, 'withdrawn');
  const refusedVersion = await upload(`/api/datasets/${id}/revisions`, 'Port code,Date\nX,2026-12-01\n');
  assert.equal(refusedVersion.status, 409);
  const gone = await view(id, { columns: ['Port code'] });
  assert.equal(gone.body.view.total, 0);
  assert.equal(gone.body.view.table.rows.length, 0, 'a withdrawn dataset shows no rows');
  assert.ok(gone.body.view.problems.includes('This dataset was withdrawn.'));

  console.log('live dataset routes: agent refusal, sheet tables (one per table, versions only from it, rename, refusals), upload/preview/create/rows, versions, held decision, originals, event replay, views (latest, pinned, removed column, bad spec), record lookup, map layer (meanings, blanks, pinned), watched file, web address with ETag, withdraw');
} finally {
  sources.stop();
  server.close();
  getWorkspaceDb().close();
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
}
