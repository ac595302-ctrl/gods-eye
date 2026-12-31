import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

// Sheet writeback end-to-end (F-407 Phase C, Scenario 5):
// Equity model edited by a person in a Sheet -> operator writeback revision (actor: 'operator') ->
// Stock Desk (/api/datasets/for-ticker/:symbol) and Intel Search (createDatasetResearchSource) both read the updated revision.
// Runs on synthetic fixtures in a disposable directory with zero external network calls.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-sheet-writeback-'));
process.env.GODS_EYE_DATA_DIR = dir;
process.env.GODS_EYE_WORKSPACE_DB = path.join(dir, 'workspace.sqlite');
process.env.GODS_EYE_VAULT_KEY = 'isolated-sheet-writeback-key';

const { registerDatasetRoutes } = await import('../src/platform/datasets/server/datasetRoutes');
const { liveDatasets } = await import('../src/platform/datasets/server/datasetStore');
const { liveDatasetIngest } = await import('../src/platform/datasets/server/datasetIngest');
const { startDatasetSources } = await import('../src/platform/datasets/server/datasetSources');
const { createDatasetResearchSource, datasetReadResult } = await import('../src/platform/datasets/server/datasetResearch');
const { getWorkspaceDb } = await import('../src/platform/workspace/server/workspaceStore');
const { emptySheetDocument } = await import('../src/platform/sheets/shared/sheetDocument');
const { SheetLiveTables } = await import('../src/platform/sheets/client/sheetLiveTables');
const { tableRowsInSteps, tableDatasetColumns } = await import('../src/platform/sheets/shared/sheetTableData');
const { tableMeanings } = await import('../src/platform/sheets/shared/sheetMeanings');

const sources = startDatasetSources({
  store: liveDatasets,
  ingest: liveDatasetIngest,
  fetch: (async () => ({ response: new Response(null, { status: 304 }) })) as never,
  tickMs: 3_600_000,
});
const app = express();
app.use(express.json({ limit: '1mb' }));
const allow: express.RequestHandler = (_req, _res, next) => next();
let analyticsModelsAllowed = true;
registerDatasetRoutes(app, {
  read: allow,
  mutate: allow,
  store: liveDatasets,
  ingest: liveDatasetIngest,
  sources: () => sources,
  modelsMayRead: feature => feature === 'analytics' && analyticsModelsAllowed,
  assertSafeUrl: () => undefined,
});

const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

const apiJson = async <T>(method: string, route: string, body?: unknown): Promise<{ status: number; body: T }> => {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as T };
};

const apiRaw = async <T>(route: string, blob: Blob): Promise<{ status: number; body: T }> => {
  const response = await fetch(`${base}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: Buffer.from(await blob.arrayBuffer()),
  });
  return { status: response.status, body: (await response.json()) as T };
};

try {
  // 1. Construct a synthetic Equity Model Sheet for ticker SYNQ
  const doc = emptySheetDocument('sheet-equity-synq', 'SYNQ Equity Model');
  const sheet = doc.sheets[0];
  sheet.name = 'Valuation';
  sheet.cells = {
    A1: { v: 'Ticker' },
    B1: { v: 'Period' },
    C1: { v: 'Revenue' },
    D1: { v: 'EBITDA' },
    E1: { v: 'Margin' },
    A2: { v: 'SYNQ' },
    B2: { v: '2026-12-31' },
    C2: { v: 1200 },
    D2: { v: 360 },
    E2: { f: 'D2/C2', v: 0.3 },
    A3: { v: 'SYNQ' },
    B3: { v: '2027-12-31' },
    C3: { v: 1450 },
    D3: { v: 435 },
    E3: { f: 'D3/C3', v: 0.3 },
  };
  sheet.tables = [
    { id: 'tbl-equity', name: 'EquityForecast', ref: 'A1:E3', header: true, columns: ['Ticker', 'Period', 'Revenue', 'EBITDA', 'Margin'] },
  ];

  // Computed value store simulating formula evaluation
  let changeCount = 1;
  const host = {
    get doc() { return doc; },
    value: (sheetId: string, row: number, column: number) => {
      const target = doc.sheets.find(s => s.id === sheetId);
      if (!target) return undefined;
      const addr = `${String.fromCharCode(65 + column)}${row + 1}`;
      const cell = target.cells[addr];
      if (!cell) return undefined;
      if (cell.f === 'D2/C2') return Number(target.cells.D2?.v) / Number(target.cells.C2?.v);
      if (cell.f === 'D3/C3') return Number(target.cells.D3?.v) / Number(target.cells.C3?.v);
      return cell.v;
    },
    get changeCount() { return changeCount; },
    whenComputed: async () => true,
  };

  const deps = {
    links: async (document: string) => (await apiJson<{ links: any[] }>('GET', `/api/datasets/from-sheet/${encodeURIComponent(document)}`)).body.links,
    stage: async (rows: Blob, name: string) => (await apiRaw<{ original: { sha256: string } }>(`/api/datasets/originals?name=${encodeURIComponent(name)}&mediaType=application/json`, rows)).body.original,
    create: async (input: any) => (await apiJson<any>('POST', '/api/datasets', input)).body,
    editColumns: async (datasetId: string, edits: any[]) => (await apiJson<any>('PATCH', `/api/datasets/${encodeURIComponent(datasetId)}`, { columns: edits })).body,
    send: async (datasetId: string, rows: Blob, from: { document: string; table: string; tableName: string; title: string }) =>
      (await apiRaw<any>(`/api/datasets/${encodeURIComponent(datasetId)}/revisions?${new URLSearchParams({ name: `${from.tableName}.json`, mediaType: 'application/json', document: from.document, table: from.table, tableName: from.tableName, title: from.title })}`, rows)).body,
    stopUse: async () => undefined,
  };

  const live = new SheetLiveTables(host, deps);
  await live.load();

  // Promote EquityForecast table to a live dataset (revision 1)
  const table = sheet.tables[0];
  const initialRows = await tableRowsInSteps(doc, sheet, table, (r, c) => host.value(sheet.id, r, c), { stale: () => false });
  assert.ok(initialRows && !('problem' in initialRows), 'table rows extracted cleanly');
  const meanings = tableMeanings(doc, sheet, table, (r, c) => host.value(sheet.id, r, c)).map(item => ({ ...item, confirmed: true }));
  const columns = tableDatasetColumns(initialRows, meanings);
  const tickerCol = columns.find(col => col.name === 'Ticker');
  const periodCol = columns.find(col => col.name === 'Period');
  assert.ok(tickerCol && periodCol, 'Ticker and Period columns detected');
  assert.equal(tickerCol.entity?.scheme, 'ticker', 'Ticker column recognized as instrument ticker entity');

  const created = await live.make(table, initialRows, columns, {
    name: 'SYNQ Equity Model',
    key: [tickerCol.id, periodCol.id],
    sensitivity: 'normal',
  });
  assert.ok(!('pending' in created && created.pending), 'revision 1 settled synchronously');
  const settled = created as Exclude<typeof created, { pending: true }>;
  const datasetId = settled.dataset.id;
  assert.equal(settled.revision?.revision, 1);
  assert.equal(settled.revision?.actor, 'operator');

  // Preview reports up-to-date right after creation
  const previewClean = await live.previewWriteback(table);
  assert.equal(previewClean.state, 'up-to-date');
  assert.equal(previewClean.currentRevision, 1);

  // 2. Stock Desk reads Revision 1 via /api/datasets/for-ticker/SYNQ
  const stockV1 = await apiJson<{ symbol: string; datasets: any[] }>('GET', '/api/datasets/for-ticker/SYNQ');
  assert.equal(stockV1.status, 200);
  assert.equal(stockV1.body.datasets.length, 1);
  assert.equal(stockV1.body.datasets[0].revision, 1);
  assert.equal(stockV1.body.datasets[0].actor, 'operator');
  assert.equal(stockV1.body.datasets[0].sourceKind, 'sheet');
  assert.equal(stockV1.body.datasets[0].sheetTitle, 'SYNQ Equity Model');
  assert.equal(stockV1.body.datasets[0].rows.length, 2);

  // 3. Operator edits FY27E Revenue from 1450 -> 1600 and EBITDA from 435 -> 512 in the Sheet
  sheet.cells.C3 = { v: 1600 };
  sheet.cells.D3 = { v: 512 };
  changeCount += 1;

  // Preview detects pending writeback before anything is sent
  const previewDirty = await live.previewWriteback(table);
  assert.equal(previewDirty.state, 'pending', 'previewWriteback detects unsent Sheet edits');
  assert.equal(previewDirty.currentRevision, 1);

  // Explicit writeback pushes Revision 2 (actor: 'operator')
  const writebackNote = await live.sendNow(table);
  assert.ok(writebackNote && writebackNote.kind === 'sent', `expected sent note, got ${JSON.stringify(writebackNote)}`);
  assert.match(writebackNote.text, /Version 2 sent/, 'writeback note confirms Version 2');

  const previewAfter = await live.previewWriteback(table);
  assert.equal(previewAfter.state, 'up-to-date');
  assert.equal(previewAfter.currentRevision, 2);

  // 4. Stock Desk immediately reads Revision 2 with updated Revenue=1600, EBITDA=512, Margin=0.32
  const stockV2 = await apiJson<{ symbol: string; datasets: any[] }>('GET', '/api/datasets/for-ticker/synq');
  assert.equal(stockV2.status, 200);
  assert.equal(stockV2.body.datasets.length, 1);
  const synqEntry = stockV2.body.datasets[0];
  assert.equal(synqEntry.revision, 2, 'Stock Desk reads writeback revision 2');
  assert.equal(synqEntry.actor, 'operator', 'Stock Desk preserves operator actor');
  assert.equal(synqEntry.diff.changed, 1, 'Stock Desk sees 1 changed row in diff');
  const revColId = synqEntry.columns.find((c: any) => c.name === 'Revenue').id;
  const marginColId = synqEntry.columns.find((c: any) => c.name === 'Margin').id;
  const periodColId = synqEntry.columns.find((c: any) => c.name === 'Period').id;
  const fy27Row = synqEntry.rows.find((r: any) => r.values[periodColId] === '2027-12-31');
  assert.ok(fy27Row, '2027-12-31 row present in Stock Desk payload');
  assert.equal(fy27Row.values[revColId], 1600, 'Stock Desk sees updated FY27E Revenue 1600');
  assert.equal(fy27Row.values[marginColId], 0.32, 'Stock Desk sees recalculated Margin 0.32');

  // 5. Intel Search reads Revision 2 with deterministic citation & row keys
  const research = createDatasetResearchSource(liveDatasets, feature => feature === 'analytics' && analyticsModelsAllowed);
  assert.equal(research.refusal(datasetId), null, 'research source permits reading normal Sheet writeback dataset');
  const researchView = await research.read(datasetId, { where: { column: 'Ticker', equals: ['SYNQ'] } });
  const cited = datasetReadResult(researchView, 'ds-synq-1');
  assert.equal(cited.version, 2, 'Intel Search reads writeback revision 2');
  assert.equal(cited.latestVersion, 2);
  assert.equal(cited.rowsShown, 2);
  const intelFy27 = cited.rows.find(r => r.values.Period === '2027-12-31');
  assert.ok(intelFy27, 'Intel Search returns keyed FY27E row');
  assert.equal(intelFy27.values.Revenue, 1600, 'Intel Search sees updated FY27E Revenue 1600');
  assert.equal(intelFy27.values.EBITDA, 512, 'Intel Search sees updated FY27E EBITDA 512');
  assert.match(cited.note, /version 2/i, 'Intel Search citation note names revision 2');

  // 6. Withdrawing the dataset immediately removes it from Stock Desk AND Intel Search
  const withdrawn = await apiJson<any>('DELETE', `/api/datasets/${encodeURIComponent(datasetId)}`);
  assert.equal(withdrawn.status, 200);
  const stockAfterWithdraw = await apiJson<{ symbol: string; datasets: any[] }>('GET', '/api/datasets/for-ticker/SYNQ');
  assert.equal(stockAfterWithdraw.body.datasets.length, 0, 'withdrawn dataset removed from Stock Desk');
  assert.match(research.refusal(datasetId) ?? '', /withdrawn/i, 'withdrawn dataset refused for Intel Search');

  console.log('sheetWriteback passed (Scenario 5 chain: Sheet -> writeback rev 2 -> Stock Desk + Intel Search + withdrawal).');
} finally {
  sources.stop();
  server.close();
  getWorkspaceDb().close();
  fs.rmSync(dir, { recursive: true, force: true });
}
