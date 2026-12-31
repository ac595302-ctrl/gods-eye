import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { INTEL_RUNTIME_SCHEMA_VERSION } from '../src/platform/memory/server/intelRuntimeMigrations';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-wm-migration-'));
const dbPath = path.join(tmp, 'runtime.sqlite');
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(tmp, 'ssd-world-memory');

const store = new IntelRuntimeStore(dbPath);

try {
  assert.ok(INTEL_RUNTIME_SCHEMA_VERSION >= 42, 'expected canonical news promotion event type and review identity columns');

  const packet = store.ingestWorldMemoryPacket({
    title: 'Migration v14 parity packet',
    sourceApp: 'test-suite',
    sourceKind: 'manual_packet',
    scopeKey: 'migration',
    sensitivity: 'internal',
    datasetId: 'dataset_migration_v14',
    labels: ['migration', 'v14'],
    text: 'Fresh database after migration v14 should accept dataset and label columns.',
  });

  assert.equal(packet.source.datasetId, 'dataset_migration_v14');
  assert.ok(packet.source.labels.includes('migration'));

  const deleted = store.deleteWorldMemorySource(packet.source.id, { reason: 'migration_test_cleanup' });
  assert.equal(deleted, true);

  console.log('worldMemoryMigrations.test.ts passed');
} finally {
  store.close();
}
