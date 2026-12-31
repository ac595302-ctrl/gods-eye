import assert from 'node:assert/strict';
import { useAppStore, type WindowState } from '../src/store/useAppStore';

const get = useAppStore.getState;
const tile: WindowState = {
  id: 'tile', type: 'neural-map', title: 'Neural Map', zIndex: 4,
  position: {x: 0, y: 0}, size: {width: 630, height: 810}, snapPosition: 'left',
  isMaximized: false, isMinimized: true,
  previousState: {position: {x: 130, y: 50}, size: {width: 560, height: 490}},
};
const front: WindowState = {...tile, id: 'front', type: 'analytics', zIndex: 6, isMinimized: false};
useAppStore.setState({ windows: [tile,front], activeWindowId: front.id, nextZIndex: 7 });
const current = () => get().windows.find(w => w.id === tile.id)!;
get().restoreWindow(tile.id);
assert.equal(get().activeWindowId, tile.id);
assert.ok(current().zIndex > front.zIndex, 'restore must raise the requested window above the previously active window');
assert.deepEqual(current(), {...tile, isMinimized: false, zIndex: 7}, 'return from the dock preserves a snapped tile');
const active = get();
get().focusWindow(tile.id);
get().focusWindow('closed-child');
assert.equal(get(), active, 'repeat focus and stale native focus messages leave the stack alone');

get().focusWindow(front.id);
get().maximizeWindow(tile.id);
const maximized = current();
assert.ok(maximized.zIndex > get().windows[1].zIndex);
get().minimizeWindow(tile.id);
assert.equal(get().activeWindowId, front.id);
get().focusWindow(tile.id);
assert.deepEqual(current(), {...maximized, zIndex: maximized.zIndex + 1}, 'focus brings back a maximized frame intact');
get().restoreWindow(tile.id);
assert.equal(current().isMaximized, true, 'a second navigation request does not change the frame');
get().restoreWindow(tile.id, 'previous-size');
assert.equal(current().isMaximized, false);
assert.deepEqual(current().size, tile.size);
assert.deepEqual(current().position, tile.position);
assert.equal(current().snapPosition, 'left', 'the green control restores the previous tile');
