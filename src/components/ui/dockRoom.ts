// The window dock stays right of the sidebar (index.css). Set on the dock alone: the same value on the page root would
// restyle the whole page at each sidebar toggle.
let left = '0px';
export const placeDock = () => document.querySelector<HTMLElement>('.window-dock')?.style.setProperty('--ge-dock-left', left);
/** How wide the sidebar stands (rem), 0 on a screen without one. */
export function setSidebarRoom(rem: number) { left = rem ? `calc(${rem}rem + .75rem)` : '0px'; placeDock(); }

/** How far a wheel turn moves the dock sideways: a mostly vertical wheel only. A sideways trackpad scroll, a pinch and a
 * dock with nothing off screen are left to the browser (0). */
export function dockWheelStep(event: { deltaX: number; deltaY: number; deltaMode: number; ctrlKey: boolean }, box: { scrollWidth: number; clientWidth: number }) {
  if (event.ctrlKey || box.scrollWidth <= box.clientWidth || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return 0;
  return event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? box.clientWidth : 1);
}

/** Which side of the dock has tabs off screen. */
export function dockMore(box: { scrollLeft: number; scrollWidth: number; clientWidth: number }) {
  return { before: box.scrollLeft > 1, after: box.scrollLeft < box.scrollWidth - box.clientWidth - 1 };
}
