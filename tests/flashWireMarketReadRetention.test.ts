import assert from 'node:assert/strict';
import { fetchFlashWireUpdates, startFlashWirePoller } from '../src/features/external-apps/runtime/flashWireService';
import { useFlashWireStore } from '../src/store/useFlashWireStore';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { AlcoMarketStore } from '../src/features/stock-desk/server/market/store';
import { retainMarketReadEvidence } from '../src/features/stock-desk/server/market/workspaceMemory';

// Flash Wire shows public market news and earnings/IPO calendars. Unless an
// event was model-assessed, those reads were never retained. They now go through
// Stock Desk's read retention: the complete response (not the first 18 rows
// Flash Wire displays), only while the shell owns the poller, and no provider or
// model call is added.
const priorWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const priorDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
const priorFetch = globalThis.fetch;
const priorState = useFlashWireStore.getState();
Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout: () => 0, clearTimeout: () => undefined } });
const documentTarget = new EventTarget();
Object.defineProperty(documentTarget, 'visibilityState', { configurable: true, value: 'hidden' });
Object.defineProperty(globalThis, 'document', { configurable: true, value: documentTarget });

const news = Array.from({ length: 30 }, (_, index) => ({ id: 'n' + index, headline: 'Port authority update ' + index, summary: 'Berth closure notice ' + index, source: 'Wire', url: 'https://example.test/' + index, datetime: 1793000000 + index }));
const earnings = [{ symbol: 'ACME', date: '2026-10-30', epsEstimate: 1.2 }];
const ipos = [{ symbol: 'NEWCO', date: '2026-11-02', status: 'expected' }];
const retained: { endpoint: string; data: unknown }[] = [];
const called: string[] = [];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-flash-wire-retain-'));
const memory = new IntelRuntimeStore(path.join(tmp, 'runtime.sqlite')), market = new AlcoMarketStore(path.join(tmp, 'market.sqlite'));
let rejectNewsReceipt = true;
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  called.push(url);
  if (url === '/api/alco/market/retain-read') {
    const read = JSON.parse(String(init?.body));
    retained.push(read);
    // A 200 without an exact current receipt cannot count as retained.
    if (rejectNewsReceipt && read.endpoint === '/news') return Response.json({});
    return Response.json(retainMarketReadEvidence(read, market, memory));
  }
  const body = url === '/api/news' ? news : url === '/api/calendar/earnings' ? earnings : url === '/api/calendar/ipo' ? ipos : null;
  if (!body) return new Response('{"articles":[]}', { status: 200, headers: { 'content-type': 'application/json' } });
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;
const settle = async () => { for (let turn = 0; turn < 40; turn++) await new Promise((resolve) => setTimeout(resolve, 2)); };

try {
  useFlashWireStore.setState((state) => ({ connectedSources: { ...state.connectedSources, financial: true, opensecrets: false, email: false, twitter: false } }));

  // Without the shell's poller there is no retention owner: nothing is written.
  await fetchFlashWireUpdates({});
  await settle();
  assert.equal(retained.length, 0, 'no retention outside an owned lifetime');

  const stop = startFlashWirePoller();
  await fetchFlashWireUpdates({});
  await settle();
  const byEndpoint = Object.fromEntries(retained.map((item) => [item.endpoint, item.data]));
  assert.deepEqual(Object.keys(byEndpoint).sort(), ['/calendar/earnings', '/calendar/ipo', '/news']);
  assert.equal((byEndpoint['/news'] as unknown[]).length, 30, 'the complete response is retained, not the 18 rows displayed');
  assert.deepEqual(byEndpoint['/calendar/earnings'], earnings);
  assert.ok(called.every((url) => !/model|assessment|ai\//i.test(url)), 'retention adds no model call');

  assert.equal(retained.length, 3);
  rejectNewsReceipt = false;
  await fetchFlashWireUpdates({});
  await settle();
  assert.deepEqual(retained.slice(3).map(read => read.endpoint), ['/news'], 'only the unconfirmed read retries');

  // An identical repeat read with a complete receipt is not resent.
  const before = retained.length;
  await fetchFlashWireUpdates({});
  await settle();
  assert.equal(retained.length, before, 'unchanged reads are deduplicated');
  stop();

  // Server side: the retained array response becomes one canonical source whose
  // text is the complete payload; a repeat is the same source, not a copy.
  const first = retainMarketReadEvidence(byEndpoint['/news'] ? { endpoint: '/news', data: byEndpoint['/news'] } : { endpoint: '/news', data: news }, market, memory) as any;
  const again = retainMarketReadEvidence({ endpoint: '/news', data: news }, market, memory) as any;
  const sourceId = first.sourceId || first.source?.id || first.retained?.sourceId;
  assert.ok(sourceId, 'retain-read returns the canonical source: ' + JSON.stringify(Object.keys(first)));
  assert.equal(again.sourceId || again.source?.id || again.retained?.sourceId, sourceId, 'a repeated read revises the same source');
  const text = ((memory as any).db.prepare('SELECT * FROM intel_world_memory_chunks WHERE source_id = ? ORDER BY chunk_index').all(sourceId) as any[]).map((row) => (memory as any).decryptWorldMemoryText(row)).join('');
  assert.ok(text.includes('Port authority update 29'), 'the 30th headline (beyond the 18 shown) is retained');
  // A peer table read again with the same rows is the same source: its read time is receipt metadata (18 Dec 2026: every
  // read made a new source). Changed rows are a new source version of the same record.
  const peers = (retrievedAt: string, close = 41.2) => ({ endpoint: '/stock-desk/peers/ACME', data: { symbol: 'ACME', related: ['BETA'], added: [], rows: [{ symbol: 'ACME', close }, { symbol: 'BETA', close: 12.5 }], missing: [], source: 'Synthetic peers', retrievedAt } });
  const peerFirst = retainMarketReadEvidence(peers('2026-12-18T10:00:00.000Z'), market, memory) as any;
  const peerAgain = retainMarketReadEvidence(peers('2026-12-18T10:05:00.000Z'), market, memory) as any;
  const peerChanged = retainMarketReadEvidence(peers('2026-12-18T10:10:00.000Z', 42.0), market, memory) as any;
  assert.equal(peerAgain.sourceId, peerFirst.sourceId, 'an unchanged peer read reuses its source');
  assert.notEqual(peerChanged.sourceId, peerFirst.sourceId, 'a changed peer read is a new source version');

  console.log('Flash Wire market reads: complete public news/calendar responses retained through Stock Desk read retention while owned; deduplicated; no model calls.');
} finally {
  globalThis.fetch = priorFetch;
  memory.close(); market.close(); fs.rmSync(tmp, { recursive: true, force: true });
  useFlashWireStore.setState({ ...priorState, connectedSources: { ...priorState.connectedSources } });
  if (priorDocument) Object.defineProperty(globalThis, 'document', priorDocument); else Reflect.deleteProperty(globalThis, 'document');
  if (priorWindow) Object.defineProperty(globalThis, 'window', priorWindow); else Reflect.deleteProperty(globalThis, 'window');
}
