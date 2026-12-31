import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keepViewAnswer, keptViewAnswer } from '../src/features/world-map/ui/worldDatasetLayers';
import { forgetMapAnswers, KeptAnswers, roughBytes } from '../src/features/world-map/ui/keptAnswers';

test('a dataset layer keeps its last eight answers for ten minutes, the oldest leaves first', () => {
  const start = Date.parse('2026-12-22T00:00:00Z');
  for (let at = 0; at < 10; at += 1) keepViewAnswer(`/view/${at}`, { at }, start);
  assert.equal(keptViewAnswer('/view/1', start), undefined);
  assert.deepEqual(keptViewAnswer('/view/2', start), { at: 2 });
  // Asked again, an answer becomes the newest and stays longer than the others.
  keepViewAnswer('/view/2', { at: 'again' }, start + 1000); keepViewAnswer('/view/10', { at: 10 }, start + 1000);
  assert.equal(keptViewAnswer('/view/3', start + 1000), undefined);
  assert.deepEqual(keptViewAnswer('/view/2', start + 1000), { at: 'again' });
  assert.deepEqual(keptViewAnswer('/view/9', start + 10 * 60_000), { at: 9 });
  assert.equal(keptViewAnswer('/view/9', start + 10 * 60_000 + 1), undefined);
});

test('kept answers have a bound in bytes, and go when World Map closes', () => {
  const row = (at: number) => ({ id: `row-${at}`, name: 'x'.repeat(90), lng: at / 7, lat: at / 9, detail: { a: 'one', b: 'two' } });
  const list = (count: number) => ({ rows: Array.from({ length: count }, (_, at) => row(at)) });
  // The estimate follows the text of the answer: neither far below what a parsed row takes, nor many times over it.
  const answer = list(5000), text = JSON.stringify(answer).length, rough = roughBytes(answer);
  assert.ok(rough > text * .8 && rough < text * 2, `${rough} for ${text} characters`);
  assert.equal(roughBytes(new Float32Array(1000)), 4064);
  const store = new KeptAnswers<{ value: unknown }>(8, 4_000_000);
  store.set('a', { value: list(5000) }); store.set('b', { value: list(5000) }); assert.ok(store.get('a')); // 'a' is the newest now
  store.set('c', { value: list(5000) });
  assert.equal(store.get('b'), undefined, 'the least recently used one leaves'); assert.ok(store.get('a') && store.get('c') && store.bytes <= 4_000_000);
  store.set('d', { value: list(50_000) }); assert.equal(store.get('d'), undefined, 'one answer over the bound is not kept'); assert.ok(store.get('c'), 'and the others stay');
  keepViewAnswer('/view/last', { at: 1 }); assert.ok(keptViewAnswer('/view/last'));
  forgetMapAnswers(); assert.equal(keptViewAnswer('/view/last'), undefined); assert.equal(store.bytes, 0);
});
