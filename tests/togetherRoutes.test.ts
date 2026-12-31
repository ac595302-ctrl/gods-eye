import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

// The app's own addresses for editing together (22 Dec 2026): off until a document is shared, never for an agent key,
// and only the way over the network can be reached. Only loopback and invented text.
const { registerStudioTogetherRoutes } = await import('../src/platform/studio/together/server/togetherRoutes');
const { TogetherService } = await import('../src/platform/studio/together/server/togetherService');
const { TogetherStore } = await import('../src/platform/studio/together/server/togetherStore');
const { SharedPaper } = await import('../src/platform/studio/together/client/sharedPaper');
const { emptyStudioDocument } = await import('../src/platform/documents/shared/docModel');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'together-routes-'))), app = express(), refused: string[] = [];
const service = new TogetherService(new TogetherStore(path.join(root, 'kept')), { vault: { seal: text => text, open: text => String(text) }, address: () => '127.0.0.1', pauseAfter: 40 });
registerStudioTogetherRoutes(app, { read: (_req, _res, next) => next(), mutate: (req, res, next) => { if (req.headers['x-test-foreign']) { refused.push(req.path); res.status(403).end(); return; } next(); }, service: () => service });
const server = http.createServer(app); await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/studio-together`, line = 'window-line-1.1';
const call = async (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => { const response = await fetch(at + url, { method, headers: { ...(typeof body === 'string' ? { 'Content-Type': 'application/octet-stream' } : body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: typeof body === 'string' ? body : body ? JSON.stringify(body) : undefined }), text = await response.text(); return { status: response.status, text, json: () => JSON.parse(text) }; };
try {
  assert.deepEqual((await call('GET', '/doc-1')).json(), null); assert.equal(service.held, 0);
  const saved = JSON.stringify(SharedPaper.begin('document', emptyStudioDocument('doc-1', 'Quay'))), head = { kind: 'document', title: 'Quay', name: 'Ann' };
  for (const [method, url] of [['GET', '/doc-1'], ['PUT', '/doc-1'], ['POST', '/join'], ['POST', '/doc-1/invite'], ['GET', '/events?line=window-line-1']] as const) assert.equal((await call(method, url, undefined, { Authorization: 'Bearer gek_v1.x' })).status, 403, `${method} ${url} is not for an agent key`);
  for (const [method, url] of [['PUT', '/doc-1'], ['PATCH', '/doc-1'], ['DELETE', '/doc-1'], ['POST', '/join'], ['POST', '/doc-1/sync'], ['PUT', '/doc-1/start'], ['POST', '/doc-1/close'], ['POST', '/doc-1/invite'], ['DELETE', '/doc-1/invite'], ['DELETE', '/doc-1/people/abcdefgh12']] as const) assert.equal((await call(method, url, undefined, { 'x-test-foreign': '1' })).status, 403, `${method} ${url} changes something`);
  assert.equal(refused.length, 10);
  assert.equal((await call('PUT', '/doc-1', 'no head')).status, 400); assert.equal((await call('PUT', '/doc-1', `${JSON.stringify({ ...head, kind: 'memory' })}\n${saved}`)).status, 400);
  assert.equal((await call('PUT', '/..%2F..%2Fetc', `${JSON.stringify(head)}\n${saved}`)).status, 400);
  assert.equal((await call('POST', '/doc-1/invite')).status, 404, 'nobody is invited to a document that is not shared');

  // A shared folder cannot be reached from the app yet, whatever is asked.
  const shared = (await call('PUT', '/doc-1', `${JSON.stringify({ ...head, way: 'folder', folder: root })}\n${saved}`)).json();
  assert.deepEqual([shared.way, shared.role, shared.name, shared.people, shared.folder], ['network', 'host', 'Ann', [], undefined]); assert.deepEqual(fs.readdirSync(root), ['kept']);
  assert.equal((await call('POST', '/join', { docId: 'doc-2', name: 'Ben', folder: root })).status, 400);

  // A window opens it, writes, and closes it: then nothing is held in memory.
  const content = (await call('GET', `/doc-1/content?line=${line}&me=annwindow1`)), first = JSON.parse(content.text.slice(0, content.text.indexOf('\n')));
  assert.deepEqual(first.steps, []); assert.equal(content.text.slice(content.text.indexOf('\n') + 1), saved);
  const step = { by: 'annwindow1', n: 1, t: 1, at: 5, ops: [['set', '', 'title', 'North quay']] };
  assert.equal((await call('POST', `/doc-1/sync?line=${line}`, { me: 'annwindow1', steps: [step], have: {}, t: 1 })).json().got, 1);
  assert.equal((await call('POST', `/doc-1/sync?line=${line}`, { me: 'annwindow1', steps: [{ nothing: 1 }], have: {}, t: 1 })).status, 400);
  assert.equal((await call('GET', `/doc-1/content?line=../x&me=annwindow2`)).status, 400); assert.equal((await call('GET', `/doc-1/content?line=${line}&me=x`)).status, 400);
  assert.equal((await call('POST', `/doc-1/close?line=${line}`)).status, 200);
  for (let n = 0; n < 100 && service.held; n++) await new Promise(done => setTimeout(done, 20));
  assert.equal(service.held, 0, 'a closed document is not held in memory');
  assert.equal((await call('DELETE', '/doc-1')).status, 200); assert.deepEqual((await call('GET', '/doc-1')).json(), null); assert.deepEqual(fs.readdirSync(path.join(root, 'kept')), []);
} finally { server.close(); server.closeAllConnections(); await service.stop(); fs.rmSync(root, { recursive: true, force: true }); }
console.log('Editing together is off until a person shares, not for agent keys, and leaves nothing in memory.');
