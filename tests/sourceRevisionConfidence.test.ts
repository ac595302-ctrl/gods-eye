import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { aggregateWorldMemoryConfidence } from '../src/features/unified-memory/runtime/worldMemoryConfidence';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-revision-confidence-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'memory');
process.env.GODS_EYE_WORLD_MEMORY_CONFIDENCE_MODE = 'active';
const store = new IntelRuntimeStore(path.join(directory, 'fixture.sqlite'));

try {
  const revise = (i: number) => store.ingestWorldMemoryPacket({
    id: 'report', title: 'Morning reporting', sourceApp: 'global-feed', sourceKind: 'feed_item',
    text: 'An update on a local holding company, edition ' + i + '.',
    metadata: { objects: [{
      id: 'company', identityScope: 'source', type: 'organization', label: 'Harbour Company', aliases: ['Harbour'],
      identifiers: { domain: 'harbour.example' }, confidence: i % 2 ? 0.63 : 0.84,
    }] },
  });
  const source = revise(0).source;
  const target = store.listWorldMemoryObjects({ query: 'Harbour', includeRelations: true, limit: 50, offset: 0 })
    .objects.find(x => (x.metadata?.identifiers as { domain?: string })?.domain === 'harbour.example');
  assert.ok(target);
  const id = target.id, first = store.getWorldMemoryConfidenceScorecard('object', id);
  const group = first.contributions.find(c => c.sourceId === source.id)?.dependencyGroupKey;
  assert.ok(group);
  const add = (i: number, dependencyGroupKey: string, sourceId?: string) => store.upsertWorldMemoryConfidenceContribution({
    targetType: 'object', targetId: id, contributionType: 'source_support', dependencyGroupKey, sourceId,
    direction: i % 4 === 1 ? -1 : 1, weight: 0.3 + i % 7 / 5, extractionScore: 0.61, identityResolutionScore: 0.7,
    relationshipSupportScore: 0.5, sourceReliabilityScore: 0.73, evidenceHash: 'evidence-' + i,
  });
  const check = (step: string) => {
    const kept = store.getWorldMemoryConfidenceScorecard('object', id);
    const whole = aggregateWorldMemoryConfidence({ targetType: 'object', targetId: id, contributions: kept.contributions });
    assert.deepEqual({ ...kept.scorecard, computedAt: '' }, { ...whole, computedAt: '' }, step);
    assert.equal(store.getWorldMemoryObject(id, true)?.confidence, whole.finalConfidence, step + ' in active mode');
    return kept.contributions.filter(c => c.isActive && c.sourceId === source.id);
  };
  for (let i = 0; i < 73; i++) add(i, 'publisher-' + i);
  add(90, group); // A different contribution in the same group must survive.
  add(91, group, source.id); // This one goes away with the old edition.
  check('initial');
  const observed = store as unknown as {
    confidenceEvidence: (kind: string, targetId: string, groupId?: string) => unknown;
    db: import('better-sqlite3').Database;
  };
  const original = observed.confidenceEvidence.bind(store);
  let bigReads = 0;
  observed.confidenceEvidence = (kind, targetId, groupId) => {
    if (kind === 'object' && targetId === id && !groupId) bigReads++;
    return original(kind, targetId, groupId);
  };
  for (let i = 1; i <= 5; i++) {
    revise(i);
    assert.equal(check('edition ' + i).length, 1);
  }
  assert.equal(bigReads, 0, 'one amended source should not reread every other publisher');

  store.deleteWorldMemorySource(source.id);
  assert.equal(check('withdrawn').length, 0);
  store.restoreWorldMemorySource(source.id);
  assert.ok(check('restored').length > 0);
  assert.equal(bigReads, 0, 'source visibility uses the same bounded update');

  // Rows changed outside this version. A revision of the same size still needs to detect the discrepancy.
  observed.db.prepare("DELETE FROM intel_world_memory_confidence_contributions WHERE target_id=? AND evidence_hash='evidence-20'").run(id);
  revise(6);
  check('row count changed');
  assert.ok(bigReads > 0);
  bigReads = 0;
  add(130, 'another-group', source.id);
  revise(7);
  assert.equal(check('two affected groups').length, 1);
  assert.ok(bigReads > 0, 'ambiguous changes use the complete ledger');

  // A second source can share a crowded group. It should avoid keeping the group twice.
  const extra = store.ingestWorldMemoryPacket({
    id: 'related', title: 'Related report', sourceApp: 'global-feed', sourceKind: 'feed_item', text: 'A related item.',
  }, { materializeCanonical: false }).source;
  for (let i = 200; i < 265; i++) add(i, group);
  add(300, group, extra.id);
  bigReads = 0;
  store.deleteWorldMemorySource(extra.id);
  check('large shared group');
  assert.ok(bigReads > 0, 'a very large group takes the full path');
  console.log('Revised, withdrawn and restored source confidence matches all evidence. Shared groups and uncertain ledgers covered.');
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
}
