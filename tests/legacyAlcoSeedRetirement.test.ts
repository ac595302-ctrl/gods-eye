import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';

const LEGACY_MEMORY_ID = 'v4_memory_legacy_alco_seed';
const LEGACY_SOURCE_ID = `wm_agent_${LEGACY_MEMORY_ID}`;
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-legacy-alco-retirement-'));
const dbPath = path.join(directory, 'runtime.sqlite');
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');

let store = new IntelRuntimeStore(dbPath);

try {
  assert.equal(
    store.listAgentMemories({ includeArchived: true, limit: 5_000 }).some((memory) => memory.id === LEGACY_MEMORY_ID),
    false,
    'fresh stores must not manufacture the retired ALCO placeholder memory',
  );
  assert.equal(
    store.listWorldMemorySources({ includeDeleted: true, limit: 5_000 }).sources.some((source) => source.id === LEGACY_SOURCE_ID),
    false,
    'fresh stores must not manufacture the retired mirrored source',
  );

  store.saveAgentMemory({
    id: LEGACY_MEMORY_ID,
    layer: 'global_lesson',
    scopeKey: 'global',
    title: 'Legacy ALCO permanent-memory seed',
    content: '# Math\n# Operations\n# Cognitive Bridging\n# The Formalist Collision',
    tags: ['legacy', 'seed', 'alco-memory'],
    domain: null,
    claimType: null,
    projectId: null,
    sourceRunIds: [],
    sourceAuditIds: [],
    confidence: 0.65,
    useCount: 0,
    successCount: 0,
    failureCount: 0,
    pinned: true,
    archived: false,
    containsAuthenticatedContent: false,
    expiresAt: null,
  });
  assert.ok(store.listWorldMemorySources({ includeDeleted: false, limit: 5_000 }).sources.some((source) => source.id === LEGACY_SOURCE_ID));
  assert.ok(store.getWorldMemoryStatus().objectCount > 0, 'fixture must reproduce placeholder graph pollution');
  store.close();

  store = new IntelRuntimeStore(dbPath);
  assert.equal(
    store.listAgentMemories({ includeArchived: true, limit: 5_000 }).some((memory) => memory.id === LEGACY_MEMORY_ID),
    false,
    'startup retirement must remove the legacy Agent Memory producer',
  );
  const retiredSource = store.listWorldMemorySources({ includeDeleted: true, limit: 5_000 }).sources.find((source) => source.id === LEGACY_SOURCE_ID);
  assert.ok(retiredSource?.deletedAt, 'startup retirement must tombstone the mirrored World Memory source');
  assert.equal(store.getWorldMemoryStatus().objectCount, 0, 'source-owned placeholder objects must leave the live catalog');
  assert.equal(store.getWorldMemoryStatus().relationCount, 0, 'source-owned placeholder relations must leave the live graph');

  const imported = store.importAgentMemoryBundle({
    version: 1,
    memories: [{
      id: LEGACY_MEMORY_ID,
      layer: 'global_lesson',
      scopeKey: 'global',
      title: 'Legacy ALCO permanent-memory seed',
      content: '# Reintroduced placeholder',
      containsAuthenticatedContent: false,
    }],
    patches: [],
    promptModules: [],
  });
  assert.equal(imported.memories, 0, 'legacy bundles must not reintroduce the retired producer');
  assert.equal(store.listAgentMemories({ includeArchived: true, limit: 5_000 }).some((memory) => memory.id === LEGACY_MEMORY_ID), false);
} finally {
  try { store.close(); } catch { /* already closed */ }
  fs.rmSync(directory, { recursive: true, force: true });
  delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
}

console.log('Legacy ALCO placeholder seed retirement tests passed.');
