import { useEffect } from 'react';
import { notify } from '../../../platform/notifications/notify';
import { ALERT_TIER_LABEL, ALERT_TIER_RANK } from '../shared/alertRanking';
import type { AlertEventMessage, AlertNotifyAt } from '../shared/alertTypes';
import { setAlertCounts } from '../runtime/alertSignals';
import { claimAlertNotices, type PendingAlertNotice } from '../runtime/alertNotificationBatch';
import { receiveHubEvent } from '../../external-apps/runtime/hub';

/** Turns new and raised alerts into notifications (7 Dec 2026). One event stream per app window, opened once; the
 * server sends a small message for each new or raised alert and nothing else, so it costs no timer and no polling.
 * One notification per burst (three seconds), at or above each rule's "Notify from" tier. The one notifications owner
 * shows it, in the system's notification centre too when the app is not in front and Alerts, Delivery allows it.
 * Nothing here runs a model, sends a message or hands anything off. */
const rank = (value: AlertNotifyAt) => value === 'off' ? Number.POSITIVE_INFINITY : ALERT_TIER_RANK[value];
/** The counts from a stream message; an older server sends no interrupt count, which reads as none. */
const countsOf = (data: { unseen: number; unseenInterrupts?: number }) => ({ unseen: Math.max(0, Number(data.unseen) || 0), unseenInterrupts: Math.max(0, Number(data.unseenInterrupts) || 0) });

export default function AlertWatcher() {
  useEffect(() => {
    let source: EventSource | null = null, timer: ReturnType<typeof setTimeout> | null = null, retry: ReturnType<typeof setTimeout> | null = null, closed = false, failures = 0;
    let systemAllowed = true;
    const pending = new Map<string, PendingAlertNotice>();
    let lastAnnounced = 0;
    const announce = () => {
      timer = null;
      let storage: Storage | undefined;
      try { storage = window.localStorage; } catch { /* not available */ }
      const burst = claimAlertNotices([...pending.values()], storage);
      pending.clear();
      if (!burst.length) return;
      lastAnnounced = Date.now();
      const top = burst[0];
      const title = burst.length === 1 ? `${ALERT_TIER_LABEL[top.tier]}: ${top.title}` : `${burst.length} alerts, the first: ${top.title}`;
      const message = burst.length === 1 ? top.why : burst.slice(0, 3).map(item => `${ALERT_TIER_LABEL[item.tier]}: ${item.title}`).join(' · ');
      const alertId = burst.length === 1 ? top.id : undefined;
      notify({ featureId: 'news-alerts', level: top.tier === 'interrupt' ? 'warning' : 'info', title, message, system: systemAllowed, action: { type: 'alerts', alertId } });
    };
    const connect = () => {
      if (closed || source) return;
      source = new EventSource('/api/alerts/events', { withCredentials: true });
      source.addEventListener('ready', event => {
        failures = 0;
        try { const data = JSON.parse((event as MessageEvent).data) as { unseen: number; unseenInterrupts?: number; systemNotifications: boolean }; systemAllowed = data.systemNotifications !== false; setAlertCounts(countsOf(data)); } catch { /* a malformed message is ignored */ }
        // An alert raised after an open window read its list, but before this stream (re)connected, sends no event of
        // its own: an open Alerts window reads its list again (it merges bursts, so this is one read).
        window.dispatchEvent(new Event('gods-eye:alerts-changed'));
        // Reconnection catches up even if revisions arrived while offline.
        window.dispatchEvent(new Event('gods-eye:news-changed'));
      });
      source.addEventListener('news', () => window.dispatchEvent(new Event('gods-eye:news-changed')));
      source.addEventListener('changed', event => {
        try { const data = JSON.parse((event as MessageEvent).data) as { unseen: number; unseenInterrupts?: number }; setAlertCounts(countsOf(data)); } catch { /* ignored */ }
        window.dispatchEvent(new Event('gods-eye:alerts-changed'));
      });
      source.addEventListener('alert', event => {
        try {
          const data = JSON.parse((event as MessageEvent).data) as AlertEventMessage;
          if (typeof data.systemNotifications === 'boolean') systemAllowed = data.systemNotifications;
          setAlertCounts(countsOf(data));
          window.dispatchEvent(new Event('gods-eye:alerts-changed'));
          if (ALERT_TIER_RANK[data.tier] < rank(data.notifyAt)) return;
          const previous = pending.get(data.id);
          if (!previous || ALERT_TIER_RANK[data.tier] >= ALERT_TIER_RANK[previous.tier]) {
            pending.set(data.id, { id: data.id, tier: data.tier, title: data.title, why: data.why, ruleName: data.ruleName });
          }
          while (pending.size > 500) pending.delete(pending.keys().next().value!);
          if (!timer) timer = setTimeout(announce, Math.max(3000, lastAnnounced + 15_000 - Date.now()));
        } catch { /* ignored */ }
      });
      // The person's own messages and mail (External Apps, Inbox) come on this same stream.
      source.addEventListener('hub', event => {
        try { receiveHubEvent(JSON.parse((event as MessageEvent).data), systemAllowed); } catch { /* ignored */ }
      });
      // Workflows and automations: work that is due, and changes for an open list (21 Dec 2026).
      source.addEventListener('flow', event => {
        try { window.dispatchEvent(new CustomEvent('gods-eye:flows', { detail: JSON.parse((event as MessageEvent).data) })); } catch { /* ignored */ }
      });
      source.onerror = () => {
        // The browser retries on its own; a closed stream (the server restarted with a refusal) is retried slowly.
        if (source?.readyState !== EventSource.CLOSED) return;
        source = null;
        failures += 1;
        if (!closed && failures <= 6) retry = setTimeout(connect, Math.min(300_000, 5000 * 2 ** failures));
      };
    };
    connect();
    const settingsChanged = (event: Event) => { const detail = (event as CustomEvent<{ systemNotifications?: boolean }>).detail; if (typeof detail?.systemNotifications === 'boolean') systemAllowed = detail.systemNotifications; };
    window.addEventListener('gods-eye:alerts-settings', settingsChanged);
    return () => { closed = true; source?.close(); if (timer) clearTimeout(timer); if (retry) clearTimeout(retry); window.removeEventListener('gods-eye:alerts-settings', settingsChanged); };
  }, []);
  return null;
}
