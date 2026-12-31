import assert from 'node:assert/strict';
import express from 'express';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { reportEvidenceRecordIds } from '../src/features/report-studio/runtime/reportContext';
import { buildUniversalHandoffLaunch } from '../src/shared/universalHandoff';

/** What a workflow keeps in Memory names the exact records that it was made from (F-015): the app's own services against the
 * real Memory and market stores, over HTTP. Only what comes from outside is a fixture; no network and no model. */
const root = mkdtempSync(path.join(tmpdir(), 'ge-flow-lineage-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORKSPACE_DB: path.join(root, 'workspace.sqlite') });
const [{ IntelRuntimeStore }, { registerIntelRuntimeRoutes }, { AlcoMarketStore }, { retainMarketReadEvidence }] = await Promise.all([import('../src/platform/memory/server/intelRuntimeStore'), import('../src/features/intel-search/server/runtime/intelRuntimeRoutes'), import('../src/features/stock-desk/server/market/store'), import('../src/features/stock-desk/server/market/workspaceMemory')]);
const { registerReaderSourceSnapshotRoute } = await import('../src/features/article-reader/server/sourceSnapshotRoute'), { readAnalyticsWorkflowOutput, readAnalyticsWorkflowPublisherOriginal } = await import('../src/features/analytics/server/workflowOutput'), { resolveUniversalHandoff } = await import('../src/platform/memory/server/universalHandoff');
const store = new IntelRuntimeStore(path.join(root, 'workspace.sqlite')), market = new AlcoMarketStore(path.join(root, 'market.sqlite')), app = express();
app.use(express.json({ limit: '5mb' }));
let memoryDown = false, flowRequest: any = null, staleBody=false;
let page = 'The complete text of the page, as it was read for this run.';
registerReaderSourceSnapshotRoute(app, { memory: store, mutate: (_req, _res, next) => next(), capture: async source => ({ title: source.title, content: page, htmlContent: `<p>${page}</p>`, excerpt: 'Fixture', byline: '', siteName: source.publisher, length: page.length, sourceUrl: source.url, extractionMethod: 'readability' }) } as never);
registerIntelRuntimeRoutes(app, { store, requireLocalMutation: (_req, _res, next) => next(), requireSensitiveRead: (_req, _res, next) => next() });
const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', () => resolve()));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`, realFetch = globalThis.fetch, asked: string[] = [];
let price = 41.2, refuse = false, away = false, sent: any[] = [];
const quote = (symbol: string) => ({ symbol, c: price, d: 2.5, dp: 6.46, h: 41.9, l: 38.6, o: 38.8, pc: 38.7, v: 1_200_000, marketTimestamp: 1_793_000_000, source: 'Fixture quotes' });
const inbox = { rows: [{ id: 'mail-1', app: 'gmail', kind: 'mail', title: 'Supplier notice', text: 'PRIVATE BODY', from: { name: 'A person' }, place: { name: 'Inbox' }, at: Date.now() }], states: [{ app: 'gmail', connected: true }] };
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input), base), body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined; asked.push(url.pathname);
  if (url.pathname === '/api/alco/market/retain-read') { if (refuse) return Response.json({ error: 'Store unavailable' }, { status: 503 }); try { return Response.json(retainMarketReadEvidence(body, market, store)); } catch (error) { return Response.json({ error: String(error) }, { status: 400 }); } }
  if(staleBody&&url.pathname.endsWith('/source-data'))return Response.json({feature:'automation-artifacts',id:'other',content:{text:'stale'}});
  if (memoryDown && url.pathname === '/api/news/canonical/handoff') return Response.json({ error: 'Provider busy' }, { status: 503 });
  if (url.pathname === '/api/tools/flows/answer') { flowRequest = body; return Response.json({ answer: 'Checked [1]', used: body.items.length }); }
  if (away && url.pathname === '/api/world-memory/handoff') return Response.json({ error: 'Memory is busy.' }, { status: 503 });
  if (url.pathname === '/api/alco/market/quotes') return Response.json(Object.fromEntries((url.searchParams.get('symbols') || '').split(',').map(symbol => [symbol, quote(symbol)])));
  if (url.pathname.endsWith('/flows')) return Response.json(Object.fromEntries((url.searchParams.get('symbols') || '').split(',').map(symbol => [symbol, { symbol, latest: { date: '2026-12-18', volume: 9_000_000, close: 41.2, volumeVsAverage: 3.2, rationale: ['Three times its normal volume.'] } }])));
  if (url.pathname.includes('/inbox')) return Response.json(inbox);
  if (url.pathname === '/api/world-memory/ingest-v2') sent.push(body);
  return realFetch(url, init);
}) as typeof fetch;
// The stores load without a window, as in the app's own tests; the services then get one.
const { appFlowServices: services } = await import('../src/features/automation/runtime/flowServices');
const listeners = new EventTarget(), kept = new Map<string, string>(), storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) };
Object.assign(globalThis, { localStorage: storage, sessionStorage: storage, document: { hidden: false, visibilityState: 'visible', hasFocus: () => true, addEventListener() {}, removeEventListener() {} } });
Object.defineProperty(globalThis, 'window', { configurable: true, value: Object.assign(Object.create(globalThis), { localStorage: storage, addEventListener: listeners.addEventListener.bind(listeners), removeEventListener: listeners.removeEventListener.bind(listeners), dispatchEvent: listeners.dispatchEvent.bind(listeners), setTimeout, clearTimeout, setInterval, clearInterval, location: { origin: base } }) });
// Node has no IndexedDB: the journal of unsent saves keeps its promise in a plain map here. Its own tests run in a browser.
const { WorldMemoryDeliveryJournal } = await import('../src/features/unified-memory/runtime/worldMemoryDeliveryJournal'), staged = new Map<string, string>();
Object.assign(WorldMemoryDeliveryJournal.prototype, { stage: async (packet: { id?: string }, token: string) => void staged.set(packet.id!, token), ownership: async (id: string) => staged.get(id), complete: async (id: string) => void staged.delete(id), cancel: async (id: string) => void staged.delete(id), requireRecovery: async () => undefined, status: async () => ({ items: 0, bytes: 0, ids: [], failureCounts: {} }), recover: async () => [] });
const signal = new AbortController().signal;
const count = () => (store as any).db.prepare('SELECT COUNT(*) n FROM intel_world_memory_sources').get().n as number;
type Item = import('../src/features/automation/runtime/flowModel').FlowItem;
const admit = (name: string): Item => { const result = store.ingestCanonicalNewsObservation({ provider: 'Qualification', producerId: name, url: `https://example.test/${name}`, title: `Harbor flood barrier ${name}`, summary: 'Source-backed inspection and repairs.', content: 'Source-backed inspection and repairs. '.repeat(30), publisher: 'Qualification News', publishedAt: '2026-10-29T15:00:00Z', topic: 'WORLD' } as never); store.reviewCanonicalNewsProjection(result.projection.id, { decision: 'approve', reason: 'Synthetic test.' } as never); store.promoteCanonicalNewsProjection(result.projection.id); return { id: `story:example.test/${name}`, kind: 'article', title: `Harbor flood barrier ${name}`, url: `https://example.test/${name}`, at: '2026-10-29T15:00:00Z', source: 'Qualification News', memory: { articleId: result.article.id, revisionId: result.revision.id } }; };
const handoff = (objectId: string, destination: string, intent = 'open') => resolveUniversalHandoff(store, { version: 1, origin: 'files', destination, intent, records: [{ objectId }] } as never) as { ok: boolean; status?: number; value: { items: any[] } };
const locator = (objectId: string) => { const open = handoff(objectId, 'analytics'); assert.ok(open.ok && open.value.items[0].analyticsWorkflow, 'the saved results open in Analytics with what they were made from'); return open.value.items[0].analyticsWorkflow; };
const idOf = (saved: { made?: { id: string }[] }) => saved.made![0].id, parents = (objectId: string) => (store.getWorldMemoryObject(objectId)!.metadata.parentRecords as { objectId: string }[]).map(parent => parent.objectId);
const saveSet = (id: string, items: Item[]) => services.saveRecords({ id, title: `Set ${id}`, summary: 'Results', markdown: 'Results', items }, signal);
const { findRetainedAppRecord, listRetainedAppRecords, receiveAppRecord } = await import('../src/platform/memory/adapter/appDataReceiver');
const warn = console.warn; console.warn = () => undefined;
try {
  // Stories: the exact revision that the run found, and the complete page that it read.
  const a = await services.readPage({ url: 'https://example.test/first', item: admit('first') }, true, signal), b = admit('second');
  assert.match(a.text!, /^The complete text of the page/);
  asked.length = 0; const set = await saveSet('run1.save', [a, b]), setId = idOf(set), at = locator(setId), before = readAnalyticsWorkflowOutput(store, at);
  assert.equal(asked.filter(path => path === '/api/news/canonical/handoff').length, 1, 'one request for the stories');
  assert.equal(set.waiting, false); assert.equal(store.getWorldMemoryObject(setId)!.subtype, 'automation_artifact');
  assert.deepEqual(before.inputs.map(input => [input.title, input.changed]).sort(), [['Harbor flood barrier first', false], ['Harbor flood barrier second', false]]);
  const own = sent.at(-1);
  staleBody=true;
  try{await assert.rejects(saveSet('stale.readback',[b]),/exact workflow result/);}
  finally{staleBody=false;}
  const read = before.inputs.find(input => input.publisherOriginal)!; assert.equal(read.objectId, a.memory!.objectId);
  assert.equal(before.inputs.filter(input => input.publisherOriginal).length, 1, 'only the page that was read');
  page = 'A later text of the same page.'; await services.readPage({ url: 'https://example.test/first', item: a }, true, signal);
  assert.match(readAnalyticsWorkflowPublisherOriginal(store, at, read.objectId).text, /as it was read for this run/, 'a later reading does not take its place');
  assert.throws(() => readAnalyticsWorkflowPublisherOriginal(store, at, 'another-record'), /No complete publisher original/);
  // The server checks what the window says about it.
  const other = (change: object) => realFetch(`${base}/api/world-memory/ingest-v2`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...own, idempotencyKey: `${own.idempotencyKey}-other`, packet: { ...own.packet, id: `${own.packet.id}-other`, metadata: { ...own.packet.metadata, ...change } } }) });
  const original = own.packet.metadata.automationPublisherOriginals[0];
  assert.equal((await other({ automationPublisherOriginals: [{ ...original, sha256: 'a'.repeat(64), namespace: `large-reader-source-${'a'.repeat(48)}` }] })).status, 409, 'not another text');
  assert.equal((await other({ automationPublisherOriginals: [{ ...original, objectId: 'another-record' }] })).status, 409, 'not of a record outside of the results');
  const file = await services.saveFile({ id: 'run1.file', name: 'Harbor.md', type: 'text/markdown', text: '# Harbor', items: [a, b] }, signal); assert.deepEqual(new Set(parents(file.open!.data!.objectId as string)), new Set(parents(setId)), 'a file names them too');
  const second = before.inputs.find(input => input !== read)!.objectId;
  const outdated = { ...b, memory: { articleId: b.memory!.articleId, revisionId: 'another-revision' }, title: 'STALE SENTINEL' };
  await assert.rejects(saveSet('loose.save', [outdated]), /no longer in Memory/, 'a changed revision cannot be kept as ungoverned text');
  await assert.rejects(saveSet('mixed-id.save', [{ ...outdated, memory: { ...outdated.memory, objectId: second } }]), /no longer in Memory/);
  for (const inputs of [[outdated, b], [b, outdated]]) {
    const onlyExact = await saveSet('exact-' + inputs[0].title.length, inputs);
    const output = readAnalyticsWorkflowOutput(store, locator(idOf(onlyExact)));
    assert.deepEqual(parents(idOf(onlyExact)), [second]);
    assert.doesNotMatch(JSON.stringify(output.capturedOutput), /STALE SENTINEL/);
  }
  await assert.rejects(services.saveFile({ id: 'old.file', name: 'mixed.md', type: 'text/markdown', text: outdated.title, items: [a, outdated] }, signal), /Review them/);
  const model = { name: 'Fixture', choice: { engine: 'codex' as const, model: 'fixture', name: 'Fixture' } };
  const ask = (items: Item[]) => services.ask({ task: 'Status?', items, model }, signal);
  await assert.rejects(ask([outdated]), /No model may read/);
  assert.equal(flowRequest, null);
  assert.deepEqual(await services.places([{ ...outdated, place: { lat: 2, lon: 3, label: 'Old' } }], signal), []);
  assert.deepEqual((await services.names([outdated], signal)).items, []);
  await assert.rejects(ask([b]), /No model may read/, 'the default local-only news policy is enforced');
  const allowed = store.ingestWorldMemoryPacket({ id: 'synthetic-port', title: 'Port inspection', sourceApp: 'world-map',
    sourceKind: 'geo_location', scopeKey: 'port-test', text: 'Three berths at the port.', sensitivity: 'public',
    policy: { retention: 'indefinite', exportPolicy: 'allowed', modelProcessing: 'allowed', piiClassification: 'none' } } as any,
    { materializeCanonical: false }).source;
  const port = store.upsertWorldMemoryObject({ canonicalKey: 'flow:event:port', kind: 'event', displayLabel: 'Port inspection',
    description: 'Three berths at the port.', sensitivity: 'public', metadata: {} }, { sourceId: allowed.id });
  const answer = await ask([outdated, { id: 'port', title: 'Port inspection', kind: 'record', memory: { objectId: port.id } }]);
  assert.equal(flowRequest.memorySelection[0].objectId, port.id);
  assert.ok(flowRequest.memorySelection[0].expectedSources.length);
  assert.equal(answer.left, 1);
  assert.doesNotMatch(JSON.stringify(flowRequest), /STALE SENTINEL/);
  const derivative: Item = { id: 'answer:origin', kind: 'text', title: 'Earlier answer', text: answer.text, sourcePins: answer.sourcePins };
  assert.ok(derivative.sourcePins?.length);
  assert.deepEqual(parents(idOf(await saveSet('derived.save', [derivative]))), [port.id]);
  memoryDown = true; asked.length = 0;
  await assert.rejects(ask([a, b]), /Provider busy/);
  assert.equal(asked.filter(path => path === '/api/news/canonical/handoff').length, 1, 'no recursive retry storm on an outage');
  memoryDown = false;
  const { registerAnalyticsIntakeRoutes } = await import('../src/features/analytics/server/intakeRoutes');
  const { AnalyticsIntakeService } = await import('../src/features/analytics/server/intakeService');
  const analytics = new AnalyticsIntakeService({} as never, store);
  registerAnalyticsIntakeRoutes(app, analytics, { read: (_req, _res, next) => next(), mutate: (_req, _res, next) => next() });
  const url = base + '/api/analytics/workflow-outputs';
  const catalog = async (offset = 0) => {
    const response = await realFetch(url + '?offset=' + offset);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
    return await response.json() as { outputs: Array<{ objectId: string; title: string }>; nextOffset: number | null };
  };
  const openResult = () => realFetch(url + '/open', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(at),
  });
  const title = store.getWorldMemoryObject(setId)!.displayLabel;
  const detailRead = store.readMemoryRecord, payloadRead = store.readStructuredMemoryPayload;
  try {
    store.readMemoryRecord = () => { throw Error('Catalog loaded a complete record'); };
    store.readStructuredMemoryPayload = () => { throw Error('Catalog decoded a payload'); };
    const listed = await catalog();
    assert.ok(listed.outputs.some(item => item.objectId === setId && item.title === title));
    assert.doesNotMatch(JSON.stringify(listed), /complete text of the page|capturedOutput|parentRecords/);
  } finally {
    store.readMemoryRecord = detailRead;
    store.readStructuredMemoryPayload = payloadRead;
  }
  assert.equal((await openResult()).status, 200);

  // A report made from the set brings its sources, and a change of a source shows, while the results stay as they were.
  const report = handoff(setId, 'report-studio', 'send'); assert.ok(report.ok); assert.deepEqual(new Set(report.value.items.map(item => item.objectId)), new Set([setId, ...parents(setId)])); assert.deepEqual(new Set(reportEvidenceRecordIds(buildUniversalHandoffLaunch(report.value as never).data as never)), new Set([setId, ...parents(setId)]));
  const db = (store as any).db, source = before.inputs.find(input => input !== read)!.sources[0].sourceId, metadata = db.prepare('SELECT metadata_json FROM intel_world_memory_sources WHERE id=?').get(source).metadata_json;
  db.prepare("UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,'$.policyEnvelope.modelProcessing','prohibited') WHERE id=?").run(source); assert.equal(handoff(setId, 'report-studio', 'send').status, 403, 'the rules of a source hold for what was made from it'); db.prepare('UPDATE intel_world_memory_sources SET metadata_json=? WHERE id=?').run(metadata, source);
  // A destination denial takes effect even when the saved child is still live.
  try {
    db.prepare("UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,'$.policyEnvelope.allowedApplications',json('[]')) WHERE id=?").run(source);
    assert.ok(store.getWorldMemoryObject(setId));
    const denied = JSON.stringify(await catalog());
    assert.ok(!denied.includes(setId) && !denied.includes(title));
    const detail = await openResult();
    assert.equal(detail.status, 403);
    assert.ok(!(await detail.text()).includes(title));
  } finally {
    db.prepare('UPDATE intel_world_memory_sources SET metadata_json=? WHERE id=?').run(metadata, source);
  }
  const permittedPage = await catalog();
  assert.ok(permittedPage.outputs.some(item => item.objectId === setId));
  // Simulate the same 422 as a page with too many unique live receipts.
  // A partial page does not suppress the next authorized candidate.
  const policies = store.parentRecordPolicies;
  assert.ok(permittedPage.outputs.length >= 2);
  const resumeId = permittedPage.outputs[1].objectId;
  let calls = 0;
  try {
    store.parentRecordPolicies = (ids, options) => {
      assert.ok((options?.liveSourceBudget ?? Infinity) <= 2000);
      if (ids.includes(resumeId)) {
        calls++;
        throw Object.assign(Error('Page budget reached.'), { statusCode: 422 });
      }
      return policies.call(store, ids, options);
    };
    const partial = await catalog();
    assert.equal(calls, 1);
    assert.ok(partial.nextOffset !== null && partial.nextOffset > 0 && partial.nextOffset < 20);
    assert.ok(!partial.outputs.some(item => item.objectId === resumeId));
    store.parentRecordPolicies = policies;
    assert.equal((await catalog(partial.nextOffset)).outputs[0]?.objectId, resumeId);
  } finally { store.parentRecordPolicies = policies; }

  // An intact projection cannot stand in for missing receipt pins at its owner.
  const rootId = at.sources[0].sourceId;
  const ownerMetadata = db.prepare('SELECT metadata_json FROM intel_world_memory_sources WHERE id=?').get(rootId).metadata_json;
  try {
    db.prepare("UPDATE intel_world_memory_sources SET metadata_json=json_remove(metadata_json,'$.parentRecordPins') WHERE id=?").run(rootId);
    assert.ok(!(await catalog()).outputs.some(item => item.objectId === setId));
    assert.equal((await openResult()).status, 409);
  } finally {
    db.prepare('UPDATE intel_world_memory_sources SET metadata_json=? WHERE id=?').run(ownerMetadata, rootId);
  }
  const hasManifest = store.hasPayloadManifest;
  try {
    store.hasPayloadManifest = (id, namespace) => id !== at.sources[0].sourceId && hasManifest.call(store, id, namespace);
    assert.ok(!(await catalog()).outputs.some(item => item.objectId === setId));
    assert.equal((await openResult()).status, 409);
  } finally { store.hasPayloadManifest = hasManifest; }

  store.revisePresentation(second, { description: 'A new text of this record' }); assert.equal((await other({})).status, 409, 'the old version of a source is not named as the present one');
  store.revisePresentation(port.id, { description: 'Changed berths' });
  flowRequest = null;
  await assert.rejects(ask([derivative]), /earlier answer/);
  await assert.rejects(saveSet('stale-answer.save', [derivative]), /earlier answer/);
  assert.equal(flowRequest, null, 'a later step cannot send an answer after its input changes');
  const later = readAnalyticsWorkflowOutput(store, at); assert.deepEqual(later.inputs.filter(input => input.changed).map(input => input.objectId), [second]); assert.deepEqual(later.capturedOutput, before.capturedOutput);
  assert.equal(handoff(setId, 'report-studio', 'send').status, 409, 'a report does not use the old text of a source that changed');

  // Prices and volumes: a look writes nothing, a saved result names the answer that it came from.
  const none = count(), stocks = await services.quotes(['ACME', 'BETA'], signal), { items: volumes } = await services.trading(['ACME'], signal); assert.equal(count(), none);
  // A later read of the same symbols cannot redirect the earlier run.
  price=39.9;
  const newer=await services.quotes(['ACME','BETA'],signal);
  flowRequest=null;
  await assert.rejects(ask(stocks),/Stock Desk/);
  assert.equal(flowRequest,null);
  assert.equal(count(),none,'an AI request is not permission to retain new data');
  const first=await saveSet('stocks1.save',[...stocks,...volumes]),firstId=idOf(first);
  const captured=store.getWorldMemoryObject(firstId)!.metadata.parentRecords as Array<{objectId:string;sources:Array<{sourceId:string}>}>;
  assert.equal(captured.length,2,'one exact read per batch');
  assert.ok(captured.every(pin=>pin.sources.some(source=>source.sourceId.startsWith('market-source:'))));
  const quoteSource=captured.map(pin=>store.getWorldMemorySourceById(pin.sources[0].sourceId)).find(source=>JSON.stringify(source?.metadata.payload).includes('41.2')&&JSON.stringify(source?.metadata.payload).includes('BETA'));
  assert.ok(quoteSource,'capture used the first quote, not the second run');
  assert.equal(handoff(firstId,'analytics').ok,false,'a linked capture does not grant Analytics access');
  assert.equal(handoff(firstId,'report-studio','send').ok,false);
  await assert.rejects(ask(stocks),/Stock Desk/);
  assert.equal(flowRequest,null);
  await assert.rejects(()=>services.saveReport({inputs:stocks,id:'stocks.report',title:'Stock report',markdown:'Check',question:'Price?',citations:[]},signal),/source permissions/);
  const again=await saveSet('stocks2.save',stocks);
  assert.deepEqual(parents(idOf(again)),[captured[0].objectId]);
  const moved=await saveSet('stocks3.save',newer);
  assert.deepEqual(parents(idOf(moved)),parents(idOf(again)));
  await assert.rejects(saveSet('stale.save',stocks),/Stock Desk/);
  await assert.rejects(saveSet('missing.save',[{...newer[0],marketInput:undefined}]),/Stock Desk/);
  refuse=true;price=44;
  await assert.rejects(saveSet('stocks4.save',await services.quotes(['ACME','BETA'],signal)),/Stock Desk/);
  refuse=false;

  // Stock Desk groups at most 32 symbols into a single response. Preserve
  // every receipt across that boundary, without storing a spurious USD label.
  const symbols=Array.from({length:33},(_,index)=>'Q'+String.fromCharCode(65+Math.floor(index/26),65+index%26));
  price=0.000000123456;
  const split=await services.quotes(symbols,signal);
  assert.equal(split.length,33);
  assert.equal(split[0].figures?.[0].value,'0.000000123456');
  assert.equal(split[0].changePercent,6.46);
  assert.equal(split[0].at,new Date(1_793_000_000_000).toISOString());
  const twoBatches=await saveSet('boundary.save',split);
  assert.equal(parents(idOf(twoBatches)).length,2,'the 33rd symbol has a separate checked source');
  price=41.2;

  // Private messages, and lines that a model wrote.
  const { useFlashWireStore } = await import('../src/store/useFlashWireStore'), { retainMarketReadNow, marketReadKey } = await import('../src/features/stock-desk/ui/lib/retainMarketReads');
  const feed = { articles: [{ id: 'os-1', title: 'Lobbying filing for the terminal', link: 'https://example.test/os-1', pubDate: '2026-12-04T10:00:00Z' }] }, filing = await retainMarketReadNow('/opensecrets/feed?limit=14', feed);
  useFlashWireStore.setState({ events: [
    { id: 'os-1', title: 'Lobbying filing for the terminal', summary: 'A quarterly report.', source: 'OpenSecrets', sourceType: 'financial', url: 'https://example.test/os-1', timestamp: Date.now(), metadata: { marketRead: marketReadKey('/opensecrets/feed?limit=14', feed) } },
    { id: 'model-1', title: 'Port strike reported', summary: 'A summary.', source: 'Wire', sourceType: 'news', url: 'https://example.test/m', timestamp: Date.now(), metadata: { generatedBy: 'model' } },
    { id: 'post-1', title: 'A private post', summary: 'PRIVATE POST', source: 'Chat', sourceType: 'discord', url: '', timestamp: Date.now() }] as never });
  const wire = await services.appItems({ hours: 24, important: false }, signal), named = (title: string) => wire.find(item => item.title === title)!;
  assert.equal(named('Lobbying filing for the terminal').memory!.objectId, filing.snapshotId); assert.equal(named('Port strike reported').source, 'Wire, written by a model'); assert.equal(named('Port strike reported').memory, undefined);
  const exact=named('Lobbying filing for the terminal');
  assert.equal(exact.marketReceipt?.sourceId,filing.sourceId);
  for(const mismatch of [{sourceVersion:'f'.repeat(16)},{sourceGeneration:filing.sourceGeneration+1},{policyRevision:'c'.repeat(16)},{snapshotRevision:filing.snapshotRevision+1}]){
    await assert.rejects(saveSet('changed-wire.save',[{...exact,marketReceipt:{...exact.marketReceipt!,...mismatch}}]),/Stock Desk/);
  }
  const mixed = await saveSet('mail.save', wire), [openId, privateId] = mixed.made!.map(made => made.id), secret = store.getWorldMemoryObject(privateId)!;
  assert.deepEqual(parents(openId), [filing.snapshotId]); assert.doesNotMatch(JSON.stringify([store.getWorldMemoryObject(openId), sent.at(-2)]), /PRIVATE|Supplier notice|private post/i);
  assert.equal(secret.sensitivity, 'sensitive'); assert.equal(sent.at(-1).packet.policy.modelProcessing, 'prohibited'); assert.equal(sent.at(-1).packet.policy.exportPolicy, 'prohibited'); assert.equal(sent.at(-1).packet.policy.retention, '30_days');
  for (const place of ['report-studio', 'intel-search']) assert.equal(handoff(privateId, place, 'send').ok, false, `private messages do not go to ${place}`);

  // Linked Stock captures stay visible in Files without leaking a locator in Analytics.
  const stockRow = store.getWorldMemoryObject(idOf(first))!;
  const historical = await openResult();
  assert.equal(historical.status, 200);
  const retained = await historical.json() as typeof before;
  assert.deepEqual(retained.inputs.filter(item => item.changed).map(item => item.objectId), [second]);
  assert.deepEqual(retained.capturedOutput, before.capturedOutput);
  const afterStock = await catalog();
  assert.ok(afterStock.outputs.some(item => item.objectId === setId));
  assert.ok(!JSON.stringify(afterStock).includes(stockRow.id));
  assert.ok(!JSON.stringify(afterStock).includes(stockRow.displayLabel));

  // Presentation drift is inspectable. Replacing the actual receipt isn't.
  const sourceHash = store.getWorldMemorySourceById(source)!.contentHash;
  const replaceHash = db.prepare('UPDATE intel_world_memory_sources SET content_hash=? WHERE id=?');
  try {
    replaceHash.run('b'.repeat(64), source);
    assert.ok(!(await catalog()).outputs.some(item => item.objectId === setId));
    assert.equal((await openResult()).status, 409);
  } finally { replaceHash.run(sourceHash, source); }
  analytics.dispose();

  // A timeline grows with its workflow, for years: a full one stays as it is and the next one goes on.
  const events = async (feature = 'timeline', id = 'flow-f') => { const [ref] = await listRetainedAppRecords(feature, { limit: 1, topic: `workflow:${id}` }); if (!ref) return null; const read = await receiveAppRecord(ref, payload => (payload as any).content); return read.status === 'received' ? { ref, title: ref.title, content: read.value as any, titles: ((read.value as any).events || []).map((event: Item) => event.title) as string[] } : null; };
  const add = (items: Item[], flowId = 'f') => services.saveTimeline({ flowId, name: 'Harbor', items, order: 'newest' }, signal);
  await add([b]); const c = admit('third'); assert.equal((await add([c, b])).total, 2); const one = (await events())!; assert.deepEqual([one.title, one.titles.length], ['Timeline: Harbor', 2]);
  const many = Array.from({ length: 200 }, (_, index) => ({ ...admit(`daily-${index}`), at: new Date(Date.parse('2026-11-01T00:00:00Z') + index * 3_600_000).toISOString() }));
  for (let start = 0; start < 180; start += 60) await add(many.slice(start, start + 60)); assert.equal((await events())!.titles.length, 182);
  const next = await add([...many.slice(170, 180), ...many.slice(180, 200), many[0]]), two = (await events())!; assert.equal(next.total, 20, 'only what the full one does not have'); assert.match(two.title, /^Timeline: Harbor, from \d+ \w+ \d{4}$/); assert.notEqual(two.ref.recordId, one.ref.recordId);
  assert.equal(((await receiveAppRecord((await findRetainedAppRecord(one.ref.sourceId))!, payload => (payload as any).content.events)) as any).value.length, 182, 'the full one is still there, whole');
  await add([c]); assert.equal((await events())!.titles.length, 21, 'the next run goes on in the newer one');
  // The person deletes a story, or the timeline itself: the next run makes a new one, and nothing waits or fails.
  await add([b], 'g'); await add([c], 'g'); const cId = parents((await events('timeline', 'flow-g'))!.ref.recordId).find(id => store.getWorldMemoryObject(id)!.displayLabel.includes('third'))!;
  store.deleteWorldMemoryObject(cId); assert.equal(await events('timeline', 'flow-g'), null, 'a deleted story takes its copies with it');
  const d = admit('fourth'), anew = await add([d], 'g'); assert.equal(anew.waiting, false); assert.deepEqual((await events('timeline', 'flow-g'))!.titles, ['Harbor flood barrier fourth']);
  store.deleteWorldMemoryObject(idOf(anew)); const after = await add([d], 'g'); assert.equal(after.waiting, false); assert.deepEqual((await events('timeline', 'flow-g'))!.titles, ['Harbor flood barrier fourth']);
  // A record that was deleted after it was found does not come back as a copy, and does not stop the others.
  const gone = { ...c, memory: { ...c.memory, objectId: cId } }, rest = await saveSet('rest.save', [gone, d]); assert.doesNotMatch(JSON.stringify(readAnalyticsWorkflowOutput(store, locator(idOf(rest))).capturedOutput), /third/);
  await assert.rejects(saveSet('gone.save', [gone]), /no longer in Memory/);
  away = true; await assert.rejects(saveSet('away.save', [{ ...d, memory: { objectId: parents(idOf(rest))[0] } }]), /Memory is busy/, 'a Memory that does not answer is not a deleted record'); away = false;

  // An output that the former Automation Creator saved, in its own form: it is found, and opens in Analytics and in a report.
  const { planAppMemoryWrite, appDataSourceId } = await import('../src/platform/memory/adapter/appDataAdapter'), dId = parents(idOf(rest))[0], seen = handoff(dId, 'files').value.items[0], pin = { objectId: dId, revision: seen.revision, sources: seen.sourceIds.map(({ sourceId, version }: { sourceId: string; version: string }) => ({ sourceId, version })) };
  const old = planAppMemoryWrite('automation-artifacts', { id: 'former-1', type: 'global-feed-search', timestamp: Date.parse('2026-12-01T08:00:00Z'), content: { title: 'Global Feed Search: WORLD', summary: 'Saved feed selection · 1 articles · 0 retained publisher originals.', inputs: [{ recordId: dId, ...d.memory, title: d.title, publisher: 'Qualification', publishedAt: '2026-12-01T07:00:00Z' }] } }, { memory: { record: 'automation_artifact', labels: ['Automation', 'Global Feed'], titleFields: ['content.title'], parentRecordPins: [pin] } });
  assert.ok(old.mode === 'retained'); await (await import('../src/features/unified-memory/runtime/worldMemoryClient')).ingestWorldMemory(old.packet);
  const former = (await findRetainedAppRecord(appDataSourceId('automation-artifacts', 'former-1')))!.recordId, formerOutput = readAnalyticsWorkflowOutput(store, locator(former));
  assert.deepEqual(formerOutput.inputs.map(input => [input.objectId, input.changed]), [[dId, false]]); assert.match(JSON.stringify(formerOutput.capturedOutput), /Saved feed selection/);
  const formerReport = handoff(former, 'report-studio', 'send'); assert.ok(formerReport.ok); assert.deepEqual(new Set(formerReport.value.items.map(item => item.objectId)), new Set([former, dId]));

  const last = await saveSet('last.save', [d]), lastAt = locator(idOf(last)); store.deleteWorldMemoryObject(parents(idOf(last))[0]); assert.throws(() => readAnalyticsWorkflowOutput(store, lastAt), /withdrawn|unavailable/); assert.equal(handoff(idOf(last), 'report-studio', 'send').ok, false, 'a deleted story does not reach a report through a set that was made before');

  // The layer of the map: a run shows its own places in place of the last ones, also after many runs.
  const spot = (item: Item): Item => ({ ...item, place: { lat: 8.95, lon: -79.56, label: 'Balboa' } }), layer = async (items: Item[]) => services.saveMap({ flowId: 'f', name: 'Harbor', items: items.map(spot) }, signal);
  for (let start = 0; start < 180; start += 60) await layer(many.slice(start, start + 60)); const full = (await events('world-map-layers', 'layer-flow-f'))!; assert.equal(full.content.data.placements.length, 60);
  const shown = await layer([...many.slice(180, 200), b]), newest = (await events('world-map-layers', 'layer-flow-f'))!; assert.equal(shown.waiting, false); assert.equal(newest.content.data.placements.length, 21); assert.notEqual(newest.ref.recordId, full.ref.recordId); assert.equal(newest.content.data.id, full.content.data.id, 'one layer in the list of the map');
  assert.ok(!asked.some(path => /\/ai\/|\/chat|research-model/.test(path)), 'no model');
  // An answer over 4 MiB is refused by its owner, whole.
  const big = await fetch('/api/alco/market/retain-read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: '/news', data: Array.from({ length: 3_000 }, (_, index) => ({ headline: `Long headline ${index}`, summary: 'x'.repeat(1_500) })) }) }); assert.equal(big.ok, false);
  console.log('flowMemoryLineage: ok');
} finally { console.warn = warn; globalThis.fetch = realFetch; store.close(); market.close(); server.closeAllConnections(); server.close(); rmSync(root, { recursive: true, force: true }); }
process.exit(0);
