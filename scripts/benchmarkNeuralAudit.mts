// Disposable synthetic records only: never opens user databases or the live map.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { buildNeuralSearchIndex, neuralSearchRecord, searchNeuralIndex } from '../src/features/neural-map/ui/neuralSearch';
import { fuzzyTextScore } from '../src/utils/fuzzyTextSearch';

const count = Number(process.argv[2] || 100_000);
if (!Number.isSafeInteger(count) || count < 1 || count > 100_000) throw new Error('Fixture size must be 1–100000.');
const start = performance.now();
const records = Array.from({ length: count }, (_, i) => neuralSearchRecord({ id: `fixture-${i}`, name: `Hurricane ${i}`,
  entity: { source: 'Disposable storm fixture', aliases: ['Polo'], description: 'Storm coverage from Texas with canonical evidence. '.repeat(19), metadata: { tags: ['weather', 'news'] } } }));
const preparedAt = performance.now();
const index = await buildNeuralSearchIndex(records);
const indexedAt = performance.now();
const indexHeapMiB = Math.round(process.memoryUsage().heapUsed / 1024 ** 2);
let ticks = 0;
const timer = setInterval(() => ticks++, 1);
const result = await searchNeuralIndex(index, 'hurricnae');
clearInterval(timer);
const queryAt = performance.now();
const baseline = records.filter((record) => fuzzyTextScore('hurricnae', record.values) > 0).map((record) => record.id);
const baselineAt = performance.now();
assert.deepEqual(result.ids, baseline, 'complete typo recall, not a shortened result sample');
assert.equal((await searchNeuralIndex(index, 'Polo')).ids.length, count, 'aliases remain searchable');
console.log(JSON.stringify({ fixture: 'synthetic rich search, not whole-app qualification', count,
  projectionMs: Math.round(preparedAt - start), indexMs: Math.round(indexedAt - preparedAt),
  sharedQueryMs: Math.round(queryAt - indexedAt), uncachedScoringOnlyMs: Math.round(baselineAt - queryAt),
  yieldedEventLoopTicks: ticks, matches: result.ids.length, indexHeapMiB,
  processHeapMiB: Math.round(process.memoryUsage().heapUsed / 1024 ** 2) }));
