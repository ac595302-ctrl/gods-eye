import { useAppStore } from '../../store/useAppStore';
import { currentWindowTitle } from '../featureCompatibility';

/**
 * Feature windows in their own OS windows (owner, 6 Dec 2026: "get the window/modal views for each app to function like a
 * proper tab like a browser that can move around the OS/device, not just the app WITHOUT bugs and WITHOUT increasing
 * perf/ram costs and instead reducing it").
 *
 * The OS window is a plain child window of this page (`window.open` of an empty page). This page draws the feature into
 * it (DetachedWindowHost), so there is no second copy of the app, its memory or its stores: one feature state, shown in
 * a window the operating system moves, snaps, resizes and shows full screen.
 *
 * Only features checked in another window's document move out. World Map needs its own app page because its 3D map
 * element works only in the document that loaded the maps library. Its separate desktop window opens a fresh view.
 */
export const POP_OUT_TYPES: ReadonlySet<string> = new Set([
  'notepad', 'intel-search', 'files', 'predictions', 'alerts', 'report-studio', 'analytics', 'alco', 'neural-map', 'global-feed',
  'timeline', 'dossier', 'lens', 'echo', 'tools', 'flash-wire', 'dashboard', 'recycle-bin', 'sports', 'biometric', 'reader', 'database',
]);

/** The OS window's name: the app's main process lets this page open an empty window only with this name. */
export const POP_OUT_NAME_PREFIX = 'gods-eye-window:';
const MAX_POPPED_OUT = 6;

const children = new Map<string, Window>();
let closingAll = false;

export function canPopOut(type: string): boolean {
  return POP_OUT_TYPES.has(type) && typeof window !== 'undefined' && typeof window.open === 'function';
}

export const SEPARATE_FEATURE_WINDOWS: ReadonlySet<string> = new Set(['world-map', 'add-entity']);
interface DesktopFeatureWindows {
  openFeature(type: string): Promise<{ opened: boolean; reason?: string }>;
}
const desktopFeatures = () => (globalThis as { desktopWindows?: DesktopFeatureWindows }).desktopWindows;

/** World Map needs its own Maps document. Add Entity keeps typed input in the current form instead of remounting it. */
export function canOpenSeparateFeatureWindow(type: string): boolean {
  return SEPARATE_FEATURE_WINDOWS.has(type) && typeof desktopFeatures()?.openFeature === 'function';
}

/** A fresh view uses the regular guarded desktop route and leaves the current view intact. */
export async function openSeparateFeatureWindow(type: string): Promise<{ opened: boolean; reason?: string }> {
  if (!canOpenSeparateFeatureWindow(type)) return { opened: false, reason: 'This feature needs the desktop app to open separately.' };
  try {
    return await desktopFeatures()!.openFeature(type);
  } catch {
    return { opened: false, reason: 'The feature could not open in another app window.' };
  }
}

/** The OS window a feature window is shown in, while it is open. */
export function poppedOutWindow(windowId: string): Window | undefined {
  const child = children.get(windowId);
  if (child && child.closed) { children.delete(windowId); return undefined; }
  return child;
}

/** The window closed (or came back): forget it. */
export function forgetPoppedOutWindow(windowId: string) { children.delete(windowId); }

/** The documents of the OS windows that are open now (a lookup by element id reaches a feature drawn there). */
export function poppedOutDocuments(): Document[] {
  return [...children.values()].filter(child => !child.closed).map(child => child.document);
}

/**
 * Moves a feature window into its own OS window at the same place on screen. Call it from the click itself: a browser opens
 * a new window only for a person's action. Returns false when no window could open (then nothing changes).
 */
export function popOutWindow(windowId: string): boolean {
  const store = useAppStore.getState(), current = store.windows.find(item => item.id === windowId);
  if (!current || !canPopOut(current.type)) return false;
  const open = [...children.keys()].filter(id => poppedOutWindow(id));
  if (open.length >= MAX_POPPED_OUT && !open.includes(windowId)) return false;
  const frame = document.querySelector(`[data-window-id="${CSS.escape(windowId)}"]`)?.getBoundingClientRect();
  const width = Math.round(Math.max(420, frame?.width || 960)), height = Math.round(Math.max(360, frame?.height || 680));
  // Screen position: this window's content origin plus the frame's place in it.
  const chromeTop = Math.max(0, window.outerHeight - window.innerHeight);
  const left = Math.round(window.screenX + (frame?.left ?? 80)), top = Math.round(window.screenY + chromeTop + (frame?.top ?? 60));
  const child = window.open('', POP_OUT_NAME_PREFIX + windowId, `popup=yes,width=${width},height=${height},left=${left},top=${top}`);
  if (!child) return false;
  try {
    // Navy from the first frame (the window glass's mean tone, detachedWindow.css): no white or black flash while the
    // feature is drawn into it.
    child.document.documentElement.style.background = '#040e1b';
    child.document.title = currentWindowTitle(current.type, current.title);
  } catch {
    child.close();
    return false;
  }
  children.set(windowId, child);
  store.updateWindow(windowId, { detached: true, isMinimized: false });
  store.focusWindow(windowId);
  return true;
}

/** Back to app: the feature window returns to its place in the app window. */
export function returnPoppedOutWindow(windowId: string) {
  useAppStore.getState().updateWindow(windowId, { detached: false });
}

/** OS windows close with the page that draws them (a reload or the app window closing). */
export function closeAllPoppedOutWindows() {
  closingAll = true;
  for (const [id, child] of children) { children.delete(id); try { child.close(); } catch { /* already gone */ } }
  closingAll = false;
}
export const closingAllPoppedOut = () => closingAll;

if (typeof window !== 'undefined') window.addEventListener('pagehide', closeAllPoppedOutWindows);
