// Run: node --import tsx scripts/benchmarkNewsResponseBody.mjs
// Synthetic body decode only: excludes network, parsers, databases and browser.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { transformSync } from 'esbuild';
import { readLimitedNewsText } from '../src/features/global-feed/server/ingestion/network/newsResponseBody.ts';

const baseline = '4546b602b53d4a249709fb75c59aab72a05d7d25';
const source = execFileSync('git', ['show', `${baseline}:src/server/unifiedNewsService.ts`], { encoding: 'utf8' });
const start = source.indexOf('const readLimitedText = async');
const end = source.indexOf('const normalizeTranslationLanguage', start);
assert.ok(start >= 0 && end > start, 'Historical reader must exist');
const { code } = transformSync(`${source.slice(start, end)}\nreturn readLimitedText;`, { loader: 'ts', target: 'node18' });
const historicalRead = new Function(code)();

function responseFor(bytes) {
  let offset = 0;
  return new Response(new ReadableStream({
    pull(controller) {
      if (offset === bytes.length) { controller.close(); return; }
      const next = Math.min(offset + 65_536, bytes.length);
      controller.enqueue(bytes.subarray(offset, next));
      offset = next;
    },
  }));
}
const median = (samples) => [...samples].sort((a, b) => a - b)[Math.floor(samples.length / 2)];
for (const size of [80_000, 1_500_000, 2_000_000]) {
  const bytes = new Uint8Array(size).fill(65);
  const expected = 'A'.repeat(size);
  const oldTimes = [];
  const newTimes = [];
  // Warm up both implementations; alternate order to reduce timing bias.
  for (let trial = -1; trial < 5; trial++) {
    for (const [read, samples] of trial % 2 ? [[readLimitedNewsText, newTimes], [historicalRead, oldTimes]] : [[historicalRead, oldTimes], [readLimitedNewsText, newTimes]]) {
      const input = responseFor(bytes);
      const before = performance.now();
      const text = await read(input, size);
      const elapsed = performance.now() - before;
      assert.equal(text, expected);
      if (trial >= 0) samples.push(elapsed);
    }
  }
  console.log(JSON.stringify({ baseline, node: process.version, bytes: size, trials: 5, historicalMedianMs: +median(oldTimes).toFixed(2), currentMedianMs: +median(newTimes).toFixed(2), identicalOutput: true }));
}
