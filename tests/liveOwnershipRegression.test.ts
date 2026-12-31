import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLiveSources, type LiveRead } from '../src/platform/live-sources/server/liveSources';
import { createXReading } from '../src/features/global-feed/server/social/xReading';
import { blueskyLiveSource } from '../src/features/global-feed/server/live/feedLiveSources';
const signal = () => new AbortController().signal;
const row = (text: string): LiveRead => ({ rows: [{ id: 'one', title: text }] });
const deferred = <T>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => resolve = done); return { promise, resolve }; };

// Capacity must hold an active key until its owner finishes, including joiners.
{
  const live = createLiveSources(); const pending = new Map<string, ReturnType<typeof deferred<LiveRead>>>(); let calls = 0;
  live.register({ id: 'test', kind: 'search', label: 'Test', covers: 'fixture', read: ({ query }) => { calls++; const work = deferred<LiveRead>(); pending.set(query, work); return work.promise; } });
  const tasks = Array.from({ length: 60 }, (_, i) => live.search({ query: 'scope-' + i }, signal()));
  const joined = live.search({ query: 'scope-0' }, signal());
  assert.equal(calls, 60);
  const busy = await live.search({ query: 'scope-60' }, signal()); assert.equal(busy[0].state, 'failed'); assert.equal(calls, 60);
  pending.get('scope-0')!.resolve(row('first'));
  assert.equal((await tasks[0])[0].rows[0].title, 'first'); assert.equal((await joined)[0].rows[0].title, 'first');
  live.clear(); for (const result of await Promise.all(tasks.slice(1))) assert.equal(result[0].state, 'not_connected');
  for (const work of pending.values()) work.resolve(row('late'));
}
// Old register or credential generations cannot invalidate or populate a new one.
{
  const live = createLiveSources(); const old = deferred<LiveRead>(), current = deferred<LiveRead>(); let calls = 0;
  live.register({ id: 'replaced', kind: 'search', label: 'Old', covers: 'fixture', read: () => old.promise });
  const previous = live.search({ query: 'same' }, signal());
  live.register({ id: 'replaced', kind: 'search', label: 'New', covers: 'fixture', read: () => { calls++; return current.promise; } });
  const next = live.search({ query: 'same' }, signal()); assert.equal((await previous)[0].state, 'not_connected');
  old.resolve(row('old')); current.resolve(row('new'));
  assert.equal((await next)[0].rows[0].title, 'new');
  assert.equal((await live.search({ query: 'same' }, signal()))[0].rows[0].title, 'new'); assert.equal(calls, 1);
}
{
  const live = createLiveSources(); let boundary = 'A'; const jobs = [deferred<LiveRead>(), deferred<LiveRead>()]; let calls = 0;
  live.register({ id: 'protected', kind: 'search', label: 'Protected', covers: 'fixture', accessKey: () => boundary, recheckAccess: true, read: () => jobs[calls++].promise });
  const a = live.search({ query: 'same' }, signal()); boundary = 'B'; const b = live.search({ query: 'same' }, signal());
  assert.equal((await a)[0].state, 'not_connected', 'old generation is retired before its provider finishes');
  jobs[0].resolve(row('A')); jobs[1].resolve(row('B')); const accepted = await b;
  assert.equal(accepted[0].rows[0].title, 'B'); boundary = 'C'; assert.equal(live.validateResults(accepted)[0].state, 'not_connected', 'release rechecks the bound result');
}
{
  const live = createLiveSources(() => clock); let clock = Date.parse('2026-12-01T12:00:00Z'), calls = 0;
  const acquiredAt = '2026-12-01T11:00:00Z', nextReadAt = '2026-12-01T12:00:20Z';
  live.register({ id: 'source', kind: 'search', label: 'Source', covers: 'fixture', read: async () => { calls++; return { ...row('received'), acquiredAt, nextReadAt, freshness: 'cached', coverage: { state: 'partial', requested: 3, answered: 1 } }; } });
  assert.deepEqual(await live.search({ query: 'same', sources: [] }, signal()), []);
  const missing = await live.search({ query: 'same', sources: ['unknown'] }, signal()); assert.equal(missing[0].state, 'not_connected'); assert.equal(calls, 0);
  const one = await live.search({ query: 'same' }, signal()); clock += 10_000; const hit = await live.search({ query: 'same' }, signal());
  assert.equal(one[0].acquiredAt, acquiredAt); assert.equal(hit[0].readAt, one[0].readAt); assert.equal(hit[0].delivery, 'cache'); assert.equal(calls, 1);
  clock += 11_000; await live.search({ query: 'same' }, signal()); assert.equal(calls, 2, 'the underlying source cache eligibility ends reuse');
}
// The office of the no-account X switch owns its rounds; a late result after
// off/on cannot repopulate the cleared public display cache or its file.
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ge-x-owner-regression-'));
  try {
    let generation = 'old'; const jobs: Array<() => void> = []; let serial = 0;
    const x = createXReading({      file: path.join(dir, 'x.json'), now: () => Date.parse('2026-12-23T10:00:00Z'), waitMs: 0, fetchJson: async url => {
        const who = /profile\/([^/]+)\//.exec(url)?.[1] || 'someone', edition = generation;
        if (edition === 'old') await new Promise<void>(done => jobs.push(done));
        return {          results: [{            type: 'status', id: String(++serial), url: 'https://x.com/' + who + '/status/' + serial, text: edition, created_timestamp: 1798000000,
            likes: 1, reposts: 0, replies: 0, quotes: 0, author: { id: who, screen_name: who, name: who }          }]        };
      }    });
    x.turn(true); const before = x.readBoundary(), pending = x.look(['Test'], signal(), 60_000);
    assert.ok(jobs.length); x.turn(false); x.turn(true); assert.notEqual(x.readBoundary(), before); generation = 'new';
    jobs.splice(0).forEach(done => done()); await assert.rejects(pending);
    assert.equal(fs.existsSync(path.join(dir, 'x-posts.json')), false);
    const accepted = await x.look(['Test'], signal(), 60_000);
    assert.ok(accepted.posts.every(post => post.text === 'new')); x.turn(false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
{
  const post = { uri: 'at://did:plc:abc/app.bsky.feed.post/one', cid: 'c', author: { did: 'did:plc:abc', handle: 'someone.bsky.social', displayName: 'Someone' }, record: { text: 'Current observation', createdAt: '2026-12-01T10:00:00Z' }, likeCount: 0, repostCount: 0, replyCount: 0 };
  const source = blueskyLiveSource({ fetchJson: async url => { if (url.includes('searchPosts')) throw Error('busy'); return { feed: [{ post }] }; } });
  const result = await source.read({ query: 'Current', accounts: ['someone.bsky.social'], limit: 1, now: Date.parse('2026-12-01T11:00:00Z') }, signal());
  assert.equal(result.rows.length, 1); assert.deepEqual(result.coverage, { state: 'partial', requested: 3, answered: 1 });
}


// Removing a followed person retires the in-flight refresh before it reaches disk.
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ge-x-follow-owner-'));
  try {
    const pending = deferred<unknown>();
    const x = createXReading({
      file: path.join(dir, 'x.json'), waitMs: 0,
      now: () => 1_798_100_000_000,
      fetchJson: async url => url.endsWith('Test') ? null : pending.promise,
    });
    x.turn(true);
    await x.follow('Test');
    const refresh = x.following(true);
    x.unfollow('Test');
    pending.resolve({       results: [{        type: 'status', id: '33', url: 'https://x.com/Test/status/33', text: 'retired',
        created_timestamp: 1798000000, likes: 1, reposts: 0, replies: 0, quotes: 0, author: { id: '12', screen_name: 'Test', name: 'Test' }      }]     });
    await assert.rejects(refresh);
    const file = path.join(dir, 'x-posts.json');
    assert.doesNotMatch(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '', /retired/);
    x.turn(false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

{
  const live = createLiveSources();
  const source = {    id: 'keyed', kind: 'search' as const, label: 'Keyed', covers: 'fixture', accessKey: () => 'fixture',
    read: async ({ query }: { query: string }) => { if (query === 'error') throw Error('private-provider-url'); return row(query); }  };
  const oldCleanup = live.register(source);
  const old = await live.search({ query: 'held' }, signal());
  assert.equal(live.validateResults(structuredClone(old))[0].state, 'not_connected');
  live.register(source);
  oldCleanup();
  assert.equal(live.validateResults(old)[0].state, 'not_connected');
  assert.equal((await live.search({ query: 'new' }, signal()))[0].state, 'read');
  const failed = await live.search({ query: 'error' }, signal());
  assert.equal(failed[0].state, 'failed');
  assert.doesNotMatch(JSON.stringify(failed), /private-provider-url/);
}
console.log('Live ownership regression fixtures passed');
