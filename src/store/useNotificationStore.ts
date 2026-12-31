import { create } from 'zustand';
import { followOtherWindows } from '../platform/sessions/crossWindowStores';
import { createJSONStorage, persist } from 'zustand/middleware';
import { createQuotaSafeStorage } from './safeStorage';
import { keptAction } from '../platform/notifications/keptAction';

export type AppNotificationFeature =
  | 'alco'
  | 'analytics'
  | 'global-feed'
  | 'flash-wire'
  | 'world-map'
  | 'sports'
  | 'intel-search'
  | 'reader-intel'
  | 'echo-memos'
  | 'dossier'
  | 'news-alerts'
  | 'messages'
  | 'neural-map'
  | 'predictions'
  | 'files'
  | 'lens'
  | 'workflows'
  | 'system';

export type AppNotificationLevel = 'info' | 'success' | 'warning' | 'error';

export interface AppNotification {
  id: string;
  featureId: AppNotificationFeature;
  level: AppNotificationLevel;
  title: string;
  message?: string;
  createdAt: number;
  readAt?: number;
  timeoutMs?: number;
  /** The answer to the person's own press ("Link copied"): on screen for a moment, whatever the settings, and nowhere else. */
  passing?: boolean;
  /** Words of a private message or mail: shown here only, never copied into Unified Memory. */
  personal?: boolean;
  action?: {
    type: 'open-reader';
    readerKind: 'article' | 'gmail';
    readerKey: string;
    tabId: string;
    data: unknown;
  } | { type: 'news-alerts' } | { type: 'alerts'; alertId?: string } | { type: 'market'; symbol: string } | { type: 'map'; workspaceId: string } | { type: 'hub'; owner?: string; app?: string; place?: string; item?: string; mailSource?: { messageId: string; mailboxKey: string } }
    /** The screen the person left while it worked; `data` opens the exact item when that screen is gone. */
    | { type: 'screen'; feature: string; title: string; windowId?: string; data?: Record<string, unknown> }
    /** What a workflow made, where it lives. */
    | { type: 'open-window'; app: string; title: string; data?: Record<string, unknown> };
}

export interface NotificationPreferences {
  enabled: boolean;
  soundEnabled: boolean;
  visualIntensity: 'quiet' | 'standard' | 'high';
  featureToggles: Record<AppNotificationFeature, boolean>;
}

/** The sources that send something, as Settings lists them. */
export const NOTIFICATION_FEATURES: Array<{ id: AppNotificationFeature; label: string; description: string }> = [
  { id: 'news-alerts', label: 'Alerts', description: 'New and raised alerts, from the level that each rule asks for.' },
  { id: 'messages', label: 'Messages and mail', description: 'What you let through in the Inbox: messages to you, people you pick, mentions and mail.' },
  { id: 'intel-search', label: 'Research', description: 'An answer that finished after you left it.' },
  { id: 'predictions', label: 'Predictions', description: 'A run that finished after you left it, and a prediction whose date has passed.' },
  { id: 'neural-map', label: 'Neural Map', description: 'A Build or an import that ended after you left it.' },
  { id: 'workflows', label: 'Tactical Tools', description: 'Messages of your workflows and automations, and look-ups that finished.' },
  { id: 'alco', label: 'Stock Desk', description: 'Your rules that fire, and screens or simulations that finished.' },
  { id: 'dossier', label: 'Report Studio', description: 'An export that finished after you left it.' },
  { id: 'files', label: 'Unified Files', description: 'A backup that failed and needs you.' },
  { id: 'flash-wire', label: 'External Apps', description: 'A connection that stopped and needs you.' },
  { id: 'analytics', label: 'Analytics', description: 'A file that was read after you left it.' },
  { id: 'lens', label: 'Lens', description: 'A look-up that finished after you left it.' },
  { id: 'reader-intel', label: 'Article Reader', description: 'An article analysis that finished after you left it.' },
  { id: 'echo-memos', label: 'Echo Memos', description: 'A recording that was written out or analysed.' },
];

export const DEFAULT_NOTIFICATION_FEATURES: Record<AppNotificationFeature, boolean> = {
  alco: true, analytics: true, 'global-feed': true, 'flash-wire': true, 'world-map': true, sports: true, 'intel-search': true, 'reader-intel': true,
  'echo-memos': true, dossier: true, 'news-alerts': true, messages: true, 'neural-map': true, workflows: true, predictions: true, files: true, lens: true, system: true,
};
/** Off by default until 22 Dec 2026, although they sent nothing or only failures. A saved "off" of these is that old
 * default, not a choice, so it changes once (`migrate`); every other switch keeps what the person set. */
const FORMERLY_OFF: AppNotificationFeature[] = ['analytics', 'global-feed', 'flash-wire', 'intel-search', 'dossier', 'world-map', 'sports', 'system'];

const DEFAULT_PREFERENCES: NotificationPreferences = {
  enabled: true,
  soundEnabled: true,
  visualIntensity: 'standard',
  featureToggles: DEFAULT_NOTIFICATION_FEATURES,
};

function normalizePreferences(value?: Partial<NotificationPreferences>): NotificationPreferences {
  return {
    ...DEFAULT_PREFERENCES,
    ...(value || {}),
    featureToggles: {
      ...DEFAULT_NOTIFICATION_FEATURES,
      ...(value?.featureToggles || {}),
    },
  };
}

interface NotificationStore {
  notifications: AppNotification[];
  history: AppNotification[];
  lastReadAllAt?: number;
  preferences: NotificationPreferences;
  pushNotification: (notification: Omit<AppNotification, 'id' | 'createdAt'>) => string | null;
  dismissNotification: (id: string) => void;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  removeNotification: (id: string) => void;
  clearNotifications: () => void;
  /** Undo of a cleared list: the entries come back behind the ones that arrived since. */
  putBackNotifications: (entries: AppNotification[]) => void;
  updatePreferences: (preferences: Partial<NotificationPreferences>) => void;
  setFeatureEnabled: (featureId: AppNotificationFeature, enabled: boolean) => void;
}

export const useNotificationStore = create<NotificationStore>()(
  persist(
    (set, get) => ({
      notifications: [],
      history: [],
      lastReadAllAt: undefined,
      preferences: DEFAULT_PREFERENCES,
      pushNotification: (notification) => {
        const preferences = normalizePreferences(get().preferences);
        const id = crypto.randomUUID();
        const next: AppNotification = {
          id,
          createdAt: Date.now(),
          timeoutMs: 7_500,
          ...notification,
        };

        if (next.passing) {
          set((state) => ({ notifications: [{ ...next, timeoutMs: notification.timeoutMs ?? 3_200 }, ...state.notifications.filter((item) => !item.passing)].slice(0, 6) }));
          return id;
        }
        set((state) => ({
          notifications: preferences.enabled && preferences.featureToggles[notification.featureId]
            ? [next, ...state.notifications.filter((item) => item.id !== id)].slice(0, 6)
            : state.notifications,
          history: [next, ...state.history.filter((item) => item.id !== id)].slice(0, 100),
        }));
        // Whether a message goes to Memory is the person's choice for its channel, never a side effect of telling them.
        if (!next.personal) void import('../features/unified-memory/runtime/worldMemoryIngestBridge').then(({ queueWorldMemoryIngest }) => {
          queueWorldMemoryIngest({
            id: `wm_notification_${id}`,
            title: `Alert · ${next.title}`,
            sourceApp: 'notifications',
            sourceKind: 'session_event',
            scopeKey: next.featureId,
            text: JSON.stringify({
              title: next.title,
              message: next.message,
              level: next.level,
              featureId: next.featureId,
              createdAt: next.createdAt,
            }, null, 2),
            tags: ['notification', next.featureId, next.level],
            metadata: { notificationId: id, featureId: next.featureId, level: next.level },
          });
        }).catch((error) => {
          console.warn('Notification world-memory ingest failed', { id, error });
        });
        return id;
      },
      dismissNotification: (id) => set((state) => ({
        notifications: state.notifications.filter((notification) => notification.id !== id),
      })),
      markNotificationRead: (id) => set((state) => ({
        history: state.history.map((notification) => (
          notification.id === id && !notification.readAt
            ? { ...notification, readAt: Date.now() }
            : notification
        )),
      })),
      markAllNotificationsRead: () => set((state) => {
        const readAt = Date.now();
        return {
          lastReadAllAt: readAt,
          notifications: state.notifications.map((notification) => (
            notification.readAt ? notification : { ...notification, readAt }
          )),
          history: state.history.map((notification) => (
            notification.readAt ? notification : { ...notification, readAt }
          )),
        };
      }),
      removeNotification: (id) => set((state) => ({
        notifications: state.notifications.filter((notification) => notification.id !== id),
        history: state.history.filter((notification) => notification.id !== id),
      })),
      clearNotifications: () => set({ notifications: [], history: [] }),
      putBackNotifications: (entries) => set((state) => ({ history: [...state.history, ...entries.filter((entry) => !state.history.some((item) => item.id === entry.id))] })),
      updatePreferences: (preferences) => set((state) => ({
        preferences: normalizePreferences({ ...state.preferences, ...preferences }),
      })),
      setFeatureEnabled: (featureId, enabled) => set((state) => ({
        preferences: normalizePreferences({
          ...state.preferences,
          featureToggles: {
            ...state.preferences.featureToggles,
            [featureId]: enabled,
          },
        }),
      })),
    }),
    {
      name: 'godseye-notifications',
      version: 1,
      migrate: (persisted, from) => {
        const value = persisted as Partial<NotificationStore> | undefined;
        if (from >= 1 || !value?.preferences) return value as NotificationStore;
        return { ...value, preferences: { ...value.preferences, featureToggles: { ...value.preferences.featureToggles, ...Object.fromEntries(FORMERLY_OFF.map(id => [id, true])) } } } as NotificationStore;
      },
      storage: createJSONStorage(() => createQuotaSafeStorage()),
      partialize: (state) => ({
        preferences: normalizePreferences(state.preferences),
        lastReadAllAt: state.lastReadAllAt,
        // With what each opens, small enough to keep (platform/notifications/keptAction.ts).
        history: state.history.slice(0, 50).map((notification) => ({ ...notification, action: keptAction(notification.action) })),
      }),
      merge: (persisted, current) => {
        const value = persisted as Partial<NotificationStore> | undefined;
        return {
          ...current,
          ...value,
          notifications: [],
          history: Array.isArray(value?.history) ? value.history.map((notification) => ({ ...notification, action: keptAction(notification.action) })) : [],
          lastReadAllAt: typeof value?.lastReadAllAt === 'number' ? value.lastReadAllAt : undefined,
          preferences: normalizePreferences(value?.preferences),
        };
      },
    }
  )
);

// Two sessions at once: read another window's save before the next one (platform/sessions/crossWindowStores.ts).
followOtherWindows(useNotificationStore);
