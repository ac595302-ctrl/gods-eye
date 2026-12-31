import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

// Two app windows (owner, 6 Dec 2026: two sessions at once): each page reads its own window's state, and a closed
// session window stops being told anything.
const { createDesktopVisibility } = createRequire(import.meta.url)('../desktop/visibility.cjs');
function fakeWindow() {
  const state = { visible: true, minimized: false, destroyed: false, sent: [] as boolean[] };
  const window = new EventEmitter() as any, contents = new EventEmitter() as any;
  Object.assign(contents, { isDestroyed: () => state.destroyed, send: (_channel: string, value: boolean) => state.sent.push(value) });
  Object.assign(window, { webContents: contents, isDestroyed: () => state.destroyed, isVisible: () => state.visible, isMinimized: () => state.minimized });
  return { window, contents, state };
}
const handlers = new Map<string, (event: unknown) => boolean>();
const ipc = { handle: (name: string, handler: (event: unknown) => boolean) => handlers.set(name, handler), removeHandler: (name: string) => handlers.delete(name) };
const main = fakeWindow(), second = fakeWindow();
const owner = createDesktopVisibility(main.window, ipc, () => true);
const stopSecond = owner.add(second.window);
const read = (contents: unknown) => handlers.get('desktop-visibility:read')!({ sender: contents });

second.state.minimized = true; second.window.emit('minimize');
assert.equal(second.state.sent.at(-1), false, 'the minimized window is told it cannot be seen');
assert.equal(main.state.sent.length, 0, 'the other window is not told about it');
assert.equal(read(second.contents), false);
assert.equal(read(main.contents), true, 'each page reads its own window');

stopSecond();
const count = second.state.sent.length;
second.window.emit('restore');
assert.equal(second.state.sent.length, count, 'a closed session window is told nothing more');
assert.equal(read(second.contents), true, 'an unknown sender reads the main window');

// A pop-out (a feature this page draws into its own OS window) keeps its owner's page told it can be seen.
const popOut = fakeWindow();
main.state.minimized = true; main.window.emit('minimize');
assert.equal(main.state.sent.at(-1), false, 'the minimized main window alone cannot be seen');
const detach = owner.attach(popOut.window, main.window);
assert.equal(main.state.sent.at(-1), true, 'its visible pop-out: the main page still draws for it');
assert.equal(read(main.contents), true);
popOut.state.minimized = true; popOut.window.emit('minimize');
assert.equal(main.state.sent.at(-1), false, 'pop-out minimized too: nothing of the main page can be seen');
assert.equal(owner.visible(main.window), false);
popOut.state.minimized = false; popOut.window.emit('restore');
assert.equal(main.state.sent.at(-1), true);
detach();
assert.equal(main.state.sent.at(-1), false, 'the pop-out closed: the minimized main page is told again');
const sentAfterClose = main.state.sent.length;
popOut.window.emit('restore');
assert.equal(main.state.sent.length, sentAfterClose, 'a closed pop-out tells nothing more');
owner.dispose();
assert.equal(handlers.size, 0);
console.log('desktopVisibilityWindows: ok');
