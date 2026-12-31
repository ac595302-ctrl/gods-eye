import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AdapterPlan } from '../src/platform/memory/adapter/appDataAdapter';
import type { CanonicalParentPin } from '../src/shared/canonicalParentPins';

// Both owners must open the same synthetic workspace. Set paths before loading either module.
const root = await mkdtemp(join(tmpdir(), 'map-capture-ingress-'));
const database = join(root, 'workspace.sqlite');
Object.assign(process.env, {
  GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: join(root, 'world'),
  GODS_EYE_WORKSPACE_DB: database, GODS_EYE_ENV_DIR: join(root, 'env'),
  GODS_EYE_VAULT_KEY: 'isolated-map-ingress-test-vault', GODS_EYE_WORLD_MEMORY_KEY: 'isolated-map-ingress-test-memory',
});
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { OriginalStore } = await import('../src/platform/workspace/server/originalStore');
const { getWorkspaceDb } = await import('../src/platform/workspace/server/workspaceStore');
const { createWorldMemoryIngressEnvelope } = await import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity');
const { planAppMemoryWrite } = await import('../src/platform/memory/adapter/appDataAdapter');
const { captureWorldScene } = await import('../src/features/world-map/ui/worldScenes');
const { worldViewItem, WORLD_VIEWS_FEATURE } = await import('../src/features/world-map/ui/worldViewsMemory');
const { mapCaptureRecord, MAP_CAPTURE_FEATURE } = await import('../src/features/world-map/ui/mapCapture');

const memory = new IntelRuntimeStore(database);
const workspace = getWorkspaceDb();
const envelope = (plan: AdapterPlan) => {
  assert.equal(plan.mode, 'retained');
  return createWorldMemoryIngressEnvelope(plan.packet);
};
function saveSituation(name: string, privateView: boolean): CanonicalParentPin {
  const scene = captureWorldScene(name, { camera: null, layers: {}, cameras: [] }, {
    area: { west: 9, east: 11, south: 0, north: 2 }, createdAt: new Date().toISOString(),
    words: ['harbour'], verified: [],
  });
  const input = envelope(planAppMemoryWrite(WORLD_VIEWS_FEATURE, worldViewItem(scene), privateView ? {
    memory: { sensitivity: 'sensitive', policy: { exportPolicy: 'prohibited', modelProcessing: 'prohibited' } },
  } : {}));
  const result = memory.retainLibraryCapture(input);
  assert.ok('objectId' in result && result.objectId);
  const [parent] = memory.parentRecordPolicies([result.objectId]);
  assert.ok(parent.live);
  assert.deepEqual(parent.sources.map(row => row.sourceId), [input.packet.id]);
  return { objectId: parent.objectId, revision: parent.revision,
    sources: parent.sources.map(({ sourceId, version }) => ({ sourceId, version })) };
}

try {
  assert.equal(workspace.name, database);
  const parent = saveSituation('Synthetic harbour', true);
  const other = saveSituation('Unrelated synthetic harbour', false);
  assert.notEqual(parent.objectId, other.objectId);
  const images = new OriginalStore();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const { original } = images.retain(png, 'synthetic.png', 'image/png', undefined, parent);
  assert.equal(original.role, 'map-picture');
  const picture = (payload: CanonicalParentPin | null, grant = payload) => {
    const record = mapCaptureRecord('map-capture:' + crypto.randomUUID(), {
      camera: null, layers: [], look: 'Night', hidePanels: true,
      ...(payload && { titleStrip: true, situationParent: payload }),
    }, { width: 1, height: 1, fileName: original.name }, original);
    // Keep the normal adapter output intact except when testing disagreement between
    // the parent named by the payload and the one supplied for policy inheritance.
    const options = payload === grant ? record.options : { memory: { record: 'map_capture' as const,
      ...(grant && { parentRecordIds: [grant.objectId], parentRecordPins: [grant] }) } };
    return envelope(planAppMemoryWrite(MAP_CAPTURE_FEATURE, record.item, options));
  };
  const valid = picture(parent);
  const kept = memory.retainLibraryCapture(valid);
  assert.ok('objectId' in kept && kept.objectId);
  const source = memory.getWorldMemorySourceById(valid.packet.id!)!;
  const object = memory.getWorldMemoryObject(kept.objectId)!;
  assert.equal(object.subtype, 'map_capture');
  assert.equal(object.metadata.originalId, original.id);
  assert.deepEqual(object.metadata.parentRecords, [parent]);
  assert.deepEqual(source.metadata.parentRecords, [parent]);
  assert.equal(source.sensitivity, 'sensitive');
  const [receipt] = memory.parentSourcePolicies([source.id]);
  assert.ok(receipt.live);
  assert.deepEqual(receipt.policy, source.metadata.policyEnvelope);
  assert.equal(receipt.policy.exportPolicy, 'prohibited');
  assert.equal(receipt.policy.modelProcessing, 'prohibited');

  // Each attempt has a fresh identity. Prior-record inheritance and stale-delivery
  // handling must not be the reason the wrong grant is refused.
  const refused = (input: ReturnType<typeof picture>, statusCode: number, path: 'library' | 'raw' | 'source' = 'library') => {
    assert.throws(() => path === 'library' ? memory.retainLibraryCapture(input)
      : path === 'source' ? memory.retainSourceCapture(input) : memory.ingestWorldMemoryEnvelopeV2(input), { statusCode });
    assert.equal(memory.getWorldMemoryIngressReceipt(input.idempotencyKey), null);
    assert.equal(memory.getWorldMemorySourceById(input.packet.id!), null);
    assert.deepEqual(memory.listWorldMemoryObjects({ policyProfile: 'operator-catalog',
      provenance: { sourceId: input.packet.id! }, limit: 10 }).objects, []);
  };
  refused(picture(null), 403);
  refused(picture(parent, null), 403);
  refused(picture(null, parent), 403);
  refused(picture(other), 409);
  refused(picture(parent, other), 409);
  refused(picture(other, parent), 409);
  refused(picture(parent), 409, 'raw');
  refused(picture(parent), 409, 'source');

  assert.deepEqual(images.get(original.id).mapParent, parent);
  assert.deepEqual(memory.getWorldMemorySourceById(source.id), source);
  assert.deepEqual(memory.getWorldMemoryObject(object.id), object);
  console.log('Map capture ingress accepts only the exact retained original and canonical saved situation.');
} finally {
  memory.close();
  if (workspace.open) workspace.close();
  await rm(root, { recursive: true, force: true });
}
