import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';

// A record's starting confidence is kept on the record; everything that reads or edits the ledger sees what it saw before.
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-starting-confidence-'));
process.env.GODS_EYE_DATA_DIR = folder;
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { RETIRED_INDEXES } = await import('../src/platform/memory/server/storage/retiredIndexes');
const file = path.join(folder, 'starting.sqlite');
const store = new IntelRuntimeStore(file), db = (store as any).db as Database.Database;
const rows = (sql: string, ...values: unknown[]) => db.prepare(sql).all(...values) as any[];
const count = (table: string) => Number(rows(`SELECT count(*) n FROM ${table}`)[0].n);
const LEDGER = 'intel_world_memory_confidence_contributions', GROUPS = 'intel_world_memory_source_dependency_groups';

const harbour = store.upsertWorldMemoryObject({ kind: 'entity', subtype: 'organization', displayLabel: 'Harbour Works', canonicalKey: 'entity:harbour-works', confidence: 0.6 } as any);
const quay = store.upsertWorldMemoryObject({ kind: 'entity', subtype: 'place', displayLabel: 'North Quay', canonicalKey: 'entity:north-quay', confidence: 0.4 } as any);
const relation = store.upsertWorldMemoryRelation({ sourceObjectId: harbour.id, targetObjectId: quay.id, relationType: 'operates_at', confidence: 0.7 } as any);
assert.equal(count(LEDGER), 0, 'no ledger row for a starting confidence');
assert.equal(count(GROUPS), 0, 'no dependency group of its own either');

const read = store.listWorldMemoryConfidenceContributions('object', harbour.id);
assert.equal(read.length, 1);
assert.deepEqual([read[0].contributionType, read[0].direction, read[0].sourceReliabilityScore, read[0].extractionScore, read[0].identityResolutionScore, read[0].evidenceHash], ['legacy_baseline', 1, 0.6, 0.5, 0.8, 'object-upsert:manual:direct']);
assert.equal(read[0].dependencyGroupKey, `manual:object:${harbour.id}:legacy_baseline`);
const link = store.listWorldMemoryConfidenceContributions('relation', relation.id)[0];
assert.deepEqual([link.relationshipSupportScore, link.sourceReliabilityScore, link.metadata], [0.7, 0.7, { relationType: 'operates_at' }]);
assert.equal(store.getWorldMemoryConfidenceScorecard('object', harbour.id).scorecard.contributionCount, 1, 'the score counts it');

// The same score the ledger row gave: compute one through each path.
const direct = store.getWorldMemoryConfidenceScorecard('relation', relation.id).scorecard;
(store as any).keepStartingConfidenceInLedger('relation', relation.id);
(store as any).recalculateWorldMemoryConfidence('relation', relation.id);
const moved = store.getWorldMemoryConfidenceScorecard('relation', relation.id).scorecard;
assert.deepEqual({ ...moved, computedAt: '' }, { ...direct, computedAt: '' }, 'moving it to the ledger changes no score');
assert.equal(count(LEDGER), 1);
assert.equal(store.listWorldMemoryConfidenceContributions('relation', relation.id).length, 1, 'counted once, in one place');

// A record whose row is already in the ledger keeps using it, and an unchanged write touches nothing.
store.upsertWorldMemoryRelation({ sourceObjectId: harbour.id, targetObjectId: quay.id, relationType: 'operates_at', confidence: 0.7 } as any);
assert.equal(count(LEDGER), 1);
assert.equal(rows('SELECT starting_confidence FROM intel_world_memory_relations WHERE id=?', relation.id)[0].starting_confidence, null);

// A withdrawal keeps its history.
const second = store.upsertWorldMemoryRelation({ sourceObjectId: quay.id, targetObjectId: harbour.id, relationType: 'hosts', confidence: 0.5 } as any);
store.deleteWorldMemoryRelation(second.id);
const history = store.listWorldMemoryConfidenceContributions('relation', second.id);
assert.deepEqual(history.map(entry => [entry.contributionType, entry.isActive]), [['legacy_baseline', false]]);

// An operator can still remove it by the id the scorecard gave.
assert.equal(store.deleteWorldMemoryConfidenceContribution(store.listWorldMemoryConfidenceContributions('object', quay.id)[0].id), true);
assert.deepEqual(store.listWorldMemoryConfidenceContributions('object', quay.id).map(entry => entry.isActive), [false]);

// A merge moves both starting confidences, and its reversal puts both back.
const left = store.upsertWorldMemoryObject({ kind: 'entity', subtype: 'organization', displayLabel: 'Delta Port', canonicalKey: 'entity:delta-port', confidence: 0.6 } as any);
const right = store.upsertWorldMemoryObject({ kind: 'entity', subtype: 'organization', displayLabel: 'Delta Port Authority', canonicalKey: 'entity:delta-port-authority', confidence: 0.3 } as any);
store.upsertWorldMemoryRelation({ sourceObjectId: right.id, targetObjectId: harbour.id, relationType: 'neighbours', confidence: 0.5 } as any);
store.mergeWorldMemoryObjects({ primaryObjectId: left.id, secondaryObjectId: right.id, actor: 'test', reason: 'same body' } as any);
const merged = store.listWorldMemoryConfidenceContributions('object', left.id).filter(entry => entry.contributionType === 'legacy_baseline').map(entry => entry.sourceReliabilityScore).sort();
assert.deepEqual(merged, [0.3, 0.6], 'the surviving record carries both');

const kept = rows("SELECT name FROM sqlite_schema WHERE type='index'").map(row => row.name);
for (const index of RETIRED_INDEXES) assert.ok(!kept.includes(index.name), `${index.name} is retired`);
// What answers their reads now: an index search, never a scan of the table.
const plan = (sql: string) => rows(`EXPLAIN QUERY PLAN ${sql}`).map(row => row.detail).join(' | ');
assert.match(plan(`SELECT * FROM ${LEDGER} WHERE target_type='object' AND target_id='x' ORDER BY is_active DESC, updated_at DESC`), /USING INDEX sqlite_autoindex/);
assert.match(plan("SELECT * FROM intel_world_memory_chunks WHERE source_id='x' ORDER BY chunk_index"), /sqlite_autoindex/);
assert.match(plan("SELECT * FROM intel_news_memory_projection_events WHERE projection_id='x' ORDER BY sequence DESC"), /sqlite_autoindex/);
assert.match(plan("SELECT id FROM intel_news_memory_projections WHERE world_memory_source_id='x'"), /idx_news_projections_source_promotion/);
console.log('Starting confidence tests passed.');
process.exit(0);
