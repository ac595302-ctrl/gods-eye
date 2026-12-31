import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { blueskyPostOf, postLength, postLimit, postPage, postingSchema, targetProblem } from '../src/features/external-apps/shared/posting';
import { createPostingStore } from '../src/features/external-apps/server/posting/postingRoutes';
import { createBlueskyAccount } from '../src/features/global-feed/server/social/blueskyAccount';

/** Where a report goes: the address of each place, what the site counts, the kept list, and the window of an account.
 * No network, no real account. */
const x = { app: 'x' as const }, url = (page: { url: string }) => new URL(page.url);
let page = postPage(x, 'reply', { text: 'Seen & checked', target: 'https://x.com/example/status/2136706904235630658?s=46' });
assert.deepEqual([url(page).pathname, url(page).searchParams.get('in_reply_to'), url(page).searchParams.get('text'), page.filled], ['/intent/post', '2136706904235630658', 'Seen & checked', 'text']);
page = postPage(x, 'quote', { text: 'See', target: 'twitter.com/example/status/2136706904235630658' }); assert.equal(url(page).searchParams.get('url'), 'https://x.com/i/status/2136706904235630658');
page = postPage(x, 'message', { text: 'Hi', target: '12345678' }); assert.equal(url(page).searchParams.get('recipient_id'), '12345678');
page = postPage(x, 'message', { text: 'Hi', target: '@example' }); assert.deepEqual([page.url, page.filled], ['https://x.com/example', 'none'], 'a name has no message address, so its page opens and the text is copied');
assert.deepEqual(postPage(x, 'community', { text: 'a', target: 'x.com/i/communities/1493446837214187523/about' }).filled, 'none');
assert.equal(postPage(x, 'page', { text: 'a', target: 'https://x.com/i/spaces/1abc' }).url, 'https://x.com/i/spaces/1abc');
assert.throws(() => postPage(x, 'reply', { text: 'a', target: 'https://x.com.evil.test/a/status/12345' }), /not a link of X/);
assert.match(targetProblem('x', 'reply', 'https://x.com/example'), /has no post/);
assert.match(targetProblem('x', 'message', ''), /who the message is for/);
page = postPage({ app: 'reddit' }, 'community', { text: 'Body', title: 'A title', target: 'https://www.reddit.com/r/worldnews/comments/1' });
assert.deepEqual([url(page).pathname, url(page).searchParams.get('title'), url(page).searchParams.get('text')], ['/r/worldnews/submit/', 'A title', 'Body']);
page = postPage({ app: 'reddit' }, 'community', { text: 'long '.repeat(3000), title: 'A title', target: 'worldnews' }); assert.deepEqual([page.filled, url(page).searchParams.get('title')], ['title', 'A title'], 'a text too long for an address is copied, never cut');
assert.match(targetProblem('reddit', 'community', 'r/no spaces'), /r\/name/);
assert.equal(url(postPage({ app: 'telegram' }, 'message', { text: 'Hello', target: '@newsdesk' })).pathname, '/newsdesk');
assert.equal(url(postPage({ app: 'mastodon', server: 'mastodon.social' }, 'post', { text: 'Hello' })).host, 'mastodon.social');
assert.throws(() => postPage({ app: 'mastodon' }, 'post', { text: 'Hello' }), /server/);
assert.match(targetProblem('bluesky', 'reply', 'https://bsky.app/profile/a.example'), /has no post/);
assert.deepEqual(blueskyPostOf('https://bsky.app/profile/a.example/post/3kabcdefgh2x'), { actor: 'a.example', rkey: '3kabcdefgh2x' });
// X counts a link as 23 and an emoji or a letter of many scripts as two.
assert.equal(postLength('x', 'See https://example.com/a/very/long/address/that/goes/on'), 27); assert.equal(postLength('x', '日本'), 4); assert.equal(postLength('threads', '👩‍👩‍👧'), 1);
assert.deepEqual([postLimit(x), postLimit({ app: 'x', long: true })], [280, 25_000]);

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'posting-')), file = path.join(folder, 'hub', 'posting.json'), id = '11111111-2222-4333-8444-555555555555';
const account = { id, app: 'x' as const, name: '@example', opens: 'window' as const, places: [{ kind: 'community' as const, target: 'https://x.com/i/communities/1' }] };
createPostingStore(file).write({ accounts: [account] }); assert.deepEqual(createPostingStore(file).read(), { accounts: [account] });
assert.throws(() => createPostingStore(file).write({ accounts: [{ ...account, password: 'no' }] }), 'nothing but names and places is kept'); assert.throws(() => postingSchema.parse({ accounts: [account, account] }));
fs.writeFileSync(file, '{'); const broken = createPostingStore(file); assert.ok('problem' in broken.read()); broken.write({ accounts: [] }); assert.equal(fs.readdirSync(path.dirname(file)).filter(name => name.includes('.unread-')).length, 1, 'an unreadable list is kept aside');
fs.rmSync(folder, { recursive: true, force: true });

// A reply and a quote on Bluesky name the post, and a reply names the first post of its thread too.
const sent: any[] = [], http = { async getJson(address: string) { return address.includes('resolveHandle') ? { did: 'did:plc:a' } : { posts: [{ uri: 'at://did:plc:a/app.bsky.feed.post/3kabcdefgh2x', cid: 'c1', record: { reply: { root: { uri: 'at://root', cid: 'c0' } } } }] }; }, async postJson(address: string, body: any) { if (address.includes('createSession')) return { accessJwt: 'j', refreshJwt: 'r', did: 'did:plc:me', handle: 'me.example' }; sent.push(body); return { uri: 'at://did:plc:me/app.bsky.feed.post/new', cid: 'c2' }; } };
const bluesky = createBlueskyAccount(() => ({ identifier: 'me.example', password: 'pass-word' }), http as any), found = await bluesky.postOf({ actor: 'a.example', rkey: '3kabcdefgh2x' });
assert.deepEqual(found, { post: { uri: 'at://did:plc:a/app.bsky.feed.post/3kabcdefgh2x', cid: 'c1' }, root: { uri: 'at://root', cid: 'c0' } });
await bluesky.publish({ text: 'Quoted', quote: found.post }); assert.equal(sent.at(-1).record.embed.record.cid, 'c1');

const require = createRequire(import.meta.url), { createPostingWindows } = require('../desktop/postingWindow.cjs');
type Cookie = { domain: string; name: string }; const jars = new Map<string, any>(), outside: string[] = [], views: View[] = [];
const partition = (name: string) => { if (!jars.has(name)) { const store = Object.assign(new EventEmitter(), { jar: [] as Cookie[], permission: null as any, setPermissionRequestHandler(value: any) { this.permission = value; }, setPermissionCheckHandler() {}, cookies: { get: async (filter: any) => store.jar.filter((row: Cookie) => row.domain.endsWith(filter.domain) && row.name === filter.name), flushStore: async () => {} }, clearStorageData: async () => { store.jar = []; } }); jars.set(name, store); } return jars.get(name); };
class Page extends EventEmitter { url = 'about:blank'; open: any; async loadURL(value: string) { this.url = value; } getURL() { return this.url; } setWindowOpenHandler(value: any) { this.open = value; } go(value: string) { let stopped = false; this.emit('will-navigate', { url: value, isMainFrame: true, preventDefault() { stopped = true; } }); if (!stopped) { this.url = value; this.emit('did-navigate'); } return !stopped; } }
class View extends EventEmitter { webContents = new Page(); title = ''; gone = false; constructor(readonly options: any) { super(); views.push(this); } isDestroyed() { return this.gone; } setTitle(value: string) { this.title = value; } focus() {} close() { if (!this.gone) { this.gone = true; this.emit('closed'); } } }
const desk = createPostingWindows({ BrowserWindow: View, session: { fromPartition: partition }, origin: 'http://127.0.0.1:3467', openExternal: async (value: string) => { outside.push(value); }, getParent: () => null });
const other = '99999999-2222-4333-8444-555555555555', first = { id, app: 'x', name: '@example' };
await desk.open({ ...first, url: 'https://x.com/intent/post?text=a' }); await desk.open({ id: other, app: 'x', name: '@second', url: 'https://x.com/intent/post?text=b' });
assert.equal(views.length, 2); assert.notEqual(views[0].options.webPreferences.partition, views[1].options.webPreferences.partition, 'two accounts of one site never share a sign-in');
const web = views[0].options.webPreferences; assert.deepEqual([web.nodeIntegration, web.contextIsolation, web.sandbox, web.webSecurity, 'preload' in web], [false, true, true, true, false], 'no bridge in the window');
await desk.open({ ...first, url: 'https://x.com/intent/post?text=c' }); assert.deepEqual([views.length, views[0].webContents.url], [2, 'https://x.com/intent/post?text=c'], 'one window for each account');
views[0].webContents.go('https://x.com/home'); assert.equal(views[0].title, 'x.com · @example', 'the window says whose page it is and for which account');
assert.equal(views[0].webContents.go('https://x.com.evil.test/'), false); assert.deepEqual(outside, ['https://x.com.evil.test/']);
await assert.rejects(desk.open({ ...first, url: 'https://evil.test/' }), /not on the site/); await assert.rejects(desk.open({ ...first, id: '../x', url: 'https://x.com/' }), /not known/); await assert.rejects(desk.open({ id, app: '__proto__', url: 'https://x.com/' }), /not known/);
assert.deepEqual(await desk.state([first]), [{ id, signedIn: false }]); partition(`persist:posting-${id}`).jar = [{ domain: '.x.com', name: 'auth_token' }];
assert.deepEqual(await desk.state([first, { id: other, app: 'x' }, { id: other, app: 'mastodon', server: 'mastodon.social' }]), [{ id, signedIn: true }, { id: other, signedIn: false }, { id: other, signedIn: null }], 'where a site cannot tell, nothing is claimed');
await desk.forget(first); assert.equal(views[0].gone, true); assert.deepEqual(await desk.state([first]), [{ id, signedIn: false }]);
const main = fs.readFileSync('desktop/main.cjs', 'utf8'); assert.match(main, /desktop-posting:\$\{step\}`, \(event, input\) => \{\s+if \(!ownsLauncher\(event, 'app'\)\)/, 'only an app window may ask');
console.log('posting places: ok');
