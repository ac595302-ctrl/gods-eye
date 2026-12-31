import assert from 'node:assert/strict';
import { cacheFillWindow, readCodeAhead } from '../src/platform/navigation/codeAhead';
import { sharedIcons } from '../scripts/codeAhead';

// A stand-in for the browser: its cache keeps what was read, until a test empties it.
const files = ['assets/a-1.js', 'assets/b-2.js', 'assets/c-3.css', 'assets/d-4.js'];
let list: unknown = files, cache = new Set<string>(), sent: string[] = [];
const read = async (url: string, init?: RequestInit) => {
  if (init?.cache === 'only-if-cached') return new Response('', { status: cache.has(url) ? 200 : 504 });
  sent.push(url);
  if (url === '/code-ahead.json') return new Response(JSON.stringify(list), { headers: { 'content-type': 'application/json' } });
  cache.add(url); return new Response('code');
};
const kept = new Map<string, string>(), storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
const run = (signal = new AbortController().signal) => { sent = []; return readCodeAhead(signal, read, storage, 0); };

assert.equal(await run(), 4, 'the first start of a build reads every file');
assert.deepEqual(sent, ['/code-ahead.json', ...files.map(file => `/${file}`)], 'one after the other, in the order of the list');
assert.equal(await run(), 0, 'a later start reads only the list');
cache = new Set(['/assets/a-1.js']);
assert.equal(await run(), 4, 'files that the full cache dropped are read again');
list = [...files.slice(0, 3), 'assets/d-5.js'];
assert.equal(await run(), 4, 'a new build is read once');

// An app that is closed or left in the middle goes on at the next start.
list = ['assets/x-1.js', 'assets/y-1.js', 'assets/z-1.js']; const owner = new AbortController();
const stopping = async (url: string, init?: RequestInit) => { const answer = await read(url, init); if (url.endsWith('x-1.js')) owner.abort(); return answer; };
assert.equal(await readCodeAhead(owner.signal, stopping, storage, 0), 1);
assert.equal(await run(), 3, 'an unfinished read is not noted as done');

// Only this app's own built files are ever asked for.
list = ['https://example.com/a.js', '../secret.js', 'assets/ok-1.js', 'assets/pic.png', 7];
await run(); assert.deepEqual(sent, ['/code-ahead.json', '/assets/ok-1.js']);
assert.equal(await readCodeAhead(new AbortController().signal, async () => new Response('<html>', { headers: { 'content-type': 'text/html' } }), storage, 0), 0, 'a development server has no list');

// Input pauses a live cache fill, including a second gesture before the first pause is over.
// A visibility change lets the fake clock drive a sleeping gate without any real delays.
const page = Object.assign(new EventTarget(), { hidden: false });
const fill = new AbortController();
let now = 0;
const gate = cacheFillWindow(page, fill.signal, () => now);
assert.equal(gate.wait(), undefined);
page.dispatchEvent(new Event('pointerdown'));
let resumed = false;
const quiet = gate.wait()!.then(() => { resumed = true; });
now = 1_000;
page.dispatchEvent(new Event('wheel'));
now = 1_550;
page.dispatchEvent(new Event('visibilitychange'));
await Promise.resolve();
assert.equal(resumed, false);
now = 2_550;
page.hidden = true;
page.dispatchEvent(new Event('visibilitychange'));
await Promise.resolve();
assert.equal(resumed, false);
page.hidden = false;
page.dispatchEvent(new Event('visibilitychange'));
await quiet;
assert.equal(resumed, true);
page.dispatchEvent(new Event('keydown'));
assert.ok(gate.wait());
fill.abort();
gate.close();
const gone = cacheFillWindow(page, new AbortController().signal, () => now);
gone.close();
page.dispatchEvent(new Event('keydown'));
assert.equal(gone.wait(), undefined, 'a completed cache fill no longer tracks input');
page.hidden = true;
const leaving = new AbortController(), hidden = cacheFillWindow(page, leaving.signal);
const blocked = hidden.wait();
assert.ok(blocked);
leaving.abort();
await blocked;
hidden.close();

list = ['assets/failed.js'];
assert.equal(await readCodeAhead(new AbortController().signal, async (url, init) =>
  url.endsWith('failed.js') ? new Response('', { status: 503 }) : read(url, init), storage, 0), 0);
assert.equal(await run(), 1, 'a transient failure does not stamp the whole build as cached');

const icons = sharedIcons(process.cwd());
assert.ok(icons.has('x') && icons.has('search') && icons.size > 20 && icons.size < 120, `the shared icon file holds the common icons only (${icons.size})`);
console.log('ok codeAhead');
