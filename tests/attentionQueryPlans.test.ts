import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Needs attention must not read the whole records table on a cold store (25 Nov 2026: the cause-without-mechanism check
// started from every live record and took 16.6 s on the operator's store, holding every other Memory panel).
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-attention-plans-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { CAUSE_WITHOUT_MECHANISM_SQL } = await import('../src/platform/memory/server/attention/memoryAttention');
const store = new IntelRuntimeStore(path.join(root, 'workspace.sqlite'));
try {
  store.readMemoryAttention();
  const db = (store as any).db;
  // Live records a planner might prefer to start from (CROSS JOIN must keep the causal index first regardless).
  for (let i = 0; i < 200; i++) store.upsertWorldMemoryObject({ canonicalKey: `plan:${i}`, kind: 'entity', subtype: 'person', displayLabel: `Person ${i}`, description: 'Synthetic.', metadata: {} } as any);
  db.exec('ANALYZE');
  const plan = (db.prepare('EXPLAIN QUERY PLAN ' + CAUSE_WITHOUT_MECHANISM_SQL).all() as Array<{ detail: string }>).map((row) => row.detail);
  assert.match(plan[0], /SCAN r USING INDEX idx_wm_relations_causal/, 'the causal-link index drives the read');
  assert.ok(plan.some((step) => /SEARCH t USING .*\(id=\?\)/.test(step)), 'records are looked up by id, never scanned');
  // A source scope's news promotions are found from the matched sources (by-source index), never by walking every
  // projected projection (3.1 s for a scope of one source on the operator's store, 25 Nov 2026).
  const { objectIdsInSourceScopeSql } = await import('../src/platform/memory/server/memoryProvenanceSql');
  const scopeParams: unknown[] = [];
  const scopePlan = (db.prepare('EXPLAIN QUERY PLAN ' + objectIdsInSourceScopeSql({ apps: ['predictions'] } as any, undefined, scopeParams)).all(...scopeParams) as Array<{ detail: string }>).map((row) => row.detail);
  assert.ok(scopePlan.some((step) => /SEARCH projection USING COVERING INDEX idx_news_projections_source_promotion/.test(step)), 'news promotions joined by source');
  assert.ok(!scopePlan.some((step) => /idx_news_projections_status/.test(step)), 'not by walking every projected projection');
  // The background reader runs the rules on its read-only connection and the server only puts the answer together
  // (24 Dec 2026: the first list after a quiet period held every request for 1.8 to 4.3 s).
  const [cause, effect] = ['Port closed', 'Ships waited'].map((displayLabel, i) => store.upsertWorldMemoryObject({ canonicalKey: `plan:chain:${i}`, kind: 'event', displayLabel, description: 'Synthetic.', metadata: {} } as any));
  store.upsertWorldMemoryRelation({ sourceObjectId: cause.id, targetObjectId: effect.id, relationType: 'causes', label: 'causes', description: 'Synthetic.' } as any);
  const { WorldMemoryReadService } = await import('../src/platform/memory/server/worldMemoryReadService');
  const reads = new WorldMemoryReadService(store);
  try {
    const { invalidateAttention } = await import('../src/platform/memory/server/attention/memoryAttention');
    // The records are counted in the background; the comparison starts when that is done.
    for (let tries = 0; tries < 200 && (store.readMemoryAttention() as any).counting; tries++) await new Promise((resolve) => setTimeout(resolve, 25));
    const now = new Date(), plain = (value: unknown) => JSON.parse(JSON.stringify(value));
    invalidateAttention();
    const own = plain(store.readMemoryAttention({ now }));
    invalidateAttention();
    const rules = (await reads.attentionRules())!;
    assert.ok(Array.isArray(rules.items), 'the reader answers with the items of the rules');
    const calls: string[] = [], prepare = db.prepare.bind(db);
    db.prepare = (sql: string) => { calls.push(sql); return prepare(sql); };
    const merged = plain(store.readMemoryAttention({ now }, rules));
    db.prepare = prepare;
    assert.deepEqual(merged, own, 'the list is the same as the one the server reads itself');
    assert.ok(!calls.some((sql) => sql.includes(CAUSE_WITHOUT_MECHANISM_SQL.trim().slice(0, 60))), 'the server does not run the rules again');
    assert.equal(await reads.attentionRules(), undefined, 'a kept list is not read again');
    // The operator decides while the reader works: that answer is old, so it is read once more.
    invalidateAttention();
    const submit = (reads as any).submit.bind(reads); let reading = 0;
    (reads as any).submit = async (operation: string, ...rest: unknown[]) => { reading++; const answer = await submit(operation, ...rest); if (reading === 1) invalidateAttention(); return answer; };
    const [first, second] = await Promise.all([reads.attentionRules(), reads.attentionRules()]);
    assert.equal(reading, 2, 'read once more after a decision, and shared by callers at the same time');
    assert.equal(first, second);
    // Possible duplicates come from the reader too, and serve the attention list's own check.
    assert.deepEqual(plain(await reads.identityCandidates(50)), plain(store.readWorldMemoryObjectIdentityCandidates(50)));
  } finally { reads.close(); }
  console.log('Attention plans: the causal check reads only causal links; source scopes join news promotions by source.');
} finally { store.close(); fs.rmSync(root, { recursive: true, force: true }); }
