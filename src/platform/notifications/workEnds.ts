import { useAppStore } from '../../store/useAppStore';
import type { AppNotificationFeature } from '../../store/useNotificationStore';
import type { FeatureHost, WorkEnd } from '../sessions/runningWork';
import { poppedOutWindow } from '../windows/popOut';
import { appAway, notify } from './notify';

/** One message for work that ends after the person left it (22 Dec 2026): a research answer, a prediction run, an export.
 * Who still looks at the work's own screen gets none, and neither does who stopped it. */
const SOURCE: Record<string, { from: AppNotificationFeature; app: string; title: string }> = {
  'intel-search': { from: 'intel-search', app: 'intel-search', title: 'Intel Search' },
  'global-feed': { from: 'intel-search', app: 'global-feed', title: 'Global Feed' },
  'world-map': { from: 'intel-search', app: 'world-map', title: 'World Map' },
  'neural-map': { from: 'neural-map', app: 'neural-map', title: 'Neural Map' },
  predictions: { from: 'predictions', app: 'predictions', title: 'Predictions' },
  alco: { from: 'alco', app: 'alco', title: 'Stock Desk' },
  'report-studio': { from: 'dossier', app: 'report-studio', title: 'Report Studio' },
  analytics: { from: 'analytics', app: 'analytics', title: 'Analytics' },
  lens: { from: 'lens', app: 'lens', title: 'Lens' },
  tools: { from: 'workflows', app: 'tools', title: 'Tactical Tools' },
  echo: { from: 'echo-memos', app: 'echo', title: 'Echo Memos' },
  reader: { from: 'reader-intel', app: 'reader', title: 'Article Reader' },
};

/** Is the screen that holds the work the one in front? A window counts while no other window lies over it. */
export function workInView(host: FeatureHost, feature: string): boolean {
  const { windows } = useAppStore.getState(), open = windows.filter(item => !item.isMinimized);
  const top = [...open].filter(item => !poppedOutWindow(item.id)).sort((a, b) => b.zIndex - a.zIndex)[0];
  if (host.kind === 'window') return Boolean(poppedOutWindow(host.windowId)?.document.hasFocus()) || top?.id === host.windowId;
  const page = globalThis.location?.pathname.split('/')[2] || 'dashboard', name = host.kind === 'route' ? host.feature : feature;
  return !top ? page === name : host.kind === 'app' && top.type === name;
}
export function tellWorkEnd(work: { feature: string; host: FeatureHost; startedAt: number }, end: WorkEnd): string | null {
  if (!appAway() && workInView(work.host, work.feature)) return null;
  const source = SOURCE[work.feature];
  if (!source) return null;
  // A finished run is not research of its own: it stays in this list and does not go to Unified Memory.
  return notify({ featureId: source.from, level: end.failed ? 'warning' : 'success', personal: true, title: end.title, message: end.message, timeoutMs: 12_000,
    action: { type: 'screen', feature: source.app, title: source.title, ...(work.host.kind === 'window' ? { windowId: work.host.windowId } : {}), ...(end.data ? { data: end.data } : {}) } });
}
