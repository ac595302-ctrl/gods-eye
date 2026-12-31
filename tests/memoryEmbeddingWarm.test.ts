import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { registerMemoryEmbeddingRoutes } from '../src/platform/memory/server/embedding/embeddingRoutes';
import { createFixtureEmbeddingProvider } from '../src/platform/memory/server/embedding/embeddingProvider';

// B5: starting a search may warm the local model, but never while the semantic index is off.
const fixture = createFixtureEmbeddingProvider(256);
let calls = 0, priority = '';
const provider = { ...fixture, async embed(inputs: Parameters<typeof fixture.embed>[0], signal?: AbortSignal, options?: { priority?: 'interactive' | 'background' }) { calls++; priority = options?.priority || ''; return fixture.embed(inputs, signal, options); } };
const indexer = { enabled: false } as never as { enabled: boolean };
let failed = 0, statusReads = 0;
const store = { setting: () => 'false', status: () => { statusReads++; return { coverage: { failed } }; }, spaceId: 'fixture' };
const app = express(), pass = (_req: unknown, _res: unknown, next: () => void) => next();
registerMemoryEmbeddingRoutes(app, pass as never, pass as never, { store: store as never, indexer: indexer as never, provider, autoIndex: { status: () => ({state:'up-to-date'}), nudge() {} } });
const server = app.listen(0); await new Promise((resolve) => server.once('listening', resolve));
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/world-memory/embeddings/warm`;
try {
  const off = await (await fetch(url, { method: 'POST' })).json();
  assert.equal(off.warmed, false); assert.equal(calls, 0, 'no model load while the index is off');
  indexer.enabled = true;
  const on = await (await fetch(url, { method: 'POST' })).json();
  assert.equal(on.warmed, true); assert.equal(calls, 1); assert.equal(priority, 'interactive', 'warming runs ahead of background indexing');
  failed = 2;
  const statusUrl = url.replace(/\/warm$/, '/status');
  const incomplete = await (await fetch(statusUrl)).json();
  assert.equal(incomplete.autoIndex.state, 'failed');assert.equal(incomplete.autoIndex.reason, '2 sources could not be indexed.');
  assert.equal(statusReads,1,'the status response reads coverage only once');
  failed = 0;
  assert.equal((await (await fetch(statusUrl)).json()).autoIndex.state,'up-to-date');
  assert.equal(calls,1,'reading status never starts embedding');
} finally { server.close(); }
console.log('Embedding warm-up tests passed.');
