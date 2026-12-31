import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { gunzipSync } from 'node:zlib';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-activity-projection-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORKSPACE_DB: path.join(root, 'workspace.sqlite'),
  GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'memory'), GODS_EYE_WORLD_MEMORY_KEY: 'disposable-activity-evidence' });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { memoryReadsFor } = await import('../src/platform/memory/server/sharedMemoryReads');
const { observationCapture, passageCapture } = await import('../src/features/world-map/server/activity/providers');
const { keepActivity, savedActivity, ActivityWithheld } = await import('../src/features/world-map/server/activity/memory');
const store = new IntelRuntimeStore(path.join(root, 'workspace.sqlite'));
const reads = memoryReadsFor(store), signal = new AbortController().signal;
const now = Date.now();
const ais = (at: number) => {
  const report = (mmsi: number, age: number, navStat = 1) => ({ type: 'Feature', properties: {
    mmsi, timestampExternal: at - age, navStat, sog: 102.3, cog: 360,
  }, geometry: { type: 'Point', coordinates: [24.95, 60.1] } });
  return JSON.stringify({ type: 'FeatureCollection', dataUpdatedTime: new Date(at).toISOString(),
    features: [report(231123456, 35_000), report(231123456, 8_000, 5), report(231999111, 901_000), report(231112233, 12_000), report(992123456, 0), report(222000,0), report(123123123,0), null] });
};
try {
  const observation = observationCapture('baltic', ais(now), now);
  const snap = observation.record.snapshot;
  assert(snap.kind === 'baltic');
  assert.equal(snap.data.excluded, 6);
  assert.equal(snap.data.rows.length, 2);
  assert.equal(snap.data.rows[0].group, 'Moored');
  assert.equal(snap.data.rows[0].course, null);
  assert.equal(snap.data.rows[0].knots, null);
  assert.throws(() => observationCapture('baltic', ais(now - 6_000_000), now));
  assert.throws(() => observationCapture('air', '{"ac":[]}', now));
  const air = observationCapture('air', JSON.stringify({ now: now / 1000, ac: [
    {hex:'abc123',lat:4,lon:4,category:'A7',seen_pos:0.5},
    {hex:'abc321',lat:4,lon:4,category:'A5',seen_pos:9000}, {hex:'abc156',lat:4,lon:null,seen_pos:0.2}
  ] }), now).record.snapshot;
  assert(air.kind === 'air');
  assert.deepEqual(air.data.rows.map(r => r.group), ['Rotorcraft']);
  assert.equal(await savedActivity(reads, 'baltic', signal), null);
  const recent = observationCapture('air', JSON.stringify({now, ac:[
    {hex:'abc123',lat:4,lon:4,category:'A7',seen_pos:0.5},
    {hex:'abc124',lat:4,lon:4,category:'A7',seen_pos:Number.MAX_VALUE},
  ]}), now).record.snapshot;
  assert(recent.kind === 'air');
  assert.deepEqual(recent.data.rows, air.data.rows);
  const older = now - 3_600_000;
  const prior = await keepActivity(store, reads, observationCapture('baltic', ais(older), older), signal, now);
  assert.equal(prior.state, 'saved');
  const first = await keepActivity(store, reads, observation, signal, now);
  assert.equal(first.history.length, 2);
  assert.equal(first.state, 'current');
  assert.equal((await keepActivity(store, reads, observation, signal, now)).objectId, first.objectId);
  assert.equal((await savedActivity(reads, 'baltic', signal))?.objectId, first.objectId);
  const original = store.readLargeMemoryPayload(first.sourceId, 'large-world-activity-original-v1') as { data: string };
  assert.equal(gunzipSync(Buffer.from(original.data, 'base64')).toString(), ais(now));
  const historical = await keepActivity(store, reads, passageCapture(new Date(now).toISOString()), signal);
  assert.equal(historical.state, 'historical');
  assert.equal((await keepActivity(store, reads, passageCapture(new Date(now + 6_000).toISOString()), signal)).readAt, historical.readAt);
  await assert.rejects(keepActivity(store, reads, { ...observation, originalBody: 'altered' }, signal));
  store.deleteWorldMemorySource(prior.sourceId);
  assert.equal((await savedActivity(reads, 'baltic', signal))?.history.length, 1);
  store.deleteWorldMemorySource(first.sourceId);
  assert.equal(await savedActivity(reads, 'baltic', signal), null);
  await assert.rejects(keepActivity(store, reads, observation, signal), ActivityWithheld);
  await assert.rejects(keepActivity(store, reads, observation, AbortSignal.abort()));
  console.log('Activity: exact retained revisions, original, age, history, withdrawal, no resurrection and cancellation passed.');
} finally {
  store.close(); fs.rmSync(root, {recursive: true, force: true});
}
