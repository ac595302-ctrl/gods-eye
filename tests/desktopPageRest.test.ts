import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const { pageIsShown, createPageRest, restWindow, OTHER_APP_MS, HIDDEN_MS, SECOND_MS, AGAIN_MS } = createRequire(import.meta.url)('../desktop/pageRest.cjs');

/** A window that nobody uses gives its memory back; one that is in use is left alone. */
function windowOf(attached = false) {
  const calls: string[] = [];
  const page = { isDestroyed: () => false, send: (name: string) => calls.push(name), debugger: { isAttached: () => attached, attach: () => calls.push('attach'), detach: () => calls.push('detach'), sendCommand: async (name: string) => { calls.push(name); } } };
  return { calls, webContents: page };
}
function setting(windows: ReturnType<typeof windowOf>[]) {
  const state = { now: 0, idle: 0, focused: true, seen: true };
  const rest = createPageRest({ now: () => state.now, idleSeconds: () => state.idle, focused: () => state.focused, windows: () => windows, visible: () => state.seen });
  const after = (ms: number) => { let told = 0; for (const end = state.now + ms; state.now < end;) { state.now += 30_000; told += rest.check().length; } return told; };
  return { state, after };
}

test('in use: no rest, however long', () => { const { after } = setting([windowOf()]); assert.equal(after(3 * 3_600_000), 0); });
test('nobody at the computer: at once, after eight minutes, then each half hour, and again after the next absence', () => {
  const { state, after } = setting([windowOf()]); after(60_000);
  state.idle = 300; assert.equal(after(30_000), 1); assert.equal(after(SECOND_MS - 30_000), 0); assert.equal(after(30_000), 1); assert.equal(after(AGAIN_MS - 30_000), 0); assert.equal(after(30_000), 1);
  state.idle = 0; assert.equal(after(60_000), 0); state.idle = 400; assert.equal(after(30_000), 1);
});
test('the person works in another app: after five minutes, not before', () => {
  const { state, after } = setting([windowOf()]); after(60_000); state.focused = false;
  assert.equal(after(OTHER_APP_MS - 30_000), 0); assert.equal(after(30_000), 1); state.focused = true; assert.equal(after(30_000), 0);
});
test('a window that cannot be seen: after two minutes, though another one is in use', () => {
  const { state, after } = setting([windowOf()]); after(60_000); state.seen = false;
  assert.equal(after(HIDDEN_MS - 30_000), 0); assert.equal(after(30_000), 1);
});
test('a rest collects first and then empties the caches; with the inspector open only the caches go', async () => {
  const plain = windowOf(), inspected = windowOf(true);
  await restWindow(plain); await restWindow(inspected);
  assert.deepEqual(plain.calls, ['attach', 'HeapProfiler.collectGarbage', 'detach', 'desktop-rest']); assert.deepEqual(inspected.calls, ['desktop-rest']);
});

test('a visible pop-out only keeps its own page awake', () => {
  const view = (shown: boolean) => ({ shown, isDestroyed: () => false, isVisible() { return this.shown; }, isMinimized: () => false });
  const first = view(false), second = view(false), child = view(true);
  const owners = new Map([[child, first]]);
  assert.equal(pageIsShown(first, owners), true);
  assert.equal(pageIsShown(second, owners), false);
  child.shown = false;
  assert.equal(pageIsShown(first, owners), false);
  second.shown = true;
  assert.equal(pageIsShown(second, owners), true);
});
