import { useSyncExternalStore } from 'react';
import { useAppStore } from '../../../store/useAppStore';
import type { AlertSituation, SportsAlertDraft } from '../shared/alertTypes';

/** The small, always-loaded part of Alerts (7 Dec 2026): the unread counts the watcher keeps current, and the one way
 * every feature opens Alerts (the sidebar, the Feed's bell, a notification, an investigation's "Watch"). No request,
 * no timer: the watcher's event stream updates the counts. The Alerts window itself loads on first opening. */
export type AlertCounts = { unseen: number; unseenInterrupts: number };
let counts: AlertCounts = { unseen: 0, unseenInterrupts: 0 };
const listeners = new Set<() => void>();
export function setAlertCounts(next: AlertCounts) {
  if (next.unseen === counts.unseen && next.unseenInterrupts === counts.unseenInterrupts) return;
  counts = next;
  for (const listener of listeners) listener();
}
export function useAlertCounts(): AlertCounts {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => counts, () => counts);
}

/** A drafted rule another feature hands over (an investigation's name and its names and symbols). Nothing is saved
 * until the operator presses Save in Alerts. */
export type AlertSeed = { name: string; keywords: string[]; situation?: AlertSituation };
type AlertsTarget = { sportsRule?: { ruleId?:string; seed?:Partial<SportsAlertDraft> }; marketRule?: {ruleId?:string; symbol?:string}; alertId?: string; seed?: AlertSeed; datasetRule?: { datasetId: string }; view?: 'inbox' | 'rules' | 'delivery' };
export type AlertsRequest = AlertsTarget & { sequence: number };
/** The Alerts page takes a request itself while it is the page on screen: a window would take its place there. */
const pages = new Set<(request: AlertsRequest) => void>();
export function onAlertsRequest(take: (request: AlertsRequest) => void) { pages.add(take); return () => { pages.delete(take); }; }
export function openAlerts(target: AlertsTarget = {}) {
  const request = { ...target, sequence: Date.now() }, store = useAppStore.getState();
  if (pages.size && globalThis.location?.pathname === '/dashboard/alerts' && !store.windows.some(window => window.type === 'alerts')) {
    pages.forEach(take => take(request));
    // A window over the page would hide what was asked for: the front one goes to the dock.
    const front = store.windows.find(window => window.id === store.activeWindowId && !window.isMinimized && !window.detached);
    if (front) store.minimizeWindow(front.id);
  }
  else store.openWindow('alerts', 'Alerts', { alertsRequest: request });
}
