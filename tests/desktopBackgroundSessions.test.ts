import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import test from 'node:test';

// Sessions that go on without their window (owner, 26 Dec 2026). No Electron here: windows are stand-ins with the calls the
// module makes. Expected behaviour is the owner's request: it goes on, it is listed, it can be opened and stopped.
const { createBackgroundSessions, readReport, MAX_BACKGROUND, CLOSE_AFTER_MS, CLOSE_NOW_MS } = createRequire(import.meta.url)('../desktop/backgroundSessions.cjs');
const SESSION = '6f2c8a10-1d3e-4b5f-8a9b-0c1d2e3f4a5b';
class Window extends EventEmitter {
  static next = 1; sent: unknown[][] = []; gone = false; seen = true; small = false; full = false; draft = false; bounds = { x: 0, y: 0, width: 1200, height: 800 };
  webContents = { id: Window.next++, send: (...value: unknown[]) => { this.sent.push(value); } };
  isDestroyed = () => this.gone; isMinimized = () => this.small; isFullScreen = () => this.full; getBounds = () => this.bounds; setBounds(value: any) { this.bounds = value; }
  setFullScreen(value: boolean) { this.full = value; setImmediate(() => this.emit('leave-full-screen')); }
  hide() { this.seen = false; } minimize() { this.small = true; } restore() { this.small = false; } focus() {} show() { this.seen = true; this.emit('show'); }
  close() { if (!this.draft) { this.gone = true; this.emit('closed'); } }
}
const work = (id: string) => ({ id, label: 'Intel Search answer', feature: 'intel-search', startedAt: 5, stoppable: true });
function setup(hideable?: (window: Window) => boolean) {
  const all: Window[] = [], timers: Array<{ run(): void; ms: number; off?: boolean }> = [], opened: string[] = []; let awake = 0;
  const live = () => all.filter(item => !item.gone);
  const add = () => { const item = new Window(); all.push(item); item.on('closed', () => sessions.closed(item)); return item; };
  const sessions = createBackgroundSessions({ windows: live, open: (address: string) => { opened.push(address); const item = add(); sessions.opened(); return item; }, keepAwake: () => { awake++; return () => { awake--; }; }, changed: () => undefined, ...(hideable ? { hideable } : {}),
    now: () => 100, later: (run: () => void, ms: number) => { const timer = { run, ms }; timers.push(timer); return timer; }, cancel: (timer: { off?: boolean }) => { timer.off = true; } });
  const pass = () => { for (const timer of timers.splice(0)) if (!timer.off) timer.run(); };
  return { add, live, opened, pass, sessions, timers, awake: () => awake };
}

test('a kept session is hidden, listed, and closes by itself when its work is done', () => {
  const { add, live, opened, pass, sessions, timers, awake } = setup(), first = add();
  sessions.report(first, { session: SESSION, name: 'Harbour', running: [work('a')] });
  assert.deepEqual(sessions.keep(first, '/launcher'), { kept: true }); assert.deepEqual(opened, ['/launcher']); assert.equal(first.seen, true, 'it stays until the new window stands');
  const other = live().find(item => item !== first)!; other.show();
  assert.equal(first.seen, false); assert.equal(awake(), 1, 'the system does not suspend it');
  const row = sessions.list(other).find((item: any) => item.session === SESSION); assert.deepEqual([row.name, row.background, row.here, row.running.length], ['Harbour', true, false, 1]);
  pass(); assert.equal(first.gone, false, 'it works');
  sessions.report(first, { session: SESSION, name: 'Harbour', running: [] }); assert.equal(awake(), 0); assert.equal(timers.at(-1)!.ms, CLOSE_AFTER_MS);
  sessions.report(first, { session: SESSION, name: 'Harbour', running: [work('b')] }); pass(); assert.equal(first.gone, false, 'new work holds it open');
  sessions.report(first, { session: SESSION, name: 'Harbour', running: [] }); pass(); assert.equal(first.gone, true, 'its memory comes back');
});

test('open, stop, a draft, the last window, and the most at once', () => {
  const { add, pass, sessions, timers, live } = setup(), first = add(), start = add(); start.bounds = { x: 40, y: 40, width: 900, height: 700 };
  sessions.report(first, { name: 'One', running: [work('a')] }); sessions.put(first);
  assert.equal(sessions.showById(first.webContents.id, start), true); assert.equal(first.seen, true); assert.equal(start.gone, true, 'the start screen makes room'); assert.deepEqual(first.bounds, start.bounds); assert.equal(sessions.has(first), false);
  const other = add(); sessions.put(first); sessions.stop(first.webContents.id, 'a'); assert.deepEqual(first.sent.at(-1), ['desktop-sessions:stop', 'a']);
  sessions.stop(first.webContents.id); assert.deepEqual(first.sent.at(-1), ['desktop-sessions:stop', null]);
  first.draft = true; sessions.report(first, { name: 'One', running: [] }); assert.equal(timers.at(-1)!.ms, CLOSE_NOW_MS); pass(); assert.equal(first.gone, false); assert.equal(sessions.list(other)[0].draft, true, 'unsaved words are never dropped');
  other.close(); first.draft = false; sessions.show(first); sessions.put(first); pass(); assert.equal(first.gone, false, 'the app keeps its last window');
  add(); sessions.opened(); pass(); assert.equal(first.gone, true);
  const many = Array.from({ length: MAX_BACKGROUND + 1 }, add); for (const item of many) { sessions.report(item, { name: 'x', running: [work('w')] }); }
  for (const item of many.slice(0, MAX_BACKGROUND)) sessions.put(item);
  const refused = sessions.keep(many.at(-1), '/'); assert.equal(refused.kept, false); assert.match(refused.reason, /At most 4 sessions/); assert.ok(live().includes(many.at(-1)!));
  assert.throws(() => sessions.keep(many.at(-1), 'https://example.test/'), /Invalid address/); assert.throws(() => sessions.keep(many.at(-1), '/api/x'), /Invalid address/);
});

test('quit after the work, coming back, full screen, and a system without a Dock', async () => {
  const { add, pass, sessions, live, timers } = setup(), busy = add(), idle = add();
  sessions.report(busy, { name: 'Busy', running: [work('a')] }); assert.equal(sessions.finish(), true); assert.equal(busy.seen, false); assert.equal(idle.seen, true); idle.close();
  assert.equal(sessions.stay(), true); assert.equal(busy.seen, true, 'a press on the Dock brings it back'); assert.equal(sessions.finishing, false); assert.equal(sessions.stay(), false);
  sessions.finish(); sessions.report(busy, { name: 'Busy', running: [] }); assert.equal(timers.at(-1)!.ms, CLOSE_NOW_MS); pass(); assert.equal(live().length, 0, 'now the app can end');
  const again = setup(), space = again.add(); again.add(); space.full = true; again.sessions.report(space, { running: [work('a')] }); again.sessions.put(space); assert.equal(space.seen, true); await new Promise(setImmediate); assert.equal(space.seen, false); assert.equal(space.full, false);
  const taskbar = setup(() => false), last = taskbar.add(); taskbar.sessions.report(last, { running: [work('a')] }); taskbar.sessions.put(last); assert.equal(last.seen, true); assert.equal(last.small, true, 'there is a way back');
});

test('a page tells names and times only', () => {
  const read = readReport({ session: 'x', name: ' a  b ', running: [{ id: 'a', label: 'L'.repeat(500), startedAt: 'x', secret: 1 }, { label: 'no id' }], more: 'x' });
  assert.deepEqual(read, { session: null, page: '', name: 'a b', running: [{ id: 'a', label: 'L'.repeat(160), feature: '', startedAt: 0, stoppable: false }] }); assert.deepEqual(readReport(null).running, []);
  // What it is about (the question) is kept in whole words up to 160 letters, spaces made single.
  assert.equal(readReport({ running: [{ id: 'b', label: 'Answer', about: ' Why  is ' + 'w'.repeat(300) }] }).running[0].about, 'Why is ' + 'w'.repeat(153));
});
