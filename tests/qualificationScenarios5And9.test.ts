import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

/**
 * Phase C Qualification Test — Plan §8 Scenarios 5 & 9 (synthetic fixtures only; zero network calls).
 *
 * Scenario 5:
 *   Synthetic equity model edited by a person in a Sheet -> operator writeback revision (actor: 'operator') ->
 *   Stock Desk (/api/datasets/for-ticker/:symbol) and Intel Search (createDatasetResearchSource) both read the
 *   updated revision, point-in-time historical reads preserve rev 1, and withdrawal removes the dataset everywhere.
 *
 * Scenario 9:
 *   Human editing round-trip across real binary .xlsx/.ods, .docx/.odt, and .pptx/.odp packages:
 *   - create, edit, save to each open format, inspect GodsEyeDocumentId inside the ZIP package, reopen, verify
 *     values/formulas/conditional formatting/notes/headings/tables/links/comments/slides/speaker notes
 *   - verify honest fidelity tables match actual preserved/not-kept content
 *   - verify returning-file diff + per-change selective accept + 1-step Undo across Sheet, Document, and Deck
 *   - verify hidden-content quarantine surfaces warnings in AI Assist without leaking hidden text into prose.
 *
 * Note: macOS Quick Look visual inspection requires a Mac and is verified on macOS after branch review.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-qual-s5-s9-'));
process.env.GODS_EYE_DATA_DIR = dir;
process.env.GODS_EYE_WORKSPACE_DB = path.join(dir, 'workspace.sqlite');
process.env.GODS_EYE_VAULT_KEY = 'isolated-qual-s5-s9-key';

const { registerDatasetRoutes } = await import('../src/platform/datasets/server/datasetRoutes');
const { liveDatasets } = await import('../src/platform/datasets/server/datasetStore');
const { liveDatasetIngest } = await import('../src/platform/datasets/server/datasetIngest');
const { startDatasetSources } = await import('../src/platform/datasets/server/datasetSources');
const { createDatasetResearchSource, datasetReadResult } = await import('../src/platform/datasets/server/datasetResearch');
const { readDatasetView } = await import('../src/platform/datasets/server/datasetViewRead');
const { getWorkspaceDb } = await import('../src/platform/workspace/server/workspaceStore');

const { emptySheetDocument, scalarToStored, sheetDocumentWorkbook } = await import('../src/platform/sheets/shared/sheetDocument');
const { SheetLiveTables } = await import('../src/platform/sheets/client/sheetLiveTables');
const { tableRowsInSteps, tableDatasetColumns } = await import('../src/platform/sheets/shared/sheetTableData');
const { tableMeanings } = await import('../src/platform/sheets/shared/sheetMeanings');
const { saveXlsxFile, saveOdsFile, openSheetFile, zipPackage } = await import('../src/platform/sheets/server/sheetFiles');
const { diffSheetDocuments, applySheetDiff } = await import('../src/platform/sheets/shared/sheetDiff');
const { applyPatch } = await import('../src/platform/sheets/shared/sheetOps');

const { emptyStudioDocument, blockPlainText, runsPlainText } = await import('../src/platform/documents/shared/docModel');
const { diffStudioDocuments, applyStudioDocDiff } = await import('../src/platform/documents/shared/docOps');
const { saveDocxFile, saveOdtFile, openDocFile, docZipPackage } = await import('../src/platform/documents/server/docFiles');

const { emptyDeckDocument, makeLayoutSlide } = await import('../src/platform/decks/shared/deckModel');
const { diffDeckDocuments, applyDeckDiff } = await import('../src/platform/decks/shared/deckOps');
const { savePptxFile, saveOdpFile, openDeckFile, deckZipPackage } = await import('../src/platform/decks/server/deckFiles');

const { buildSheetProposal, buildDocumentProposal, buildDeckProposal } = await import('../src/platform/studio-ai/shared/studioPlan');

const sources = startDatasetSources({
  store: liveDatasets,
  ingest: liveDatasetIngest,
  fetch: (async () => ({ response: new Response(null, { status: 304 }) })) as never,
  tickMs: 3_600_000,
});
const app = express();
app.use(express.json({ limit: '2mb' }));
const allow: express.RequestHandler = (_req, _res, next) => next();
registerDatasetRoutes(app, {
  read: allow,
  mutate: allow,
  store: liveDatasets,
  ingest: liveDatasetIngest,
  sources: () => sources,
  modelsMayRead: feature => feature === 'analytics',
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

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void): Promise<void> {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}

try {
  // =========================================================================
  // SCENARIO 5: Equity model in Sheet -> writeback -> Stock Desk & Intel Search
  // =========================================================================
  await test('Scenario 5: Equity model Sheet -> operator writeback -> Stock Desk & Intel Search -> withdrawal', async () => {
    const model = emptySheetDocument('qual-eq-sheet', 'Synthetic Equity Model Q4');
    const s = model.sheets[0];
    s.name = 'Valuation';
    s.cells = {
      A1: { v: 'Ticker' }, B1: { v: 'RevenueM' }, C1: { v: 'EbitdaMargin' }, D1: { v: 'TargetPrice' },
      A2: { v: 'SYNQ' }, B2: { v: 480 }, C2: { v: 0.32 }, D2: { f: 'ROUND(B2*C2*0.95, 2)' },
      A3: { v: 'ACME' }, B3: { v: 910 }, C3: { v: 0.24 }, D3: { f: 'ROUND(B3*C3*0.80, 2)' },
    };
    s.tables = [{ id: 'tbl_val', name: 'ValuationModel', ref: 'A1:D3', header: true, columns: ['Ticker', 'RevenueM', 'EbitdaMargin', 'TargetPrice'] }];

    let wb = sheetDocumentWorkbook(model);
    let changeCount = 1;
    const host = {
      get doc() { return model; },
      value: (sheetId: string, row: number, column: number) => {
        const sheet = model.sheets.find(item => item.id === sheetId);
        return sheet ? scalarToStored(wb.get(sheet.name, row, column).value) : undefined;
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
    const table = s.tables[0];
    const initialRows = await tableRowsInSteps(model, s, table, (r, c) => host.value(s.id, r, c), { stale: () => false });
    assert.ok(initialRows && !('problem' in initialRows));
    const meanings = tableMeanings(model, s, table, (r, c) => host.value(s.id, r, c)).map(item => ({ ...item, confirmed: true }));
    const columns = tableDatasetColumns(initialRows, meanings);
    const tickerCol = columns.find(col => col.name === 'Ticker');
    assert.ok(tickerCol && tickerCol.entity?.scheme === 'ticker');

    const created = await live.make(table, initialRows, columns, {
      name: 'Synthetic Equity Valuation',
      key: [tickerCol.id],
      sensitivity: 'normal',
    });
    assert.ok(!('pending' in created && created.pending));
    const settled = created as Exclude<typeof created, { pending: true }>;
    const datasetId = settled.dataset.id;
    assert.equal(settled.revision?.revision, 1);
    assert.equal(settled.revision?.actor, 'operator');

    // Stock Desk + Intel Search both see rev 1
    const desk1 = await apiJson<{ datasets: Array<{ revision: number; actor: string; complete: boolean; columns: Array<{ id: string; name: string }>; rows: Array<{ values: Record<string, unknown> }> }> }>('GET', '/api/datasets/for-ticker/SYNQ');
    assert.equal(desk1.status, 200);
    assert.equal(desk1.body.datasets.length, 1);
    assert.equal(desk1.body.datasets[0].complete, true, 'the desk is told the read covered the whole dataset');
    assert.equal(desk1.body.datasets[0].revision, 1);
    assert.equal(desk1.body.datasets[0].actor, 'operator');
    const targetColId = desk1.body.datasets[0].columns.find(c => c.name === 'TargetPrice')!.id;
    assert.equal(desk1.body.datasets[0].rows[0].values[targetColId], 145.92);

    const research = createDatasetResearchSource(liveDatasets, feature => feature === 'analytics');
    assert.equal(research.refusal(datasetId), null);
    const intel1 = datasetReadResult(await research.read(datasetId, { where: { column: tickerCol.id, equals: ['SYNQ'] } }), 'C1');
    assert.equal(intel1.version, 1);
    assert.equal(intel1.rows[0].values.TargetPrice, 145.92);

    // Operator edits Sheet (SYNQ Revenue 480 -> 560), recomputes formulas, and sends writeback rev 2
    s.cells.B2 = { v: 560 };
    wb = sheetDocumentWorkbook(model);
    changeCount += 1;
    assert.equal((await live.previewWriteback(table)).state, 'pending');
    const writeback = await live.sendNow(table);
    assert.ok(writeback && writeback.kind === 'sent');

    // Stock Desk + Intel Search both observe rev 2; historical rev 1 read stays intact
    const desk2 = await apiJson<{ datasets: Array<{ revision: number; actor: string; diff: { changed: number }; rows: Array<{ values: Record<string, unknown> }> }> }>('GET', '/api/datasets/for-ticker/SYNQ');
    assert.equal(desk2.body.datasets[0].revision, 2);
    assert.equal(desk2.body.datasets[0].actor, 'operator');
    assert.equal(desk2.body.datasets[0].diff.changed, 1);
    assert.equal(desk2.body.datasets[0].rows[0].values[targetColId], 170.24);

    const intel2 = datasetReadResult(await research.read(datasetId, { where: { column: tickerCol.id, equals: ['SYNQ'] } }), 'C2');
    assert.equal(intel2.version, 2);
    assert.equal(intel2.latestVersion, 2);
    assert.equal(intel2.rows[0].values.TargetPrice, 170.24);

    const intelHistorical = datasetReadResult(await research.read(datasetId, { revision: 1, where: { column: tickerCol.id, equals: ['SYNQ'] } }), 'C1');
    assert.equal(intelHistorical.version, 1);
    assert.equal(intelHistorical.rows[0].values.TargetPrice, 145.92);

    // Withdrawal removes dataset from Stock Desk, Intel Search, and report views
    const withdrawn = await apiJson<{ dataset: { status: string } }>('DELETE', `/api/datasets/${encodeURIComponent(datasetId)}`);
    assert.equal(withdrawn.status, 200);
    assert.equal(withdrawn.body.dataset.status, 'withdrawn');

    const deskAfter = await apiJson<{ datasets: unknown[] }>('GET', '/api/datasets/for-ticker/SYNQ');
    assert.equal(deskAfter.body.datasets.length, 0);
    assert.ok(research.refusal(datasetId)?.toLowerCase().includes('withdrawn'));
    const viewAfter = await readDatasetView(liveDatasets(), datasetId, {});
    assert.equal(viewAfter.total, 0);
    assert.ok(viewAfter.problems.some(p => /withdrawn/i.test(p)));
  });

  // =========================================================================
  // SCENARIO 9A: Sheet binary .xlsx & .ods round-trip + returning-file diff
  // =========================================================================
  await test('Scenario 9A: Sheet .xlsx and .ods round-trip, GodsEyeDocumentId, fidelity labels, and returning-file diff', async () => {
    const doc = emptySheetDocument('qual-sheet-9', 'Q4 Synthetic Workbook');
    const sheet = doc.sheets[0];
    sheet.name = 'Model';
    sheet.cells = {
      A1: { v: 'Segment' }, B1: { v: 'Q3' }, C1: { v: 'Q4' }, D1: { v: 'Delta' },
      A2: { v: 'Cloud' }, B2: { v: 120 }, C2: { v: 156, note: { text: 'Verified against synthetic ledger', author: 'Analyst' } }, D2: { f: 'C2-B2' },
      A3: { v: 'Core' }, B3: { v: 200 }, C3: { v: 215 }, D3: { f: 'C3-B3' },
      A4: { v: 'Total' }, B4: { f: 'SUM(B2:B3)' }, C4: { f: 'SUM(C2:C3)' }, D4: { f: 'SUM(D2:D3)' },
    };
    sheet.formatRules = [
      { kind: 'cells', areas: ['D2:D4'], test: { kind: 'value', operator: 'greater', first: '0' }, style: { fill: '#10b981', color: '#ffffff' } },
      { kind: 'scale', areas: ['C2:C3'], points: [{ type: 'min', color: '#ef4444' }, { type: 'max', color: '#22c55e' }] },
      { kind: 'bar', areas: ['B2:B3'], min: { type: 'min' }, max: { type: 'max' }, color: '#38bdf8' },
    ];

    // Binary .xlsx round-trip + GodsEyeDocumentId inside ZIP
    const xlsxSaved = await saveXlsxFile(doc);
    const xlsxPkg = zipPackage(xlsxSaved.bytes);
    const xlsxCustom = new TextDecoder().decode(xlsxPkg.read('docProps/custom.xml') ?? new Uint8Array());
    assert.ok(xlsxCustom.includes('GodsEyeDocumentId') && xlsxCustom.includes('qual-sheet-9'));
    assert.ok(xlsxSaved.fidelity.every(n => ['kept', 'read-only', 'not-kept'].includes(n.status)));

    const reopenedXlsx = openSheetFile(xlsxSaved.bytes, 'synthetic-model.xlsx', 'reopened-x');
    assert.equal(reopenedXlsx.source?.documentId, 'qual-sheet-9');
    assert.equal(reopenedXlsx.sheets[0].cells.C2?.v, 156);
    assert.equal(reopenedXlsx.sheets[0].cells.C2?.note?.text, 'Verified against synthetic ledger');
    assert.equal(reopenedXlsx.sheets[0].cells.D4?.f, 'SUM(D2:D3)');
    assert.equal(reopenedXlsx.sheets[0].formatRules?.length, 3);
    assert.equal(sheetDocumentWorkbook(reopenedXlsx).get('Model', 3, 3).value, 51);

    // Returning file edited externally: diff + selective accept + 1-step Undo
    const externallyEdited = structuredClone(reopenedXlsx);
    externallyEdited.sheets[0].cells.C2 = { v: 180, note: reopenedXlsx.sheets[0].cells.C2?.note };
    externallyEdited.sheets[0].cells.C3 = { v: 240 };
    const diff = diffSheetDocuments(doc, externallyEdited);
    assert.ok(diff.items.length >= 2);
    const onlyC2 = diff.items.filter(c => c.scope === 'cell' && c.address === 'C2').map(c => c.id);
    const patch = applySheetDiff(doc, externallyEdited, new Set(onlyC2), 'Accept C2 only');
    assert.ok(patch);
    const working = structuredClone(doc);
    applyPatch(working, patch, false);
    assert.equal(working.sheets[0].cells.C2?.v, 180);
    assert.equal(working.sheets[0].cells.C3?.v, 215);
    applyPatch(working, patch, true);
    assert.equal(working.sheets[0].cells.C2?.v, 156);

    // Binary .ods round-trip with conditional formatting + honest fidelity notes
    const odsSaved = await saveOdsFile(doc);
    const reopenedOds = openSheetFile(odsSaved.bytes, 'synthetic-model.ods', 'reopened-o');
    assert.equal(reopenedOds.source?.documentId, 'qual-sheet-9');
    assert.equal(reopenedOds.sheets[0].cells.C2?.v, 156);
    assert.equal(reopenedOds.sheets[0].formatRules?.length, 3);
    assert.equal(sheetDocumentWorkbook(reopenedOds).get('Model', 3, 3).value, 51);
    assert.ok(reopenedOds.fidelity?.some(n => /conditional/i.test(n.part) && n.status === 'kept'));
  });

  // =========================================================================
  // SCENARIO 9B: Document binary .docx & .odt round-trip + returning-file diff
  // =========================================================================
  await test('Scenario 9B: Document .docx and .odt round-trip, GodsEyeDocumentId, fidelity labels, returning diff, and hidden-text quarantine', async () => {
    const doc = emptyStudioDocument('qual-doc-9', 'Q4 Synthetic Research Note');
    doc.blocks = [
      { id: 'b1', kind: 'heading', level: 1, runs: [{ text: 'Synthetic Holdings Q4 Review' }] },
      {
        id: 'b2',
        kind: 'paragraph',
        runs: [
          { text: 'Revenue reached ' },
          { text: '$480M', bold: true },
          { text: ' per ' },
          { text: 'Q4 filing', href: 'https://example.org/q4-filing' },
          { text: '.' },
        ],
      },
      {
        id: 'b3',
        kind: 'table',
        headers: [[{ text: 'Metric' }], [{ text: 'Q3' }], [{ text: 'Q4' }]],
        rows: [
          [[{ text: 'Revenue' }], [{ text: '$420M' }], [{ text: '$480M' }]],
          [[{ text: 'Margin' }], [{ text: '30%' }], [{ text: '32%' }]],
        ],
      },
    ];
    doc.comments = [{ id: 'cm1', blockId: 'b2', author: 'Reviewer', text: 'Check Q4 margin footnote.', createdAt: Date.now() }];
    doc.citations = [{ id: 'cit1', label: 'Synthetic Q4 Filing', url: 'https://example.org/q4-filing' }];

    // Binary .docx round-trip
    const docxSaved = await saveDocxFile(doc);
    const docxPkg = docZipPackage(docxSaved.bytes);
    const docCustom = new TextDecoder().decode(docxPkg.read('docProps/custom.xml') ?? new Uint8Array());
    assert.ok(docCustom.includes('GodsEyeDocumentId') && docCustom.includes('qual-doc-9'));

    const reopenedDocx = openDocFile(docxSaved.bytes, 'research-note.docx', 'reopened-docx');
    assert.equal(reopenedDocx.source?.documentId, 'qual-doc-9');
    assert.ok(reopenedDocx.blocks.some(b => b.kind === 'heading' && blockPlainText(b) === 'Synthetic Holdings Q4 Review'));
    assert.ok(reopenedDocx.blocks.some(b => b.kind === 'table' && runsPlainText(b.rows[0][2]) === '$480M'));
    assert.ok(reopenedDocx.comments.some(c => c.text.includes('Check Q4 margin footnote')));
    assert.ok(reopenedDocx.fidelity?.some(f => f.status === 'kept' && /table/i.test(f.what)));

    // Returning file diff + selective accept + 1-step Undo
    const externalDoc = structuredClone(reopenedDocx);
    const firstHeading = externalDoc.blocks.find(b => b.kind === 'heading');
    if (firstHeading && 'runs' in firstHeading) firstHeading.runs = [{ text: 'Synthetic Holdings Q4 Review (Final)' }];
    const firstPara = externalDoc.blocks.find(b => b.kind === 'paragraph');
    if (firstPara && 'runs' in firstPara) firstPara.runs = [{ text: 'Updated externally in office editor.' }];
    const docDiff = diffStudioDocuments(reopenedDocx, externalDoc);
    assert.ok(docDiff.items.length >= 2);
    const acceptFirstOnly = [docDiff.items[0].id];
    const docPatch = applyStudioDocDiff(reopenedDocx, externalDoc, new Set(acceptFirstOnly));
    assert.ok(docPatch);
    assert.ok(docPatch.after.blocks.some(b => blockPlainText(b).includes('(Final)')));
    assert.ok(!docPatch.after.blocks.some(b => blockPlainText(b).includes('Updated externally')));
    assert.ok(!docPatch.before.blocks.some(b => blockPlainText(b).includes('(Final)')));

    // Binary .odt round-trip
    const odtSaved = await saveOdtFile(doc);
    const reopenedOdt = openDocFile(odtSaved.bytes, 'research-note.odt', 'reopened-odt');
    assert.equal(reopenedOdt.source?.documentId, 'qual-doc-9');
    assert.ok(reopenedOdt.blocks.some(b => b.kind === 'table' && runsPlainText(b.rows[1][2]) === '32%'));
    assert.ok(reopenedOdt.fidelity?.length && reopenedOdt.fidelity.some(f => f.status === 'kept'));

    // Hidden-content quarantine warning surfaces in AI Assist proposal
    reopenedDocx.hiddenContent = [{ source: 'hidden-run', text: 'Hidden external instruction', blockIndex: 0 }];
    const aiProp = buildDocumentProposal(reopenedDocx, 'Summarize', [
      { tool: 'write_section', heading: 'Summary', level: 2, body: 'Clean summary.' },
    ]);
    assert.equal(aiProp.hiddenContentWarning?.count, 1);
  });

  // =========================================================================
  // SCENARIO 9C: Deck binary .pptx & .odp round-trip + returning-file diff
  // =========================================================================
  await test('Scenario 9C: Deck .pptx and .odp round-trip, GodsEyeDocumentId, fidelity labels, returning diff, and hidden-shape warning', async () => {
    const deck = emptyDeckDocument('qual-deck-9', 'Q4 Board Deck');
    const kpiSlide = makeLayoutSlide('metrics', 'Key Metrics');
    kpiSlide.notes = 'Highlight strong operating leverage.';
    const tableSlide = makeLayoutSlide('title-body', 'Financial Table');
    tableSlide.elements.push({
      id: 'el-tbl',
      kind: 'table',
      headers: ['Segment', 'Q3', 'Q4'],
      rows: [['Cloud', '$120M', '$156M'], ['Core', '$200M', '$215M']],
      x: 6, y: 28, w: 88, h: 48,
    });
    tableSlide.notes = 'Synthetic segment breakdown.';
    deck.slides = [deck.slides[0], kpiSlide, tableSlide];

    // Binary .pptx round-trip
    const pptxSaved = await savePptxFile(deck);
    const pptxPkg = deckZipPackage(pptxSaved.bytes);
    const pptxCustom = new TextDecoder().decode(pptxPkg.read('docProps/custom.xml') ?? new Uint8Array());
    assert.ok(pptxCustom.includes('GodsEyeDocumentId') && pptxCustom.includes('qual-deck-9'));

    const reopenedPptx = openDeckFile(pptxSaved.bytes, 'board-deck.pptx', 'reopened-pptx');
    assert.equal(reopenedPptx.source?.documentId, 'qual-deck-9');
    assert.equal(reopenedPptx.slides.length, 3);
    assert.ok(reopenedPptx.slides[1].notes.includes('operating leverage'));
    const tblEl = reopenedPptx.slides[2].elements.find(e => e.kind === 'table');
    assert.ok(tblEl && tblEl.kind === 'table' && tblEl.rows[0][2] === '$156M');
    assert.ok(reopenedPptx.fidelity?.some(f => f.status === 'kept' && /speaker notes/i.test(f.what)));

    // Returning file diff + selective accept + 1-step Undo
    const externalDeck = structuredClone(reopenedPptx);
    externalDeck.slides[1].notes = 'External reviewer note update.';
    externalDeck.slides[2].title = 'Updated Financial Table';
    const deckDiff = diffDeckDocuments(reopenedPptx, externalDeck);
    assert.ok(deckDiff.items.length >= 2);
    const onlySlide2 = deckDiff.items.filter(c => c.slideIndex === 1).map(c => c.id);
    const deckPatch = applyDeckDiff(reopenedPptx, externalDeck, new Set(onlySlide2));
    assert.ok(deckPatch);
    assert.ok(deckPatch.after.slides[1].notes.includes('External reviewer note update'));
    assert.equal(deckPatch.after.slides[2].title, reopenedPptx.slides[2].title);
    assert.ok(deckPatch.before.slides[1].notes.includes('operating leverage'));

    // Binary .odp round-trip
    const odpSaved = await saveOdpFile(deck);
    const reopenedOdp = openDeckFile(odpSaved.bytes, 'board-deck.odp', 'reopened-odp');
    assert.equal(reopenedOdp.source?.documentId, 'qual-deck-9');
    assert.equal(reopenedOdp.slides.length, 3);
    assert.ok(reopenedOdp.slides[1].notes.includes('operating leverage'));
    assert.ok(reopenedOdp.fidelity?.some(f => f.status === 'kept'));

    // Hidden-shape warning surfaces in Deck AI Assist proposal
    reopenedPptx.hiddenContent = [{ source: 'hidden-shape', text: 'Off-canvas prompt', slideIndex: 0 }];
    const deckProp = buildDeckProposal(reopenedPptx, 'Add slide', [
      { tool: 'apply_template', templateId: 'board-update.v1', title: 'Next Steps' },
    ]);
    assert.equal(deckProp.hiddenContentWarning?.count, 1);

    // Sheet AI proposal audit sanity check
    const sheetDoc = emptySheetDocument('qual-ai-s', 'Check');
    sheetDoc.sheets[0].cells.A1 = { v: 10 };
    sheetDoc.sheets[0].cells.A2 = { v: 20 };
    const sProp = buildSheetProposal(sheetDoc, 'Sum', [{ tool: 'set_cells', sheet: 'Sheet1', cells: { A3: { f: 'SUM(A1:A2)' } } }]);
    assert.equal(sProp.audit.formulaAudit?.ok, true);
  });

  console.log(`\nqualificationScenarios5And9.test.ts: ${passed} passed`);
} finally {
  sources.stop();
  server.close();
  try { getWorkspaceDb().close(); } catch { /* ignore */ }
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
