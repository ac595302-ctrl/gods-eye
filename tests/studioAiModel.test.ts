import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { ResearchEngine, ResearchEngineRun, ResearchEngineStatus } from '../src/shared/externalResearch';
import { emptySheetDocument } from '../src/platform/sheets/shared/sheetDocument';
import { emptyStudioDocument, newDocBlockId } from '../src/platform/documents/shared/docModel';
import { emptyDeckDocument } from '../src/platform/decks/shared/deckModel';
import { proposeWithModel, sheetModelContext } from '../src/platform/studio-ai/server/studioAiModel';
import { registerStudioAiRoutes } from '../src/platform/studio-ai/server/studioAiRoutes';

/**
 * AI Assist with a model (F-407 C4): what the model may read, how its answer is checked, and the route's guards.
 * The model is a scripted stand-in: no real model runs. Expected values are written out by hand.
 */

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}

/** A stand-in engine that records what it was sent and answers with a fixed text. */
function scripted(answer: string) {
  const sent: ResearchEngineRun[] = [];
  const engine = { id: 'codex', run: async (input: ResearchEngineRun) => { sent.push(input); return answer; } } as unknown as ResearchEngine;
  return { engine, sent };
}

await test('a sheet: the model never reads hidden rows or a table kept from models, and cannot write into it', async () => {
  const doc = emptySheetDocument('sheet-ai-1', 'Ports');
  const sheet = doc.sheets[0];
  sheet.cells.A1 = { v: 'Port' }; sheet.cells.B1 = { v: 'Calls' };
  sheet.cells.A2 = { v: 'Rotterdam' }; sheet.cells.B2 = { v: 12 };
  sheet.cells.A3 = { v: 'Secret row' }; sheet.cells.B3 = { v: 99 };
  sheet.rows = { '2': { hidden: true } };
  sheet.cells.D1 = { v: 'Private' }; sheet.cells.D2 = { v: 'kept-value-7731' };
  sheet.tables = [{ id: 't-private', name: 'Private', ref: 'D1:D2', header: true, columns: ['Private'] }];

  const context = JSON.stringify(sheetModelContext(doc, new Set(['t-private'])));
  assert.ok(context.includes('Rotterdam'));
  assert.ok(!context.includes('Secret row'), 'a hidden row was sent');
  assert.ok(!context.includes('kept-value-7731'), 'a withheld table was sent');
  assert.ok(context.includes('1 table left out'));

  const { engine, sent } = scripted(JSON.stringify({
    summary: 'Adds a total of the calls.',
    changes: [{ sheet: 'Sheet1', cells: { A4: { v: 'Total' }, B4: { f: '=SUM(B2:B3)' }, D2: { v: 'overwrite' } } }],
  }));
  const proposal = await proposeWithModel(engine, { target: 'sheet', instruction: 'Add a total', document: doc, model: 'm1', effort: 'low', withheldTables: new Set(['t-private']) }, undefined, new AbortController().signal);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].model, 'm1');
  assert.equal(sent[0].effort, 'low');
  assert.deepEqual(sent[0].tools, []);
  assert.equal(sent[0].capabilityProfile, 'source-structuring');
  assert.ok(!sent[0].prompt.includes('kept-value-7731'));
  const cells = proposal.items.flatMap(item => (item.operation.tool === 'set_cells' ? Object.keys(item.operation.cells) : []));
  assert.deepEqual(cells.sort(), ['A4', 'B4']);
  const formula = proposal.items.find(item => item.operation.tool === 'set_cells' && 'B4' in item.operation.cells)!.operation;
  assert.equal(formula.tool === 'set_cells' && formula.cells.B4.f, 'SUM(B2:B3)', 'the leading = is removed');
  assert.equal(proposal.audit.formulaAudit?.ok, true);
});

await test('a document: a citation to an address the document does not have is left out, and the preview says so', async () => {
  const doc = emptyStudioDocument('doc-ai-1', 'Port memo');
  const para = { id: newDocBlockId(), kind: 'paragraph' as const, runs: [{ text: 'Calls rose to 12 (see https://example.test/ports).' }] };
  doc.blocks.push(para);
  const { engine } = scripted(JSON.stringify({
    summary: 'Adds a summary with one citation.',
    changes: [
      { kind: 'section', heading: 'Summary', body: 'Calls rose to 12.' },
      { kind: 'citation', label: 'Port data', url: 'https://example.test/ports' },
      { kind: 'citation', label: 'Invented source', url: 'https://made-up.test/report' },
      { kind: 'revise', blockId: 'no-such-block', text: 'x' },
    ],
  }));
  const proposal = await proposeWithModel(engine, { target: 'document', instruction: 'Summarize', document: doc, model: 'm1' }, undefined, new AbortController().signal);
  const tools = proposal.items.map(item => item.operation.tool);
  assert.deepEqual(tools, ['write_section', 'add_citation']);
  const citation = proposal.items[1].operation;
  assert.equal(citation.tool === 'add_citation' && citation.url, 'https://example.test/ports');
  assert.match(proposal.summary, /One citation was left out/);
});

await test('web research (16 Dec 2026): only pages the engine opened may be cited; private evidence keeps search off', async () => {
  const doc = emptyStudioDocument('doc-ai-web', 'Fixtures');
  const answer = JSON.stringify({
    summary: 'Adds the fixture list with its source.',
    changes: [
      { kind: 'section', heading: 'Fixtures', body: 'Home side plays on Saturday.' },
      { kind: 'citation', label: 'League fixtures', url: 'https://league.test/fixtures' },
      { kind: 'citation', label: 'Named but never opened', url: 'https://other.test/page' },
    ],
  });
  const sent: ResearchEngineRun[] = [];
  const engine = { id: 'codex', run: async (input: ResearchEngineRun) => {
    sent.push(input);
    input.onNativeWebSearch?.({ id: 's1', tool: 'web_search', summary: 'league fixtures', state: 'completed' });
    input.onNativeWebCitation?.({ id: 'W1', provider: 'news', remoteId: 'native-web:1', title: 'Fixtures | League', url: 'https://league.test/fixtures' });
    return answer;
  } } as unknown as ResearchEngine;
  const proposal = await proposeWithModel(engine, { target: 'document', instruction: 'List the fixtures', document: doc, model: 'm1', webResearch: true }, undefined, new AbortController().signal);
  assert.equal(sent[0].capabilityProfile, 'studio-assist');
  assert.equal(sent[0].allowNativeWebSearch, true);
  assert.match(sent[0].developerInstructions ?? '', /Web research is on/);
  assert.deepEqual(proposal.items.map(item => item.operation.tool), ['write_section', 'add_citation']);
  const cited = proposal.items[1].operation;
  assert.equal(cited.tool === 'add_citation' && cited.url, 'https://league.test/fixtures', 'an opened page may be cited');
  assert.deepEqual(proposal.web, { searches: 1, pages: [{ url: 'https://league.test/fixtures', title: 'Fixtures | League' }] });
  assert.match(proposal.summary, /One citation was left out/, 'a page the model only named is not cited');

  const off = scripted(JSON.stringify({ summary: 'Revises the opening.', changes: [{ kind: 'revise', section: 0, text: 'Shorter opening.' }] }));
  const report = { id: 'r-1', title: 'Brief', answer: 'Opening text [1].', citations: [{ id: '1', title: 'A retained record', provider: 'memory', remoteId: 'memory:abc' }] };
  const kept = await proposeWithModel(off.engine, { target: 'report', instruction: 'Tighten it', document: report, model: 'm1', webResearch: true }, undefined, new AbortController().signal);
  assert.equal(off.sent[0].capabilityProfile, 'source-structuring');
  assert.equal(off.sent[0].allowNativeWebSearch, undefined);
  assert.equal(kept.web, undefined);
  assert.match(kept.webOff ?? '', /cites Memory records/);
});

await test('a deck: a slide is built from the model\'s own words, with no figures it did not give', async () => {
  const deck = emptyDeckDocument('deck-ai-1', 'Ports');
  const { engine } = scripted('```json\n' + JSON.stringify({
    summary: 'Adds one figures slide.',
    changes: [{ afterSlide: 1, layout: 'metrics', title: 'Port calls', metrics: [{ label: 'Calls', value: '12' }] }],
  }) + '\n```');
  const proposal = await proposeWithModel(engine, { target: 'deck', instruction: 'Figures slide', document: deck, model: 'm1' }, undefined, new AbortController().signal);
  const op = proposal.items[0].operation;
  assert.equal(op.tool, 'make_slide');
  if (op.tool !== 'make_slide') return;
  assert.equal(op.afterSlideIndex, 0);
  assert.equal(op.slide.title, 'Port calls');
  const metrics = op.slide.elements.filter(element => element.kind === 'metric');
  assert.equal(metrics.length, 1);
  assert.deepEqual(metrics.map(m => m.kind === 'metric' && [m.label, m.value]), [['Calls', '12']]);
});

await test('a wrong or empty answer proposes nothing, with a plain reason', async () => {
  const doc = emptyStudioDocument('doc-ai-2', 'Memo');
  await assert.rejects(
    proposeWithModel(scripted('Sure! Here is a summary.').engine, { target: 'document', instruction: 'x', document: doc, model: 'm1' }, undefined, new AbortController().signal),
    (error: Error & { status?: number }) => error.status === 502 && /expected form/.test(error.message),
  );
  await assert.rejects(
    proposeWithModel(scripted(JSON.stringify({ summary: 'The document has no figures to summarize.', changes: [] })).engine, { target: 'document', instruction: 'x', document: doc, model: 'm1' }, undefined, new AbortController().signal),
    (error: Error & { status?: number }) => error.status === 422 && /no figures to summarize/.test(error.message),
  );
});

await test('a report revoked while waiting for model status or context never reaches the engine', async () => {
  const status = { id: 'codex', installed: true, authenticated: true,
    models: [{ id: 'm1', name: 'M1', efforts: ['low'], defaultEffort: 'low' }] } as ResearchEngineStatus;
  const { engine, sent } = scripted(JSON.stringify({ summary: 'Revises the opening.',
    changes: [{ kind: 'revise', section: 0, text: 'Shorter opening.' }] }));
  const mapPins = [{ objectId: 'wmobj_' + '8'.repeat(24), revision: 7,
    sources: [{ sourceId: 'wm_app_data_world-map-views_' + crypto.randomUUID(), version: 'd'.repeat(64) }] }];
  const mapArticles = [{ articleId: 'news_article_a', revisionId: 'news_revision_a' }];
  const document = { id: 'watch', title: 'Harbour', answer: 'Opening text.', citations: [], mapPins, mapArticles };
  let revokeAt = '', allowed = true;
  const calls: string[] = [], grants: unknown[] = [];
  const app = express();
  registerStudioAiRoutes(app, {
    mutate: (_req, _res, next) => next(),
    authorizeReport: async (pins, purpose, _signal, articles) => {
      calls.push('grant');
      grants.push({ pins, purpose, articles });
      if (!allowed) throw Error('Withdrawn');
    },
    research: {
      status: async () => {
        calls.push('status');
        await new Promise<void>(resolve => setImmediate(resolve));
        if (revokeAt === 'status') allowed = false;
        return { engines: [status] };
      },
      engine: () => engine,
    },
    datasets: { refusal: () => null, resolve: () => undefined, view: async () => { throw Error('no data'); }, sheetTables: () => [],
      catalog: () => { calls.push('context'); if (revokeAt === 'context') allowed = false; return []; } },
  });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/studio-ai/propose`;
  try {
    for (revokeAt of ['status', 'context', 'never']) {
      allowed = true;
      calls.length = grants.length = 0;
      const res = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ target: 'report', prompt: 'Shorten', document, engine: 'codex', model: 'm1' }) });
      assert.deepEqual(calls, ['grant', 'status', 'context', 'grant']);
      const expected = { pins: mapPins, purpose: 'model', articles: mapArticles };
      assert.deepEqual(grants, [expected, expected]);
      if (revokeAt !== 'never') {
        assert.equal(res.status, 403);
        assert.match((await res.json() as { error: string }).error, /Nothing was sent/);
        assert.equal(sent.length, 0);
      } else {
        assert.equal(res.status, 200);
        assert.equal(sent.length, 1);
        assert.doesNotMatch(sent[0].prompt, /wmobj_|news_revision_a|wm_app_data/);
      }
    }
  } finally {
    server.close();
  }
});

await test('the route: agent keys are refused, a missing model is refused, and a valid request returns a preview', async () => {
  const status: ResearchEngineStatus = { id: 'codex', installed: true, authenticated: true, models: [{ id: 'm1', name: 'M1', efforts: ['low'], defaultEffort: 'low' }] } as ResearchEngineStatus;
  const { engine, sent } = scripted(JSON.stringify({ summary: 'Adds a slide.', changes: [{ layout: 'title-body', title: 'Next', bullets: ['One'] }] }));
  const app = express();
  let modelAllowed = false;
  registerStudioAiRoutes(app, {
    authorizeReport: async () => { if (!modelAllowed) throw Error('Local only'); },
    mutate: (_req, _res, next) => next(),
    research: { status: async () => ({ engines: [status] }), engine: () => engine },
    datasets: { refusal: () => null, resolve: () => undefined, view: async () => { throw Error('no data'); }, catalog: () => [], sheetTables: () => [] },
  });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/studio-ai/propose`;
  const body = { target: 'deck', prompt: 'Add a slide', document: emptyDeckDocument('deck-route', 'Deck'), engine: 'codex', model: 'm1', effort: 'low' };
  const post = (payload: unknown, headers: Record<string, string> = {}) => fetch(base, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(payload) });
  try {
    const agent = await post(body, { authorization: 'Bearer gek_v1.example' });
    assert.equal(agent.status, 403);
    const protectedReport = { id: 'map', title: 'Test watch', answer: 'Saved check', citations: [],
      mapPins: [{ objectId: 'wmobj_' + '7'.repeat(24), revision: 4, sources: [
        { sourceId: 'wm_app_data_world-map-views_' + crypto.randomUUID(), version: 'e'.repeat(64) },
      ] }],
    };
    assert.equal((await post({ ...body, target: 'report', document: protectedReport })).status, 403);
    assert.equal((await post({ ...body, also: [{ kind: 'report', document: protectedReport }] })).status, 403);
    modelAllowed = true;
    const crossItem = await post({ ...body, also: [{ kind: 'report', document: protectedReport }] });
    assert.equal(crossItem.status, 403);
    assert.match((await crossItem.json() as { error: string }).error, /edit another item/);
    const unknown = await post({ ...body, model: 'not-there' });
    assert.equal(unknown.status, 409);
    assert.equal(sent.length, 0, 'no model ran for a refused request');
    const ok = await post(body);
    assert.equal(ok.status, 200);
    const answer = await ok.json() as { proposal: { items: unknown[] }; model: string };
    assert.equal(answer.proposal.items.length, 1);
    assert.equal(answer.model, 'm1');
    assert.equal(sent.length, 1);
  } finally {
    server.close();
  }
});

await test('a sheet: a far cell is read without the empty cells before it; formula results stay out while a table is withheld; hidden places take no write', async () => {
  const doc = emptySheetDocument('sheet-ai-far', 'Far');
  const sheet = doc.sheets[0];
  sheet.cells.A1 = { v: 'Calls' }; sheet.cells.A2 = { v: 40 };
  sheet.cells.XFD1048576 = { v: 'far-away-5521' };
  const started = Date.now();
  const far = JSON.stringify(sheetModelContext(doc));
  assert.ok(Date.now() - started < 2000, 'the context walked the empty rectangle');
  assert.ok(far.includes('far-away-5521'));

  const kept = emptySheetDocument('sheet-ai-sum', 'Totals');
  const ks = kept.sheets[0];
  ks.cells.A1 = { v: 'Amount' }; ks.cells.A2 = { v: 6100 }; ks.cells.A3 = { v: 1300 };
  ks.cells.A5 = { f: 'SUM(A2:A3)' };
  ks.cells.C1 = { v: 'Open' }; ks.cells.C2 = { v: 5 }; ks.cells.C3 = { f: 'C2*2' };
  ks.tables = [{ id: 't-kept', name: 'Kept', ref: 'A1:A3', header: true, columns: ['Amount'] }];
  const withheld = sheetModelContext(kept, new Set(['t-kept']));
  const text = JSON.stringify(withheld);
  assert.ok(!text.includes('7400'), 'a total of the withheld table reached the model');
  assert.ok(text.includes('SUM(A2:A3)'), 'the formula itself is still shown');
  assert.ok(!text.includes('"v":10'), 'formula results are left out while a table is withheld');
  assert.ok(text.includes('Formula results are left out'));
  const open = JSON.stringify(sheetModelContext(kept));
  assert.ok(open.includes('7400'), 'without a withheld table, results are sent');

  const hidden = emptySheetDocument('sheet-ai-hidden', 'Hidden');
  hidden.sheets[0].cells.A1 = { v: 'Input' };
  hidden.sheets[0].rows = { '4': { hidden: true } };
  hidden.sheets[0].columns = { '3': { hidden: true } };
  hidden.sheets.push({ ...structuredClone(hidden.sheets[0]), id: 'sh-2', name: 'Inputs', state: 'hidden', rows: {}, columns: {} });
  const { engine } = scripted(JSON.stringify({
    summary: 'Writes values.',
    changes: [
      { sheet: 'Sheet1', cells: { A5: { v: 'into a hidden row' }, D1: { v: 'into a hidden column' }, B2: { v: 'visible' } } },
      { sheet: 'Inputs', cells: { A1: { v: 'into a hidden sheet' } } },
    ],
  }));
  const proposal = await proposeWithModel(engine, { target: 'sheet', instruction: 'Fill it', document: hidden, model: 'm1' }, undefined, new AbortController().signal);
  const written = proposal.items.flatMap(item => (item.operation.tool === 'set_cells' ? Object.keys(item.operation.cells).map(address => `${item.operation.tool === 'set_cells' ? item.operation.sheet : ''}!${address}`) : []));
  assert.deepEqual(written, ['Sheet1!B2']);
});

console.log(`\nstudioAiModel.test.ts: ${passed} passed`);
process.exit(0);
