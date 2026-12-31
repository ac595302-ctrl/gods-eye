import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { createWorldMemoryGraphV2Page } from '../src/platform/memory/server/worldMemoryGraphV2';
import { worldMemoryObjectSourceLivenessSql } from '../src/platform/memory/server/worldMemoryReadPolicySql';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-wm-read-path-'));
const dbPath = path.join(directory, 'runtime.sqlite');
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const store = new IntelRuntimeStore(dbPath);
const storeSource = fs.readFileSync('src/platform/memory/server/intelRuntimeStore.ts', 'utf8');
const objectReadSource = fs.readFileSync('src/platform/memory/server/catalog/readCatalog.ts','utf8').replace(/reader\.db/g,'this.db');
const relationReadSource = fs.readFileSync('src/platform/memory/server/relations/readRelations.ts','utf8').replace(/reader\.db/g,'this.db');
assert.match(objectReadSource, /return this\.db\.transaction\(\(\) => \{/,
  'object rows and their graph revision must come from one SQLite read snapshot');
assert.match(relationReadSource, /return this\.db\.transaction\(\(\) => \{/,
  'relation rows and their graph revision must come from one SQLite read snapshot');

function insertScale(count: number, prefix: string) {
  for (let index = 0; index < count; index += 1) {
    store.upsertWorldMemoryObject({
      id: `${prefix}-${index}`,
      kind: index % 5 === 0 ? 'event' : 'entity',
      subtype: index % 5 === 0 ? 'event' : 'organization',
      displayLabel: `${prefix} object ${index}`,
      reviewStatus: 'verified',
      description: `Fixture ${prefix} ${index}`,
    });
  }
}

function cachedRevisionMatchesStore(label: string) {
  const db = new Database(dbPath, { readonly: true });
  try {
    const cached = Number((db.prepare('SELECT value FROM intel_world_memory_graph_revision_cache WHERE id = 1').get() as { value?: number } | undefined)?.value || 0);
    assert.ok(Number.isSafeInteger(cached) && cached >= 0, `${label}: graph revision must be a non-negative safe integer`);
    assert.equal(store.getWorldMemoryGraphRevision(), cached);
  } finally {
    db.close();
  }
}

try {
  insertScale(40, 'tiny');
  store.upsertWorldMemoryRelation({
    sourceObjectId: 'tiny-0',
    targetObjectId: 'tiny-21',
    relationType: 'linked_to',
    status: 'verified',
    confidence: 0.9,
  });
  cachedRevisionMatchesStore('after tiny fixture');

  const before = store.getWorldMemoryGraphRevision();
  store.upsertWorldMemoryObject({
    id: 'tiny-0',
    kind: 'entity',
    subtype: 'organization',
    displayLabel: 'tiny object 0',
    description: 'updated',
    reviewStatus: 'verified',
  });
  const after = store.getWorldMemoryGraphRevision();
  assert.ok(after > before, 'cached graph revision must increase after an object mutation');
  cachedRevisionMatchesStore('after object update');

  const beforeRollback = store.getWorldMemoryGraphRevision();
  const rollbackDb = new Database(dbPath);
  const mutateThenFail = rollbackDb.transaction(() => {
    rollbackDb.prepare('UPDATE intel_world_memory_objects SET revision = revision + 1 WHERE id = ?').run('tiny-0');
    throw new Error('rollback fixture');
  });
  assert.throws(mutateThenFail, /rollback fixture/);
  rollbackDb.close();
  assert.equal(
    store.getWorldMemoryGraphRevision(),
    beforeRollback,
    'a rolled-back graph mutation must also roll back its epoch increment',
  );

  const firstPage = store.listWorldMemoryObjects({ limit: 10, includeTotal: false });
  assert.equal(firstPage.objects.length, 10);
  assert.equal(firstPage.hasMore, true);
  assert.ok(firstPage.total >= 11, 'without includeTotal, total is a lower bound');

  const exact = store.listWorldMemoryObjects({ limit: 10, includeTotal: true });
  assert.equal(exact.objects.length, 10);
  assert.equal(exact.hasMore, true);
  assert.ok(exact.total > 10);
  assert.equal(exact.total, store.listWorldMemoryObjects({ limit: 10_000, includeTotal: true }).total);

  const last = store.listWorldMemoryObjects({ limit: 10, offset: exact.total - 5, includeTotal: true });
  assert.equal(last.hasMore, false);
  assert.ok(last.objects.length <= 10);

  const bulk = store.listWorldMemoryObjectsByIds(['tiny-0', 'tiny-21', 'missing-object']);
  assert.deepEqual(bulk.map((object) => object.id), ['tiny-0', 'tiny-21']);
  assert.equal(store.getWorldMemoryObject('tiny-0')?.displayLabel, bulk[0]?.displayLabel);

  const graph = createWorldMemoryGraphV2Page(store, { query: 'tiny object 0', limit: 2 });
  assert.ok(graph.contextNodes.some((node) => node.id === 'tiny-21') || graph.seedNodes.some((node) => node.id === 'tiny-21'));
  assert.equal(graph.graphRevision, store.getWorldMemoryGraphRevision());

  const shortLike = store.listWorldMemoryObjects({ query: 'a', includeTotal: false, limit: 10 });
  assert.equal(shortLike.objects.length, 0, 'sub-3 character LIKE queries must not scan the catalog');
  const tokenLike = store.listWorldMemoryObjects({ query: 'tiny', includeTotal: false, limit: 10 });
  assert.ok(tokenLike.objects.length > 0, 'LIKE search must find parameterized token matches');
  assert.ok(tokenLike.objects.every((object) => object.displayLabel.toLowerCase().includes('tiny')));

  store.upsertWorldMemoryObject({
    id: 'ai-org',
    kind: 'entity',
    subtype: 'organization',
    displayLabel: 'AI Labs',
    reviewStatus: 'verified',
    description: 'Prefix search fixture',
  });
  store.upsertWorldMemoryObject({
    id: 'huawei-org',
    kind: 'entity',
    subtype: 'organization',
    displayLabel: '华为',
    reviewStatus: 'verified',
    description: 'Unicode search fixture',
  });
  const aiLike = store.listWorldMemoryObjects({ query: 'AI', includeTotal: false, limit: 10 });
  assert.ok(aiLike.objects.some((object) => object.id === 'ai-org'), 'two-letter prefix LIKE must match normalized labels');
  const cjkLike = store.listWorldMemoryObjects({ query: '华为', includeTotal: false, limit: 10 });
  assert.ok(cjkLike.objects.some((object) => object.id === 'huawei-org'), 'non-Latin LIKE tokens must match catalog labels');

  const beforeSoftDelete = store.getWorldMemoryGraphRevision();
  store.deleteWorldMemoryObject('tiny-39', { reason: 'read-path-revision-check' });
  const afterSoftDelete = store.getWorldMemoryGraphRevision();
  assert.ok(afterSoftDelete > beforeSoftDelete, 'soft deletion must advance rather than decrement the graph mutation epoch');
  cachedRevisionMatchesStore('after soft delete');

  const beforeHardDelete = store.getWorldMemoryGraphRevision();
  store.deleteWorldMemoryObject('tiny-38', { reason: 'read-path-hard-delete-check', hard: true });
  const afterHardDelete = store.getWorldMemoryGraphRevision();
  assert.ok(afterHardDelete > beforeHardDelete, 'hard deletion must advance the graph mutation epoch');
  cachedRevisionMatchesStore('after hard delete');

  insertScale(1_000, 'scale');
  const pageStarted = Date.now();
  const scalePage = store.listWorldMemoryObjects({ limit: 120, includeTotal: false });
  const pageMs = Date.now() - pageStarted;
  assert.equal(scalePage.objects.length, 120);
  assert.equal(scalePage.hasMore, true);

  const countStarted = Date.now();
  const scaleExact = store.listWorldMemoryObjects({ limit: 120, includeTotal: true });
  const countMs = Date.now() - countStarted;
  assert.ok(scaleExact.total >= 1_040);

  const explainDb = new Database(dbPath, { readonly: true });
  const objectPlan = explainDb.prepare(`
    EXPLAIN QUERY PLAN
    SELECT o.id
    FROM intel_world_memory_objects o
    WHERE o.deleted_at IS NULL AND ${worldMemoryObjectSourceLivenessSql('o')}
    ORDER BY o.updated_at DESC, o.display_label COLLATE NOCASE, o.id DESC
    LIMIT 121 OFFSET 0
  `).all() as Array<{ detail?: string }>;
  const revisionPlan = explainDb.prepare('EXPLAIN QUERY PLAN SELECT value FROM intel_world_memory_graph_revision_cache WHERE id = 1').all() as Array<{ detail?: string }>;
  const relationPlan = explainDb.prepare(`
    EXPLAIN QUERY PLAN
    SELECT r.id
    FROM intel_world_memory_relations r
    JOIN intel_world_memory_objects source ON source.id = r.source_object_id
    JOIN intel_world_memory_objects target ON target.id = r.target_object_id
    WHERE r.deleted_at IS NULL AND source.deleted_at IS NULL AND target.deleted_at IS NULL
      AND ${worldMemoryObjectSourceLivenessSql('source')}
      AND ${worldMemoryObjectSourceLivenessSql('target')}
    ORDER BY r.updated_at DESC, r.id DESC
    LIMIT 201 OFFSET 0
  `).all() as Array<{ detail?: string }>;
  const contextPlan = explainDb.prepare(`
    EXPLAIN QUERY PLAN
    SELECT o.id FROM intel_world_memory_objects o
    WHERE o.id IN ('tiny-0','tiny-21') AND o.deleted_at IS NULL
  `).all() as Array<{ detail?: string }>;
  explainDb.close();

  console.log(JSON.stringify({
    event: 'world_memory_read_path_fixture',
    tinyObjects: 41,
    scaleObjects: scaleExact.total,
    firstPageMs: pageMs,
    includeTotalMs: countMs,
    graphRevision: store.getWorldMemoryGraphRevision(),
    explainObjects: objectPlan.map((row) => row.detail),
    explainRevision: revisionPlan.map((row) => row.detail),
    explainRelations: relationPlan.map((row) => row.detail),
    explainContext: contextPlan.map((row) => row.detail),
  }));

  const denseIds = Array.from({ length: 80 }, (_, index) => `tiny-${index % 40}`);
  const denseStarted = Date.now();
  const dense = store.listWorldMemoryObjectsByIds(denseIds);
  const denseMs = Date.now() - denseStarted;
  assert.ok(dense.length <= 40);
  assert.ok(denseMs < 250, `bulk context load should stay set-based (${denseMs}ms)`);

  const revisionGuardDb = new Database(dbPath);
  const validRevision = store.getWorldMemoryGraphRevision();
  revisionGuardDb.prepare('UPDATE intel_world_memory_graph_revision_cache SET value = -1 WHERE id = 1').run();
  assert.throws(
    () => store.getWorldMemoryGraphRevision(),
    /graph revision cache is invalid/i,
    'corrupt negative epochs must fail clearly instead of being exposed to clients',
  );
  revisionGuardDb.prepare('UPDATE intel_world_memory_graph_revision_cache SET value = ? WHERE id = 1').run(validRevision);
  revisionGuardDb.close();

  console.log('World Memory read-path performance contracts passed.');
} finally {
  store.close();
}
