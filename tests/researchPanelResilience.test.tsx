import {registerHooks} from 'node:module';
registerHooks({load(url,context,next){return url.endsWith('.css')?{format:'module',source:'',shortCircuit:true}:next(url,context);}});
import assert from 'node:assert/strict';
import React, { act, Profiler } from 'react';
import { JSDOM } from 'jsdom';
import { test } from 'node:test';
import type { ResearchEvent, ResearchCitation } from '../src/shared/externalResearch';
import type { ResearchClient, ResearchEnginesResponse } from '../src/features/ask-ai/ui/research/researchClient';

const snapshot = { engines: [{ id: 'codex' as const, installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: [] }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } } };
const noop = () => {};

async function fixture(initialSnapshot: ResearchEnginesResponse = snapshot) {
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://fixture.test/', pretendToBeVisual: true });
  const globals = { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, Element: dom.window.Element, IS_REACT_ACT_ENVIRONMENT: true,
    // The panel measures with animation frames; the visual JSDOM window provides them.
    requestAnimationFrame: (callback: FrameRequestCallback) => dom.window.requestAnimationFrame(callback), cancelAnimationFrame: (handle: number) => dom.window.cancelAnimationFrame(handle),
    fetch: async () => new Response(JSON.stringify({ text: '', enabled: false, projects: [], conversations: [], tasks: [], servers: [], tools: [], items: [] }), { headers: { 'Content-Type': 'application/json' } }),
  };
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const [{ createRoot }, { default: Panel, ResearchTurnView }] = await Promise.all([import('react-dom/client'), import('../src/features/ask-ai/ui/research/ResearchPanel')]);
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  let emit: (event: ResearchEvent) => void = noop;
  let finish = noop;
  let reject: (error: Error) => void = noop;
  let signal: AbortSignal | undefined;
  let commits = 0;
  let engineSnapshot = initialSnapshot;
  const discoveryRequests: boolean[] = [];
  const client: ResearchClient = {
    peekEngines() { return engineSnapshot; },
    async getEngines(_signal, refresh = false) { discoveryRequests.push(refresh); return engineSnapshot; }, async login() { return { status: 'unsupported' }; }, async cancelLogin() {},
    run(_request, nextSignal, onEvent) { signal = nextSignal; emit = onEvent; return new Promise<void>((resolve, fail) => { finish = resolve; reject = fail; }); },
  };
  const render = async (active = true, onOpenCitation: (citation: ResearchCitation) => void = noop) => act(async () => {
    root.render(<Profiler id="panel" onRender={() => commits++}><Panel active={active} client={client} onClose={noop} onManageGrants={noop} onOpenCitation={onOpenCitation} /></Profiler>);
  });
  const settle = async (ms = 0) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
  const click = async (selector: string) => act(async () => { const button = container.querySelector<HTMLElement>(selector)||dom.window.document.querySelector<HTMLElement>(selector); assert.ok(button, selector); button.click(); });
  const waitFor = async (selector: string) => { for (let i = 0; i < 100 && !container.querySelector(selector); i++) await settle(10); assert.ok(container.querySelector(selector), selector); };
  const draft = async (value: string) => act(async () => {
    const input = container.querySelector('textarea[aria-label="Research question"]')!;
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  const start = async () => { await draft('Synthetic question'); await click('[aria-label="Run research"]'); };
  await render(); await settle();
  return { dom, container, root, ResearchTurnView, render, settle, click, waitFor, draft, start, discoveryRequests, setSnapshot: (value: ResearchEnginesResponse) => { engineSnapshot = value; }, emit: (event: ResearchEvent) => emit(event), finish: () => finish(), reject: (error: Error) => reject(error), signal: () => signal, commits: () => commits,
    async close() { await act(async () => root.unmount()); await act(async () => finish()); dom.window.close(); for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); } },
  };
}

test('panel batches single-unit fragments, terminal answer wins before timer, and citation callback stays current', async () => {
  const f = await fixture();
  try {
    await f.start();
    const text = 'Geografía 🌍 '.repeat(3000) + 'END';
    // The answer renderer loads once, on the first content; warm it so the count below
    // measures fragment batching only.
    await act(async () => { f.emit({ type: 'delta', text: text[0] }); });
    await f.settle(200);
    const before = f.commits();
    await act(async () => { for (let i = 1; i < text.length; i++) f.emit({ type: 'delta', text: text[i] }); });
    assert.equal(f.commits(), before, 'fragments alone do not request a React commit');
    await f.settle(65);
    assert.equal(f.commits(), before + 1, 'one cadence publishes all fragments');
    assert.equal(f.container.querySelector('.research-answer-markdown p')?.textContent, text);
    await act(async () => {
      f.emit({ type: 'delta', text: ' pending tail' });
      f.emit({ type: 'citation', citation: { id: 'C1', provider: 'news', remoteId: 'fixture', title: 'Synthetic source' } });
      f.emit({ type: 'completed', runId: 'fixture', state: 'completed', answer: 'Authoritative answer [C1]' });
      f.emit({ type: 'delta', text: 'AFTER TERMINAL' }); f.finish();
    });
    assert.equal(f.container.querySelector('.research-answer-markdown p')?.textContent, 'Authoritative answer\u20601', 'known citation is rendered as the existing numbered button, joined to the word before it');
    const after = f.commits(); await f.settle(65); assert.equal(f.commits(), after, 'terminal retires timer');
    let opened = '';
    await f.render(true, citation => { opened = citation.remoteId; });
    await f.click('.research-inline-citation'); assert.equal(opened, 'fixture');
  } finally { await f.close(); }
});

test('display-only discovery cannot run; recovery retries normally and explicit model refresh remains forced', async () => {
  const f = await fixture({ ...snapshot, scopeFresh: false, engines: [{ ...snapshot.engines[0], health: 'stale', displayOnly: true }] });
  try {
    await f.draft('Preserved pending question');
    assert.equal(f.container.querySelector<HTMLButtonElement>('[aria-label="Run research"]')?.disabled, true);
    const submit=f.container.querySelector<HTMLButtonElement>('[aria-label="Run research"]')!;
    const explanation=f.container.querySelector('#'+submit.getAttribute('aria-describedby'));
    assert.match(explanation?.textContent||'',/Source permissions could not be checked/,'the disabled send control points to a visible cause');
    assert.ok(f.container.textContent?.includes('The list of models could not be read'));
    assert.ok(!f.container.textContent?.includes('Connect an engine to begin'));
    await f.click('[aria-label="Model and reasoning picker"]');
    assert.ok(f.container.textContent?.includes('Fixture'), 'last-known real model stays visible');
    await f.click('[aria-label="Close picker"]');
    f.setSnapshot(snapshot);
    await f.click('.research-setup-hint');
    assert.deepEqual(f.discoveryRequests, [false, false]);
    assert.equal(f.container.querySelector<HTMLButtonElement>('[aria-label="Run research"]')?.disabled, false);
    assert.equal(f.container.querySelector<HTMLTextAreaElement>('textarea')?.value, 'Preserved pending question');
    await f.click('[aria-label="Research settings"]');
    await f.click('[aria-label="Refresh engine status"]');
    assert.deepEqual(f.discoveryRequests, [false, false, true]);
  } finally { await f.close(); }
});

test('thousands of fragments followed immediately by final preserve the exact complete answer', async () => {
  const f = await fixture();
  try {
    await f.start();
    const text = 'Exact 🌍 é '.repeat(3000) + 'END';
    await act(async () => {
      for (let i = 0; i < text.length; i++) f.emit({ type: 'delta', text: text[i] });
      f.emit({ type: 'completed', runId: 'fixture', state: 'completed', answer: text }); f.finish();
    });
    assert.equal(f.container.querySelector('.research-answer-markdown p')?.textContent, text);
    assert.ok(f.container.querySelector('.research-outcome-completed'));
    const before = f.commits(); await f.settle(65); assert.equal(f.commits(), before);
  } finally { await f.close(); }
});

test('buffering does not delay approval/question UI or reorder tool activity', async () => {
  const f = await fixture();
  try {
    await f.start();
    await act(async () => {
      f.emit({ type: 'delta', text: 'pending before tools' });
      for (const id of ['first', 'second']) f.emit({ type: 'trace', trace: { id, tool: id, state: 'running', summary: `${id} action` } });
      f.emit({ type: 'approval', approval: { id: 'approval', serverId: 'fixture', server: 'Synthetic server', tool: 'fixture action', arguments: { fixture: true } } });
      f.emit({ type: 'question', question: { id: 'question', questions: [{ id: 'scope', header: 'Scope', question: 'Choose scope immediately', options: [{ label: 'Brief', description: 'Synthetic choice' }] }] } });
    });
    assert.ok(f.container.querySelector('[aria-label="Review plugin action"]'));
    assert.ok(f.container.textContent?.includes('Choose scope immediately'));
    if(f.container.querySelector('[aria-label="Expand run details"]'))await f.click('[aria-label="Expand run details"]');
    await act(async()=>{const details=[...f.container.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent==='All steps and sources');assert.ok(details,'the run exposes its full trace log on request');details.click();});
    assert.deepEqual([...f.container.querySelectorAll('.research-traces li strong')].map(node => node.textContent), ['first', 'second']);
    await f.click('[aria-label="Stop run"]');
    assert.equal(f.container.querySelector('[aria-label="Pending agent requests"]'), null);
    assert.equal(f.container.querySelector('.research-partial-response .research-answer-markdown p')?.textContent, 'pending before tools');
  } finally { await f.close(); }
});

test('all optional drawers still open on intent without replacing the chat draft', async () => {
  const f = await fixture();
  try {
    await f.draft('Unsent draft survives every drawer');
    const question = f.container.querySelector('textarea[aria-label="Research question"]');
    await f.click('[aria-label="Saved chats and projects"]'); await f.waitFor('[aria-label="Saved chats"]');
    // The compact panel toggles its drawer from the launcher. The first header action creates a chat.
    await f.click('[aria-label="Saved chats and projects"][aria-expanded="true"]');
    assert.equal(f.container.querySelector('[aria-label="Saved chats"]'), null);
    assert.strictEqual(f.container.querySelector('textarea[aria-label="Research question"]'), question);
    assert.equal((question as HTMLTextAreaElement).value, 'Unsent draft survives every drawer');
    await f.draft('/plugins'); await f.click('[aria-label="Run research"]'); await f.waitFor('section[aria-label="Plugins"]'); await f.click('[aria-label="Close plugins"]');
    await f.draft('/instructions'); await f.click('[aria-label="Run research"]'); await f.waitFor('[aria-label="Close system prompt editor"]'); await f.click('[aria-label="Close system prompt editor"]');
    await f.draft('Unsent draft survives every drawer');
    await f.click('[aria-label="Saved chats and projects"][aria-expanded="false"]');
    await f.waitFor('[aria-label="Tasks and schedules"]');
    await f.click('[aria-label="Tasks and schedules"]'); await f.waitFor('[aria-label="Research automations"]');
    assert.equal(f.container.querySelector<HTMLInputElement>('.automation-consent input')?.checked, false, 'no automatic task consent');
    await f.click('[aria-label="Close automations"]');
    assert.strictEqual(f.container.querySelector('textarea[aria-label="Research question"]'), question);
    assert.equal((question as HTMLTextAreaElement).value, 'Unsent draft survives every drawer');
    await f.click('[aria-label="Tasks and schedules"]'); await f.waitFor('[aria-label="Research automations"]');
    await f.click('[aria-label="Close automations"]');
    await f.click('[aria-label="Saved chats and projects"][aria-expanded="true"]');
    assert.equal((question as HTMLTextAreaElement).value, 'Unsent draft survives every drawer');
  } finally { await f.close(); }
});

test('lazy feature loading/closing/retry keeps sibling state and errors local', async () => {
  const f = await fixture();
  const previousError = console.error;
  console.error = noop; // React reports the deliberately rejected chunk to stderr.
  try {
    const { deferredResearchFeature } = await import('../src/features/ask-ai/ui/research/DeferredResearchFeature');
    let attempts = 0;
    let resolve!: (module: { default: React.ComponentType<{ onClose(): void; active: boolean }> }) => void;
    let reject!: (error: Error) => void;
    const Feature = deferredResearchFeature<{ onClose(): void; active: boolean }>(() => { attempts++; return new Promise((yes, no) => { resolve = yes; reject = no; }); }, 'fixture drawer', props => props.active);
    const render = (open: boolean, active = true) => f.root.render(<><textarea aria-label="Preserved draft" defaultValue="keep me" />{open && <Feature onClose={noop} active={active} />}</>);
    await act(async () => render(false)); assert.equal(attempts, 0);
    const draft = f.container.querySelector('textarea')!;
    await act(async () => render(true)); assert.equal(attempts, 1); assert.ok(!f.container.textContent?.includes('Loading fixture drawer'), 'a quick load shows no notice');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 240)); }); assert.ok(f.container.textContent?.includes('Loading fixture drawer'));
    await act(async () => reject(new Error('Synthetic chunk failure')));
    assert.ok(f.container.querySelector('[role="alert"]'));
    assert.strictEqual(f.container.querySelector('textarea'), draft);
    await act(async () => (f.container.querySelector('[role="alert"] button') as HTMLElement).click());
    assert.equal(attempts, 2);
    await act(async () => render(true, false)); assert.equal(f.container.querySelector('[role="status"]'), null, 'closed surface hides pending fallback');
    await act(async () => resolve({ default: () => <div data-loaded="true">Loaded drawer</div> }));
    await act(async () => render(true)); assert.ok(f.container.querySelector('[data-loaded="true"]'));
    assert.strictEqual(f.container.querySelector('textarea'), draft); assert.equal(draft.value, 'keep me');
    // A separately requested owner closed before download completion must not mount later.
    let finishLoad!: (module: { default: React.ComponentType<object> }) => void;
    let mounts = 0;
    const Closing = deferredResearchFeature<object>(() => new Promise(yes => { finishLoad = yes; }), 'closing drawer');
    await act(async () => f.root.render(<Closing />)); await act(async () => f.root.render(null));
    await act(async () => finishLoad({ default: () => { mounts++; return <div />; } })); assert.equal(mounts, 0);
  } finally { console.error = previousError; await f.close(); }
});

test('pending text is exact on failure, missing terminal, empty final, server cancel, stop, and close/reopen', async () => {
  const f = await fixture();
  try {
    for (const reason of ['failure', 'eof', 'empty', 'server-cancel', 'stop', 'close']) {
      await f.click('[aria-label="New chat"]'); await f.start();
      const partial = 'pending 🌍 é '.repeat(2000) + reason;
      await act(async () => { for (let i = 0; i < partial.length; i++) f.emit({ type: 'delta', text: partial[i] }); });
      if (reason === 'failure') await act(async () => f.reject(new Error('Synthetic failure')));
      else if (reason === 'stop') await f.click('[aria-label="Stop run"]');
      else if (reason === 'close') { await f.draft('Preserved draft'); await f.render(false); await f.render(true); }
      else await act(async () => {
        if (reason !== 'eof') f.emit({ type: 'completed', runId: 'fixture', state: reason === 'server-cancel' ? 'cancelled' : 'completed', answer: '' });
        f.finish();
      });
      assert.equal(f.container.querySelector('.research-partial-response .research-answer-markdown p')?.textContent, partial, reason);
      assert.equal(f.container.querySelector('.research-outcome-completed'), null, reason);
      if (reason === 'close' || reason === 'stop') assert.equal(f.signal()?.aborted, true);
      if (reason === 'close') assert.equal(f.container.querySelector<HTMLTextAreaElement>('textarea')?.value, 'Preserved draft');
      await act(async () => { f.emit({ type: 'delta', text: 'LATE' }); f.finish(); });
      const after = f.commits(); await f.settle(65); assert.equal(f.commits(), after, `no residual timer after ${reason}`);
    }
  } finally { await f.close(); }
});

test('unmount aborts the run and late events or deferred flushes cannot remount output', async () => {
  const f = await fixture();
  try {
    await f.start(); await act(async () => f.emit({ type: 'delta', text: 'pending teardown' }));
    await act(async () => f.root.unmount());
    assert.equal(f.signal()?.aborted, true);
    await act(async () => { f.emit({ type: 'completed', runId: 'late', state: 'completed', answer: 'late' }); f.finish(); });
    const before = f.commits(); await f.settle(65);
    assert.equal(f.commits(), before); assert.equal(f.container.childElementCount, 0);
  } finally { await f.close(); }
});

test('long completed history memoizes unchanged turns without altering text, sources, or activity', async () => {
  const f = await fixture();
  try {
    let reads = 0;
    const completed = Array.from({ length: 100 }, (_, index) => new Proxy({ id: `${index}`, engine: 'codex' as const, question: `Question ${index}`, answer: `Answer ${index}`, streamedText: '', state: 'completed' as const, traces: [], citations: [] }, { get(target, key, receiver) { reads++; return Reflect.get(target, key, receiver); } }));
    const running = { id: 'running', engine: 'codex' as const, question: 'Current', answer: '', streamedText: '', state: 'running' as const, traces: [], citations: [] };
    const renderTurns = (streamedText: string) => f.root.render(<>{completed.map((turn, i) => <f.ResearchTurnView key={i} turn={turn} richMedia={false} onOpenCitation={noop} />)}<f.ResearchTurnView turn={{ ...running, streamedText }} richMedia={false} onOpenCitation={noop} /></>);
    await act(async () => renderTurns('first')); reads = 0;
    await act(async () => renderTurns('second'));
    assert.equal(reads, 0, 'unchanged history is not re-rendered or re-parsed');
    assert.equal(f.container.querySelectorAll('.research-outcome-completed').length, 100);
    assert.equal(f.container.querySelectorAll('.research-turn').length, 101);
    assert.ok(f.container.textContent?.includes('Answer 99'));
  } finally { await f.close(); }
});

test('in Intel Search, Plugins closes the Sources picker and the add menu leaves it to More', async () => {
  const f = await fixture();
  try {
    const { default: Panel } = await import('../src/features/ask-ai/ui/research/ResearchPanel');
    const client: ResearchClient = { peekEngines: () => snapshot, async getEngines() { return snapshot; }, async login() { return { status: 'unsupported' }; }, async cancelLogin() {}, run: () => Promise.resolve() };
    const feed = { surface: 'intel' as const, workspaceKey: 'intel-search', selectedIds: [], context: null, sources: <p>Source rows</p>, onClear() {} };
    const show = (command: { sequence: number; action: 'plugins' } | null) => act(async () => f.root.render(<Panel active client={client} feed={feed} workspaceLayout workspaceCommand={command} onClose={noop} onManageGrants={noop} onOpenCitation={noop} />));
    await show(null); await f.settle();
    await f.click('[aria-label="Add files and harness features"]');
    assert.doesNotMatch(f.container.querySelector('.research-add-menu')!.textContent!, /Plugins|System instructions/);
    await f.click('[aria-label="Sources picker"]');
    assert.equal(f.container.querySelector('[aria-label="Sources picker"]')!.getAttribute('aria-expanded'), 'true');
    await show({ sequence: 1, action: 'plugins' });
    await f.waitFor('section[aria-label="Plugins"]');
    assert.equal(f.container.querySelector('[aria-label="Sources picker"]')!.getAttribute('aria-expanded'), 'false');
  } finally { await f.close(); }
});
