import { notificationFeatureLabel, notificationTitle } from '../../platform/notifications/presentation';
import '../ui/appNotifications.css';
import React from 'react';
import { lazy } from '../../platform/lazyView';
import { useHubCounts } from '../../features/external-apps/runtime/hub';
import { CheckCheck, Settings2, Trash2, X } from 'lucide-react';
import { executeNotificationAction } from '../../platform/notifications/notificationActions';
import { useNotificationStore, type AppNotification } from '../../store/useNotificationStore';
import { useAppStore } from '../../store/useAppStore';
import { Switch } from '../../shared/ui/hubParts';

/** "12 minutes ago", then the time, then the day: no clock runs here, it is written when the panel opens. */
export function noticeTime(createdAt: number, now = Date.now()) {
  const minutes = Math.max(0, Math.round((now - createdAt) / 60_000)), at = new Date(createdAt);
  if (minutes < 1) return 'now';
  if (minutes < 60) return minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`;
  const clock = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), today = new Date(now), yesterday = new Date(now);
  yesterday.setDate(today.getDate() - 1);
  if (at.toDateString() === today.toDateString()) return clock;
  if (at.toDateString() === yesterday.toDateString()) return `Yesterday, ${clock}`;
  return at.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(at.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) });
}

const BellInbox = lazy(() => import('../../features/external-apps/ui/hub/BellInbox'));

/** The list behind the bell (22 Dec 2026): what happened out of the person's sight, new first. A press opens the exact
 * thing. "Do not disturb" stops the cards, the sounds and the system's messages; this list still gets every entry. */
export default function SidebarNotificationsPanel({ onClose }: { onClose: () => void }) {
  const entries = useNotificationStore((state) => state.history);
  // Mail and messages have their own list above, with their real read state; a second row for each would count it twice.
  const history = React.useMemo(() => entries.filter((entry) => entry.action?.type !== 'hub'), [entries]), inbox = useHubCounts();
  const markNotificationRead = useNotificationStore((state) => state.markNotificationRead);
  const markAllNotificationsRead = useNotificationStore((state) => state.markAllNotificationsRead);
  const removeNotification = useNotificationStore((state) => state.removeNotification);
  const clearNotifications = useNotificationStore((state) => state.clearNotifications);
  const putBackNotifications = useNotificationStore((state) => state.putBackNotifications), [cleared, setCleared] = React.useState<AppNotification[]>([]);
  // Mail and messages are not in this list, so they are not counted either.
  const shownCleared = cleared.filter((entry) => entry.action?.type !== 'hub').length;
  const quiet = useNotificationStore((state) => !state.preferences.enabled);
  const updatePreferences = useNotificationStore((state) => state.updatePreferences);
  const fresh = history.filter((entry) => !entry.readAt), earlier = history.filter((entry) => entry.readAt);
  React.useEffect(() => {
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [onClose]);

  const row = (entry: AppNotification) => {
    const title = notificationTitle(entry.featureId, entry.title);
    return (
      <li key={entry.id} data-testid={`notification-history-${entry.id}`} data-unread={entry.readAt ? undefined : true} data-level={entry.level}>
        <button type="button" onClick={() => { markNotificationRead(entry.id); if (executeNotificationAction(entry)) onClose(); }}>
          <strong>{title}</strong>
          {entry.message && <span>{entry.message}</span>}
          <small>{notificationFeatureLabel(entry.featureId)}, {noticeTime(entry.createdAt)}</small>
        </button>
        <button type="button" className="notification-remove" onClick={() => removeNotification(entry.id)} aria-label={`Remove ${title}`} title="Remove"><X aria-hidden="true" /></button>
      </li>
    );
  };

  return (
    <section
      data-testid="sidebar-notifications-panel"
      aria-label="Notifications"
      className="notification-history-panel ge-side-surface bottom-3 left-[calc(100%+0.75rem)] z-[1000] flex max-h-[min(680px,calc(100vh-2rem))] w-[min(390px,calc(100vw-6.5rem))] flex-col overflow-hidden"
    >
      <header>
        <h2>Notifications</h2>
        {fresh.length > 0 && <button type="button" onClick={markAllNotificationsRead} className="ge-side-button" title="Mark all as read" aria-label="Mark all notifications read"><CheckCheck aria-hidden="true" /></button>}
        {history.length > 0 && <button type="button" onClick={() => { setCleared(entries); clearNotifications(); }} className="ge-side-button" data-tone="danger" title="Clear the list" aria-label="Clear all notifications"><Trash2 aria-hidden="true" /></button>}
        <button type="button" onClick={onClose} className="ge-side-button" title="Close" aria-label="Close notifications"><X aria-hidden="true" /></button>
      </header>
      <div className="notification-history-list">
        {cleared.length > 0 && <p className="notification-cleared" role="status">{shownCleared === 1 ? 'One notification is' : `${shownCleared} notifications are`} cleared. <button type="button" onClick={() => { putBackNotifications(cleared); setCleared([]); }}>Undo</button></p>}
        {inbox.total > 0 && <React.Suspense fallback={null}><BellInbox onClose={onClose} /></React.Suspense>}
        {fresh.length > 0 && <><h3>New</h3><ul>{fresh.map(row)}</ul></>}
        {earlier.length > 0 && <>{(fresh.length > 0 || inbox.total > 0) && <h3>Earlier</h3>}<ul>{earlier.map(row)}</ul></>}
        {!history.length && !inbox.total && !cleared.length && <p>Nothing here now. Alerts, finished runs, passed dates and lost connections come here.</p>}
      </div>
      <footer>
        <div><strong>Do not disturb</strong><small id="notifications-quiet">No cards, sounds or system messages. This list still fills.</small></div>
        <Switch label="Do not disturb" describedBy="notifications-quiet" checked={quiet} onChange={(next) => updatePreferences({ enabled: !next })} />
        <button type="button" className="ge-side-button" title="Notification settings" aria-label="Notification settings" onClick={() => { useAppStore.getState().openWindow('settings', 'Settings', { initialTab: 'visuals' }, { width: 860, height: 640 }); onClose(); }}><Settings2 aria-hidden="true" /></button>
      </footer>
    </section>
  );
}
