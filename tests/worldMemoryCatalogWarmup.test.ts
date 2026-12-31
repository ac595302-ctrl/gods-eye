import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-warmup-'));
process.env.GODS_EYE_DATA_DIR = dir;
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(dir, 'memory');
process.env.GODS_EYE_DESKTOP_TOKEN = 'test';

try {
  const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
  const { WorldMemoryReadService } = await import('../src/platform/memory/server/worldMemoryReadService');
  const { rememberRead, readsAhead } = await import('../src/platform/memory/server/readWarmup');
  const store = new IntelRuntimeStore(path.join(dir, 'runtime.sqlite'));
  const reader = new WorldMemoryReadService(store);
  try {
    store.upsertWorldMemoryObject({ id: 'a', kind: 'entity', displayLabel: 'Reader Alice', subtype: 'person', reviewStatus: 'verified' });
    rememberRead('catalog', { collection: 'people', limit: 10 });
    const query = { query: 'Alice', includeTotal: false, limit: 1 };
    const expected = store.listWorldMemoryObjects(query);
    assert.equal(expected.objects[0]?.id, 'a');
    // Inspect dispatch in the same turn, before either worker can answer. No timing thresholds.
    type Lane = { active?: { operation: string; query: unknown }; worker?: unknown };
    const { short, long } = reader as unknown as { short: Lane; long: Lane };
    const warm = reader.warm();
    const foreground = reader.catalog(query);
    const status = reader.status();
    const duplicate = reader.warm();
    const dispatch = [long.active?.operation, short.active?.operation, short.active?.query];
    const workers = [short.worker, long.worker];
    const [warmed, page, counts, twice] = await Promise.all([warm, foreground, status, duplicate]);
    assert.deepEqual(dispatch, ['catalog', 'catalog', query], 'an interactive catalog must start while a speculative catalog runs');
    assert.deepEqual(page, expected);
    assert.equal(counts.objectCount, 1, 'a long request arriving during catalog warmup completes');
    assert.equal(twice, 0, 'one speculative pass at a time');
    assert.ok(warmed > 0);
    assert.equal(await reader.warm(), readsAhead().length, 'an idle pass warms every eligible list');
    assert.equal(short.worker, workers[0]);
    assert.equal(long.worker, workers[1]);
    const active = reader.catalog(query);
    assert.equal(await reader.warm(), 0, 'a live request takes priority over new speculative work');
    const opened = reader.record({ id: 'a' });
    assert.equal(short.active?.operation,'catalog','the existing catalog keeps its reader');
    assert.equal(long.active?.operation,'record','an exact record starts in the idle warm reader');
    assert.deepEqual((await opened)?.object.id,'a');
    await active;
    const reading = reader.record({ id: 'a' });
    const keyword = reader.catalog({ query:'Alice',collection:'people',wordStarts:true,limit:50,includeRelations:false,includeTotal:false,policyProfile:'operator-catalog' });
    assert.equal(short.active?.operation,'record','the exact record keeps its reader');
    assert.equal(long.active?.operation,'catalog','a bounded keyword page starts on an already warm spare reader');
    assert.equal((await keyword).objects[0]?.id,'a');
    assert.equal((await reading)?.object.id,'a');

  } finally {
    reader.close();
    store.close();
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
