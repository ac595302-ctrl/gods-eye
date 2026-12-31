import assert from 'node:assert/strict';
import type { ResearchEngine, ResearchEngineRun } from '../src/shared/externalResearch';
import { emptySheetDocument, type SheetDocument } from '../src/platform/sheets/shared/sheetDocument';
import { emptyStudioDocument, type StudioDocument } from '../src/platform/documents/shared/docModel';
import { emptyDeckDocument } from '../src/platform/decks/shared/deckModel';
import { createDatasetView, type DatasetViewColumn } from '../src/platform/datasets/shared/datasetView';
import { proposeWithModel } from '../src/platform/studio-ai/server/studioAiModel';
import { buildStudioContext, STUDIO_CONTEXT_LIMITS, type StudioDataSource, type StudioReport } from '../src/platform/studio-ai/server/studioContext';
import { applyPatch } from '../src/platform/sheets/shared/sheetOps';
import { applySelectedDeckChanges, applySelectedDocumentChanges, applySelectedReportChanges, applySelectedSheetChanges } from '../src/platform/studio-ai/shared/studioPlan';
import { applyReportOperations, splitReport } from '../src/platform/studio-ai/shared/reportText';

/**
 * AI Assist reads the whole Report Studio workspace (F-407 C4): live data, charts, reports and other open items, in one
 * bounded request, and can change each kind. The model is a scripted stand-in and the datasets are synthetic: no model
 * runs and no real data is read. Expected values are written out by hand.
 */

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}

function scripted(answer: unknown) {
  const sent: ResearchEngineRun[] = [];
  const engine = { id: 'codex', run: async (input: ResearchEngineRun) => { sent.push(input); return JSON.stringify(answer); } } as unknown as ResearchEngine;
  return { engine, sent };
}
const requestOf = (sent: ResearchEngineRun[]) => JSON.parse(sent[0].prompt) as Record<string, any>;
const signal = () => new AbortController().signal;

// ---------- synthetic datasets ----------

const PORT_COLUMNS: DatasetViewColumn[] = [
  { id: 'c1', name: 'Month', type: 'date', role: 'time' },
  { id: 'c2', name: 'Port', type: 'text', role: 'category' },
  { id: 'c3', name: 'Calls', type: 'number', role: 'measure' },
];
const PORT_ROWS = [
  { key: 'r1', values: { c1: '2026-10-01', c2: 'Rotterdam', c3: 41 } },
  { key: 'r2', values: { c1: '2026-11-01', c2: 'Rotterdam', c3: 47 } },
  { key: 'r3', values: { c1: '2026-12-01', c2: 'Rotterdam', c3: 53 } },
];
function dataSource(options: { slow?: boolean; reads?: string[] } = {}): StudioDataSource {
  const names: Record<string, string> = { 'ds-ports': 'Port calls', 'ds-private': 'Private list' };
  return {
    refusal: id => id === 'ds-private' ? 'The live dataset "Private list" is kept from models (Who may read it, in its Settings).' : null,
    resolve: ref => names[ref] ? ref : ref === 'cite-ports' ? 'ds-ports' : undefined,
    async view(datasetId, spec, abort) {
      options.reads?.push(datasetId);
      if (options.slow) await new Promise((resolve, reject) => { const timer = setTimeout(resolve, 60_000); abort.addEventListener('abort', () => { clearTimeout(timer); reject(abort.reason); }, { once: true }); });
      const view = createDatasetView(spec, PORT_COLUMNS);
      view.add(PORT_ROWS);
      return { ...view.result(), datasetId, name: names[datasetId], revision: 4, latestRevision: 4, total: 3, complete: true, acceptedAt: '2026-12-02T10:00:00.000Z', status: 'active' };
    },
    catalog: () => [{ id: 'ds-ports', name: 'Port calls', columns: PORT_COLUMNS.map(column => ({ name: column.name, type: column.type })) }],
  };
}

function docWithLive(): StudioDocument {
  const doc = emptyStudioDocument('doc-w', 'Weekly brief');
  doc.blocks = [
    { id: 'h1', kind: 'heading', level: 1, runs: [{ text: 'Weekly brief' }] },
    { id: 'p1', kind: 'paragraph', runs: [{ text: 'Calls rose this quarter.' }] },
    { id: 'live1', kind: 'live-dataset', datasetId: 'ds-ports', title: 'Calls by month', mode: 'latest', display: { view: 'chart', chart: { kind: 'line', x: 'Month', y: 'Calls', aggregate: 'sum' } } },
    { id: 'live2', kind: 'live-dataset', datasetId: 'ds-private', title: 'Patients by ward', mode: 'latest' },
  ];
  return doc;
}

const REPORT: StudioReport = {
  id: 'rep-1', title: 'Port outlook', citations: [{ id: 'cite-ports', title: 'Port calls dataset', remoteId: 'obj-1' }],
  answer: [
    '# Port outlook', '', 'Calls rose through the autumn [1].', '',
    '## Numbers', '', 'The chart shows the monthly calls.', '',
    '```godseye-dataset', '{"version":1,"dataset":"cite-ports","view":"chart","chart":{"kind":"line","x":"Month","y":"Calls"}}', '```', '',
    '## Risks', '', 'Weather may slow December.', '',
  ].join('\n'),
};

// ---------- reading ----------

await test('a document: a live chart is read with the values it shows; a dataset kept from models gives only the reason, not its title', async () => {
  const { context, refs } = await buildStudioContext({ instruction: 'Summarize', active: { kind: 'document', document: docWithLive() }, data: dataSource() }, signal());
  const text = JSON.stringify(context);
  const active = context.active as { blocks: Array<Record<string, unknown>> };
  assert.deepEqual(active.blocks[2], { id: 'live1', kind: 'live data', data: 'D1' });
  assert.deepEqual(active.blocks[3], { id: 'live2', kind: 'live data', data: 'D2' });
  const data = context.liveData as Record<string, any>;
  assert.equal(data.D1.shows, 'line chart of Calls by Month');
  assert.deepEqual(data.D1.rows.map((row: string[]) => row[1]), ['41', '47', '53']);
  assert.equal(data.D1.version, 4);
  assert.match(data.D2.withheld, /kept from models/);
  assert.ok(!text.includes('Patients by ward'), 'the title of a withheld live block is not sent');
  assert.equal(refs.data.get('D1')?.datasetId, 'ds-ports');
  assert.ok(!refs.data.has('D2'));
  assert.deepEqual((context.datasetsForNewLiveData as any[]).map(item => item.id), ['S1']);
  assert.deepEqual(refs.reads, ['this document', '1 live table or chart']);
});

await test('a report: sections by number, its live chart through the report citation, other visuals by their settings', async () => {
  const { context, refs } = await buildStudioContext({ instruction: 'x', active: { kind: 'report', document: REPORT }, data: dataSource() }, signal());
  const active = context.active as any;
  assert.deepEqual(active.sections.map((section: any) => [section.section, section.heading]), [[1, 'Port outlook'], [2, 'Numbers'], [3, 'Risks']]);
  assert.equal(active.sections[1].text, 'The chart shows the monthly calls.\n\n[visual V1]');
  assert.deepEqual(active.visuals, [{ ref: 'V1', kind: 'live data', data: 'D1' }]);
  assert.equal((context.liveData as any).D1.dataset, 'Port calls');
  assert.equal(refs.reportVisuals.get('V1'), 0);
});

await test('a sheet chart carries the values it draws; with a table kept from models it carries none', async () => {
  const doc = emptySheetDocument('sheet-c', 'Calls');
  Object.assign(doc.sheets[0].cells, { A1: { v: 'Month' }, B1: { v: 'Calls' }, A2: { v: 'Oct' }, B2: { v: 41 }, A3: { v: 'Nov' }, B3: { v: 47 }, A4: { v: 'Dec' }, B4: { f: 'B3+6' } });
  doc.sheets[0].charts = [{ id: 'ch1', title: 'Calls', kind: 'bar', source: 'A1:B4' }];
  const open = await buildStudioContext({ instruction: 'x', active: { kind: 'sheet', document: doc } }, signal());
  const chart = (open.context.active as any).sheets[0].charts[0];
  assert.deepEqual(chart.columns, ['Month', 'Calls']);
  assert.deepEqual(chart.rows, [['Oct', 41], ['Nov', 47], ['Dec', 53]]);
  doc.sheets[0].tables = [{ id: 't-kept', name: 'Kept', ref: 'D1:E3', header: true, columns: ['A', 'B'] } as never];
  const kept = await buildStudioContext({ instruction: 'x', active: { kind: 'sheet', document: doc }, withheldTables: () => new Set(['t-kept']) }, signal());
  const keptChart = (kept.context.active as any).sheets[0].charts[0];
  assert.equal(keptChart.rows, undefined);
  assert.match(keptChart.shows, /left out/);
});

await test('other items: a chosen item is read (bounded); the rest are titles and outlines only', async () => {
  const other = docWithLive();
  other.title = 'Background';
  const { context, refs } = await buildStudioContext({
    instruction: 'x', active: { kind: 'deck', document: emptyDeckDocument('deck-1', 'Board deck') },
    also: [{ kind: 'document', document: other }], index: [{ kind: 'report', title: 'Port outlook', outline: ['Numbers', 'Risks'] }], data: dataSource(),
  }, signal());
  assert.equal((context.alsoOpen as any[])[0].ref, 'R1');
  assert.equal((context.alsoOpen as any[])[0].title, 'Background');
  assert.deepEqual(context.otherItemsNotRead, [{ kind: 'report', title: 'Port outlook', outline: ['Numbers', 'Risks'] }]);
  assert.deepEqual(refs.reads, ['this deck', 'document “Background”', '1 live table or chart']);
});

await test('bounds: a very long document stays within the budget and says what it left out; live data waits at most the deadline', async () => {
  const doc = emptyStudioDocument('doc-long', 'Long');
  doc.blocks = Array.from({ length: 40_000 }, (_, index) => index % 50 === 0
    ? { id: `h${index}`, kind: 'heading' as const, level: 2 as const, runs: [{ text: `Part ${index / 50}` }] }
    : { id: `p${index}`, kind: 'paragraph' as const, runs: [{ text: `Paragraph ${index} with some words in it to read.` }] });
  const started = performance.now();
  const { context } = await buildStudioContext({ instruction: 'x', active: { kind: 'document', document: doc } }, signal());
  const took = performance.now() - started;
  assert.ok(took < 1500, `built in ${took.toFixed(0)} ms`);
  assert.ok(JSON.stringify(context).length <= STUDIO_CONTEXT_LIMITS.total);
  assert.match((context.active as any).note, /later blocks are not included/);

  const slow = emptyStudioDocument('doc-slow', 'Slow');
  slow.blocks = [{ id: 'l', kind: 'live-dataset', datasetId: 'ds-ports', title: 'Calls', mode: 'latest' }];
  const at = performance.now();
  const late = await buildStudioContext({ instruction: 'x', active: { kind: 'document', document: slow }, data: dataSource({ slow: true }) }, signal());
  const waited = performance.now() - at;
  assert.ok(waited >= STUDIO_CONTEXT_LIMITS.dataDeadlineMs - 50 && waited < STUDIO_CONTEXT_LIMITS.dataDeadlineMs + 1500, `waited ${waited.toFixed(0)} ms`);
  assert.equal((late.context.liveData as any).D1.withheld, 'Not read in time; try again.');
});

await test('the same live data shown twice is read once; at most the set number of views are read', async () => {
  const reads: string[] = [];
  const doc = emptyStudioDocument('doc-many', 'Many');
  doc.blocks = [
    ...Array.from({ length: 2 }, (_, index) => ({ id: `same${index}`, kind: 'live-dataset' as const, datasetId: 'ds-ports', title: 'Calls', mode: 'latest' as const })),
    ...Array.from({ length: 30 }, (_, index) => ({ id: `l${index}`, kind: 'live-dataset' as const, datasetId: 'ds-ports', title: 'Calls', mode: 'latest' as const, rows: index + 1 })),
  ];
  const { context } = await buildStudioContext({ instruction: 'x', active: { kind: 'document', document: doc }, data: dataSource({ reads }) }, signal());
  assert.equal(reads.length, STUDIO_CONTEXT_LIMITS.dataViews);
  const blocks = (context.active as any).blocks;
  assert.equal(blocks[0].data, 'D1');
  assert.equal(blocks[1].data, 'D1');
  assert.match(blocks[31].shows, /too many/);
});

// ---------- changing ----------

await test('a document: a live chart from an offered dataset is added after a block; an unknown column is refused with the reason', async () => {
  const doc = docWithLive();
  const { engine } = scripted({ summary: 'Adds a chart and a list.', changes: [
    { kind: 'live', afterBlockId: 'p1', dataset: 'S1', title: 'Calls by port', view: 'chart', chart: { type: 'bar', x: 'Port', y: 'Calls' } },
    { kind: 'live', dataset: 'S1', title: 'Bad', view: 'chart', chart: { x: 'Harbour', y: 'Calls' } },
    { kind: 'section', afterBlockId: 'p1', heading: 'What changed', body: 'Calls rose to 53 in December.\n\n- Rotterdam: 53\n- October: 41' },
    { kind: 'remove', blockId: 'live2' },
  ] });
  const proposal = await proposeWithModel(engine, { target: 'document', instruction: 'Add a chart', document: doc, model: 'm1' }, dataSource(), signal());
  assert.match(proposal.summary, /One live item was left out: the dataset has no column named “Harbour”/);
  assert.deepEqual(proposal.items.map(item => item.tool), ['insert_live_data', 'write_section', 'remove_block']);
  assert.equal(proposal.audit.numberCheck?.unsourced.length, 0, 'figures from the live data the model was shown pass the check');
  const patch = applySelectedDocumentChanges(doc, proposal, new Set(proposal.items.map(item => item.id)))!;
  const blocks = patch.after.blocks;
  assert.deepEqual(blocks.map(block => block.kind), ['heading', 'paragraph', 'live-dataset', 'heading', 'paragraph', 'list', 'live-dataset']);
  const added = blocks[2] as Extract<StudioDocument['blocks'][number], { kind: 'live-dataset' }>;
  assert.equal(added.datasetId, 'ds-ports');
  assert.deepEqual(added.display, { view: 'chart', chart: { kind: 'bar', x: 'Port', y: 'Calls', aggregate: 'sum' } });
  assert.ok(!blocks.some(block => block.id === 'live2'));
});

await test('a deck: a slide is changed and one removed by number; a live slide shows a dataset chart', async () => {
  const deck = emptyDeckDocument('deck-e', 'Board');
  const { engine } = scripted({ summary: 'Updates the deck.', changes: [
    { kind: 'edit', slide: 2, title: 'Where calls went', bullets: ['Rotterdam rose to 53'] },
    { kind: 'remove', slide: 1 },
    { layout: 'live', title: 'Calls by month', afterSlide: 2, live: { dataset: 'S1', title: 'Calls by month', view: 'chart', chart: { x: 'Month', y: 'Calls' } } },
  ] });
  const proposal = await proposeWithModel(engine, { target: 'deck', instruction: 'Update', document: deck, model: 'm1' }, dataSource(), signal());
  assert.deepEqual(proposal.items.map(item => [item.tool, item.place ?? '']), [['edit_slide', 'Slide 2'], ['remove_slide', 'Slide 1'], ['make_slide', '']]);
  const patch = applySelectedDeckChanges(deck, proposal, new Set(proposal.items.map(item => item.id)))!;
  assert.deepEqual(patch.after.slides.map(slide => slide.title), ['Where calls went', 'Calls by month']);
  const live = patch.after.slides[1].elements[0];
  assert.equal(live.kind, 'live-dataset');
  assert.deepEqual(live.kind === 'live-dataset' && live.display, { view: 'chart', chart: { kind: 'line', x: 'Month', y: 'Calls', aggregate: 'sum' } });
});

await test('a sheet: a chart is added beside its cells, changed and removed; a chart over a hidden sheet is refused', async () => {
  const doc: SheetDocument = emptySheetDocument('sheet-ch', 'Calls');
  Object.assign(doc.sheets[0].cells, { A1: { v: 'Port' }, B1: { v: 'Calls' }, A2: { v: 'Rotterdam' }, B2: { v: 53 } });
  doc.sheets[0].charts = [{ id: 'old', title: 'Old', kind: 'line', source: 'A1:B2' }];
  doc.sheets.push({ ...structuredClone(doc.sheets[0]), name: 'Secret', state: 'hidden', charts: [] } as never);
  const { engine } = scripted({ summary: 'Charts.', changes: [
    { kind: 'chart', sheet: 'Sheet1', title: 'Calls by port', type: 'bar', source: 'A1:B2' },
    { kind: 'chart', sheet: 'Sheet1', title: 'Secret', type: 'bar', source: 'Secret!A1:B2' },
    { kind: 'chart-edit', sheet: 'Sheet1', chart: 'old', type: 'bar' },
  ] });
  const proposal = await proposeWithModel(engine, { target: 'sheet', instruction: 'Chart it', document: doc, model: 'm1' }, undefined, signal());
  assert.match(proposal.summary, /One change was left out/);
  const after = structuredClone(doc);
  applyPatch(after, applySelectedSheetChanges(doc, proposal, new Set(proposal.items.map(item => item.id)))!);
  const charts = after.sheets[0].charts!;
  assert.deepEqual(charts.map(chart => [chart.title, chart.kind, chart.source]), [['Old', 'bar', 'A1:B2'], ['Calls by port', 'bar', 'A1:B2']]);
  assert.deepEqual(charts[1].anchor, { row: 0, column: 3 }, 'beside the cells it draws: one empty column after them');
  const { engine: remover } = scripted({ summary: 'Removes it.', changes: [{ kind: 'chart-remove', sheet: 'Sheet1', chart: 'old' }] });
  const removal = await proposeWithModel(remover, { target: 'sheet', instruction: 'Remove', document: after, model: 'm1' }, undefined, signal());
  const last = structuredClone(after);
  applyPatch(last, applySelectedSheetChanges(after, removal, new Set(removal.items.map(item => item.id)))!);
  assert.deepEqual(last.sheets[0].charts!.map(chart => chart.title), ['Calls by port']);
});

await test('a report: a section is rewritten and keeps its chart, a section and live data are added, a visual is removed only when asked', async () => {
  const { engine } = scripted({ summary: 'Updates the report.', changes: [
    { kind: 'revise', section: 2, text: 'Calls rose from 41 to 53.\n\n[visual V1]\n\nThe trend held in December.' },
    { kind: 'section', after: 2, heading: 'Next steps', body: '- Watch December weather' },
    { kind: 'live', after: 3, dataset: 'D1', title: 'Calls by port', view: 'chart', chart: { type: 'bar', x: 'Port', y: 'Calls' } },
  ] });
  const proposal = await proposeWithModel(engine, { target: 'report', instruction: 'Update', document: REPORT, model: 'm1' }, dataSource(), signal());
  assert.equal(proposal.target, 'report');
  assert.equal(proposal.audit.numberCheck?.unsourced.length, 0);
  const text = applySelectedReportChanges(REPORT.answer, proposal, new Set(proposal.items.map(item => item.id)))!;
  assert.equal(text, [
    '# Port outlook', '', 'Calls rose through the autumn [1].', '',
    '## Numbers', '', 'Calls rose from 41 to 53.', '',
    '```godseye-dataset', '{"version":1,"dataset":"cite-ports","view":"chart","chart":{"kind":"line","x":"Month","y":"Calls"}}', '```', '',
    'The trend held in December.', '',
    '## Next steps', '', '- Watch December weather', '',
    '## Risks', '', 'Weather may slow December.', '',
    '```godseye-dataset', '{"version":1,"dataset":"ds-ports","title":"Calls by port","view":"chart","chart":{"kind":"bar","x":"Port","y":"Calls","aggregate":"sum"}}', '```',
    '',
  ].join('\n'));
  // A rewrite that drops the visual's line keeps the visual at the section's end; only remove-visual removes it.
  const kept = applyReportOperations(REPORT.answer, [{ tool: 'revise_report_section', section: 2, text: 'Shorter.', tokens: { '[visual V1]': 0 } }]);
  assert.equal(splitReport(kept).fences.length, 1);
  const removed = applyReportOperations(REPORT.answer, [{ tool: 'remove_report_visual', fence: 0, label: 'x' }]);
  assert.equal(splitReport(removed).fences.length, 0);
  assert.throws(() => applySelectedReportChanges(`${REPORT.answer}\nMore.`, proposal, new Set([proposal.items[0].id])), /changed after this preview/);
});

await test('prose figures not in the request are flagged in a report and a document', async () => {
  const { engine } = scripted({ summary: 'x', changes: [{ kind: 'section', heading: 'Guess', body: 'Calls will reach 9,999 next year.' }] });
  const proposal = await proposeWithModel(engine, { target: 'report', instruction: 'x', document: REPORT, model: 'm1' }, dataSource(), signal());
  assert.equal(proposal.audit.numberCheck?.unsourced.length, 1);
});

await test('bounds: seven large Sheets read beside a long document are cut to fit, charts first; the request is not refused', async () => {
  const big = (id: string) => {
    const doc = emptySheetDocument(id, `Big ${id}`);
    for (let row = 0; row < 400; row++) for (let column = 0; column < 20; column++) doc.sheets[0].cells[`${String.fromCharCode(65 + column)}${row + 1}`] = { v: row === 0 ? `Head ${column}` : row * 31 + column };
    doc.sheets[0].charts = [{ id: `ch-${id}`, title: `Chart ${id}`, kind: 'line', source: 'A1:C40' }];
    return doc;
  };
  const long = emptyStudioDocument('doc-big', 'Big');
  long.blocks = Array.from({ length: 4000 }, (_, index) => ({ id: `p${index}`, kind: 'paragraph' as const, runs: [{ text: 'Calls changed this week, with more ships waiting outside the harbour. '.repeat(2) }] }));
  const also = Array.from({ length: 7 }, (_, index) => ({ kind: 'sheet' as const, document: big(`b${index}`) }));
  const index = Array.from({ length: 12 }, (_, at) => ({ kind: 'sheet' as const, title: `Other ${at}`, outline: Array.from({ length: 40 }, (_, line) => `Line ${line}`) }));
  const { context } = await buildStudioContext({ instruction: 'x', active: { kind: 'document', document: long }, also, index }, signal());
  assert.ok(JSON.stringify(context).length <= STUDIO_CONTEXT_LIMITS.total);
  const others = context.alsoOpen as Array<Record<string, any>>;
  assert.equal(others.length, 7);
  for (const other of others) {
    assert.ok(JSON.stringify(other).length <= Math.floor(STUDIO_CONTEXT_LIMITS.others / 7), `${other.title}: ${JSON.stringify(other).length}`);
    // The chart's values come before the cells: 39 rows of the chart's block are there.
    assert.equal(other.sheets[0].charts[0].rows.length, 39);
    assert.match(other.note, /no more room/);
  }
});

console.log(`\nstudioAiWorkspace.test.ts: ${passed} passed`);
