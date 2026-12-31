import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { aggregateWorldMemoryConfidence } from '../src/features/unified-memory/runtime/worldMemoryConfidence';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';

// The scorecard of a record that many sources name (21 Dec 2026): the sums are kept, and new evidence changes only the part
// of its own group; the rows of the other groups are not read again. After every kind of change the scorecard is the one a full read gives.
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-confidence-totals-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite')), db = (store as unknown as { db: import('better-sqlite3').Database }).db;
let state = 11; const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
const ledgerReads: string[] = [], prepare = db.prepare.bind(db);
(db as any).prepare = (sql: string) => { if (/FROM intel_world_memory_confidence_contributions WHERE target_type = \? AND target_id = \? ORDER BY is_active/.test(sql)) ledgerReads.push(sql); return prepare(sql); };
try {
  const target = store.upsertWorldMemoryObject({ id: 'busy-record', kind: 'entity', subtype: 'organization', displayLabel: 'Synthetic Harbour Group', confidence: 0.6, reviewStatus: 'verified' });
  const add = (index: number, group = `publisher:${index}`, more: Record<string, unknown> = {}) => store.upsertWorldMemoryConfidenceContribution({ targetType: 'object', targetId: target.id, contributionType: 'source_support', dependencyGroupKey: group,
    direction: random() < 0.2 ? -1 : 1, weight: 0.2 + random() * 1.2, extractionScore: random(), identityResolutionScore: random(), relationshipSupportScore: random(), sourceReliabilityScore: random(), evidenceHash: `evidence-${index}`, ...more });
  const check = (label: string) => {
    const kept = store.getWorldMemoryConfidenceScorecard('object', target.id), whole = aggregateWorldMemoryConfidence({ targetType: 'object', targetId: target.id, contributions: kept.contributions });
    assert.deepEqual({ ...kept.scorecard, computedAt: '' }, { ...whole, computedAt: '' }, label);
    assert.equal('totals' in kept.scorecard, false, 'the sums are not part of what readers see');
    assert.equal('totals' in (store.getWorldMemoryObject(target.id)!.confidenceScorecard as object), false);
  };
  for (let index = 0; index < 60; index++) { add(index); check(`after ${index + 1} sources`); }
  assert.ok(ledgerReads.length <= 10, `only the first few read the whole ledger, not ${ledgerReads.length}`);

  // More evidence in a group that is there, the same evidence with another weight, and evidence that is kept but not active.
  ledgerReads.length = 0;
  add(100, 'publisher:7'); check('a second piece of evidence in one group');
  add(100, 'publisher:7', { weight: 1.9 }); check('the same evidence, corrected');
  add(101, 'publisher:new', { isActive: false }); check('evidence that does not count');
  add(100, 'publisher:7', { isActive: false }); check('evidence that is switched off');
  add(7, 'publisher:7', { isActive: false }); check('a group with nothing left that counts');
  add(102); check('and a new source');
  assert.equal(ledgerReads.length, 0, 'none of these reads the whole ledger');

  // A withdrawal reads all rows again.
  const some = store.listWorldMemoryConfidenceContributions('object', target.id).find((entry) => entry.dependencyGroupKey === 'publisher:12')!;
  store.deleteWorldMemoryConfidenceContribution(some.id); check('after a withdrawal');
  // Rows that went away without a word (a build before this one): the count at each sixteenth row finds it.
  prepare("DELETE FROM intel_world_memory_confidence_contributions WHERE target_id = ? AND evidence_hash IN ('evidence-20', 'evidence-21')").run(target.id);
  for (let index = 200; index < 216; index++) add(index);
  check('after rows were removed elsewhere');
  prepare("UPDATE intel_world_memory_objects SET confidence_scorecard_json = '{\"totals\":[1,2]}' WHERE id = ?").run(target.id);
  add(104); check('after unreadable sums');
  const reads = ledgerReads.length; add(105); check('and the sums are kept again'); assert.equal(ledgerReads.length, reads);

  // A link that is archived and then named again: its earlier evidence no longer counts, so its sums may not be used.
  const other = store.upsertWorldMemoryObject({ id: 'other-record', kind: 'entity', subtype: 'organization', displayLabel: 'Synthetic Pilots', reviewStatus: 'verified' });
  const link = () => store.upsertWorldMemoryRelation({ id: 'busy-link', relationKey: 'busy-link', sourceObjectId: target.id, targetObjectId: other.id, relationType: 'works_with', confidence: 0.6 } as never);
  const support = (index: number) => store.upsertWorldMemoryConfidenceContribution({ targetType: 'relation', targetId: 'busy-link', contributionType: 'source_support', dependencyGroupKey: `publisher:${index}`, direction: 1, weight: 1, extractionScore: 0.5, identityResolutionScore: 0.5, relationshipSupportScore: 0.5, sourceReliabilityScore: 0.5, evidenceHash: `link-${index}` });
  link(); for (let index = 0; index < 12; index++) support(index);
  store.deleteWorldMemoryRelation('busy-link'); link(); support(50);
  const again = store.getWorldMemoryConfidenceScorecard('relation', 'busy-link');
  assert.deepEqual({ ...again.scorecard, computedAt: '' }, { ...aggregateWorldMemoryConfidence({ targetType: 'relation', targetId: 'busy-link', contributions: again.contributions }), computedAt: '' }, 'a link that came back');
  console.log('confidenceTotals: a busy record adds new evidence to its kept sums, and every change gives the scorecard of a full read.');
} finally { store.close(); fs.rmSync(directory, { recursive: true, force: true }); }
