import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// F-027 (Codex reproduction 26 Oct, inverted into an acceptance test): the entity evidence
// read behind saved-investigation filters (Feed, World Map, Timeline, Stock Desk) returned an
// 'active' state and source URLs for restricted, rejected, quarantined and expired fixtures.
// Rejected/quarantined records are now 'withheld' with no URLs; restricted and expired
// sources no longer scope an investigation. Public, live evidence is unchanged.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-evidence-eligibility-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: path.join(root, 'data'), GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_ENV_DIR: path.join(root, 'env'), GODS_EYE_WORLD_MEMORY_KEY: 'evidence-eligibility-disposable-world-memory-key' });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { compileInvestigationLens, investigationLensMatch } = await import('../src/shared/investigationLensMatch');
const { investigationEntityEvidenceSchema } = await import('../src/shared/investigationLens');
const store = new IntelRuntimeStore(path.join(root, 'fixture.sqlite')) as any;
try {
  const fixture = (mode: string) => {
    const url = `https://synthetic.example.test/${mode}`;
    const source = store.ingestWorldMemoryPacket({ id: `fixture-source-${mode}`, title: `Synthetic ${mode} source`, sourceApp: 'fixture', sourceKind: 'app_data', sensitivity: mode === 'restricted' ? 'restricted' : 'public', text: 'Synthetic policy fixture; no private user data.',
      metadata: { url, ...(mode === 'expired' ? { policyEnvelope: { retention: '30_days' } } : {}), ...(mode === 'past-expiry' ? { policyEnvelope: { retention: 'indefinite', expiresAt: '2021-01-01T00:00:00.000Z' } } : {}) } }, { materializeCanonical: false }).source;
    const object = store.upsertWorldMemoryObject({ canonicalKey: `fixture-object-${mode}`, kind: 'entity', subtype: 'person', displayLabel: `Synthetic ${mode} person`, sensitivity: mode === 'restricted' ? 'restricted' : 'public',
      reviewStatus: mode === 'rejected' ? 'rejected' : 'unreviewed', quarantineStatus: mode === 'quarantined' ? 'quarantined' : 'clear' }, { sourceId: source.id });
    if (mode === 'expired') store.db.prepare("UPDATE intel_world_memory_sources SET created_at='2020-01-01T00:00:00Z' WHERE id=?").run(source.id);
    return { url, object };
  };
  const read = (objectId: string) => store.readWorldMemoryEntityEvidence([objectId]).entities[0];

  const control = fixture('public');
  const live = read(control.object.id);
  assert.equal(live.state, 'active');
  assert.deepEqual(live.urls, [control.url], 'public live evidence still scopes an investigation');
  assert.equal(live.sourceCount, 1);

  for (const mode of ['rejected', 'quarantined']) {
    const { object } = fixture(mode);
    const result = read(object.id);
    assert.equal(result.state, 'withheld', `${mode} records are withheld`);
    assert.deepEqual(result.urls, []); assert.equal(result.sourceCount, 0);
  }
  for (const mode of ['restricted', 'expired', 'past-expiry']) {
    const { object } = fixture(mode);
    const result = read(object.id);
    assert.deepEqual(result.urls, [], `${mode} sources return no URLs`);
    assert.equal(result.sourceCount, 0, `${mode} sources are not counted`);
  }

  // The contract parses, and a withheld record contributes nothing to a compiled lens.
  const rejected = read(store.db.prepare("SELECT id FROM intel_world_memory_objects WHERE canonical_key='fixture-object-rejected'").get().id);
  const evidence = investigationEntityEvidenceSchema.parse({ graphRevision: 1, entities: [rejected] });
  const lens = compileInvestigationLens({ terms: [], entities: [{ objectId: rejected.requestedId, label: 'Synthetic rejected person', kind: 'entity' }], entityMatch: 'linked-or-name' }, [], evidence)!;
  assert.equal(investigationLensMatch(lens, { text: 'Synthetic rejected person appears', url: 'https://synthetic.example.test/rejected', memoryObjectIds: [rejected.objectId] }), null, 'a withheld record does not match by ID, link or name');
  const activeLens = compileInvestigationLens({ terms: [], entities: [{ objectId: live.requestedId, label: 'Synthetic public person', kind: 'entity' }], entityMatch: 'linked' }, [], investigationEntityEvidenceSchema.parse({ graphRevision: 1, entities: [live] }))!;
  assert.equal(investigationLensMatch(activeLens, { text: 'Unrelated headline', url: control.url })?.basis, 'linked', 'control: an active record still matches its linked evidence');
  console.log('Investigation evidence withholds rejected and quarantined records and drops restricted or expired sources.');
} finally {
  store.close(); fs.rmSync(root, { recursive: true, force: true });
}
