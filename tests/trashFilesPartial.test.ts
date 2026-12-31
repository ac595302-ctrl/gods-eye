import assert from 'node:assert/strict';
import { moveFilesToTrash } from '../src/features/recycle-bin/ui/memoryTrashClient';

const originalFetch = globalThis.fetch;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const originalCustomEvent = Object.getOwnPropertyDescriptor(globalThis, 'CustomEvent');
let invalidations = 0, requests = 0;
Object.defineProperty(globalThis, 'window', { configurable: true, value: { dispatchEvent: (event: Event) => { if (event.type === 'world-memory:invalidated') invalidations++; } } });
Object.defineProperty(globalThis, 'CustomEvent', { configurable: true, value: class extends Event { constructor(type: string) { super(type); } } });
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
try {
  globalThis.fetch = (async () => ++requests === 1
    ? response({ moved: 2, records: 1, more: true })
    : response({ error: 'Synthetic interruption' }, 503)) as typeof fetch;
  const progress: number[][] = [];
  await assert.rejects(() => moveFilesToTrash((files, records) => progress.push([files, records])), /Synthetic interruption/);
  assert.deepEqual(progress, [[2, 1]], 'confirmed progress is preserved before failure');
  assert.equal(invalidations, 1, 'a later failure refreshes records moved by an earlier batch');

  invalidations = 0; requests = 0;
  globalThis.fetch = (async () => { requests++; return response({ moved: 2, records: 1, more: true }); }) as typeof fetch;
  let stopped = false;
  const result = await moveFilesToTrash(() => { stopped = true; }, () => stopped);
  assert.deepEqual(result, { done: 2, records: 1 });
  assert.equal(requests, 1, 'stop prevents the next batch');
  assert.equal(invalidations, 1, 'stopping after confirmed progress refreshes the views');
} finally {
  globalThis.fetch = originalFetch;
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow); else Reflect.deleteProperty(globalThis, 'window');
  if (originalCustomEvent) Object.defineProperty(globalThis, 'CustomEvent', originalCustomEvent); else Reflect.deleteProperty(globalThis, 'CustomEvent');
}
