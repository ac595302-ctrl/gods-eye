/**
 * Which named session this app window shows (owner, 6 Dec 2026: "Maybe i want two sessions open, this should be possible
 * AND cheap"). Each window keeps its own in sessionStorage, so two windows can show two sessions. The device keeps the
 * session opened last (workspaceSessions.ts); Resume in a new main window opens that one.
 */
const WINDOW_SESSION = 'gods-eye:window-session';
const SECOND_WINDOW = 'gods-eye:second-window';
export const SESSION_WINDOW_KEY = /^(new|session:[a-f0-9-]{36})$/i;
const windowStorage = (): Storage | undefined => { try { return globalThis.sessionStorage; } catch { return undefined; } };

export function windowSessionId(): string | null {
  try { return windowStorage()?.getItem(WINDOW_SESSION) || null; } catch { return null; }
}
const changes = new Set<() => void>();
/** This window opened, named or left a session. */
export function onWindowSession(listener: () => void) { changes.add(listener); return () => { changes.delete(listener); }; }
export function setWindowSessionId(id: string | null) {
  try {
    const storage = windowStorage();
    if (id) storage?.setItem(WINDOW_SESSION, id); else storage?.removeItem(WINDOW_SESSION);
  } catch { /* the window still works; its screens are noted on the device's last session */ }
  for (const listener of changes) listener();
}
/** True while this window's session works out of sight (openSessions.ts). */
let resting = false;
export const sessionResting = () => resting;
export const setSessionResting = (value: boolean) => { resting = value; };
/** A window opened for another session. It leaves the app-wide Memory switches as they are, because they apply to every
 * open session. */
export function isSecondWindow() {
  try { return windowStorage()?.getItem(SECOND_WINDOW) === '1'; } catch { return false; }
}

/** The session this window was opened for, read once from its first address and then removed from it. */
export function takeOpenSessionRequest(): string | null {
  if (typeof location === 'undefined') return null;
  const key = new URLSearchParams(location.search).get('open-session');
  if (!key || !SESSION_WINDOW_KEY.test(key)) return null;
  try { windowStorage()?.setItem(SECOND_WINDOW, '1'); } catch { /* as above */ }
  window.history.replaceState(window.history.state, '', location.pathname);
  return key;
}

interface DesktopWindows { openSession(key: string): Promise<{ opened: boolean; reason?: string }> }
/** Opens a named session, or a new one, in another app window (on the desktop) or browser tab. */
export async function openSessionWindow(key: string): Promise<{ opened: boolean; reason?: string }> {
  if (!SESSION_WINDOW_KEY.test(key)) return { opened: false, reason: 'That session cannot be opened.' };
  const desktop = (globalThis as { desktopWindows?: DesktopWindows }).desktopWindows;
  if (desktop) return desktop.openSession(key).catch(() => ({ opened: false, reason: 'The window could not be opened.' }));
  window.open(`/?open-session=${encodeURIComponent(key)}`, '_blank', 'noopener');
  return { opened: true };
}
