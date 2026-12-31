import assert from 'node:assert/strict';

// A notification opens Alerts. While the Alerts page is on screen it must take the request itself: a window would move
// the page into a frame and leave an empty screen behind it (21 Dec 2026).
const kept = new Map<string, string>();
const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); }, removeItem: (key: string) => { kept.delete(key); }, clear: () => kept.clear(), key: () => null, length: 0 };
Object.assign(globalThis, { localStorage: storage, sessionStorage: storage });
const at = (pathname: string) => Object.defineProperty(globalThis, 'location', { value: { pathname }, configurable: true });
const { useAppStore } = await import('../src/store/useAppStore');
const { onAlertsRequest, openAlerts } = await import('../src/features/alerts/runtime/alertSignals');
// The store sizes a new window by the screen.
Object.assign(globalThis, { window: Object.assign(new EventTarget(), { innerWidth: 1440, innerHeight: 900 }) });
const windows = () => useAppStore.getState().windows.filter(window => window.type === 'alerts');
const taken: string[] = [], leave = onAlertsRequest(request => taken.push(request.alertId || ''));

at('/dashboard/alerts');
openAlerts({ alertId: 'one' });
assert.deepEqual(taken, ['one'], 'the page on screen takes the request');
assert.equal(windows().length, 0, 'and no window takes its place');

// A Global Feed window stands over the page: it goes to the dock, or the person would see nothing happen.
useAppStore.getState().openWindow('global-feed', 'Global Feed');
openAlerts({ alertId: 'from the feed' });
assert.equal(taken.pop(), 'from the feed');
assert.equal(useAppStore.getState().windows.find(window => window.type === 'global-feed')?.isMinimized, true);

at('/dashboard/lens');
openAlerts({ alertId: 'two' });
assert.deepEqual(taken, ['one'], 'a page kept out of sight does not take it');
assert.equal(windows()[0]?.data.alertsRequest.alertId, 'two', 'another feature opens Alerts beside itself');

at('/dashboard/alerts');
openAlerts({ alertId: 'three' });
assert.deepEqual(taken, ['one'], 'an open Alerts window keeps the requests');
assert.equal(windows()[0]?.data.alertsRequest.alertId, 'three');
useAppStore.getState().closeWindow(windows()[0].id);
leave();
openAlerts({ alertId: 'four' });
assert.equal(windows().length, 1, 'without a page the window opens');
console.log('Alerts open in place: the page on screen takes a request, other features open a window');
process.exit(0);
