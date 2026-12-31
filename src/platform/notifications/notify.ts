import { useNotificationStore, type AppNotification } from '../../store/useNotificationStore';
import { poppedOutDocuments } from '../windows/popOut';
import { tap } from '../touch/trackpad';

/** The one way a feature tells the person something that happened out of their sight (22 Dec 2026).
 *
 * One call makes the entry in the bell's list, the card on screen and, when the app is not in front, the system's own
 * message. Settings, Notifications decides for all three: with a source switched off, or with "Do not disturb", only the
 * list gets the entry. A press on any of the three opens the same thing (notificationActions.ts), also after a restart.
 *
 * `key` names the event. Two app windows hear the same event; the first one tells it. The last KEYS keys are kept in this
 * browser. Nothing here runs a timer. */
export interface AppMessage extends Omit<AppNotification, 'id' | 'createdAt'> {
  key?: string;
  /** What the system's message says when other people could read the screen; without it, `message`. */
  systemMessage?: string;
  /** False: the person switched the system's messages off for this source (Alerts, Delivery). */
  system?: boolean;
}
type Bridge = { show(note: { title: string; body: string; tag: string; silent?: boolean }): Promise<unknown>; onClick(listener: (tag: string) => void): () => void };
const KEY = 'gods-eye:notified', KEYS = 120, TAG = 'note:';
const bridge = () => typeof window === 'undefined' ? undefined : (window as unknown as { desktopNotifications?: Bridge }).desktopNotifications;
const words = (value: string, limit: number) => { const text = value.replace(/\s+/g, ' ').trim(); if (text.length <= limit) return text; const cut = text.slice(0, limit); return cut.slice(0, Math.max(cut.lastIndexOf(' '), Math.floor(limit / 2))).replace(/[\s,;:–-]+$/, ''); };

/** No window of the app is in front of the person: another program is, or the screen is off. */
export const appAway = () => typeof document === 'undefined' || (!document.hasFocus() && !poppedOutDocuments().some(item => item.hasFocus())) || (document.hidden && !poppedOutDocuments().some(item => !item.hidden));

export function systemNotificationPermission(): 'desktop' | 'unsupported' | NotificationPermission {
  if (bridge()) return 'desktop';
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}

/** Only called from the operator's explicit Settings button. The browser may deny the permission request. */
export async function testSystemNotification(): Promise<string> {
  const title = "God's Eye notifications", body = 'This is a test notification.';
  const desktop = bridge();
  if (desktop) {
    const result = await desktop.show({ title, body, tag: 'test-notification', silent: true }) as { shown?: boolean; reason?: string } | undefined;
    if (result?.shown === false) return result.reason || 'System notifications are not available.';
    return "Test sent to the system. If you didn't see it, check God's Eye in macOS System Settings → Notifications.";
  }
  if (typeof Notification === 'undefined') return 'System notifications are not available in this browser.';
  const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
  if (permission !== 'granted') return "Permission wasn't granted. Check this site's notification permission in your browser.";
  new Notification(title, { body, tag: 'test-notification', silent: true });
  return 'A test notification was sent.';
}

function firstToTell(key: string): boolean {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) || '[]'), keys = Array.isArray(saved) ? saved.filter((item): item is string => typeof item === 'string') : [];
    if (keys.includes(key)) return false;
    localStorage.setItem(KEY, JSON.stringify([...keys, key].slice(-KEYS)));
  } catch { /* told in this window */ }
  return true;
}

/** A press on the system's message: the same as a press on its entry in the list. */
export async function openNotification(id: string) {
  const store = useNotificationStore.getState(), found = store.history.find(item => item.id === id) || store.notifications.find(item => item.id === id);
  if (!found) return false;
  store.markNotificationRead(id); store.dismissNotification(id);
  const { executeNotificationAction } = await import('./notificationActions');
  return executeNotificationAction(found);
}
let listening = false;
function followClicks(desktop: Bridge) {
  if (listening) return;
  listening = true;
  desktop.onClick(tag => { if (tag.startsWith(TAG)) void openNotification(tag.slice(TAG.length)); });
}

export function notify({ key, systemMessage, system = true, ...message }: AppMessage): string | null {
  if (key && !firstToTell(key.slice(0, 200))) return null;
  const store = useNotificationStore.getState();
  const id = store.pushNotification({ ...message, title: words(message.title, 240), ...(message.message ? { message: words(message.message, 400) } : {}) });
  const { enabled, soundEnabled, featureToggles } = useNotificationStore.getState().preferences;
  if (!id || !enabled || !featureToggles[message.featureId]) return id;
  if (!appAway()) { if (message.level === 'success') tap('done'); else if (message.level === 'error' || message.level === 'warning') tap('stop'); return id; }
  if (!system) return id;
  const note = { title: words(message.title, 160), body: words(systemMessage ?? message.message ?? '', 400), tag: `${TAG}${id}`, silent: !soundEnabled }, desktop = bridge();
  if (desktop) { followClicks(desktop); void desktop.show(note).catch(() => undefined); return id; }
  // A browser window (development) uses the web's own message, when the person allowed it there.
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      const shown = new Notification(note.title, { body: note.body, tag: note.tag, silent: note.silent });
      shown.onclick = () => { window.focus(); void openNotification(id); };
    } catch { /* The notification already exists in the app's history. */ }
  }
  return id;
}
