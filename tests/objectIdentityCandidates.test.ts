import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { identityNameKey } from '../src/platform/memory/server/identity/objectIdentityCandidates';

// B4: review-only candidates over existing person/organization records (a read-time projection).
assert.equal(identityNameKey('Northwind Holdings, Inc.', 'organization'), 'northwind holdings');
assert.equal(identityNameKey('The Northwind Holdings Ltd', 'organization'), 'northwind holdings');
assert.equal(identityNameKey('Dr. José Álvarez', 'person'), 'jose alvarez');
assert.equal(identityNameKey('Inc', 'organization'), 'inc', 'a name is never reduced to nothing');
assert.notEqual(identityNameKey('Harbor Transit', 'organization'), identityNameKey('Harbor Transit Authority', 'organization'), 'only suffixes are removed, not distinguishing words');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-object-identity-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite'));
try {
  const evidence = store.ingestWorldMemoryPacket({ id: 'object-identity-evidence', title: 'Fixture evidence', sourceApp: 'identity-fixture', sourceKind: 'manual_packet', text: 'Fixture provenance for identity candidates.' });
  const make = (id: string, subtype: string, label: string, extra: Record<string, unknown> = {}) => store.upsertWorldMemoryObject({ id, kind: 'entity', subtype, displayLabel: label, sensitivity: 'public', ...extra } as never, { sourceId: evidence.source.id, localReference: id, role: 'mentioned_by', provenance: { fixture: id } });
  const a = make('org-a', 'organization', 'Northwind Holdings');
  const b = make('org-b', 'organization', 'Northwind Holdings, Inc.');
  const c = make('org-c', 'organization', 'International Business Machines', { aliases: ['IBM'] });
  const d = make('org-d', 'organization', 'IBM');
  const e = make('org-e', 'organization', 'Lakeside Ventures', { identifiers: { wikidata: 'Q42001' } });
  const f = make('org-f', 'organization', 'LV Capital Partners', { identifiers: { wikidata: 'Q42001' } });
  const g = make('person-g', 'person', 'John Smith');
  const h = make('person-h', 'person', 'John Smith');
  make('org-other', 'organization', 'Riverside Hospital');
  make('org-project', 'organization', 'Northwind Holdings', { projectId: 'project-x' });

  const candidates = store.getWorldMemoryObjectIdentityCandidates(100);
  const pair = (x: { id: string }, y: { id: string }) => candidates.find((item) => [item.leftObjectId, item.rightObjectId].sort().join('|') === [x.id, y.id].sort().join('|'));
  assert.equal(pair(a, b)?.blockingMethod, 'object_name_variant', 'a legal-suffix variant is a candidate');
  assert.equal(pair(c, d)?.blockingMethod, 'object_alias', 'a recorded alias is a candidate');
  assert.equal(pair(e, f)?.blockingMethod, 'object_strong_identifier', 'a shared identifier is a candidate even when names differ');
  assert.equal(pair(g, h)?.blockingMethod, 'object_same_name', 'namesakes are queued for review');
  assert.ok(!candidates.some((item) => [item.leftLabel, item.rightLabel].includes('Riverside Hospital')), 'unrelated names are not paired');
  assert.ok(!candidates.some((item) => [item.leftObjectId, item.rightObjectId].includes('org-project')), 'records in different projects are never paired');
  assert.ok(candidates.every((item) => item.status === 'review' && item.calibratedProbability === false && item.id.startsWith('obj:')), 'review-only, not probabilities');
  assert.equal(candidates[0].blockingMethod, 'object_strong_identifier', 'a shared identifier ranks first');
  assert.equal(pair(a, b)?.leftObjectId, 'org-a', 'the older record is the merge anchor');

  assert.equal(pair(e,f)?.features.requiresIdentifierReview, true);
  assert.notEqual(e.id,f.id, 'proposed identifiers are review-only');
  // Keep separate removes the pair; a merge removes it because one record is no longer live.
  store.keepWorldMemoryEntitiesSeparate(g.id, h.id, 'fixture namesakes');
  const merged = store.mergeWorldMemoryObjects({ primaryObjectId: a.id, secondaryObjectId: b.id, actor: 'operator', reason: 'fixture' } as never) as { report: { mergeId?: string } };
  const after = store.getWorldMemoryObjectIdentityCandidates(100);
  assert.ok(!after.some((item) => [item.leftObjectId, item.rightObjectId].sort().join('|') === [g.id, h.id].sort().join('|')), 'kept-separate pair is not offered again');
  assert.ok(!after.some((item) => [item.leftObjectId, item.rightObjectId].includes(b.id)), 'a merged record is not offered again');
  assert.ok(merged.report.mergeId, 'the object merge returns its audit id for Undo');
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
  delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
}
console.log('Object identity candidate tests passed.');
