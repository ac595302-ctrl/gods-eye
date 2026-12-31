/** The pages' side of the hub: where a window opens, what an arriving message does, and the bell's list. */
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost:3000/', pretendToBeVisual: true });
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, HTMLElement: dom.window.HTMLElement, CustomEvent: dom.window.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
const asked: string[] = [], reads: any[] = [];
const owner = '00000000-0000-4000-8000-000000000006', mailboxKey = 'a'.repeat(64);
const mailSource = { mailboxKey, messageId: 'mail:42' };
const item = (id: string, kind = 'direct', extra: Record<string, unknown> = {}) => ({ id, owner, app: 'discord', kind, place: { id: 'place-1', name: 'Direct message' }, from: { id: 'discord:1', name: 'Sample Person' }, text: 'Is the time right?', at: '2026-12-20T10:00:00.000Z', links: [], read: false, canReply: true, ...extra });
const row = (id: string, extra: Record<string, unknown> = {}) => ({ ...item(id), count: 1, itemIds: [id], ...extra });
const counts = { total: 2, mail: 1, messages: 1, mentions: 0 };
Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: async (input: unknown, init?: RequestInit) => { const path = String(input); if (path.endsWith('/read')) reads.push(JSON.parse(String(init?.body))); asked.push(path); return Response.json(path.endsWith('/inbox') ? { rows: [row('discord:place-1:1'), row('gmail:inbox:9', { app: 'gmail', kind: 'mail', mailSource, title: 'Sample subject' }), row('discord:place-1:0', { read: true })], counts, states: [{ app: 'discord', owner, connected: true, status: 'on' }, { app: 'gmail', owner, connected: true, status: 'on' }], settings: {} } : { counts: { total: 0, mail: 0, messages: 0, mentions: 0 } }); } });

async function main() {
  const [{ externalAppsPlace, receiveHubEvent, openHubItem, readHub, useHubEpoch }, { useNotificationStore }, { useAppStore }, { act, createElement }, { createRoot }] = await Promise.all([import('../src/features/external-apps/runtime/hub'), import('../src/store/useNotificationStore'), import('../src/store/useAppStore'), import('react'), import('react-dom/client')]);

  // Every way into the window names one place; the older names still work.
  assert.equal(externalAppsPlace(undefined), undefined); assert.equal(externalAppsPlace({ agentDraft: { text: 'x' } }), undefined);
  assert.deepEqual(externalAppsPlace({ provider: 'youtube' }), { tab: 'youtube', connect: undefined, chat: undefined, mail: undefined, sequence: 0 });
  assert.deepEqual(externalAppsPlace({ provider: 'gmail', tab: 'connections' }), { tab: 'connections', connect: 'gmail', chat: undefined, mail: undefined, sequence: 0 }, '"Connect Gmail" in Command Center opens the steps of Gmail');
  assert.deepEqual(externalAppsPlace({ tab: 'discord', chat: 'c1', sequence: 5 }), { tab: 'discord', connect: undefined, chat: 'c1', mail: undefined, sequence: 5 });

  const opened: any[] = []; useAppStore.setState({ openWindow: ((...input: any[]) => { opened.push(input); }) as any });
  receiveHubEvent({ type: 'state', state: { app: 'discord', owner, connected: true, status: 'on' } }, false);
  openHubItem(item('gmail:inbox:42', 'mail', { app: 'gmail' }) as any); openHubItem(item('discord:place-1:1') as any);
  assert.deepEqual(opened.map(([type, title, data]) => [type, title, data.tab, data.mail || data.chat]), [['flash-wire', 'External Apps', 'gmail', undefined], ['flash-wire', 'External Apps', 'discord', 'place-1']]);

  const { keptAction } = await import('../src/platform/notifications/keptAction');
  const action = keptAction({ type: 'hub', app: 'gmail', item: 'gmail:inbox:42', mailSource });
  assert.deepEqual((action as any).mailSource, mailSource);
  openHubItem(item('gmail:inbox:42', 'mail', { app: 'gmail', mailSource }) as any);
  assert.equal(opened.at(-1)[2].mail, 'mail:42');
  assert.equal(opened.at(-1)[2].mailboxKey, mailboxKey);
  assert.equal(externalAppsPlace(opened.at(-1)[2])?.mailboxKey, mailboxKey);

  // Only a message the person chose to be interrupted for makes a notice; two in a row make one.
  receiveHubEvent({ type: 'item', counts, item: item('a') as any, interrupt: false }, false);
  receiveHubEvent({ type: 'item', counts, item: item('b') as any, interrupt: true }, false);
  receiveHubEvent({ type: 'item', counts, item: item('c', 'direct', { from: { id: 'discord:2', name: 'Second Person' } }) as any, interrupt: true }, false);
  await new Promise(resolve => setTimeout(resolve, 1700));
  const notices = useNotificationStore.getState().history.filter(entry => entry.featureId === 'messages');
  assert.equal(notices.length, 1); assert.match(notices[0].title, /^2 new messages, the latest from Second Person$/); assert.equal(notices[0].personal, true, 'a private message never joins Unified Memory as a notice');
  assert.equal(asked.some(path => /notification|memory/i.test(path)), false);

  // The bell: the unread rows with their real counts; a press marks that row read and opens its place.
  const { default: BellInbox } = await import('../src/features/external-apps/ui/hub/BellInbox');
  const host = dom.window.document.getElementById('root')!, root = createRoot(host); let closed = 0;
  await act(async () => { root.render(createElement(BellInbox, { onClose: () => { closed += 1; } })); await new Promise(resolve => setTimeout(resolve, 50)); });
  const rows = [...host.querySelectorAll('li button')]; assert.equal(rows.length, 2, 'a read message is not in the bell'); assert.match(host.textContent || '', /Sample subject/); assert.match(host.textContent || '', /Open all 2/);
  await act(async () => { (rows[0] as HTMLButtonElement).click(); await new Promise(resolve => setTimeout(resolve, 10)); });
  assert.equal(closed, 1); assert.ok(asked.includes('/api/hub/read')); assert.equal(opened.at(-1)[2].chat, 'place-1');
  assert.deepEqual(reads, [{ app: 'discord', ids: ['discord:place-1:1'], owners: { discord: owner } }]);
  // Late same-ID rows from a superseded inbox read cannot restore private text or counts.
  let release!: (response: Response) => void, refreshes = 0;
  const replacement = '00000000-0000-4000-8000-000000000007';
  const newState = { app: 'discord', connected: true, status: 'on', owner: replacement } as const;
  globalThis.fetch = async () => {
    refreshes += 1;
    if (refreshes === 1) return new Promise<Response>(done => { release = done; });
    return Response.json({ states: [newState], counts, settings: {}, rows: [row('discord:place-1:1', { owner: replacement, text: 'Current account' })] });
  };
  await act(async () => {
    const delayed = readHub();
    receiveHubEvent({ type: 'state', state: newState }, false);
    release(Response.json({ states: [], counts, settings: {}, rows: [row('discord:place-1:1', { text: 'Wrong account' })] }));
    await delayed;
  });
  openHubItem(item('discord:place-1:1') as any);
  assert.equal(opened.at(-1)[2].tab, 'inbox', 'a stale notice cannot redirect to another account with the same channel');
  assert.doesNotMatch(host.textContent || '', /Wrong account/);
  assert.match(host.textContent || '', /Sample subject/, 'another app stays until the replacement read');
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
  assert.equal(refreshes, 2);
  assert.match(host.textContent || '', /Current account/);
  // Global Feed's account witness must change even if the unread total has not changed.
  const Epoch = () => createElement('span', null, String(useHubEpoch()));
  await act(async () => { root.render(createElement(Epoch)); });
  const before = host.textContent;
  await act(async () => { receiveHubEvent({ type: 'ready', counts, states: [{ ...newState, owner }] }, false); });
  assert.notEqual(host.textContent, before);
  await act(async () => { root.unmount(); });
  receiveHubEvent({ type: 'state', state: { app: 'discord', connected: false, status: 'off' } }, false);
  await new Promise(resolve => setTimeout(resolve, 280));
  assert.equal(refreshes, 2, 'no unowned refresh');
  console.log('hub pages ok'); process.exit(0);
}
main().catch(error => { console.error(error); process.exit(1); });
