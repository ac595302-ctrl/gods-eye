import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';

// Owner, 26 Nov 2026: "We still keep getting the checking source access in neural map." Background collection writes
// to Memory constantly; each write announces `world-memory:invalidated`. These checks run the real hook against a
// mocked read endpoint (no server, no model): the map's own records never show the check, a stream of writes becomes a
// bounded number of background rechecks, a write during a check does not restart it forever, a denial still hides
// the construct, a busy server never hides what is shown, and a reopened construct still waits for its first check.
const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'https://example.test/' });
for (const key of ['window', 'document', 'CustomEvent', 'IS_REACT_ACT_ENVIRONMENT']) {
  Object.defineProperty(globalThis, key, { configurable: true, value: key === 'IS_REACT_ACT_ENVIRONMENT' ? true : (dom.window as unknown as Record<string, unknown>)[key] });
}
const { useSavedConstructAccess } = await import('../src/features/neural-map/ui/useSavedConstructAccess');

const server = { reads: 0, readable: new Set<string>(), delayMs: 0, status: 200 };
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string) => {
  const url = new URL(input, 'https://example.test');
  if (url.pathname !== '/api/world-memory/objects/by-ids') throw new Error('Unexpected request ' + url.pathname);
  server.reads++;
  if (server.delayMs) await new Promise((resolve) => setTimeout(resolve, server.delayMs));
  if (server.status !== 200) return new Response('{}', { status: server.status });
  const ids = (url.searchParams.get('ids') || '').split(',').filter(Boolean);
  return Response.json({ objects: ids.filter((id) => server.readable.has(id)).map((id) => ({ id, sourceCount: 1, reviewStatus: 'unreviewed', quarantineStatus: 'clear' })) });
}) as typeof fetch;

type Access = ReturnType<typeof useSavedConstructAccess>;
let latest: Access | undefined;
// NodeStudio shows the construct only when neither `blocked` nor `pending` is set; every render is recorded.
const renders: Array<{ shown: boolean }> = [];
function Host({ ids, trusted }: { ids: string[]; trusted: Set<string> }) {
  latest = useSavedConstructAccess(undefined, true, ids, [], trusted);
  renders.push({ shown: !latest.blocked && !latest.pending });
  return null;
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const settle = (ms: number) => act(async () => { await sleep(ms); });
const announce = () => act(async () => { dom.window.dispatchEvent(new dom.window.CustomEvent('world-memory:invalidated')); });
const root = createRoot(dom.window.document.getElementById('root')!);
const mapIds = Array.from({ length: 742 }, (_, index) => 'record-' + index);

try {
  // 1. The loaded map's own records: no request on load and never "Checking source access".
  mapIds.forEach((id) => server.readable.add(id));
  await act(async () => { root.render(React.createElement(Host, { ids: mapIds, trusted: new Set(mapIds) })); });
  assert.equal(latest!.pending, false, 'the map just read its own records, so the first check does not hide them');
  await settle(50);
  assert.equal(server.reads, 0, 'records the map just read need no access request at all');

  // 2. A burst of Memory writes becomes one background recheck (742 records = 4 reads), never a blocker.
  let pendingSeen = false;
  for (let index = 0; index < 8; index++) { await announce(); pendingSeen ||= latest!.pending; await settle(100); }
  await settle(1800);
  assert.equal(pendingSeen || latest!.pending, false, 'rechecks after Memory writes never hide shown records');
  assert.equal(server.reads, 4, 'one coalesced recheck of 742 records in batches of 200');

  // 3. A steady stream of writes is bounded (at most one recheck per 8 s), and a write during a slow check schedules
  //    one more check instead of restarting it, so the check always finishes.
  server.reads = 0; server.delayMs = 300;
  for (let index = 0; index < 30; index++) { await announce(); pendingSeen ||= latest!.pending; await settle(300); }
  await settle(9500);
  assert.equal(pendingSeen || latest!.pending, false, 'a steady stream of writes never shows the check');
  const checks = server.reads / 4;
  assert.ok(checks >= 1 && checks <= 3, `9 s of continuous writes caused ${checks} rechecks (expected 1-3)`);
  assert.equal(latest!.blocked, '');

  // 4. A busy server never hides what is already shown (two bounded retries, then quiet).
  server.reads = 0; server.delayMs = 0; server.status = 503;
  await announce(); await settle(1500 + 1500 + 4000 + 800);
  assert.equal(server.reads, 3, 'one read and two bounded retries');
  assert.equal(latest!.blocked, '', 'a busy server is not lost access');
  server.status = 200;

  // 5. A definite answer still hides the construct, and trust is suspended until a check passes again.
  server.readable.delete('record-5');
  await announce(); await settle(1500 + 400);
  assert.match(latest!.blocked, /withdrawn, merged or rejected/, 'a withdrawn record hides the construct');
  renders.length = 0;
  await act(async () => { root.render(React.createElement(Host, { ids: [...mapIds, 'record-new'], trusted: new Set([...mapIds, 'record-new']) })); });
  await settle(400);
  assert.ok(renders.length > 1 && renders.every((render) => !render.shown), 'after a denial, live reads stay hidden until checked again');
  assert.match(latest!.blocked, /withdrawn, merged or rejected/, 'the recheck still finds the withdrawn record');

  // 6. A reopened saved construct's records were not read in this session: they wait for their first check.
  await act(async () => { root.unmount(); });
  const reopened = createRoot(dom.window.document.getElementById('root')!);
  server.reads = 0; server.readable.add('saved-a'); server.readable.add('saved-b');
  renders.length = 0; server.delayMs = 150;
  await act(async () => { reopened.render(React.createElement(Host, { ids: ['saved-a', 'saved-b'], trusted: new Set<string>() })); });
  assert.equal(renders[0]?.shown, false, 'records from a saved construct are checked before they are shown');
  await settle(400);
  assert.equal(latest!.pending, false);
  assert.equal(latest!.blocked, '');
  assert.equal(server.reads, 1);
  await act(async () => { reopened.unmount(); });
} finally {
  globalThis.fetch = realFetch;
}
console.log('Saved construct access tests passed.');
