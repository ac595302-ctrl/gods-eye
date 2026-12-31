import assert from 'node:assert/strict';

// F-030 (Codex counterexample, 26 Oct, inverted): every distinct key left a generation entry
// behind, so 10,000 rejected empty jobs retained 10,000 keys and 1,000 completed jobs retained
// 1,000 keys outside the job/byte bounds. Generation metadata now lives only while a key has
// queued or active work. The class has no runtime caller today; this keeps it bounded if reused.
const { SemanticEmbeddingScheduler } = await import('../src/platform/ai/runtime/semanticEmbeddingScheduler');
const generations = (scheduler: object) => (Reflect.get(scheduler, 'generations') as Map<string, number>).size;

let workerCalls = 0;
const rejected = new SemanticEmbeddingScheduler(async () => { workerCalls++; return []; });
for (let i = 0; i < 10_000; i++) assert.equal((await rejected.schedule('synthetic-rejected-key:' + i, [])).status, 'rejected');
assert.equal(generations(rejected), 0, 'rejected jobs leave no per-key metadata');
assert.equal(workerCalls, 0);

const completed = new SemanticEmbeddingScheduler(async () => []);
for (let i = 0; i < 1_000; i++) assert.equal((await completed.schedule('synthetic-valid-key:' + i, ['Synthetic article context.'])).status, 'completed');
assert.equal(generations(completed), 0, 'completed jobs leave no per-key metadata');

// Staleness protection still holds: a superseded generation cannot publish.
let release!: (value: string) => void;
const slow = new SemanticEmbeddingScheduler<string>((chunks) => chunks[0] === 'old' ? new Promise((resolve) => { release = resolve; }) : Promise.resolve('new'));
const old = slow.schedule('same-key', ['old']);
const current = await slow.schedule('same-key', ['new']);
release('old-result');
assert.equal((await old).status, 'superseded');
assert.equal(current.status, 'completed'); assert.equal((current as any).data, 'new');
assert.ok(current.generation > (await old).generation, 'generations stay monotonic for a key');
await new Promise((resolve) => setTimeout(resolve, 10));
assert.equal(generations(slow), 0);
console.log('Semantic embedding scheduler keeps generation metadata only while a key has work.');
