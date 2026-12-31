import { useSyncExternalStore } from 'react';

/**
 * The switch for open sessions working together, kept on this device (off by default). Other windows learn of a change
 * through the storage event. Start-up code (the sidebar, the app) reads only this file; the live link
 * (./sessionLink) loads while the switch is on.
 */
const SETTING = 'gods-eye:sessions-together:v1';
const switchListeners = new Set<() => void>();
export function sessionsTogether(): boolean {
  try { return globalThis.localStorage?.getItem(SETTING) === 'on'; } catch { return false; }
}
export function setSessionsTogether(on: boolean) {
  try { if (on) localStorage.setItem(SETTING, 'on'); else localStorage.removeItem(SETTING); } catch { /* the switch lasts for this visit */ }
  for (const listener of switchListeners) listener();
}
function subscribeSwitch(listener: () => void) {
  switchListeners.add(listener);
  const onStorage = (event: StorageEvent) => { if (event.key === SETTING || event.key === null) listener(); };
  globalThis.addEventListener?.('storage', onStorage);
  return () => { switchListeners.delete(listener); globalThis.removeEventListener?.('storage', onStorage); };
}
export const useSessionsTogether = () => useSyncExternalStore(subscribeSwitch, sessionsTogether, () => false);
