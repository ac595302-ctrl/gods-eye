import type { AppNotification } from '../../store/useNotificationStore';
import { useAppStore } from '../../store/useAppStore';
import { useReaderIntelStore } from '../../store/useReaderIntelStore';
import { isSingletonWindowAppId } from '../../constants/windowLifecycle';
import { goToScreen, screenOfPath } from '../sessions/guardedHistory';
import { isScreenKept } from '../sessions/keptScreens';
import { poppedOutWindow } from '../windows/popOut';

/** Opens Alerts with a drafted rule when another feature hands one over (nothing is saved until Save). Investigations
 * use it for "Watch for new stories". */
export function openNewsAlerts(seed?: { name: string; keywords: string[] }) {
  void import('../../features/alerts/runtime/alertSignals').then(({ openAlerts }) => openAlerts(seed ? { seed, view: 'rules' } : {}));
}

/** The screen a finished piece of work belongs to: its window when that is still open, its page when that still holds it,
 * else the feature with the item named. */
function openScreen({ feature, title, windowId, data }: Extract<NonNullable<AppNotification['action']>, { type: 'screen' }>) {
  // Stock Desk's sections are places inside one screen: the desk turns to the one that is named.
  if (feature === 'alco' && data?.section) void import('../../features/stock-desk/ui/lib/deskPlace').then(({ askDeskSection }) => askDeskSection(data.section));
  const store = useAppStore.getState(), found = store.windows.find(item => item.id === windowId) || store.windows.find(item => item.type === feature);
  // An open window may show something else by now: it is given the item too.
  if (found && data && isSingletonWindowAppId(found.type)) { const id = store.openWindow(found.type, title, data); if (id) poppedOutWindow(id)?.focus(); return; }
  if (found) { if (data) store.updateWindow(found.id, { data: { ...found.data, ...data } }); store.restoreWindow(found.id); store.focusWindow(found.id); poppedOutWindow(found.id)?.focus(); return; }
  if ((!data || isScreenKept(feature) || screenOfPath(window.location.pathname) === feature) && goToScreen(feature)) return;
  store.openWindow(feature, title, data, { width: 1180, height: 780 });
}

export function executeNotificationAction(notification: AppNotification) {
  const action = notification.action;
  if (!action) return false;

  if (action.type === 'news-alerts') { openNewsAlerts(); return true; }
  if (action.type === 'alerts') { void import('../../features/alerts/runtime/alertSignals').then(({ openAlerts }) => openAlerts({ alertId: action.alertId })); return true; }

  if (action.type === 'hub') {
    void import('../../features/external-apps/runtime/hub').then(({ openExternalApps, openHubItem }) => {
      const app = action.app as Parameters<typeof openHubItem>[0]['app'] | undefined;
      if (app && action.place && action.item) openHubItem({ app, id: action.item, owner: action.owner, place: { id: action.place, name: '' }, mailSource: action.mailSource }); else openExternalApps({ tab: 'inbox' });
    });
    return true;
  }

  if (action.type === 'map') { void import('../../features/neural-map/runtime/buildJobs').then(({ openBuildMap }) => openBuildMap(action.workspaceId)); return true; }

  // A fired Stock Desk rule opens its stock, as the attention list's item does (F-331).
  if (action.type === 'screen') { openScreen(action); return true; }
  if (action.type === 'market') {
    useAppStore.getState().openWindow('alco', 'Stock Desk', { investigationContext: { kind: 'market', title: action.symbol, symbol: action.symbol } });
    return true;
  }

  // A result of a workflow may be deleted since: then its message says so, and no empty report opens.
  if (action.type === 'open-window' && notification.featureId === 'workflows') {
    void import('../../features/automation/runtime/flowClient').then(({ openFlowResult }) => openFlowResult({ app: action.app, title: action.title, label: 'Open', ...(action.data ? { data: action.data as Record<string, unknown> } : {}) }));
    return true;
  }

  if (action.type === 'open-window') {
    useAppStore.getState().openWindow(action.app, action.title, action.data, { width: 1180, height: 780 });
    return true;
  }

  if (action.type === 'open-reader') {
    useReaderIntelStore.getState().setActiveTab(action.readerKey, action.tabId);
    useAppStore.getState().openWindow(
      action.readerKind === 'gmail' ? 'gmail-reader' : 'reader',
      action.readerKind === 'gmail' ? 'GMAIL SECURE READER' : 'SECURE READER PROTOCOL',
      action.data,
      { width: 1120, height: 760 },
    );
    return true;
  }

  return false;
}
