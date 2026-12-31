import assert from 'node:assert/strict';
import { test } from 'node:test';

/** One owner tells what happened out of sight (22 Dec 2026): the list, the card and the system's message say the same and
 * open the same thing; the person's choices hold for all three; one event is told once. */
const kept = new Map<string, string>();
const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key), clear: () => kept.clear(), key: () => null, length: 0 };
const shown: Array<{ title: string; body: string; tag: string; silent?: boolean }> = [];
let clicked: ((tag: string) => void) | null = null, focused = true;
Object.assign(globalThis, {
  // Node keeps a program with an open channel alive; a window does not.
  BroadcastChannel: undefined, localStorage: storage,
  document: { hasFocus: () => focused, hidden: false, addEventListener() {}, removeEventListener() {} },
  window: Object.assign(new EventTarget(), { localStorage: storage, location: { pathname: '/dashboard' }, desktopNotifications: { show: async (note: typeof shown[number]) => { shown.push(note); }, onClick: (listener: (tag: string) => void) => { clicked = listener; return () => undefined; } } }),
});
const { useNotificationStore } = await import('../src/store/useNotificationStore');
const { notify } = await import('../src/platform/notifications/notify');
const { keptAction } = await import('../src/platform/notifications/keptAction');
const { tellWorkEnd, workInView } = await import('../src/platform/notifications/workEnds');
const { tellBackup, tellDue } = await import('../src/platform/notifications/returnChecks');
const store = useNotificationStore.getState;
const fresh = () => { useNotificationStore.setState({ notifications: [], history: [] }); store().updatePreferences({ enabled: true, soundEnabled: true }); kept.clear(); shown.length = 0; focused = true; };
const note = (more = {}) => ({ featureId: 'predictions' as const, level: 'info' as const, personal: true, title: 'Ready', message: 'The answer', action: { type: 'open-window' as const, app: 'predictions', title: 'Predictions', data: { predictionId: 'p1' } }, ...more });

test('one event is told once, on the card and in the list', () => {
  fresh();
  assert.ok(notify({ key: 'a', ...note() }));
  assert.equal(notify({ key: 'a', ...note() }), null, 'the second window that hears it stays quiet');
  assert.equal(store().history.length, 1); assert.equal(store().notifications.length, 1);
  assert.equal(shown.length, 0, 'no system message while the person looks at the app');
});

test('the system message comes only when the person is elsewhere, and its press opens the same item', async () => {
  fresh(); focused = false;
  const id = notify({ ...note(), systemMessage: 'Something is ready.' });
  assert.deepEqual(shown, [{ title: 'Ready', body: 'Something is ready.', tag: `note:${id}`, silent: false }]);
  assert.match(shown[0].tag, /^[a-z0-9:-]{1,80}$/i, 'the desktop app accepts the tag');
  assert.ok(clicked);
});

test('Do not disturb and a switched-off source hold for the card and the system; the list still fills', () => {
  fresh(); focused = false; store().updatePreferences({ enabled: false });
  notify(note());
  assert.equal(shown.length, 0); assert.equal(store().notifications.length, 0); assert.equal(store().history.length, 1);
  store().updatePreferences({ enabled: true }); store().setFeatureEnabled('predictions', false);
  notify(note({ title: 'Second' }));
  assert.equal(shown.length, 0); assert.equal(store().notifications.length, 0); assert.equal(store().history.length, 2);
  store().setFeatureEnabled('predictions', true);
});

test('what a kept entry opens stays exact and small', () => {
  assert.deepEqual(keptAction(note().action), note().action);
  assert.deepEqual(keptAction({ type: 'alerts', alertId: 'alert-1', extra: 'x' }), { type: 'alerts', alertId: 'alert-1' });
  const large = keptAction({ type: 'open-window', app: 'world-map', title: 'World Map', data: { memoryLayer: { placements: Array(900).fill('x') }, focus: { lat: 1, lng: 2 } } });
  assert.deepEqual(large, { type: 'open-window', app: 'world-map', title: 'World Map', data: { focus: { lat: 1, lng: 2 } } });
  assert.equal(keptAction({ type: 'market' }), undefined); assert.equal(keptAction('x'), undefined);
});

test('work that ends on the screen in front says nothing; after the person left it names its result', () => {
  fresh();
  Object.assign(globalThis, { location: { pathname: '/dashboard/predictions' } });
  const work = { feature: 'predictions', host: { kind: 'route' as const, feature: 'predictions' }, startedAt: Date.now() - 9_000 };
  assert.equal(workInView(work.host, 'predictions'), true);
  assert.equal(tellWorkEnd(work, { title: 'Your prediction is ready' }), null);
  Object.assign(globalThis, { location: { pathname: '/dashboard/notepad' } });
  assert.ok(tellWorkEnd(work, { title: 'Your prediction is ready', data: { predictionId: 'p1' } }));
  assert.deepEqual(store().history[0].action, { type: 'screen', feature: 'predictions', title: 'Predictions', data: { predictionId: 'p1' } });
  assert.equal(store().history[0].level, 'success');
  tellWorkEnd(work, { title: 'A prediction did not finish', failed: true });
  assert.equal(store().history[0].level, 'warning');
});

test('a passed date is told once for each prediction; a failed backup once a day, and only while backups run by themselves', () => {
  fresh();
  const rows = [{ predictionId: 'p1', question: 'Will it rain?', attention: ['due'] }, { predictionId: 'p2', question: 'Will it snow?', attention: ['new_evidence'] }];
  assert.ok(tellDue(rows)); assert.equal(tellDue(rows), null);
  assert.ok(tellDue([...rows, { predictionId: 'p3', question: 'Will it hail?', attention: ['due'] }]));
  assert.equal(store().history[0].message, 'Will it hail? Record what happened.', 'only what is new');
  const failed = { at: Date.now(), trigger: 'automatic', outcome: 'failed', message: 'Google Drive did not answer.' };
  assert.equal(tellBackup({ settings: { autoSync: false }, attempts: [failed] }), null);
  assert.equal(tellBackup({ settings: { autoSync: true }, attempts: [{ ...failed, trigger: 'manual' }] }), null, 'the person sees that one on its page');
  assert.ok(tellBackup({ settings: { autoSync: true }, attempts: [failed] }));
  assert.equal(tellBackup({ settings: { autoSync: true }, attempts: [{ ...failed, at: failed.at - 1 }] }), null);
  assert.deepEqual(store().history[0].action, { type: 'open-window', app: 'flash-wire', title: 'External Apps', data: { tab: 'drive' } });
});

test('a finished screen turns the desk to its section: one that is open now, and one that opens next', async () => {
  const session = new Map<string, string>();
  Object.assign(globalThis, { sessionStorage: { getItem: (key: string) => session.get(key) ?? null, setItem: (key: string, value: string) => void session.set(key, value) } });
  const { DESK_SECTION_EVENT, askDeskSection, readDeskPlace } = await import('../src/features/stock-desk/ui/lib/deskPlace');
  const turned: unknown[] = [];
  window.addEventListener(DESK_SECTION_EVENT, event => turned.push((event as CustomEvent).detail));
  askDeskSection('screener'); askDeskSection('nowhere');
  assert.deepEqual(turned, ['screener']); assert.equal(readDeskPlace()?.view, 'screener');
});

test('an open window is given the item that its notification names', async () => {
  fresh();
  const { executeNotificationAction } = await import('../src/platform/notifications/notificationActions');
  const { useAppStore } = await import('../src/store/useAppStore');
  useAppStore.setState({ windows: [{ id: 'w1', type: 'predictions', title: 'Predictions', data: { predictionId: 'old' }, isMinimized: true, isMaximized: false, zIndex: 1, position: { x: 0, y: 0 }, size: { width: 800, height: 600 } }] as never });
  assert.equal(executeNotificationAction({ id: 'n', createdAt: 1, featureId: 'predictions', level: 'success', title: 'Ready', action: { type: 'screen', feature: 'predictions', title: 'Predictions', windowId: 'w1', data: { predictionId: 'new' } } } as never), true);
  const open = useAppStore.getState().windows;
  assert.equal(open.length, 1); assert.equal(open[0].data?.predictionId, 'new'); assert.equal(open[0].isMinimized, false);
});

/** The hub loads what tells the person with its first message. */
const told = async () => { for (let turn = 0; turn < 20; turn += 1) await new Promise(resolve => setImmediate(resolve)); };
test('a refused key is told once and opens its steps; a service that does not answer now is not told', async context => {
  fresh();
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { receiveHubEvent } = await import('../src/features/external-apps/runtime/hub');
  const state = (status: string, more = {}) => receiveHubEvent({ type: 'state', state: { app: 'slack', connected: true, status, ...more } } as never, true);
  state('on'); state('problem', { trying: true, problem: 'Slack does not answer. New messages appear when it does.' }); context.mock.timers.tick(60_000);
  assert.equal(store().history.length, 0, 'with no internet every app would tell it at once');
  state('problem', { problem: 'Slack does not accept the keys any more. Connect Slack again.' }); context.mock.timers.tick(19_000);
  assert.equal(store().history.length, 0); context.mock.timers.tick(2_000);
  await told(); assert.equal(store().history.length, 1); assert.equal(store().history[0].level, 'warning');
  assert.deepEqual(store().history[0].action, { type: 'open-window', app: 'flash-wire', title: 'External Apps', data: { tab: 'connections', connect: 'slack' } });
  state('connecting'); state('problem', { problem: 'x' }); state('on'); context.mock.timers.tick(60_000); await told();
  assert.equal(store().history.length, 1, 'one that is repaired in time, or told today, is not told again');
});

test('a connection that was lost while the app was closed is told after the start, also when nobody opened the inbox', async context => {
  fresh();
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { receiveHubEvent } = await import('../src/features/external-apps/runtime/hub');
  receiveHubEvent({ type: 'ready', counts: { total: 0, mail: 0, messages: 0, mentions: 0 }, states: [{ app: 'telegram', connected: true, status: 'problem', problem: 'Telegram does not accept the key any more.' }] } as never, true);
  context.mock.timers.tick(21_000); await told();
  assert.deepEqual(store().history.map(entry => [entry.title, entry.message]), [['Telegram is not connected any more', 'Telegram does not accept the key any more.']]);
});

test('the word of one connection does not stand for the whole list: the other apps stay as they were', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { receiveHubEvent, readHub, useHub } = await import('../src/features/external-apps/runtime/hub');
  const { createElement } = await import('react'), { renderToString } = await import('react-dom/server');
  const states = () => { let seen: unknown; const Look = () => { seen = useHub(false).states?.map(state => `${state.app} ${state.status}`) ?? null; return null; }; renderToString(createElement(Look)); return seen; };
  assert.equal(states(), null, 'not known before the inbox was read, also after the events above');
  Object.assign(globalThis, { fetch: async () => new Response(JSON.stringify({ rows: [], counts: null, settings: {}, states: [{ app: 'telegram', connected: true, status: 'on' }, { app: 'slack', connected: true, status: 'on' }] })) });
  await readHub();
  receiveHubEvent({ type: 'ready', counts: { total: 0, mail: 0, messages: 0, mentions: 0 }, states: [{ app: 'slack', connected: true, status: 'problem', problem: 'x' }] } as never, false);
  assert.deepEqual(states(), ['telegram on', 'slack problem']);
});
