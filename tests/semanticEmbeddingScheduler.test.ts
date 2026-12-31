import assert from 'node:assert/strict';
import {
  SemanticEmbeddingScheduler,
  inspectSemanticEmbeddingChunks,
  inspectSemanticEmbeddingProviderPayload,
  semanticEmbeddingUtf8Bytes,
} from '../src/platform/ai/runtime/semanticEmbeddingScheduler';

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

assert.equal(semanticEmbeddingUtf8Bytes('😀'), 4, 'UTF-8 budgets measure encoded bytes, not UTF-16 code units');
assert.equal(inspectSemanticEmbeddingChunks([]).reason, 'empty');
assert.equal(inspectSemanticEmbeddingChunks(['😀'], { maxChunkUtf8Bytes: 3 }).reason, 'chunk-bytes');
assert.equal(inspectSemanticEmbeddingChunks(['aa', 'bb'], { maxChunks: 1 }).reason, 'chunk-count');
assert.equal(inspectSemanticEmbeddingChunks(['aa', 'bb'], { maxJobUtf8Bytes: 3 }).reason, 'job-bytes');
assert.equal(inspectSemanticEmbeddingProviderPayload(Array.from({ length: 49 }, () => ({ parts: [{ text: 'x' }] }))).reason, 'chunk-count');
assert.equal(inspectSemanticEmbeddingProviderPayload([{ parts: [{ text: 'x' }] }]).accepted, true);

{
  const releases: Array<(value: string) => void> = [];
  let started = 0;
  const scheduler = new SemanticEmbeddingScheduler<string>(() => new Promise((resolve) => {
    started += 1;
    releases.push(resolve);
  }), { concurrency: 2, maxRetainedJobs: 4, deadlineMs: 5_000 });
  const first = scheduler.schedule('a', ['a']);
  const second = scheduler.schedule('b', ['b']);
  const third = scheduler.schedule('c', ['c']);
  await tick();
  assert.equal(started, 2, 'global concurrency prevents one request per packet');
  assert.deepEqual(scheduler.getStats(), {
    active: 2, queued: 1, retainedJobs: 3, retainedUtf8Bytes: 3,
    completed: 0, failed: 0, cancelled: 0, superseded: 0, rejected: 0,
  });
  releases.shift()!('a');
  await tick();
  assert.equal(started, 3, 'a released slot admits exactly one queued job');
  releases.shift()!('b');
  releases.shift()!('c');
  assert.deepEqual((await Promise.all([first, second, third])).map((result) => result.status), ['completed', 'completed', 'completed']);
}

{
  const releases: Array<(value: string) => void> = [];
  const scheduler = new SemanticEmbeddingScheduler<string>(() => new Promise((resolve) => releases.push(resolve)), {
    concurrency: 1,
    maxRetainedJobs: 3,
    deadlineMs: 5_000,
  });
  const old = scheduler.schedule('same', ['old']);
  await tick();
  const current = scheduler.schedule('same', ['current']);
  assert.equal((await old).status, 'superseded', 'newer same-key work supersedes the active generation immediately');
  await tick();
  assert.equal(releases.length, 2, 'an abort-ignoring obsolete worker cannot retain the scheduler slot');
  releases[1]!('current-result');
  const currentOutcome = await current;
  assert.equal(currentOutcome.status, 'completed');
  assert.equal(currentOutcome.data, 'current-result', 'a stale completion cannot publish over the new generation');
  releases[0]!('stale-result');
  assert.equal(scheduler.getStats().superseded, 1);
}

{
  let aborted = false;
  const scheduler = new SemanticEmbeddingScheduler<string>((_chunks, signal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => {
      aborted = true;
      reject(new DOMException('aborted', 'AbortError'));
    }, { once: true });
  }), { concurrency: 1, deadlineMs: 5_000 });
  const pending = scheduler.schedule('cancel-me', ['payload']);
  await tick();
  assert.equal(scheduler.cancel('cancel-me'), true);
  assert.equal((await pending).status, 'cancelled');
  await tick();
  assert.equal(aborted, true, 'cancellation reaches the active provider transport');
}

{
  let release: ((value: string) => void) | undefined;
  const scheduler = new SemanticEmbeddingScheduler<string>(() => new Promise((resolve) => { release = resolve; }), {
    concurrency: 1,
    maxRetainedJobs: 2,
    maxRetainedUtf8Bytes: 10,
    deadlineMs: 5_000,
  });
  const active = scheduler.schedule('active', ['1234']);
  const queued = scheduler.schedule('queued', ['5678']);
  const itemRejected = await scheduler.schedule('overflow-items', ['x']);
  assert.equal(itemRejected.status, 'rejected');
  assert.equal(itemRejected.reason, 'queue-items');
  scheduler.cancel('queued');
  const bytesRejected = await scheduler.schedule('overflow-bytes', ['1234567']);
  assert.equal(bytesRejected.reason, 'queue-bytes');
  release!('done');
  assert.equal((await active).status, 'completed');
  assert.equal((await queued).status, 'cancelled');
}

{
  const scheduler = new SemanticEmbeddingScheduler<string>((_chunks, signal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('timeout', 'AbortError')), { once: true });
  }), { concurrency: 1, deadlineMs: 5 });
  const outcome = await scheduler.schedule('timeout', ['payload']);
  assert.equal(outcome.status, 'failed');
  assert.equal(outcome.reason, 'timeout');
  await tick();
  assert.equal(scheduler.getStats().active, 0);
}

console.log('Semantic embedding concurrency, UTF-8 budgets, cancellation, supersession, and timeout contracts passed.');
