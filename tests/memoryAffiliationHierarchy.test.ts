import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// News program pass 2 (4 Dec 2026): people are affiliated with organisations or hold offices in government bodies
// (two hierarchy schemes), and an organisation's record shows the organisations it is connected to through
// relations between their people. Those connections are computed on read, labelled derived and never stored.
// Synthetic, isolated fixture: no real person's data.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-affiliation-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORLD_MEMORY_KEY: 'affiliation-disposable-key' });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { groupHierarchyLinks, hierarchySchemeSpec } = await import('../src/shared/memoryHierarchy');
const store = new IntelRuntimeStore(path.join(root, 'memory.sqlite')) as any;
const registry = store.ingestWorldMemoryPacket({ id: 'wm_affiliation_registry', title: 'Synthetic registry', sourceApp: 'unified-memory', sourceKind: 'file_import', scopeKey: 'affiliation-fixture',
  text: 'Synthetic registry', sensitivity: 'public' }, { materializeCanonical: false }).source.id;
const object = (key: string, kind: string, subtype: string, label: string) => store.upsertWorldMemoryObject({ canonicalKey: 'fixture:' + key, kind, subtype, displayLabel: label }, { sourceId: registry }).id as string;
const link = (childId: string, parentId: string, scheme: string) => store.linkWorldMemoryHierarchy({ childId, parentId, scheme, originSourceId: registry, basis: 'source_assertion' });
const relate = (sourceObjectId: string, targetObjectId: string, relationType: string, label?: string) => store.upsertWorldMemoryRelation({ sourceObjectId, targetObjectId, relationType, label, originSourceId: registry, status: 'accepted' });
try {
  const chipCo = object('chipco', 'entity', 'organization', 'Synthetic Chip Company');
  const government = object('gov', 'entity', 'organization', 'Synthetic National Government');
  const bank = object('bank', 'entity', 'organization', 'Synthetic Bank');
  const country = object('country', 'location', 'country', 'Synthetic Country');
  const chief = object('chief', 'entity', 'person', 'Alex Chief');
  const minister = object('minister', 'entity', 'person', 'Robin Minister');
  const banker = object('banker', 'entity', 'person', 'Sam Banker');
  const topic = object('topic', 'entity', 'topic', 'Semiconductors');

  // ---- Schemes: registered, many parents, with their own words.
  assert.equal(hierarchySchemeSpec('affiliation')?.family, 'affiliation');
  assert.equal(hierarchySchemeSpec('government_office')?.parents, 'many');
  link(chief, chipCo, 'affiliation');
  link(minister, government, 'government_office');
  link(chief, bank, 'affiliation'); // a person can belong to several organisations
  const parents = store.readWorldMemoryHierarchyLinks(chief, { direction: 'parents' }).links;
  assert.deepEqual(parents.map((item: any) => item.parentId).sort(), [bank, chipCo].sort());
  assert.deepEqual(groupHierarchyLinks(parents, 'parents').map(group => group.label), ['Affiliated with']);
  assert.deepEqual(groupHierarchyLinks(store.readWorldMemoryHierarchyLinks(government, { direction: 'children' }).links, 'children').map(group => group.label), ['Office holders']);

  // ---- Write rules: only a person is affiliated; a country is not its government; a person is not an organisation.
  assert.throws(() => link(chipCo, government, 'affiliation'), /only a person/);
  assert.throws(() => link(minister, country, 'government_office'), /not its government|kind not allowed/);
  assert.throws(() => link(minister, banker, 'affiliation'), /not an organisation/);
  assert.throws(() => link(chief, topic, 'affiliation'), /affiliated with an organisation/);
  // The organisation scheme still refuses a person as a part of an organisation.
  assert.throws(() => link(banker, bank, 'organization'), /affiliated with an organisation, not a part of it/);

  // ---- Derived connections: ordinary affiliation relations count too; peers' organisations are found through them.
  relate(banker, bank, 'works_for');
  const met = relate(chief, minister, 'met_with', 'met with');
  relate(banker, chief, 'spoke_with', 'spoke with');
  const fromChip = store.readWorldMemoryDerivedConnections(chipCo);
  assert.deepEqual(fromChip.connections.map((item: any) => item.label), ['Synthetic Bank', 'Synthetic National Government'],
    'the chip company reaches the government (its chief met the minister) and the bank (a bank employee spoke with its chief)');
  const viaGovernment = fromChip.connections.find((item: any) => item.objectId === government);
  assert.equal(viaGovernment.kind, 'derived_member_connection');
  assert.deepEqual(viaGovernment.via.map((via: any) => [via.memberLabel, via.relationLabel, via.peerLabel, via.relationId]), [['Alex Chief', 'met with', 'Robin Minister', met.id]],
    'each connection names the recorded relation it rests on');
  const fromGov = store.readWorldMemoryDerivedConnections(government);
  assert.deepEqual(fromGov.connections.map((item: any) => item.label).sort(), ['Synthetic Bank', 'Synthetic Chip Company'], 'the minister reaches both organisations of the chief');
  assert.deepEqual(store.readWorldMemoryDerivedConnections(chief).connections, [], 'a person record shows its own relations, not derived ones');
  assert.equal(store.db.prepare("SELECT COUNT(*) n FROM intel_world_memory_relations WHERE source_object_id IN (?,?) AND target_object_id IN (?,?)").get(chipCo, government, chipCo, government).n, 0,
    'no relation between the organisations is stored');

  // ---- A withdrawn relation no longer supports the connection.
  store.db.prepare("UPDATE intel_world_memory_relations SET status='rejected' WHERE id=?").run(met.id);
  assert.deepEqual(store.readWorldMemoryDerivedConnections(chipCo).connections.map((item: any) => item.label), ['Synthetic Bank']);

  // ---- The record detail carries the derived connections for an organisation, and none for a person.
  store.db.prepare("UPDATE intel_world_memory_relations SET status='accepted' WHERE id=?").run(met.id);
  const detail = store.readMemoryRecord({ id: chipCo });
  assert.ok(detail.hierarchy.derivedConnections.connections.some((item: any) => item.label === 'Synthetic National Government'));
  assert.equal(store.readMemoryRecord({ id: chief }).hierarchy.derivedConnections, null);
  console.log('People are affiliated with organisations and hold offices; organisations connect through their people, derived on read.');
} finally { store.close(); fs.rmSync(root, { recursive: true, force: true }); }
