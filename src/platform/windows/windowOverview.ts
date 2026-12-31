import { useSyncExternalStore } from 'react';

/** All open windows side by side (owner, 24 Dec 2026: "a button to close all windows and show all window tabs (like macos
 * and windows so i can easily click on them)"). Only the state is here, for the start-up code; the arithmetic
 * (windowOverviewRooms.ts) and the view (WindowOverview.tsx) load with the first use. */
let open = false;
const listeners = new Set<() => void>();
export function setWindowOverview(next: boolean) { if (open === next) return; open = next; for (const listener of [...listeners]) listener(); }
export const useWindowOverview = () => useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => open, () => false);
