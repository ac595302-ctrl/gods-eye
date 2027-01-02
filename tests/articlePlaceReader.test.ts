import assert from 'node:assert/strict';
import { ArticlePlaceReader, type PlacesRead } from '../src/features/world-map/ui/articlePlaces';

// Owner, 22 Dec 2026, World Map's Live Geo Feed: "this never loads in". Each arriving article stopped the request in flight,
// and one failed request emptied the whole list. Invented articles; the server is a stand-in.
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
const wish = (id: string) => ({ key: `url:https://example.test/${id}`, title: `Council ${id} meets in Lagos`, source: 'Synthetic News' });
const place = { schemaVersion: 'gods-eye.article-place/v1', status: 'resolved' } as any;
type Call = { keys: string[]; stopped: boolean };
let calls: Call[] = [], answer: (keys: string[], turn: number) => 'answer' | 'refuse' | 'silent' = () => 'answer', takes = 0;
globalThis.fetch = (async (_url: string, init: RequestInit) => {
  const call: Call = { keys: JSON.parse(String(init.body)).items.map((item: any) => item.key), stopped: false }, turn = calls.push(call);
  await new Promise<void>((done, fail) => { const timer = setTimeout(done, takes); init.signal?.addEventListener('abort', () => { clearTimeout(timer); call.stopped = true; fail(init.signal!.reason); }); });
  const how = answer(call.keys, turn);
  return how === 'refuse' ? new Response('{"error":"The city catalogue did not load."}', { status: 503 }) : Response.json({ places: how === 'silent' ? {} : Object.fromEntries(call.keys.map(key => [key, place])) });
}) as typeof fetch;
const begin = (retry?: number[]) => { calls = []; let read!: PlacesRead; const reader = new ArticlePlaceReader(next => { read = next; }, retry); return { reader, get read() { return read; } }; };

{ // 1. News arrives every 20 ms and an answer needs 60 ms: the first answer still comes, and no request is stopped.
  takes = 60; answer = () => 'answer';
  const run = begin(), list = [wish('a-0')];
  let first = 0; const from = Date.now();
  for (let turn = 1; turn <= 20; turn += 1) { run.reader.want([...list]); if (!first && run.read.places.size) first = Date.now() - from; await wait(20); if (!first && run.read.places.size) first = Date.now() - from; list.push(wish(`a-${turn}`)); }
  assert.ok(first && first < 250, `the first place stands while news arrives (${first} ms)`);
  await wait(250);
  assert.equal(run.read.places.size, 20, 'every article has its place in the end'); assert.equal(run.read.waiting, 0);
  assert.equal(calls.filter(call => call.stopped).length, 0, 'no request is stopped by new articles');
  const asked = calls.flatMap(call => call.keys); assert.equal(new Set(asked).size, asked.length, 'no article is asked twice');
  run.reader.stop();
}
{ // 2. One failed request: the others stand, the failed articles are asked again by themselves.
  takes = 5; let refused = 0; answer = keys => keys.includes(wish('b-0').key) && refused++ < 1 ? 'refuse' : 'answer';
  const run = begin([80, 80]); run.reader.want(Array.from({ length: 300 }, (_, at) => wish(`b-${at}`)));
  assert.equal(calls[0].keys.length, 40, 'the first request is small');
  await wait(60);
  assert.equal(run.read.places.size, 260, 'the articles of the other requests stand'); assert.equal(run.read.failed, 40);
  await wait(200);
  assert.equal(run.read.places.size, 300, 'the failed ones were asked again'); assert.equal(run.read.failed, 0);
  run.reader.stop();
}
{ // 3. The service is away: two requests are enough to know it; "Try again" asks at once.
  takes = 2; answer = () => 'refuse';
  const run = begin([10_000]); run.reader.want(Array.from({ length: 600 }, (_, at) => wish(`c-${at}`)));
  await wait(60);
  assert.equal(calls.length, 2, 'the rest waits'); assert.equal(run.read.failed, 600, 'nothing is being read'); assert.equal(run.read.waiting, 0);
  answer = () => 'answer'; run.reader.retry(); await wait(60);
  assert.equal(run.read.places.size, 600); assert.equal(run.read.failed, 0);
  run.reader.stop();
}
{ // 4. An article with its own place is not asked; one the server says nothing about is asked once.
  takes = 2; answer = () => 'silent';
  const run = begin(); run.reader.want([{ ...wish('d-0'), stored: place }, wish('d-1')]); assert.equal(run.read.places.size, 1, 'its own place stands at once');
  await wait(30); run.reader.want([{ ...wish('d-0'), stored: place }, wish('d-1')]); await wait(30);
  assert.deepEqual(calls.map(call => call.keys), [[wish('d-1').key]]); assert.equal(run.read.waiting, 0);
  run.reader.stop();
}
{ // 5. The map closes: its request ends.
  takes = 200; answer = () => 'answer';
  const run = begin(); run.reader.want([wish('e-0')]); await wait(20); run.reader.stop(); await wait(20);
  assert.equal(calls[0].stopped, true);
}
{
  takes = 45; answer = () => 'answer';
  const run = begin();
  run.reader.want(Array.from({ length: 540 }, (_, at) => wish('pool-' + at)));
  assert.deepEqual(calls.map(call => call.keys.length), [40, 250], 'a first paint and a bulk batch overlap');
  run.reader.stop(); await wait(5);
  assert.ok(calls.every(call => call.stopped), 'both outstanding reads stop when the map closes');
}
{
  takes = 2; answer = () => 'answer';
  const run = begin();
  const corrected = (city: string) => ({ ...wish('correction'), content: 'Start. '.repeat(30) + city + ' More.'.repeat(30) });
  run.reader.want([corrected('Lagos')]); await wait(22);
  run.reader.want([corrected('Accra')]); await wait(22);
  run.reader.want([corrected('Accra')]); await wait(22);
  assert.equal(calls.length, 2, 'correcting only the middle of a Reader article invalidates its old place exactly once');
  run.reader.stop();
}
console.log('Places are read while news arrives; a failed request takes nothing away and is asked again.');

{ // Short route switches do not multiply requests or keep a hidden queue running.
  answer = () => 'answer'; takes = 5;
  const run = begin(), rows = Array.from({length:700},(_,i)=>wish('rest-'+i));
  run.reader.want(rows);
  run.reader.pause();
  await wait(40);
  assert.equal(calls.length,2,'only the bounded in-flight requests may finish');
  run.reader.want(rows);
  await wait(60);
  assert.equal(run.read.places.size,rows.length);
  assert.equal(calls.flatMap(call=>call.keys).length,rows.length,'completed locations survive the pause');
  const completed = run.read;
  for (let i=0;i<4;i++) { run.reader.pause(); run.reader.want(rows); }
  assert.equal(run.read,completed,'a fully answered page is not republished');
  run.reader.stop();
}
