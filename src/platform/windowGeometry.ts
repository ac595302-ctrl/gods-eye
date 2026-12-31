export type WindowGeometry = { position: { x: number; y: number }; size: { width: number; height: number } };

/** The height of the desktop window's own title strip (macOS draws its buttons over the page there); 0 in a browser.
 * In-app windows are placed from the strip's lower edge, so a window's bar never lies under it. */
export const titleStripHeight = () => typeof window === 'undefined' || typeof document === 'undefined' ? 0
  : Number.parseFloat(window.getComputedStyle(document.documentElement).getPropertyValue('--ge-strip')) || 0;
/** The room in-app windows have. */
export const windowArea = () => ({ width: window.innerWidth, height: window.innerHeight - titleStripHeight() });

/** The room for a window that opens: the dock of minimized windows (--ge-dock-room, WindowDock.tsx) stays clear of it, so
 * the window's last row is not behind the dock. A window that is already open may still be moved or enlarged over it. */
export const openingArea = () => {
  const area = windowArea(), dock = typeof document === 'undefined' ? 0 : Number.parseFloat(document.documentElement.style.getPropertyValue('--ge-dock-room')) || 0;
  return { ...area, height: Math.max(Math.min(area.height, 320), area.height - dock) };
};

/** Keep the complete window and its controls reachable, not just a title strip. */
export function fitWindowToViewport(geometry: WindowGeometry, viewport: { width: number; height: number }): WindowGeometry {
  const maxWidth = Math.max(1, viewport.width - 24), maxHeight = Math.max(1, viewport.height - 24);
  const width = Math.min(Math.max(300, geometry.size.width), maxWidth);
  const height = Math.min(Math.max(200, geometry.size.height), maxHeight);
  return { size: { width, height }, position: {
    x: Math.max(12, Math.min(geometry.position.x, viewport.width - width - 12)),
    y: Math.max(12, Math.min(geometry.position.y, viewport.height - height - 12)),
  } };
}

/** Tiled windows own their complete half, without floating-window gutters. */
export function tileWindowToViewport(side: 'left'|'right', viewport:{width:number;height:number}):WindowGeometry {
  const width=Math.max(2,viewport.width),height=Math.max(1,viewport.height),split=Math.floor(width/2);
  return {position:{x:side==='left'?0:split,y:0},size:{width:side==='left'?split:width-split,height}};
}
