import assert from 'node:assert/strict';

// A disposable fake clock checks that this search does not give away the
// shared index while another caller is resolving articles.
let now = 1_000_000;
const realNow = Date.now;
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
const pending = new Map<object, { callback: () => void; delay: number }>();
Date.now = () => now;
globalThis.setTimeout = ((callback: () => void, delay: number) => {
  const timer = { unref() {} };
  pending.set(timer, { callback, delay });
  return timer;
}) as typeof setTimeout;
globalThis.clearTimeout = ((timer: object) => { pending.delete(timer); }) as typeof clearTimeout;
try {
  const { searchSituationPlaces } = await import('../src/features/world-map/server/situationPlaces');
  const city = await import('../src/features/world-map/runtime/geographic-data/cityResolver');
  const news = await import('../src/features/world-map/runtime/geographic-data/newsGeoExtraction');
  await searchSituationPlaces('Cuba');
  assert.equal(news.newsCityGazetteerReady(), true);
  assert.equal(pending.size, 1);
  now += 180_000;
  city.resolveSpecificCity({ title: 'In Havana' }); // another consumer is active
  const first = [...pending.entries()][0];
  pending.delete(first[0]); first[1].callback();
  assert.equal(news.newsCityGazetteerReady(), true, 'keep the index for the active article reader');
  assert.equal([...pending.values()][0].delay, 180_000);
  now += 180_000;
  const second = [...pending.entries()][0];
  pending.delete(second[0]); second[1].callback();
  assert.equal(news.newsCityGazetteerReady(), false, 'release after all consumers are quiet');
  assert.ok((await searchSituationPlaces('Havana')).some(item => item.countryCode === 'CU' && item.kind === 'city'));
  assert.equal(news.newsCityGazetteerReady(), true, 'a later search can warm the shared index again');
} finally {
  Date.now = realNow;
  globalThis.setTimeout = realSetTimeout;
  globalThis.clearTimeout = realClearTimeout;
}
console.log('situation place shared-index lifecycle: passed');
