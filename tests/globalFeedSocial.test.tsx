import {registerHooks} from 'node:module';
registerHooks({load(url,context,next){return url.endsWith('.css')?{format:'module',source:'',shortCircuit:true}:next(url,context);}});
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost:3000/', pretendToBeVisual: true });
// The menu's listeners end with an abort signal; jsdom takes only its own kind.
const keys = ['window', 'document', 'HTMLElement', 'Event', 'AbortController', 'IS_REACT_ACT_ENVIRONMENT'] as const;
const previous = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Event: dom.window.Event, AbortController: dom.window.AbortController, IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

const outgoing: unknown[] = [];
let receive: (data: string) => void;
class FixtureChannel extends dom.window.EventTarget {
  onmessage?: (event: {data: string}) => void;
  constructor(readonly name: string) {
    super();
    if (name === 'ge-connector-changed-v1') receive = data => this.onmessage?.({data});
  }
  postMessage(data: unknown) { if (this.name === 'ge-connector-changed-v1') outgoing.push(data); }
  close() {}
}
Object.defineProperty(dom.window,'BroadcastChannel',{value: FixtureChannel});
const [{ createRoot }, { default: GlobalFeedSocial, composeSocialStream, useFollowing }, { createExternalAppsClient }] = await Promise.all([
  import('react-dom/client'),
  import('../src/features/global-feed/ui/GlobalFeedSocial'),
  import('../src/features/external-apps/ui/client'),
]);

const {notifyConnectorChange}=await import('../src/platform/connectorChanges');
// The mixed stream keeps Bluesky's left, centre, right turn; another platform's post takes every fourth place, the rest
// follow on later pages, and the last page takes whatever remains.
{
  const bsky = (id: string) => ({ id }) as never;
  const extra = (id: string) => ({ key: id, platform: 'x' as const, createdAt: '', hasLink: false, node: null });
  const order = (items: ReturnType<typeof composeSocialStream>) => items.map((item) => item.kind === 'bluesky' ? (item.post as { id: string }).id : item.extra.key).join(' ');
  const page = ['l1', 'c1', 'r1', 'l2', 'c2', 'r2'].map(bsky), xs = ['x1', 'x2', 'x3', 'x4', 'x5'].map(extra);
  assert.equal(order(composeSocialStream(page, xs, 0, false)), 'l1 c1 r1 x1 l2 c2 r2 x2');
  assert.equal(order(composeSocialStream(page, xs, 1, true)), 'l1 c1 r1 x3 l2 c2 r2 x4 x5');
  assert.equal(order(composeSocialStream([], xs.slice(0, 2), 0, true)), 'x1 x2', 'other platforms still show when Bluesky has nothing');
}
const container = dom.window.document.getElementById('root');
assert.ok(container);
const root = createRoot(container);
const calls: string[] = [];
let enabled = false;
let connected = true;
let delayed = false;
const pending: Array<{finish:(response: Response) => void; signal?: AbortSignal | null}> = [];
const bound: Array<string | null> = [];
let readRevision: string | undefined;
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
const timeline = (operationId='x.timeline') => json({ status: 'completed', operationId, result: { posts: [{ id: 'post-1', text: 'A public post', textTruncated: false, url: 'https://x.com/example/status/1', author: { username: 'example' }, hashtags: ['news'], links: [], media: [], references: [] }], pagination: {}, warnings: [] } });
const client = createExternalAppsClient(async (input, init) => {
  const url = String(input);
  calls.push(url);
  if (url === '/api/connectors/settings/gmail/newsletters') return json({ enabled: false, senders: [], labelIds: [] });
  if (url === '/api/integrations/x/status') return json({ connected, username: 'fixture' });
  if (url === '/api/connectors/settings/x/read') {
    const requested = new Headers(init?.headers).get('X-GE-X-Read-Revision') === 'request';
    return json({ readEnabled: enabled, followingEnabled: enabled, ...(requested ? {readRevision} : {}) });
  }
  if (url === '/api/connectors/invoke') {
    bound.push(new Headers(init?.headers).get('X-GE-X-Read-Revision'));
    if (delayed) return new Promise<Response>((finish) => { pending.push({finish, signal:init?.signal}); });
    return timeline(JSON.parse(String(init?.body)).operationId);
  }
  throw new Error(`Unexpected request ${url}`);
});
const settle = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
// The other sources live in one menu beside the views (owner, 26 Nov 2026).
const choose = async (name: string) => {
  const trigger = [...container.querySelectorAll('button')].find((item) => item.getAttribute('aria-label') === 'More sources');
  assert.ok(trigger, 'More sources menu');
  await act(async () => { trigger.click(); });
  const item = [...container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((entry) => entry.textContent?.includes(name));
  assert.ok(item, name);
  await act(async () => { item.click(); await settle(); });
};

try {
  // Global Feed opens Following directly, without first asking for the account.
  const nativeFetch = globalThis.fetch;
  let following!: ReturnType<typeof useFollowing>;
  function Following({ revision }: { revision?: string }) {
    following = useFollowing(true, revision);
    return <div>{following.posts.map(post => post.id).join(',')}</div>;
  }
  const pages: Array<[string | null, string | null]> = [];
  let account = 'A', mismatch = false;
  globalThis.fetch = async (input, init) => {
    const cursor = new URL(String(input), 'http://localhost').searchParams.get('cursor');
    const revision = new Headers(init?.headers).get('X-Account-Revision');
    pages.push([cursor, revision]);
    if (!mismatch && revision && revision !== account) return Response.json({ error: 'The account changed.' }, { status: 409 });
    const id = account + (cursor ? '2' : '1');
    return Response.json({ posts: [{ id }], cursor: account === 'C' ? null : id }, { headers: { 'X-Account-Revision': account } });
  };
  try {
    await act(async () => { root.render(<Following />); });
    await act(async () => { following.next(); });
    assert.equal(container.textContent, 'A1,A2');
    account = 'B'; // Same handle reconnected elsewhere, no change event.
    await act(async () => { following.next(); });
    assert.equal(container.textContent, 'B1', 'replacement account must start a new timeline');
    assert.deepEqual(pages, [[null, null], ['A1', 'A'], ['A2', 'A'], [null, null]]);
    assert.deepEqual(outgoing, ['bluesky'], 'a confirmed replacement also retires open details, without broadcasting the account');
    outgoing.length = 0;
    await act(async () => { following.next(); });
    assert.equal(container.textContent, 'B1,B2');
    assert.deepEqual(pages.at(-1), ['B1', 'B']);

    const fetchPage = globalThis.fetch;
    globalThis.fetch = async () => Response.json({ error: 'Unavailable' }, { status: 503 });
    await act(async () => { following.next(); });
    assert.equal(container.textContent, 'B1,B2', 'a transient failure keeps the current page');
    assert.ok(following.hasMore);
    assert.deepEqual(outgoing, []);

    // A successful but differently stamped response must never append either.
    globalThis.fetch = fetchPage;
    account = 'C'; mismatch = true;
    await act(async () => { following.next(); });
    assert.equal(container.textContent, 'C1');
    assert.equal(following.hasMore, false);
    assert.deepEqual(outgoing, ['bluesky']);
    outgoing.length = 0;

    // Even a timeline without a cursor may have open personal details.
    account = 'D'; mismatch = false;
    await act(async () => { following.again(); });
    assert.deepEqual(pages.slice(-2), [[null, 'C'], [null, null]]);
    assert.equal(container.textContent, 'D1');
    assert.deepEqual(outgoing, ['bluesky']);
    outgoing.length = 0;

    // External Apps may still supply its old revision during a reconnect.
    const before = pages.length;
    await act(async () => { root.render(<Following revision="stale" />); });
    assert.equal(following.state, 'failed');
    assert.equal(pages.length, before + 2, 'a stale parent revision cannot cause a refresh loop');
    assert.deepEqual(outgoing, ['bluesky']);
    outgoing.length = 0;
    await act(async () => { root.render(<Following revision="D" />); });
    assert.equal(container.textContent, 'D1');

    globalThis.fetch = async () => Response.json({ posts: [{ id: 'unbound' }], cursor: null });
    await act(async () => { root.render(<Following />); });
    assert.equal(following.state, 'failed');
    assert.equal(following.hasMore, false);
    assert.equal(container.textContent, '');
  } finally { globalThis.fetch = nativeFetch; }
  await act(async () => { root.render(<GlobalFeedSocial client={client} onOpenExternalApps={() => {}} />); });
  assert.deepEqual(calls, [], 'opening Social Feed makes no connector call');
  await choose('Gmail newsletters');
  assert.deepEqual(calls, ['/api/connectors/settings/gmail/newsletters'], 'opening newsletters checks only local consent state');
  assert.match(container.textContent || '', /Gmail newsletters.*Off by default/s);
  const trigger = [...container.querySelectorAll('button')].find((item) => item.getAttribute('aria-label') === 'More sources')!;
  await act(async () => { trigger.click(); });
  assert.match(container.textContent || '', /Reddit.*Needs Reddit access/s);
  assert.match(container.textContent || '', /X · Following.*each read bills your X account/s, 'the X row states its cost before any read');
  await act(async () => { trigger.click(); });

  await choose('X · Following');
  assert.equal(calls.filter((url) => url === '/api/connectors/invoke').length, 0, 'disabled X reads never contact the provider');
  assert.match(container.textContent || '', /Enable X reads/);

  enabled = true;
  await choose('X · Following');
  assert.match(container.textContent || '', /access could not be confirmed/);
  assert.equal(bound.length,0,'missing revision cannot spend a read');
  readRevision = 'a'.repeat(64);
  await choose('X · Following');
  assert.deepEqual(bound,[readRevision]);
  assert.equal(calls.filter((url) => url === '/api/connectors/invoke').length, 1);
  assert.match(container.textContent || '', /A public post/);
  assert.equal(container.querySelectorAll('article').length, 1);
  const xPost = container.querySelector('article');
  assert.match(xPost?.textContent || '', /Not rated/, 'an X Following account is not a catalogued publisher');
  assert.ok(xPost?.querySelector('.social-platform[data-platform="x"]'), 'the post carries the X mark beside its bias label');
  assert.equal(xPost?.hasAttribute('data-post-id'), false, 'X posts are never reported as seen Bluesky posts (no Memory write)');
  assert.equal(container.querySelector('a[href="https://x.com/example/status/1"]')?.getAttribute('rel'), 'noopener noreferrer');

  await act(async () => { receive!('gmail'); });
  assert.equal(container.querySelectorAll('article').length, 1, 'unrelated Gmail permissions do not dismiss X');
  await act(async () => { notifyConnectorChange('x'); });
  assert.deepEqual(outgoing,['x'],'no account, post or credential crosses the change channel');
  assert.equal(container.querySelectorAll('article').length, 0, 'a local X change removes completed results without another billed read');
  connected = false;
  await choose('X · Following');
  assert.equal(container.querySelectorAll('article').length, 0, 'disconnect clears old account posts');
  assert.equal(calls.filter((url) => url === '/api/connectors/invoke').length, 1);

  connected = true;
  delayed = true;
  await choose('X · Following');
  assert.equal(pending.length,1);
  await act(async () => { receive!('x'); });
  assert.ok(pending[0].signal?.aborted);
  readRevision = 'b'.repeat(64);
  await choose('X · Following');
  assert.deepEqual(bound,['a'.repeat(64),'a'.repeat(64),readRevision]);
  await act(async () => { pending[0].finish(timeline()); });
  assert.equal(container.querySelectorAll('article').length,0,'an earlier result cannot paint during a replacement');
  await act(async () => { pending[1].finish(timeline()); });
  assert.equal(container.querySelectorAll('article').length,1);
  await act(async () => { receive!('x'); });
  assert.equal(container.querySelectorAll('article').length,0,'another window can revoke completed results');
  assert.equal(bound.length,3,'invalidation does not automatically bill another read');
  delayed = false;
  const field=container.querySelector<HTMLInputElement>('.social-search input')!;
  const searchInput=(value:string)=>act(async()=>{
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,'value')!.set!.call(field,value);
    field.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
  });
  await searchInput('synthetic');
  const search=[...container.querySelectorAll('button')].find(node=>node.textContent?.includes('Search X (bills'));
  assert.ok(search);
  await act(async()=>{search.click();});
  assert.equal(bound.at(-1),readRevision);
  assert.match(container.querySelector('[aria-label="Posts on X"]')?.textContent||'',/A public post/);
  await act(async()=>{receive!('x');});
  assert.equal(container.querySelector('[aria-label="Posts on X"]'),null,'X search results are invalidated too');
  assert.equal(bound.length,4);
  await searchInput('');
  delayed = true;
  await choose('X · Following');
  assert.equal(container.querySelectorAll('article').length, 0, 'refresh immediately clears posts from the previous account state');
  await act(async () => { root.unmount(); });
  assert.ok(pending[2].signal?.aborted);
  pending[2].finish(timeline());
  await settle();
  assert.equal(container.querySelectorAll('article').length, 0, 'late provider completion cannot repopulate an unmounted view');
  const enhancementRoot = createRoot(container);
  let publicSearches=0, revision=11;
  const sources=Array.from({length:40},(_,i)=>({handle:'dispatch_'+String(i).padStart(6,'0')}));
  const { refreshXReading } = await import('../src/features/global-feed/ui/xReading');
  try {
    globalThis.fetch=async (input,init)=>{
      const url=String(input);
      if (url==='/api/social/x') return json({on:true,revision,sources,people:[]});
      if (url==='/api/social/x/enhance') {
        publicSearches++;
        assert.deepEqual(JSON.parse(String(init?.body)),{confirmBilledRead:true,revision,handles:sources.slice(0,20).map(s=>s.handle)});
        return json({added:1,checked:2});
      }
      return json({posts:[],accounts:[],pages:1});
    };
    await act(async()=>{ await refreshXReading(); enhancementRoot.render(<GlobalFeedSocial client={client} onOpenExternalApps={()=>{}} />); });
    await choose('Enrich public X posts');
    assert.match(container.textContent||'',/covers 20 of 40 selected public accounts/);
    assert.match(container.textContent||'',/@dispatch_000039/);
    const confirm=()=>[...container.querySelectorAll('button')].find(row=>row.textContent==='Confirm billed search');
    assert.ok(confirm());
    await act(async()=>{ revision++; await refreshXReading(); });
    assert.equal(confirm(),undefined,'a changed source revision withdraws the outstanding confirmation');
    assert.equal(publicSearches,0);
    await choose('Enrich public X posts');
    await act(async()=>{confirm()!.click();confirm()?.click();});
    assert.equal(publicSearches,1);
    assert.match(container.textContent||'',/2 checked/);
  } finally {
    await act(async()=>enhancementRoot.unmount());
    globalThis.fetch=nativeFetch;
  }
  console.log('Social Feed preserves manual, bounded X reads and gated private/provider lanes.');
} finally {
  if (container.hasChildNodes()) await act(async () => { root.unmount(); });
  for (const key of keys) {
    const descriptor = previous.get(key);
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  dom.window.close();
}
