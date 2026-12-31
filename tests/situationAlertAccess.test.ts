import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { WorldMemoryIngestRequest, WorldMemoryPolicyEnvelope } from '../src/types/worldMemory';
import type { CanonicalParentPin } from '../src/shared/canonicalParentPins';

const dir = await mkdtemp(path.join(os.tmpdir(), 'situation-access-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: dir, GODS_EYE_WORKSPACE_DB: path.join(dir, 'workspace.sqlite'),
  GODS_EYE_WORLD_MEMORY_DIR: path.join(dir, 'world'), GODS_EYE_ENV_DIR: path.join(dir, 'env') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { createWorldMemoryIngressEnvelope } = await import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity');
const { planAppMemoryWrite } = await import('../src/platform/memory/adapter/appDataAdapter');
const { captureWorldScene, withSituationWatch } = await import('../src/features/world-map/ui/worldScenes');
const { worldViewItem, WORLD_VIEWS_FEATURE, worldViewChangedAt } = await import('../src/features/world-map/ui/worldViewsMemory');
const { worldViewRevisionText } = await import('../src/shared/worldViewRevision');
const { setSituationAlertsAccess, situationSourceMatches } = await import('../src/features/alerts/server/alertSituationSource');
const store = new IntelRuntimeStore(path.join(dir, 'workspace.sqlite'));
const db = (store as unknown as { db: import('better-sqlite3').Database }).db;
const at = new Date().toISOString();
const scene = captureWorldScene('Synthetic scoped access', { camera: null, layers: {}, cameras: [] }, {
  createdAt: at, area: { west: 9, east: 11, south: 0, north: 2 }, words: ['harbour'], verified: [],
});
const packet = (value: typeof scene, bases: string[] = []) => {
  const plan = planAppMemoryWrite(WORLD_VIEWS_FEATURE, worldViewItem(value), { memory: { policy: {
    retention: '1_year', modelProcessing: 'prohibited', exportPolicy: 'restricted',
  } } });
  assert.equal(plan.mode, 'retained');
  return { ...plan.packet, metadata: { ...plan.packet.metadata, worldViewBases: bases } } satisfies WorldMemoryIngestRequest;
};
const digest = (value: unknown) => createHash('sha256').update(worldViewRevisionText(value)).digest('hex');
const initial = packet(scene), sourceId = initial.id!;
const policy = () => store.getWorldMemorySourceById(sourceId)!.metadata.policyEnvelope as WorldMemoryPolicyEnvelope;
const chunks = () => db.prepare('SELECT id FROM intel_world_memory_chunks WHERE source_id=? ORDER BY chunk_index').all(sourceId);
const scope = (pin: CanonicalParentPin, value = scene) => ({ viewId: value.id, revision: worldViewChangedAt(value),
  words: value.watch!.words, area: value.watch!.area, parent: pin });
function currentPin(objectId: string): CanonicalParentPin {
  const [parent] = store.parentRecordPolicies([objectId]);
  assert.ok(parent.live);
  return { objectId, revision: parent.revision, sources: parent.sources.map(({ sourceId, version }) => ({ sourceId, version })) };
}
try {
  const forged = { ...initial, policy: { ...initial.policy, allowedApplications: ['world-map-views', 'alerts'] } };
  assert.throws(() => store.retainLibraryCapture(createWorldMemoryIngressEnvelope(forged)), /Allow Alerts/);
  assert.equal(store.getWorldMemorySourceById(sourceId), null, 'ordinary initial ingestion cannot issue the grant');
  const saved = store.retainLibraryCapture(createWorldMemoryIngressEnvelope(initial));
  assert.ok('objectId' in saved && saved.objectId);
  const pin = currentPin(saved.objectId), before = structuredClone(policy()), originalChunks = chunks();
  assert.ok(!before.allowedApplications.includes('alerts'));
  assert.equal(situationSourceMatches(scope(pin), scene.name, store), false);
  assert.throws(() => setSituationAlertsAccess({ ...scope(pin), words: ['forged'] }, scene.name, true, store), /changed or is unavailable/);
  assert.deepEqual(policy(), before, 'a forged filter leaves the policy untouched');
  setSituationAlertsAccess(scope(pin), scene.name, true, store);
  const granted = policy();
  assert.deepEqual(granted.allowedApplications, [...before.allowedApplications, 'alerts']);
  assert.deepEqual({ ...granted, allowedApplications: before.allowedApplications }, before, 'only this application grant changed');
  assert.deepEqual(chunks(), originalChunks, 'a policy-only action cannot replace cited source chunks');
  assert.equal(situationSourceMatches(scope(pin), scene.name, store), true);

  const revised = withSituationWatch(scene, { ...scene.watch!, question: 'Is the port open?' });
  const edit = packet(revised, [digest(scene)]);
  const updated = store.retainLibraryCapture(createWorldMemoryIngressEnvelope(edit));
  assert.ok('objectId' in updated && updated.objectId);
  const revisedPin = currentPin(updated.objectId);
  assert.ok(policy().allowedApplications.includes('alerts'), 'an ordinary edit keeps the deliberate grant');
  assert.equal(policy().modelProcessing, before.modelProcessing);
  assert.equal(policy().exportPolicy, before.exportPolicy);
  assert.ok(Date.parse(policy().expiresAt!) <= Date.parse(before.expiresAt!), 'an edit never extends retention');
  assert.throws(() => setSituationAlertsAccess(scope(pin), scene.name, false, store), /changed or is unavailable/);
  assert.ok(policy().allowedApplications.includes('alerts'));

  setSituationAlertsAccess(scope(revisedPin, revised), revised.name, false, store);
  assert.ok(!policy().allowedApplications.includes('alerts'));
  const replay = { ...edit, policy: { ...edit.policy, allowedApplications: ['world-map-views', 'alerts'] } };
  store.retainLibraryCapture(createWorldMemoryIngressEnvelope(replay));
  assert.ok(!policy().allowedApplications.includes('alerts'), 'a later in-flight capture cannot re-grant access');
  const current = currentPin(updated.objectId);
  setSituationAlertsAccess(scope(current, revised), revised.name, true, store);
  assert.ok(policy().allowedApplications.includes('alerts'), 'the operator can deliberately renew access');
} finally {
  store.close();
  await rm(dir, { recursive: true, force: true });
}
console.log('Situation Alerts access is explicit, scoped, sticky and revocable.');
