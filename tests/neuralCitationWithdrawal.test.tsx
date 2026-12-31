import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { OwnerWindowContext } from '../src/platform/windows/ownerWindow';
import { notifySeenMedia, notifyWorldMemoryRevoked } from '../src/features/unified-memory/runtime/worldMemoryInvalidation';

// Drive the pane's actual citation callback without starting a research session.
const hooks = registerHooks({ load(url, context, next) {
  if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
  if (url.endsWith('/ResearchPanel.tsx')) return { format: 'module', shortCircuit: true, source: `
    import { createElement } from 'react';
    const citation = {id:'C1', provider:'memory', remoteId:'a', title:'Synthetic citation'};
    export default function Panel({onOpenCitation}) {
      return createElement('button', {onClick:()=>onOpenCitation(citation)}, 'Inspect source');
    }` };
  if (url.endsWith('/NeuralWorkbench.tsx')) return { format: 'module', source: 'export default function Workbench(){return null}', shortCircuit: true };
  return next(url, context);
}});
const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost', pretendToBeVisual: true });
const detached = new JSDOM('', { url: 'http://localhost', pretendToBeVisual: true });
class Channel extends dom.window.EventTarget {
  static active = new Set<Channel>();
  constructor(readonly name: string) { super(); Channel.active.add(this); }
  postMessage() {}
  close() { Channel.active.delete(this); }
}
Object.defineProperty(dom.window, 'BroadcastChannel', { value: Channel });
const reads: { signal: AbortSignal; body: unknown; answer(response: Response): void }[] = [];
const focused: string[] = [], mapped: string[] = [];
const globals = {
  window: dom.window, document: dom.window.document, CustomEvent: dom.window.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true,
  fetch: (url: string, init: RequestInit) => new Promise<Response>(answer => {
    assert.equal(url, '/api/connectors/research/neural/read');
    reads.push({ signal: init.signal!, body: JSON.parse(String(init.body)), answer });
  }),
};
const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
const { createRoot } = await import('react-dom/client');
const { default: Pane } = await import('../src/features/neural-map/ui/NeuralAnalysisPane');
const root = createRoot(document.getElementById('root')!);
const defaults = { workspaceId: 'first', graphRevision: 7, policyFingerprint: 'allowed', sourceIds: ['s'], isOpen: true };
const render = (changes: Partial<typeof defaults> = {}) => act(async () => {
  root.render(<OwnerWindowContext.Provider value={detached.window as unknown as Window}>
    <Pane {...defaults} {...changes} onToggle={() => {}} onMemoryCitation={id => focused.push(id)} onMemoryMap={id => mapped.push(id)}/>
  </OwnerWindowContext.Provider>);
});
const dialog = () => document.querySelector('[role=dialog]');
const click = async (label: string) => {
  const button = [...document.querySelectorAll('button')].find(element => element.textContent === label);
  assert.ok(button, label);
  await act(async () => button.click());
};
const open = async () => {
  const before = reads.length;
  await click('Inspect source');
  assert.equal(reads.length, before + 1);
  return reads[before];
};
const record = (description: string, id = 'a') => Response.json({ object: { id, description }, peers: [{ id }], graphRevision: 7 });
try {
  await render();
  const first = await open();
  assert.deepEqual(first.body, { id: 'a', scope: { sourceIds: ['s'] } });
  await act(async () => first.answer(record('Previously readable')));
  assert.match(dialog()!.textContent!, /Previously readable/);
  assert.deepEqual(focused, ['a']);
  await act(async () => notifySeenMedia('/api/global-feed/videos/seen'));
  assert.match(dialog()!.textContent!, /Previously readable/);
  assert.equal(first.signal.aborted, false);
  const map = dialog()!.querySelector<HTMLButtonElement>('.neural-citation-map-action button')!;
  await act(async () => { notifyWorldMemoryRevoked(); map.click(); });
  assert.equal(dialog(), null);
  assert.deepEqual(mapped, [], 'a queued click cannot open a withdrawn neighborhood');
  assert.equal(reads.length, 1, 'withdrawal does not automatically request another copy');

  const old = await open();
  await act(async () => {
    detached.window.dispatchEvent(new detached.window.CustomEvent('world-memory:invalidated', {
      detail: { type: 'invalidated', version: 1, kind: 'policy', at: 1, scope: 'sources', sourceIds: ['linked'] },
    }));
    assert.ok(old.signal.aborted, 'abort immediately even when a linked source changes in the owning window');
  });
  assert.equal(dialog(), null);
  const denied = await open();
  await act(async () => denied.answer(new Response(null, { status: 403 })));
  await act(async () => old.answer(record('Late withdrawn record')));
  assert.match(dialog()!.textContent!, /Could not read/);
  assert.doesNotMatch(dialog()!.textContent!, /Late withdrawn record/);
  assert.deepEqual(focused, ['a']);
  await click('Close');
  const wrong = await open();
  await act(async () => wrong.answer(record('Wrong object', 'b')));
  assert.match(dialog()!.textContent!, /Could not read/);
  assert.deepEqual(focused, ['a']);
  await click('Close');

  for (const change of [{ sourceIds: ['t'] }, { workspaceId: 'second' }, { policyFingerprint: 'changed' }, { graphRevision: 8 }, { isOpen: false }]) {
    const pending = await open();
    const count = reads.length;
    await render(change);
    assert.ok(pending.signal.aborted);
    await render();
    await act(async () => pending.answer(record('Old scope')));
    assert.equal(reads.length, count, 'scope replacement cannot replay an old click');
    assert.equal(dialog(), null);
    assert.deepEqual(focused, ['a']);
  }
  const crossWindow = await open();
  await act(async () => crossWindow.answer(record('Opened before withdrawal in a different renderer')));
  const [channel] = Channel.active;
  assert.equal(channel.name, 'wm-ingest-v1');
  await act(async () => {
    channel.dispatchEvent(new dom.window.MessageEvent('message', { data: { type: 'invalidated', at: 1 } }));
  });
  assert.equal(dialog(), null);
  assert.ok(crossWindow.signal.aborted);
  assert.equal(Channel.active.size, 0, 'closing the only reader releases its Memory subscription');

  const fresh = await open();
  await act(async () => fresh.answer(record('Reopened with current access')));
  assert.match(dialog()!.textContent!, /Reopened with current access/);
  await click('Open recorded neighborhood in a map');
  assert.deepEqual(mapped, ['a']);
  assert.deepEqual(focused, ['a', 'a', 'a']);
  assert.equal(dialog(), null);
} finally {
  await act(async () => root.unmount());
  hooks.deregister();
  dom.window.close();
  detached.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
}
console.log('Generic Neural citations withdraw in both windows and require a fresh, exact-ID read.');
