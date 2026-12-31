import assert from 'node:assert/strict';
import { OVERVIEW, overviewSlots, closeEveryWindow, reopenWindows } from '../src/platform/windows/windowOverviewRooms';
import { useAppStore } from '../src/store/useAppStore';
import { guardWindowClose } from '../src/platform/windowLeaveGuard';

const room = { x: 240, y: 90, width: 1160, height: 760 };
for (const boxes of [[{ width: 800, height: 600 }], Array.from({ length: 6 }, (_, at) => ({ width: 500 + at * 90, height: 700 - at * 60 })), Array.from({ length: 17 }, () => ({ width: 1200, height: 500 }))]) {
  const slots = overviewSlots(boxes, room);
  assert.equal(slots.length, boxes.length, 'every window has a place');
  slots.forEach((slot, at) => {
    assert.ok(slot.x >= room.x - 1 && slot.x + slot.width <= room.x + room.width + 1 && slot.y >= room.y - 1 && slot.y + slot.height + OVERVIEW.name <= room.y + room.height + 1, `window ${at} of ${boxes.length} is inside the room`);
    assert.ok(Math.abs(slot.width / slot.height - boxes[at].width / boxes[at].height) < 0.01 && slot.scale <= OVERVIEW.largest, 'its shape is kept');
    for (const other of slots.slice(at + 1)) assert.ok(other.x >= slot.x + slot.width || slot.x >= other.x + other.width || other.y >= slot.y + slot.height + OVERVIEW.name || slot.y >= other.y + other.height + OVERVIEW.name, 'no window lies on another');
  });
}
assert.deepEqual(overviewSlots([], room), []);

const place = { position: { x: 20, y: 20 }, size: { width: 400, height: 300 }, isMinimized: false, isMaximized: false };
useAppStore.setState({ windows: [{ id: 'a', type: 'notepad', title: 'Notepad', zIndex: 1, ...place }, { id: 'b', type: 'files', title: 'Files', zIndex: 2, ...place, detached: true }, { id: 'c', type: 'lens', title: 'Lens', zIndex: 3, ...place }], activeWindowId: 'c' });
const release = guardWindowClose('a', () => { throw new Error('Close all must not ask, and must not close what is not saved.'); });
const { closed, kept } = closeEveryWindow();
assert.deepEqual([closed.map(item => item.id), kept, useAppStore.getState().windows.map(item => item.id)], [['b', 'c'], 1, ['a']]);
release();
useAppStore.setState(state => ({ windows: [...state.windows, { id: 'c2', type: 'lens', title: 'Lens', zIndex: 9, ...place }] }));
reopenWindows(closed);
assert.deepEqual(useAppStore.getState().windows.map(item => [item.id, Boolean(item.detached)]), [['a', false], ['c2', false], ['b', false]], 'a feature that opened again meanwhile is not opened twice');
console.log('Every open window has its own place; Close all keeps what could be lost and can be taken back.');
