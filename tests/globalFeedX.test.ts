import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { arrange, discussedStories } from '../src/features/global-feed/server/social/blueskyViews';
import type { BlueskyFeed, BlueskyPost } from '../src/features/global-feed/server/social/blueskyFeed';
import { joinNetworks, networksOf } from '../src/features/global-feed/server/social/socialNetworks';
import { postFromStatus, readXAccount, readXMoreReplies, readXThread, X_PUBLISHERS, X_DEFAULT_SOURCES, xProblem } from '../src/features/global-feed/server/social/xFeed';
import { createXReading, xHandleFrom } from '../src/features/global-feed/server/social/xReading';
import { blueskyPostDescription, blueskyPostLabel } from '../src/features/global-feed/server/social/blueskyMemory';
import { socialPostPlaceKey } from '../src/features/world-map/runtime/geographic-data/mediaPlaces';

// Public X posts without an account (owner, 23 Dec 2026). SYNTHETIC answers in the documented shape; no network.
const T = Date.UTC(2026, 11, 23, 12), author = (name: string, over = {}) => ({ type: 'profile', id: `id-${name}`, name: `${name} name`, screen_name: name, avatar_url: 'https://pbs.twimg.com/a.jpg', ...over });
const status = (id: string, name: string, text: string, over: Record<string, unknown> = {}) => ({ type: 'status', id, url: `https://x.com/${name}/status/${id}`, text, created_timestamp: T / 1000 - Number(id), likes: 10, reposts: 4, replies: 2, quotes: 1, views: 900, author: author(name), media: {}, raw_text: { text, facets: [] }, possibly_sensitive: false, replying_to: null, reposted_by: null, ...over });

// The words: X's short form of an address, names and topics; the address that only repeats the card is left out.
const full = postFromStatus(status('101', 'Reuters', 'Ferry stops at Harbour #Port, says @porter https://reut.rs/abc', {
  raw_text: { facets: [{ type: 'url', indices: [0, 1], original: 'https://t.co/1', replacement: 'https://reut.rs/abc', display: 'reut.rs/abc' }] },
  card: { url: 'https://t.co/1', title: 'Ferry stops', description: 'At the harbour', image: { url: 'https://pbs.twimg.com/card.jpg' } },
  media: { photos: [{ type: 'photo', url: 'https://pbs.twimg.com/media/F.jpg', width: 1200, height: 800, altText: 'A ferry' }],
    videos: [{ type: 'video', url: 'https://video.twimg.com/a.m3u8', thumbnail_url: 'https://pbs.twimg.com/still.jpg', width: 1920, height: 1080, formats: [{ container: 'm3u8', url: 'https://video.twimg.com/a.m3u8' }, { container: 'mp4', codec: 'h264', bitrate: 10_000_000, url: 'https://video.twimg.com/big.mp4' }, { container: 'mp4', codec: 'h264', bitrate: 2_176_000, url: 'https://video.twimg.com/mid.mp4' }] }] },
  quote: status('55', 'AP', 'Earlier: the harbour closes') }))!;
assert.deepEqual([full.id, full.platform, full.publisher, full.lean, full.bias, full.url], ['x:101', 'x', 'Reuters', 'center', 'center', 'https://x.com/Reuters/status/101'], 'a publisher keeps the catalogue’s rating');
assert.equal(full.text, 'Ferry stops at Harbour #Port, says @porter');
assert.deepEqual(full.pieces, [{ text: 'Ferry stops at Harbour ' }, { text: '#Port', tag: 'Port' }, { text: ', says ' }, { text: '@porter', mention: 'porter' }]);
assert.deepEqual([full.link?.url, full.link?.title, full.video?.playlist, full.images?.[0].thumb, full.views], ['https://reut.rs/abc', 'Ferry stops', 'https://video.twimg.com/mid.mp4', 'https://pbs.twimg.com/media/F.jpg?name=small', 900], 'the card’s own address, a file a computer plays, X’s small photo');
assert.deepEqual([full.quote?.uri, full.quote?.author.handle], ['x:55', 'AP']);
assert.deepEqual(postFromStatus(status('102', 'someone', 'See https://example.org/long/path.', { raw_text: { facets: [{ type: 'url', original: 'https://t.co/2', replacement: 'https://example.org/long/path', display: 'example.org/long…' }] } }))!.pieces, [{ text: 'See ' }, { text: 'example.org/long…', link: 'https://example.org/long/path' }, { text: '.' }]);
// Pictures that X marks as sensitive never come in, from anybody.
const marked = postFromStatus(status('103', 'someone', 'Look', { possibly_sensitive: true, media: { photos: [{ url: 'https://pbs.twimg.com/media/S.jpg' }], videos: [{ thumbnail_url: 'https://pbs.twimg.com/s.jpg', formats: [{ container: 'mp4', url: 'https://video.twimg.com/s.mp4' }] }] }, card: { url: 'https://example.org', title: 'T', image: { url: 'https://pbs.twimg.com/c.jpg' } } }))!;
assert.deepEqual([marked.sensitive, marked.images, marked.video, marked.image, marked.link?.thumb, marked.bias], [true, undefined, undefined, undefined, undefined, 'not rated']);
assert.equal(postFromStatus({ type: 'tombstone', id: '9', reason: 'deleted' }), null);
assert.equal(postFromStatus(status('104', 'bad name', 'x')), null, 'an account name that X cannot have is refused');

// Reading an account: the publishers' shelf keeps their own posts; a followed person also keeps what they passed on.
const page = { code: 200, results: [status('11', 'nasa', 'Own'), status('12', 'nasa', 'Answer', { replying_to: { screen_name: 'esa', status: '7', display_name: 'ESA' } }), status('13', 'esa', 'Passed on', { reposted_by: { name: 'NASA', screen_name: 'nasa' } }), { broken: true }] };
assert.deepEqual((await readXAccount('nasa', async () => page, { own: true })).map((post) => post.id), ['x:11']);
const followed = await readXAccount('nasa', async (url) => { assert.match(url, /^https:\/\/api\.fxtwitter\.com\/2\/profile\/nasa\/statuses\?count=20$/); return page; });
assert.deepEqual(followed.map((post) => [post.id, post.repostedBy]), [['x:11', undefined], ['x:13', 'NASA']], 'answers to other people stay out');
// The service fails for minutes at a time (its fault 2850): the three lists are tried in turn, and a "not found" is not believed.
const tried: string[] = [];
assert.equal((await readXAccount('nasa', async (url) => { tried.push(url.split('/nasa/')[1]); if (tried.length < 3) throw Object.assign(Error(''), { status: tried.length === 1 ? 500 : 404 }); return page; }, { waitMs: 0 })).length, 2);
assert.deepEqual(tried, ['statuses?count=20', 'statuses?with_replies=1&count=20', 'media?count=20']);
await assert.rejects(readXAccount('nasa', async () => ({ code: 404, results: [] }), { waitMs: 0 }), /does not answer now/);
assert.equal(xProblem(Object.assign(Error(''), { status: 429 })).problem, 'wait');

// Every side has publishers.
for (const lean of ['left', 'center', 'right'] as const) assert.ok(X_PUBLISHERS.filter((entry) => entry.lean === lean).length >= 4, `${lean} has at least four publishers`);
const handleIn = (url: string) => url.match(/profile\/([^/?]+)/)![1];

// The conversation: what it answers, answers under the answer they belong to, and who passed it on.
const talk = await readXThread('500', async (url) => url.includes('/reposts') ? { results: [author('fan')] } : { code: 200, status: status('500', 'nasa', 'Main'), thread: [status('499', 'nasa', 'Before'), status('500', 'nasa', 'Main'), status('501', 'nasa', 'And next')],
  replies: [status('600', 'ann', 'First', { replying_to: { screen_name: 'nasa', status: '500' } }), status('601', 'bob', 'To Ann', { replying_to: { screen_name: 'ann', status: '600' } }), { type: 'tombstone' }], cursor: { bottom: 'NEXT' } });
assert.deepEqual([talk.parents.map((post) => post.id), talk.replies.map((node) => [node.post.id, node.replies.map((inner) => inner.post.id)]), talk.reposts.map((person) => person.handle), talk.cursor], [['x:499'], [['x:501', []], ['x:600', ['x:601']]], ['fan'], 'NEXT']);
const more = await readXMoreReplies('500', 'NEXT', async (url) => { assert.match(url, /cursor=NEXT/); return { status: null, thread: null, replies: [], cursor: { bottom: 'NEXT' } }; });
assert.deepEqual([more.replies, more.cursor], [[], undefined], 'an empty page ends the list');

// Both networks as one shelf: a story posted twice by one publisher stands once, and X’s larger figures take no more places.
const made = (id: string, publisher: string, text: string, likes: number, platform?: 'x'): BlueskyPost => ({ id, url: '', handle: publisher.toLowerCase(), publisher, lean: publisher === 'L' ? 'left' : publisher === 'R' ? 'right' : 'center', bias: 'center', text, createdAt: new Date(T - 3_600_000).toISOString(), likes, reposts: 0, replies: 0, ...(platform ? { platform } : {}) });
const feed = (pool: BlueskyPost[], accounts: BlueskyFeed['accounts'] = []): BlueskyFeed => ({ posts: [], pool, accounts, balance: { left: 0, center: 0, right: 0 }, note: '', retrievedAt: new Date(T).toISOString() });
const same = 'The harbour ferry stopped this morning after a cable broke';
const account = (publisher: string, over = {}) => ({ handle: publisher, publisher, lean: 'left' as const, bias: 'left', count: 1, ...over });
const both = joinNetworks(feed([made('a', 'L', same, 40), made('b', 'C', 'Quiet words of the centre here', 4)], [account('L', { error: 'silent' }), account('C')]), feed([made('x:1', 'L', `${same} https://t.co/1`, 1000, 'x'), made('x:2', 'R', 'Another thing entirely on the right', 9000, 'x')], [account('L'), account('R')]))!;
assert.deepEqual(both.pool!.map((post) => post.id).sort(), ['a', 'b', 'x:2'], 'the copy that did better on its own network stays');
assert.deepEqual(both.accounts.map((row) => [row.publisher, row.error]), [['L', undefined], ['C', undefined], ['R', undefined]], 'a publisher stands once and answers when one network does');
assert.deepEqual([networksOf(undefined, true), networksOf('all', true), networksOf('all', false), networksOf('x', false)], [['bluesky'], ['bluesky', 'x'], ['bluesky'], ['x']]);
const story = discussedStories([made('a', 'L', same, 5), made('x:1', 'L', same, 500, 'x'), made('c', 'C', same, 5)], T);
assert.equal(story[0]?.publishers, 2, 'one publisher on two networks is one publisher');
const turns = arrange([made('small', 'L', 'one', 4), made('big', 'L', 'two', 40), made('x:s', 'L', 'three', 4000, 'x'), made('x:b', 'L', 'four', 40_000, 'x'), made('c1', 'C', 'c', 1), made('c2', 'C', 'd', 1), made('r1', 'R', 'e', 1), made('r2', 'R', 'f', 1)], 'talked', T).filter((post) => post.lean === 'left').map((post) => post.id);
assert.equal(new Set(turns).size, 2); assert.ok(turns.includes('big') || turns.includes('x:b'));

// The operator’s choice and the people they follow, kept in one small file without any post.
assert.deepEqual(['@nasa', 'NASA', 'https://x.com/nasa', 'x.com/nasa/status/123', 'https://twitter.com/nasa?x=1', 'https://example.com/nasa', 'x.com/home', 'two words'].map(xHandleFrom), ['nasa', 'NASA', 'nasa', 'nasa', 'nasa', null, null, null]);
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ge-x-')), file = path.join(folder, 'x.json'), done = () => new Promise((resolve) => setTimeout(resolve, 60));
let clock = T, calls: string[] = [], down = new Set<string>();
const answer = async (url: string) => { calls.push(url); const name = handleIn(url); if (down.has('*') || down.has(name)) throw Object.assign(Error(''), { status: 404 }); return /statuses|media/.test(url) ? { results: [status(String(200 + X_DEFAULT_SOURCES.findIndex((entry) => entry.handle === name)), name, `Own words of ${name}`), status('13', 'esa', 'Passed on', { reposted_by: { name, screen_name: name } })] } : { user: author('NASA') }; };
const make = () => createXReading({ file, now: () => clock, waitMs: 0, fetchJson: answer }), x = make();
assert.deepEqual([x.status().on, x.shelf().state], [false, 'off']);
await assert.rejects(x.follow('@nasa'), /is off/); assert.equal(calls.length, 0, 'nothing is asked while it is off');
down.add('AP'); x.turn(true); assert.equal(x.shelf().state, 'reading'); await done();
const first = x.shelf(); assert.equal(first.state, 'ready'); assert.equal(first.value!.pool!.length, X_DEFAULT_SOURCES.length - 1, 'what a publisher passed on is left out');
assert.match(first.value!.accounts.find((row) => row.publisher === 'Associated Press')!.error!, /does not answer/, 'one that is silent is named');
let reads = calls.length; clock += 60_000; x.shelf(); await done(); assert.equal(calls.length, reads, 'a fresh shelf is not read again');
// Later the whole service is silent: the posts at hand stay, and after a restart too.
down = new Set(['*']); clock += 11 * 60_000; x.shelf(); await done(); assert.equal(x.shelf().value!.pool!.length, X_DEFAULT_SOURCES.length - 1);
assert.equal(x.shelf().cached, true, 'previously collected posts carry the cache status');
const again = make(); assert.equal(again.shelf().state, 'ready'); await done(); reads = calls.length; clock += 60_000; again.shelf(); await done(); assert.equal(calls.length, reads, 'a silent service is left alone for three minutes');
down = new Set(); await x.follow('https://x.com/nasa'); await x.follow('@NASA');
assert.deepEqual(x.status().people.map((person) => [person.handle, person.name]), [['NASA', 'NASA name']], 'one person once, under X’s own spelling');
assert.deepEqual((await x.following()).posts.map((post) => [post.text, post.via]), [['Passed on', 'NASA'], ['Own words of NASA', undefined]]);
down.add('esa'); await x.follow('@esa'); assert.equal(x.status().people[1].name, '@esa', 'a name that the service does not confirm now is kept');
clock += 60_000; assert.deepEqual((await x.following(true)).silent, ['@esa']);
assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))).sort(), ['on', 'people']);
assert.equal(make().status().people.length, 2, 'the list outlives a restart');
// First reports in Alerts: the quick accounts and the followed people are read again soon, the slow ones seldom.
down = new Set(); calls = []; const names = () => { const seen = [...new Set(calls.map(handleIn))].sort(); calls = []; return seen; };
const looked = await x.watch(['fastone', 'nasa'], 120_000, ['slowbody']);
const firstNames = names(); assert.ok(firstNames.includes('fastone') && firstNames.includes('slowbody')); assert.equal(looked.asked, 4); assert.equal(looked.answered, 3, "one that was silent a moment ago waits");
assert.ok(looked.posts.length > 0 && looked.posts.every((post) => !post.answers) && new Set(looked.posts.map((post) => post.id)).size === looked.posts.length);
clock += 150_000; await x.watch(['fastone'], 120_000, ['slowbody']); assert.ok(names().every((name) => name !== 'slowbody'), 'a slow account waits ten minutes');
clock += 11 * 60_000; await x.watch(['fastone'], 120_000, ['slowbody']); assert.ok(names().includes('slowbody'));
// The light second look asks only the quick accounts that failed, one list each.
down.add('fastone'); clock += 150_000; assert.ok((await x.watch(['fastone', 'fasttwo'], 120_000, ['slowbody'])).posts.length > 0); names();
clock += 50_000; await x.watch(['fastone', 'fasttwo'], 120_000, ['slowbody'], 1); assert.equal(calls.length, 1, 'one request for the one that failed'); assert.deepEqual(names(), ['fastone']);
down.delete('fastone'); clock += 50_000; const second = await x.watch(['fastone', 'fasttwo'], 120_000, ['slowbody'], 2); assert.deepEqual(names(), ['fastone']); assert.ok(second.answered >= 3);
clock += 10_000; await x.watch(['fastone', 'fasttwo'], 120_000, ['slowbody'], 1); assert.equal(calls.length, 0, 'nothing failed, nothing is asked');
x.unfollow('nasa'); assert.equal(x.status().people.length, 1); x.turn(false); assert.equal(x.shelf().state, 'off'); assert.equal(fs.readdirSync(folder).length, 1, 'turned off, the copy of the posts goes');
const local = make();
assert.throws(() => local.followLocal(['intelinkai']), /is off/);
local.turn(true);
const beforeLocal = calls.length;
const suggestions = ['intelinkai', 'hormuzletter', 'repjeffries', 'newswire_us', 'offthepress1', 'beamtracker_'];
local.followLocal([...suggestions, 'INTELINKAI']);
assert.equal(calls.length, beforeLocal, 'subscribing locally does not read or follow remotely');
assert.deepEqual(local.status().people.slice(1).map(person => person.handle), suggestions);
assert.throws(() => local.followLocal(['newone', 'bad name']), /valid public X account/);
assert.equal(local.status().people.length, suggestions.length + 1, 'invalid group does not partially save');
assert.deepEqual(make().status().people.slice(1).map(person => person.handle), suggestions);
local.turn(false);

// The shared first-report catalogue exposes already collected activity without
// reading or adding inactive alert accounts to the public source stream.
let reportReads = 0;
const reports = createXReading({ file: path.join(folder, 'reports.json'), now: () => T, waitMs: 0, fetchJson: async url => {
  reportReads++; return { results: [status('301', handleIn(url), 'Reported by this public account')] };
}});
assert.equal(reports.status().suggested.filter(source => source.category === 'quick').length, 19);
assert.equal(reports.status().suggested.filter(source => source.category === 'official').length, 11);
assert.ok(!reports.status().sources.some(source => source.handle === 'BNONews'));
assert.equal(reportReads, 0);
reports.turn(true);
reports.setSources([]);
await reports.watch(['BNONews'], 120_000);
assert.equal(reports.status().suggested.find(source => source.handle === 'BNONews')?.recentCount, 1);
assert.equal(reports.shelf(false, false).value?.pool?.length, 0, 'unselected alert sources stay out of public shelf');
const beforeSelection = reportReads;
reports.setSources(['BNONews']);
assert.deepEqual(reports.shelf().value?.pool?.map(post => post.id), ['x:301']);
assert.equal(reportReads, beforeSelection, 'selecting a recently collected account reuses its existing posts');
reports.setSources([]);
assert.equal(reports.shelf(false, false).value?.pool?.length, 0, 'removed source is retired again');
reports.turn(false);
assert.equal(reports.status().suggested.find(source => source.handle === 'BNONews')?.recentCount, undefined);

// One answered source is visible while the rest of the configured scope waits.
clock = T;
const selected = createXReading({ file: path.join(folder, 'selected.json'), now: () => clock, waitMs: 0, fetchJson: async (url, signal) => {
  const name = handleIn(url);
  if (name === 'MarioNawfal') return { results: [status('901', name, 'Public update from Mario')] };
  await new Promise<void>((resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true }));
  return null;
}});
selected.setSources(['MarioNawfal', 'Reuters']);
assert.deepEqual(selected.status().sources.map(source => source.handle), ['MarioNawfal', 'Reuters']);
assert.equal(selected.status().sources[0].bias, 'not rated');
assert.equal(selected.status().on, false);
selected.turn(true);
assert.equal(selected.shelf().state, 'reading');
await new Promise(resolve => setImmediate(resolve));
const partial = selected.shelf(false, false);
assert.deepEqual([partial.state, partial.pending, partial.answered, partial.total, partial.value?.pool?.[0]?.id], ['ready', true, 1, 2, 'x:901']);
assert.deepEqual(arrange(partial.value!.pool!, 'talked', clock).map(post => post.id), ['x:901']);
assert.deepEqual(arrange(partial.value!.pool!, 'newest', clock).map(post => post.id), ['x:901']);
selected.setSources(['Reuters']);
assert.equal(selected.shelf(false, false).value?.pool?.length, 0, 'removed source immediately retires its posts');
selected.turn(false);
assert.deepEqual(createXReading({ file: path.join(folder, 'selected.json'), fetchJson: async () => null }).status().sources.map(source => source.handle), ['Reuters']);
fs.rmSync(folder, { recursive: true });

// In Memory: a record of its own, with the network’s name and how it came here.
assert.equal(socialPostPlaceKey(full), 'social:x:101'); assert.equal(socialPostPlaceKey({ id: 'at://did/x' }), 'social:bluesky:at://did/x');
assert.match(blueskyPostDescription(full), /^X post by Reuters \(@Reuters\)/); assert.match(blueskyPostLabel({ text: '', publisher: 'Reuters', platform: 'x' }), /Post by Reuters on X/);
console.log('X without an account: shapes, sensitive pictures left out, conversation, one shelf for both networks, people followed, identity in Memory.');
