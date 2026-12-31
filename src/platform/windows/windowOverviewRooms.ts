import { useAppStore, type WindowState } from '../../store/useAppStore';
import { isSingletonWindowAppId } from '../../constants/windowLifecycle';
import { hasWindowCloseGuard } from '../windowLeaveGuard';
import { workStoppedBy } from '../sessions/runningWork';

export interface OverviewBox { width: number; height: number }
export interface OverviewSlot { x: number; y: number; width: number; height: number; scale: number }
export const OVERVIEW = { gap: 28, name: 40, largest: 0.72 };

/** A place for each window in the free room: the number of columns that shows the windows largest, each row in the middle and its names on one line.
 * A window keeps its shape and is never drawn larger than `largest` of its size. */
export function overviewSlots(boxes: readonly OverviewBox[], room: OverviewBox & { x: number; y: number }): OverviewSlot[] {
  let best: { size: number; slots: OverviewSlot[] } = { size: -1, slots: [] };
  for (let columns = 1; columns <= boxes.length; columns++) {
    const rows = Math.ceil(boxes.length / columns);
    const cellWidth = (room.width - OVERVIEW.gap * (columns - 1)) / columns, cellHeight = (room.height - OVERVIEW.gap * (rows - 1)) / rows - OVERVIEW.name;
    if (cellWidth < 40 || cellHeight < 30) continue;
    const drawn = boxes.map(box => { const scale = Math.min(cellWidth / box.width, cellHeight / box.height, OVERVIEW.largest); return { scale, width: box.width * scale, height: box.height * scale }; });
    const size = drawn.reduce((sum, item) => sum + item.width * item.height, 0);
    if (size <= best.size) continue;
    const slots: OverviewSlot[] = [], heights = Array.from({ length: rows }, (_, row) => Math.max(...drawn.slice(row * columns, (row + 1) * columns).map(item => item.height)) + OVERVIEW.name);
    let y = room.y + (room.height - heights.reduce((sum, height) => sum + height, 0) - OVERVIEW.gap * (rows - 1)) / 2;
    for (let row = 0; row < rows; row++) {
      const items = drawn.slice(row * columns, (row + 1) * columns);
      let x = room.x + (room.width - items.reduce((sum, item) => sum + item.width, 0) - OVERVIEW.gap * (items.length - 1)) / 2;
      for (const item of items) { slots.push({ ...item, x, y: y + heights[row] - OVERVIEW.name - item.height }); x += item.width + OVERVIEW.gap; }
      y += heights[row] + OVERVIEW.gap;
    }
    best = { size, slots };
  }
  return best.slots;
}

/** Closes every window that holds nothing the person could lose. A window with running work or unsaved input stays open. */
export function closeEveryWindow(): { closed: WindowState[]; kept: number } {
  const before = useAppStore.getState().windows;
  for (const item of before) if (!hasWindowCloseGuard(item.id) && !workStoppedBy({ kind: 'window', windowId: item.id }).length) useAppStore.getState().closeWindow(item.id);
  const left = new Set(useAppStore.getState().windows.map(item => item.id));
  return { closed: before.filter(item => !left.has(item.id)), kept: left.size };
}

/** Puts closed windows back where they were. A window that had its own place on the desktop returns inside the app: only a
 * press on that window's own button may open one there. */
export function reopenWindows(closed: readonly WindowState[]) {
  useAppStore.setState(state => {
    const back = closed.filter(item => !state.windows.some(now => now.id === item.id || (now.type === item.type && isSingletonWindowAppId(item.type)))).map(item => ({ ...item, detached: false }));
    const front = back.filter(item => !item.isMinimized).sort((a, b) => b.zIndex - a.zIndex)[0];
    return back.length ? { windows: [...state.windows, ...back], ...(front ? { activeWindowId: front.id } : {}) } : state;
  });
}
