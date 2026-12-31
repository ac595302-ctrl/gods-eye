import { VALID_RENDERED_WINDOW_APP_IDS } from './windowAppIds';

/** Interactive editors that must keep their in-window React state while unfocused. */
export const LIGHT_WINDOW_APP_IDS = new Set([
  'notepad',
  'terminal',
  'add-entity',
  'recycle-bin',
]);

/** Modal-style apps that already share one live instance. */
export const SINGLETON_WINDOW_APP_IDS = new Set([
  'settings',
  'intel-search',
  'alerts',
]);

/** GPU / catalog-heavy apps: focus the existing window instead of mounting a second renderer. */
export const GPU_SINGLETON_WINDOW_APP_IDS = new Set([
  'neural-map',
  'world-map',
  'alco',
  'sports',
  'lens',
  'biometric',
  'echo',
  'flash-wire',
  'global-feed',
  // Both dossier and report-studio open independent editor windows.
  'analytics',
]);

export const HEAVY_WINDOW_APP_IDS = new Set(
  [...VALID_RENDERED_WINDOW_APP_IDS].filter((id) => !LIGHT_WINDOW_APP_IDS.has(id)),
);

export function isSingletonWindowAppId(type: string): boolean {
  return SINGLETON_WINDOW_APP_IDS.has(type) || GPU_SINGLETON_WINDOW_APP_IDS.has(type);
}

export function shouldRestWindowContent(
  type: string,
  windowId: string,
  activeWindowId: string | null | undefined,
  visibleTile = false,
): boolean {
  if (!HEAVY_WINDOW_APP_IDS.has(type) || visibleTile) return false;
  return windowId !== activeWindowId;
}

type PlacedWindow = { id: string; type: string; zIndex: number; isMinimized?: boolean; isMaximized?: boolean; snapPosition?: string | null; position: { x: number; y: number }; size: { width: number | string; height: number | string } };
/** Heavy windows that show their content at once; of those that draw with the graphics card, fewer. */
export const LIVE_WINDOWS = { heavy: 3, graphics: 2, coveredFrom: 0.9 };

/** The heavy windows a person can see. A window behind another one used to lose its content at once and stayed an empty frame,
 * also after the one in front was closed (1 December 2026). Now only a window that is covered rests. */
export function exposedWindowIds(windows: readonly PlacedWindow[], viewport: { width: number; height: number }, working?: ReadonlySet<string>): Set<string> {
  const length = (value: number | string, full: number) => typeof value === 'number' ? value : /%|v[wh]$/.test(value) ? parseFloat(value) / 100 * full : parseFloat(value) || 0;
  const rect = (window: PlacedWindow) => {
    const { width, height } = viewport, side = window.snapPosition || '';
    if (window.isMaximized || side === 'maximize') return { x: 0, y: 0, width, height };
    if (side) return { x: side.includes('right') ? width / 2 : 0, y: side.startsWith('bottom') ? height / 2 : 0, width: width / 2, height: side.includes('-') ? height / 2 : height };
    return { x: window.position.x, y: window.position.y, width: length(window.size.width, width), height: length(window.size.height, height) };
  };
  const shown = windows.filter(window => !window.isMinimized).sort((a, b) => b.zIndex - a.zIndex), above: ReturnType<typeof rect>[] = [], live = new Set<string>();
  let heavy = 0, graphics = 0;
  for (const window of shown) {
    const own = rect(window), area = Math.max(1, own.width * own.height);
    // A running host is mounted regardless of the idle rendering budget.
    // Only pause its renderer if none of its surface can be seen.
    const running = working?.has(window.id);
    const covered = above.some(other => Math.max(0, Math.min(own.x + own.width, other.x + other.width) - Math.max(own.x, other.x)) * Math.max(0, Math.min(own.y + own.height, other.y + other.height) - Math.max(own.y, other.y)) >= area * (running ? 1 : LIVE_WINDOWS.coveredFrom));
    above.push(own);
    if (covered) continue;
    if (running) live.add(window.id);
    if (!HEAVY_WINDOW_APP_IDS.has(window.type)) continue;
    const draws = GPU_SINGLETON_WINDOW_APP_IDS.has(window.type);
    if (heavy >= LIVE_WINDOWS.heavy || (draws && graphics >= LIVE_WINDOWS.graphics)) continue;
    heavy++; if (draws) graphics++;
    live.add(window.id);
  }
  return live;
}

/** At most the exposed tile on each side stays live. Covered/minimized tiles rest. */
export function hasVisibleWindowTile(window: {id:string;snapPosition?:string|null;isMinimized?:boolean;zIndex:number}, windows: readonly {id:string;snapPosition?:string|null;isMinimized?:boolean;isMaximized?:boolean;zIndex:number}[]):boolean {
  if(window.isMinimized||!['left','right'].includes(window.snapPosition||''))return false;
  return !windows.some(other=>other.id!==window.id&&!other.isMinimized&&other.zIndex>window.zIndex&&(other.isMaximized||other.snapPosition===window.snapPosition));
}
