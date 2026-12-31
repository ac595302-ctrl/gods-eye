import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { createMapPictureRequests, registerMapPictureRequestRoutes } from '../src/features/world-map/server/mapPictureRequests';
import { waitForCamera } from '../src/features/world-map/ui/mapPictureRequests';

// World Map picture requests from outside agents (5 Dec 2026): bounds, expiry, a settled request stays settled, the
// file survives a restart and an unreadable file is kept aside, and only the local operator settles a request.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-map-requests-'));
const file = path.join(dir, 'picture-requests.json');
let clock = Date.parse('2026-12-05T08:00:00.000Z');
const place = (n: number) => ({ lat: 51.9 + n / 100, lng: 4.1, rangeKm: 50, label: `Synthetic berth ${n}`, reason: 'Synthetic check.' });
try {
  const queue = createMapPictureRequests({ file, now: () => clock });
  const first = queue.add(place(0));
  assert.match(first.id, /^map-picture-request:/);
  for (let n = 1; n < 20; n++) queue.add(place(n));
  assert.throws(() => queue.add(place(21)), (error: any) => error.statusCode === 409, 'at most 20 wait');
  assert.equal(queue.settle(first.id, { taken: true, recordId: 'world-map-capture:synthetic-1' }).status, 'taken');
  assert.throws(() => queue.settle(first.id, { taken: false }), (error: any) => error.statusCode === 409, 'a settled request stays settled');
  assert.throws(() => queue.settle('map-picture-request:unknown', { taken: false }), (error: any) => error.statusCode === 404);
  queue.add(place(22));

  // A restart reads the same queue; a week later the waiting requests have expired.
  const reopened = createMapPictureRequests({ file, now: () => clock });
  assert.equal(reopened.waiting().length, 20);
  assert.equal(reopened.list(60).find(row => row.id === first.id)!.recordId, 'world-map-capture:synthetic-1');
  clock += 8 * 86_400_000;
  assert.equal(reopened.waiting().length, 0);
  assert.ok(reopened.list(60).filter(row => row.status === 'expired').length === 20);
  for (let round = 0; round < 3; round++) {
    for (let n = 0; n < 20; n++) reopened.add(place(n + 30));
    for (const row of reopened.waiting()) reopened.settle(row.id, { taken: false });
  }
  assert.ok(reopened.list(100).length <= 60, 'at most 60 kept');

  // An unreadable file is kept aside and the queue starts empty.
  fs.writeFileSync(file, '{not json');
  const fresh = createMapPictureRequests({ file, now: () => clock });
  assert.equal(fresh.list().length, 0);
  assert.ok(fs.readdirSync(dir).some(name => name.startsWith('picture-requests.json.unreadable-')));

  // Routes: the operator reads and settles; an agent key is refused; a bad outcome is refused.
  const waiting = fresh.add(place(1));
  const app = express();
  app.use(express.json());
  const pass: express.RequestHandler = (_req, _res, next) => next();
  registerMapPictureRequestRoutes(app, { read: pass, mutate: pass, requests: () => fresh });
  const server = app.listen(0);
  try {
    const base = `http://127.0.0.1:${(server.address() as any).port}/api/world-map/picture-requests`;
    const listed = await (await fetch(base)).json() as any;
    assert.deepEqual(listed.requests.map((row: any) => row.id), [waiting.id]);
    assert.equal((await fetch(base, { headers: { authorization: 'Bearer gek_v1.synthetic' } })).status, 403, 'an agent key cannot read the operator queue');
    const post = (body: unknown, headers: Record<string, string> = {}) => fetch(`${base}/${encodeURIComponent(waiting.id)}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    assert.equal((await post({ outcome: 'taken', recordId: 'x' }, { authorization: 'Bearer gek_v1.synthetic' })).status, 403, 'an agent key cannot settle');
    assert.equal((await post({ outcome: 'taken' })).status, 400, 'taken needs the picture record');
    assert.equal((await post({ outcome: 'taken', recordId: 'bad id with spaces' })).status, 400);
    const settled = await (await post({ outcome: 'taken', recordId: 'world-map-capture:synthetic-2' })).json() as any;
    assert.equal(settled.request.status, 'taken');
    assert.equal((await post({ outcome: 'declined' })).status, 409);
  } finally { server.close(); }
  // World Map takes the picture only once the camera is over the place and still; a camera that never gets there is
  // refused rather than pictured.
  const signal = new AbortController().signal, target = { lat: 51.95, lng: 4.14, rangeKm: 50 };
  let t = 0;
  const timing = { now: () => t, sleep: async (ms: number) => { t += ms; }, pollMs: 250, steadyMs: 1_000, timeoutMs: 10_000 };
  const route = [{ lat: 40, lng: -3 }, { lat: 48, lng: 1 }, { lat: 51.96, lng: 4.15, range: 50_000 }];
  let step = 0;
  assert.equal(await waitForCamera(() => route[Math.min(step++, route.length - 1)], target, { signal, ...timing }), true);
  assert.ok(t >= 1_000 && t < 3_000, `settles after a still second (${t} ms)`);
  t = 0;
  assert.equal(await waitForCamera(() => ({ lat: 40, lng: -3 }), target, { signal, ...timing }), false, 'the wrong place is refused');
  t = 0;
  assert.equal(await waitForCamera(() => ({ ...target, range: 1_000_000 }), target, { signal, ...timing }), false, 'the wrong zoom is refused');
  t = 0;
  assert.equal(await waitForCamera(() => ({ ...target, range: 50_000, steady: false }), target, { signal, ...timing }), false);
  t = 0; let drift = 0;
  assert.equal(await waitForCamera(() => ({ lat: 51.95 + (drift++ % 2) * 0.001, lng: 4.14 }), target, { signal, ...timing }), false, 'a camera still moving is not pictured');
  console.log('Map picture requests: bounds, expiry, restart, unreadable file, operator-only routes and camera settling passed.');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
