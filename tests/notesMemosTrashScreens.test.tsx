// The Notepad, Echo Memos and Recycle Bin screens, operated as a person does (release check, 21 Dec 2026).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';
registerHooks({load(url,context,next){return url.endsWith('.css')?{format:'module',source:'',shortCircuit:true}:next(url,context);}});

const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost:3000/', pretendToBeVisual: true });
for (const key of ['window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'Node', 'Event', 'CustomEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame'] as const)
  Object.defineProperty(globalThis, key, { value: (dom.window as any)[key]?.bind && /^(get|request|cancel)/.test(key) ? (dom.window as any)[key].bind(dom.window) : key === 'window' ? dom.window : (dom.window as any)[key], configurable: true, writable: true });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, fetch: async () => new Response('{}', { status: 503 }) });
dom.window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as any;

const React = (await import('react')).default;
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { MemoryRouter } = await import('react-router-dom');
const { useNotepadStore } = await import('../src/store/useNotepadStore');
const { useAppStore } = await import('../src/store/useAppStore');
const Notepad = (await import('../src/features/notepad/ui/index')).default;
const Echo = (await import('../src/features/echo-memos/ui/index')).default;
const RecycleBin = (await import('../src/features/recycle-bin/ui/index')).default;

async function mount(view: React.ReactElement) {
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  await act(async () => { root.render(<MemoryRouter>{view}</MemoryRouter>); });
  return { host, close: async () => { await act(async () => root.unmount()); host.remove(); } };
}
const byText = (host: Element, text: string, selector = 'button') => [...host.querySelectorAll<HTMLElement>(selector)].find(node => node.textContent!.trim() === text)!;
const click = async (node: HTMLElement) => { assert.ok(node, 'the control is on screen'); await act(async () => node.click()); };
const enter = async (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!;
  await act(async () => { set.call(field, value); field.dispatchEvent(new window.Event('input', { bubbles: true })); });
};
const active = () => { const state = useNotepadStore.getState(); return state.notes.find(note => note.id === state.activeNoteId)!; };

// Notepad
{
  const { host, close } = await mount(<Notepad />);
  const tags = host.querySelector<HTMLInputElement>('input[placeholder="Tags, comma separated"]')!;
  await enter(tags, '');
  for (const letter of 'alpha, beta gamma,delta') await enter(tags, tags.value + letter);
  assert.equal(tags.value, 'alpha, beta gamma,delta', 'commas and spaces stay as typed');
  assert.deepEqual(active().tags, ['alpha', 'beta gamma', 'delta']);

  await click(byText(host, 'Pinned1') ?? [...host.querySelectorAll<HTMLElement>('.notepad-filter')].at(-1)!);
  await enter(host.querySelector<HTMLInputElement>('.notepad-search input')!, 'zzz');
  await click(byText(host, 'Goal', '.notepad-new button'));
  assert.ok([...host.querySelectorAll('.notepad-note strong')].some(node => node.textContent === 'Untitled Goal'), 'the new goal is in the list');
  await click(host.querySelector<HTMLElement>('[aria-label="Complete goal"]')!);
  assert.ok([...host.querySelectorAll('.notepad-filter')].some(node => node.textContent === 'Goals1'), 'the Goals count matches its list');

  await click(byText(host, 'Duplicate'));
  assert.deepEqual([active().kind, active().title, active().body, active().tags], ['goal', 'Untitled Goal', '', []]);
  await enter(host.querySelector<HTMLTextAreaElement>('.notepad-title')!, 'Watch the port');
  await click(byText(host, 'Duplicate'));
  assert.equal(active().title, 'Watch the port (copy)');

  await click(host.querySelector<HTMLElement>('[aria-label="Move goal to Trash"]')!);
  assert.match(host.querySelector('[role="status"]')?.textContent ?? '', /^Moved to Trash\. Restore it from the Recycle Bin\./);

  // A text that does not fit is refused with the reason; the note is never cut in silence.
  const body = host.querySelector<HTMLTextAreaElement>('.notepad-body')!, words = active().body;
  await enter(body, 'x'.repeat(80_001));
  assert.equal(active().body, words);
  assert.match(host.querySelector('[role="status"]')?.textContent ?? '', /does not fit\. A note holds 80,000 characters/);
  // A removed image comes back with Undo.
  await act(async () => { useNotepadStore.getState().addAttachment(active().id, { name: 'harbor.png', mimeType: 'image/png', size: 9, dataUrl: 'data:image/png;base64,AAAA' }); });
  await click(host.querySelector<HTMLElement>('[aria-label="Remove harbor.png"]')!);
  assert.equal(active().attachments.length, 0);
  await click(byText(host, 'Undo'));
  assert.deepEqual(active().attachments.map(item => item.name), ['harbor.png']);
  await close();
}

// Echo Memos
{
  useAppStore.setState({ storage: { echo: [], files: [] } });
  let view = await mount(<Echo />);
  const q = <T extends Element>(selector: string) => view.host.querySelector<T>(selector)!;
  const save = () => byText(view.host, 'Save memo'), saved = () => useAppStore.getState().storage.files ?? [];
  await click(byText(view.host, 'Add transcript passage'));
  assert.equal((save() as HTMLButtonElement).disabled, true, 'an empty passage is nothing to save');
  assert.match(view.host.textContent!, /Typed passage 1/);
  assert.doesNotMatch(view.host.textContent!, /0:00/);
  await enter(q('textarea[aria-label="Transcript typed passage 1"]'), 'important typed words');

  await click(byText(view.host, 'New memo'));
  assert.equal(view.host.querySelector('textarea'), null);
  await click(byText(view.host, 'Undo'));
  assert.equal(q<HTMLTextAreaElement>('textarea').value, 'important typed words', 'Undo brings the unsaved memo back');

  await view.close(); view = await mount(<Echo />);
  assert.equal(q<HTMLInputElement>('input[aria-label="Select typed passage 1"]').checked, true, 'the check is kept with the memo');

  await click(save());
  assert.match(q('.echo-notice').textContent||'', /^Saved on this device in Unified Files\. (Confirming Unified Memory…|Unified Memory has not confirmed this edition\.|Saving to Unified Memory is off\.)$/);
  await enter(q('textarea'), 'important typed words, corrected');
  assert.equal(view.host.querySelector('.echo-notice'), null, 'an edit retires the saved message');
  await click(save()); await click(save());
  assert.equal(saved().length, 1, 'saving again revises the one memo');
  await click(byText(view.host, 'New memo'));
  assert.equal(byText(view.host, 'Undo'), undefined, 'a saved memo needs no Undo');
  // Opened again and saved, it is still the same file.
  await click(byText(view.host, 'Saved'));
  await click(byText(view.host, 'Open memo'));
  await click(save());
  assert.equal(saved().length, 1);
  await view.close();
}

// Echo Memos: a new recording keeps an unsaved transcript one Undo away, and only a real interval can be played.
{
  const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
  globalThis.fetch = (async (input: RequestInfo | URL) => String(input).includes('/originals')
    ? json({ original: { id: 'a'.repeat(64), name: 'harbor.wav', mimeType: 'audio/wav', bytes: 7, sha256: 'a'.repeat(64), createdAt: new Date(0).toISOString() } })
    : new Response('{}', { status: 503 })) as typeof fetch;
  const typed = { id: 'typed', start: 0, end: 0, text: 'unsaved typed words' }, timed = { id: 'timed', start: 0, end: 60, text: 'recorded words' };
  const finding = (passageId: string) => ({ text: 'Finding ' + passageId, quote: 'words', passageId });
  useAppStore.setState({ storage: { files: [], echo: [{ id: 'echo-session', type: 'session', timestamp: 1, content: { analysis: null, audioSrc: 'data:audio/wav;base64,AAAA', mimeType: 'audio/wav', fileName: 'memo.wav', passages: [typed, timed], reviewedPassages: [typed, timed], review: { summary: 'Summary', findings: [finding('typed'), finding('timed')], questions: [] } } }] } });
  const view = await mount(<Echo />);
  const played = [...view.host.querySelectorAll('.echo-review article')].map(article => Boolean(article.querySelector('button')));
  assert.deepEqual(played, [false, true], 'a typed passage has no interval to play');
  const input = view.host.querySelector<HTMLInputElement>('input[type=file]')!;
  Object.defineProperty(input, 'files', { value: [new File(['fixture'], 'harbor.wav', { type: 'audio/wav' })], configurable: true });
  await act(async () => { input.dispatchEvent(new window.Event('change', { bubbles: true })); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
  assert.match(view.host.querySelector('.echo-notice')!.textContent!, /^Original recording retained locally\..*The previous one was not saved\./);
  await click(byText(view.host, 'Undo'));
  assert.ok([...view.host.querySelectorAll('textarea')].some(field => field.value === 'unsaved typed words'));
  await view.close();
}

// Recycle Bin
{
  globalThis.fetch = (async () => new Response(JSON.stringify({ chats: [], originals: [], records: [], next: null }), { headers: { 'Content-Type': 'application/json' } })) as typeof fetch;
  useAppStore.setState({ storage: { trash: [{ id: 'memo-file', type: 'file', timestamp: 1, content: { name: 'EchoMemo_Harbor.json', type: 'application/json', kind: 'application/json', sourceApp: 'ECHO MEMOS', data: {} } }] } });
  const view = await mount(<RecycleBin />);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  const metas = [...view.host.querySelectorAll('.recycle-bin-name small')].map(node => node.textContent);
  assert.ok(metas.includes('Saved file · Echo Memos'), metas.join(' | '));
  assert.doesNotMatch(view.host.textContent!, /application\/json/);
  await view.close();
}
// Chat actions bind the preview and both kinds of selection to the move the operator saw.
{
  const id = crypto.randomUUID(), old = crypto.randomUUID(), fresh = crypto.randomUUID();
  const date = '2026-12-20T10:00:00Z', base = '/api/connectors/research/storage/trash';
  const row = { id, title: 'Port status', updatedAt: date, trashedAt: date, engines: [], messageCount: 1, recordBytes: 32, folderBytes: 0 };
  const peer = { id: crypto.randomUUID(), trashVersion: crypto.randomUUID() };
  const posts: unknown[] = [], previews: (string | null)[] = [];
  let trashVersion = old;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    if (url.pathname === base) return Response.json({ chats: [{ ...row, trashVersion }, { ...row, ...peer, title: 'Tides' }] });
    if (url.pathname === base + '/' + id) {
      const version = url.searchParams.get('trashVersion');
      previews.push(version);
      return Response.json({ show: 'chat', turns: [{ question: version === old ? 'Closed?' : 'Reopened?' }] });
    }
    if (url.pathname.startsWith(base + '/')) {
      posts.push([url.pathname, JSON.parse(String(init?.body))]);
      return Response.json({ error: 'Chats in Trash changed. Refresh Trash and review them again.' }, { status: 409 });
    }
    return Response.json({ originals: [], records: [], next: null });
  }) as typeof fetch;
  useAppStore.setState({ storage: { trash: [] } });
  const { host, close } = await mount(<RecycleBin />);
  await click(byText(host, 'Port status', '.recycle-bin-open strong'));
  assert.match(host.textContent!, /Closed\?/);
  await click(byText(host, 'Delete forever'));
  trashVersion = fresh;
  await click(byText(host, 'Delete'));
  assert.deepEqual(posts.shift(), [base + '/delete', { confirm: true, chats: [{ id, trashVersion: old }] }]);
  assert.match(host.querySelector('[role=alert]')!.textContent!, /Refresh Trash/);
  assert.ok(previews.includes(old) && previews.at(-1) === fresh);
  assert.match(host.textContent!, /Reopened\?/);
  assert.equal(byText(host, 'Delete'), undefined, 'the refreshed preview needs its own confirmation');
  await click(byText(host, 'Chats2'));
  const chats = [{ id, trashVersion: fresh }, peer];
  await click(byText(host, 'Restore all'));
  assert.deepEqual(posts.shift(), [base + '/restore', { chats }]);
  await click(byText(host, 'Delete all forever…'));
  await enter(host.querySelector<HTMLInputElement>('.recycle-bin-confirm input')!, 'DELETE');
  await click(byText(host, 'Delete forever'));
  assert.deepEqual(posts, [[base + '/delete', { confirm: true, chats }]]);
  await close();
}
// Intel Search Undo uses the receipt returned by the move and keeps a stale refusal visible after its list refresh.
{
  const IntelChats = (await import('../src/features/intel-search/ui/IntelWorkspaceMenu')).default;
  const id = crypto.randomUUID(), trashVersion = crypto.randomUUID(), base = '/api/connectors/research/conversations';
  let moved = false, undo: unknown;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === base) return Response.json({ projects: [], conversations: moved ? [] : [{ id, title: 'Harbor', updatedAt: new Date().toISOString() }] });
    if (String(input) === base + '/' + id + '/delete') { moved = true; return Response.json({ status: 'trashed', trashVersion }); }
    if (String(input).endsWith('/storage/trash/restore')) {
      undo = JSON.parse(String(init?.body));
      return Response.json({ error: 'Chats in Trash changed. Refresh Trash and review them again.' }, { status: 409 });
    }
    return Response.json({}, { status: 404 });
  }) as typeof fetch;
  const noop = () => {};
  const { host, close } = await mount(<IntelChats current={null} changed="" busy={false} beside begun={0}
    onOpen={noop} onDetails={noop} onGone={noop} onClose={noop} />);
  // The menu installs outside-click handlers on the JSDOM document, which requires its own signal.
  const nativeController = globalThis.AbortController;
  globalThis.AbortController = dom.window.AbortController;
  try { await click(host.querySelector<HTMLElement>('[aria-label="Actions for Harbor"]')!); }
  finally { globalThis.AbortController = nativeController; }
  await click(byText(host, 'Move to Recycle Bin'));
  await click(byText(host, 'Undo'));
  assert.deepEqual(undo, { chats: [{ id, trashVersion }] });
  assert.match(host.querySelector('[role=alert]')!.textContent!, /Refresh Trash/);
  await close();
}
// The next app's records never stand under the last one's rows, a page that fails says so, and a search names what it covered.
{
  const record = (id: string, title: string, sourceApp: string) => ({ sourceId: id, title, sourceApp, version: 'a'.repeat(64), deletedAt: '2026-12-20T10:00:00Z' });
  const answer = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  let release = () => {}, failNext = false;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost'), app = url.searchParams.get('app');
    if (!url.pathname.endsWith('/restorable-records')) return answer({ chats: [], originals: [] });
    if (url.searchParams.get('cursor')) return failNext ? answer({ error: 'No.' }, 500) : answer({ records: [record('n2', 'Older harbor note', 'notepad')], next: null });
    if (app === 'global-feed') { await new Promise<void>(resolve => { release = resolve; }); return answer({ records: [record('g1', 'Feed story', 'global-feed')], next: null, counts: { apps: [{ sourceApp: 'notepad', count: 2 }, { sourceApp: 'global-feed', count: 1 }], total: 3, capped: false } }); }
    return answer({ records: [record('n1', 'New note', 'notepad')], next: 'more', counts: { apps: [{ sourceApp: 'notepad', count: 2 }, { sourceApp: 'global-feed', count: 1 }], total: 3, capped: false } });
  }) as typeof fetch;
  useAppStore.setState({ storage: { trash: [] } });
  const view = await mount(<RecycleBin />), settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
  const press = async (name: string) => { const button = [...view.host.querySelectorAll('button')].find(item => item.textContent!.startsWith(name)); assert.ok(button, `${name} in ${view.host.textContent}`); await act(async () => { button!.click(); }); await settle(); };
  await settle(); await press('Memory records');
  failNext = true; await press('Show more');
  assert.match(view.host.querySelector('[role=alert]')!.textContent!, /More Memory records could not be read/);
  const search = view.host.querySelector<HTMLInputElement>('[aria-label="Search Trash"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'older'); search.dispatchEvent(new Event('input', { bubbles: true })); });
  assert.match(view.host.textContent!, /Only the newest 1 Memory record was searched/);
  failNext = false; await press('Search older records');
  assert.match(view.host.textContent!, /Older harbor note/);
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, ''); search.dispatchEvent(new Event('input', { bubbles: true })); });
  const feed = [...view.host.querySelectorAll<HTMLButtonElement>('.recycle-bin-apps button')].at(-1)!;
  await act(async () => { feed.click(); });
  assert.doesNotMatch(view.host.textContent!, /New note/, 'rows of the last app are gone at once');
  release(); await settle();
  assert.match(view.host.textContent!, /Feed story/);
  await view.close();
}
console.log('Notepad, Echo Memos and Recycle Bin screen checks passed.');
process.exit(0);
