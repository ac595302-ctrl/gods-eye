/** B5 EmbeddingGemma latency benchmark (owned, isolated, synthetic text; no operator data).
 * Usage: npx tsx scripts/benchmarkMemoryEmbeddingLatency.ts <pinned model cache dir> [label]
 * Measures: cold first query (process start + model load + one forward pass), warm single-query
 * latency, one 48-document background job, and a search that arrives while that job runs.
 * The production provider and worker are used; downloads are disabled. */
import path from 'node:path';
import { createEmbeddingGemma2Provider } from '../src/platform/memory/server/embedding/embeddingProvider';
import type { EmbeddingInput } from '../src/platform/memory/server/embedding/embeddingProvider';

const cacheDir = path.resolve(process.argv[2] || '');
const label = process.argv[3] || 'run';
if (!process.argv[2]) throw Error('Pass the pinned model cache directory.');
const provider = createEmbeddingGemma2Provider({ cacheDir, allowDownload: false });
const queries = ['port strike in rotterdam', 'central bank raises rates', 'wildfire near the coast', 'election results disputed', 'new vaccine trial', 'chip export controls', 'flooding closes highway', 'ceasefire talks resume', 'oil prices fall', 'cyberattack on hospital', 'drought hits farmers', 'satellite launch delayed', 'merger approved by regulators', 'protests over fuel tax', 'earthquake aftershocks', 'rail line reopens', 'court blocks the law', 'heatwave warning issued', 'shipping lanes rerouted', 'minister resigns'];
const docs = Array.from({ length: 48 }, (_, index) => `Report ${index + 1}: ${queries[index % queries.length]}. Officials said the situation was being monitored and further updates would follow as details were confirmed by independent sources in the region over the coming days.`);
const text = (role: 'query' | 'document', value: string): EmbeddingInput => ({ modality: 'text', role, text: value });
const time = async <T>(work: () => Promise<T>) => { const start = performance.now(); const value = await work(); return { ms: performance.now() - start, value }; };
const pct = (values: number[], q: number) => { const sorted = [...values].sort((a, b) => a - b); return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]); };

try {
  const availability = await provider.availability();
  if (!availability.available) throw Error('Model unavailable: ' + (availability.reason || 'unknown'));
  const cold = await time(() => provider.embed([text('query', 'first query after start')], undefined, { priority: 'interactive' }));
  const warm: number[] = [];
  for (const query of queries) warm.push((await time(() => provider.embed([text('query', query)], undefined, { priority: 'interactive' }))).ms);
  const background = await time(() => provider.embed(docs.map((doc) => text('document', doc)), undefined, { priority: 'background' }));
  // A search that arrives 50 ms into a 48-document background job.
  const job = provider.embed(docs.map((doc) => text('document', doc + ' again')), undefined, { priority: 'background' });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const contended = await time(() => provider.embed([text('query', 'search during indexing')], undefined, { priority: 'interactive' }));
  await job;
  // Indexer-style: one passage per call (how embeddingIndexer worked until 21 Nov) vs six passages per call.
  const singleCalls = await time(async () => { for (const doc of docs) await provider.embed([text('document', doc + ' single')], undefined, { priority: 'background' }); });
  const sixPerCall = await time(async () => { for (let index = 0; index < docs.length; index += 6) await provider.embed(docs.slice(index, index + 6).map((doc) => text('document', doc + ' six')), undefined, { priority: 'background' }); });
  // Batched rows must match single-text vectors (padding is masked by the model's pooling).
  const sample = docs.slice(0, 6).map((doc) => text('document', doc));
  const batched = await provider.embed(sample, undefined, { priority: 'interactive' });
  const singles: Float32Array[] = [];
  for (const input of sample) singles.push((await provider.embed([input], undefined, { priority: 'interactive' }))[0]);
  const cosines = batched.map((vector, row) => vector.reduce((sum, value, index) => sum + value * singles[row][index], 0));
  const result = { label, batchVsSingleMinCosine: Number(Math.min(...cosines).toFixed(5)), contract: { model: provider.contract.model, dtype: provider.contract.dtype, dimensions: provider.contract.dimensions }, coldFirstQueryMs: Math.round(cold.ms), warmQuery: { n: warm.length, p50Ms: pct(warm, 0.5), p95Ms: pct(warm, 0.95) }, background48: { totalMs: Math.round(background.ms), perDocMs: Math.round(background.ms / docs.length) }, queryDuringIndexingMs: Math.round(contended.ms), indexer48: { onePerCallMs: Math.round(singleCalls.ms), sixPerCallMs: Math.round(sixPerCall.ms) } };
  console.log(JSON.stringify(result));
} finally {
  await provider.dispose?.();
}
