import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mock } from 'node:test';
import { createProjectedJSONStorage } from '../src/store/projectedJSONStorage';
import { createDebouncedQuotaSafeStorage } from '../src/store/safeStorage';

// A fresh process and explicit full collections test actual reachability, not
// an assumed byte estimate or a production-only inspection hook.
const gc = spawnSync(process.execPath, ['--expose-gc', '--import', 'tsx', '--input-type=module', '-e', `
  import assert from 'node:assert/strict';
  import { createProjectedJSONStorage } from './src/store/projectedJSONStorage.ts';
  import { createDebouncedQuotaSafeStorage } from './src/store/safeStorage.ts';
  const backing = createDebouncedQuotaSafeStorage(undefined, 1);
  const adapter = createProjectedJSONStorage(() => backing);
  function seed() {
    const state = { payload: 'x'.repeat(100000) };
    const weak = new WeakRef(state);
    adapter.setItem('fixture', { state, version: 1 });
    return weak;
  }
  const weak = seed();
  function seedCanceledFailure() {
    const canceledBacking = createDebouncedQuotaSafeStorage(undefined, 1);
    const canceledAdapter = createProjectedJSONStorage(() => canceledBacking);
    const state = { payload: 'x'.repeat(100000), toJSON() {
      canceledBacking.removeItem('canceled');
      throw new Error('Canceled encoding');
    } };
    const weak = new WeakRef(state);
    canceledAdapter.setItem('canceled', { state, version: 1 });
    return { weak, canceledAdapter };
  }
  const canceled = seedCanceledFailure();
  function seedClearedFailure() {
    const otherBacking = createDebouncedQuotaSafeStorage(undefined, 1);
    const otherAdapter = createProjectedJSONStorage(() => otherBacking);
    const state = { payload: 'x'.repeat(100000), toJSON() {
      otherBacking.clear();
      throw new Error('Cleared encoding');
    } };
    const weak = new WeakRef(state);
    otherAdapter.setItem('cleared', { state, version: 1 });
    return { weak, otherAdapter };
  }
  const cleared = seedClearedFailure();
  await new Promise(resolve => setTimeout(resolve, 10));
  for (let index = 0; index < 8; index++) {
    await new Promise(resolve => setImmediate(resolve));
    global.gc();
  }
  assert.equal(weak.deref(), undefined, 'encoded snapshot must not remain retained by the adapter');
  assert.equal(canceled.weak.deref(), undefined, 'removed failed snapshot must be released before any adapter read');
  assert.equal(cleared.weak.deref(), undefined, 'cleared failed snapshot must be released before any adapter read');
  assert.equal(await cleared.otherAdapter.getItem('cleared'), null);
  assert.equal(await canceled.canceledAdapter.getItem('canceled'), null);
  assert.equal((await adapter.getItem('fixture')).state.payload.length, 100000, 'durable serialized data remains intact');
`], { cwd: process.cwd(), encoding: 'utf8', timeout: 15_000 });
assert.equal(gc.status, 0, `${gc.error || ''}\n${gc.stderr}`);

mock.timers.enable({ apis: ['setTimeout'] });
try {
  const backing = createDebouncedQuotaSafeStorage(undefined, 10);
  const adapter = createProjectedJSONStorage(() => backing)!;
  adapter.setItem('reentrant', { state: { toJSON: () => {
    adapter.setItem('reentrant', { state: { newest: true }, version: 1 });
    return { obsolete: true };
  } }, version: 1 });
  mock.timers.tick(10);
  mock.timers.tick(10);
  assert.deepEqual(await adapter.getItem('reentrant'), { state: { newest: true }, version: 1 });

  for (const clear of [false, true]) {
    for (const fail of [false, true]) {
      adapter.setItem('removed', { state: { toJSON: () => {
        if (clear) backing.clear(); else adapter.removeItem('removed');
        if (fail) throw new Error('removed during serialization');
        return { obsolete: true };
      } }, version: 1 });
      mock.timers.tick(10);
      mock.timers.tick(10);
      assert.equal(await adapter.getItem('removed'), null, 'remove/clear during success or failure cannot resurrect the old snapshot');
    }
  }
} finally { mock.timers.reset(); }
console.log('Deferred snapshot release and reentrant ownership contracts passed.');
