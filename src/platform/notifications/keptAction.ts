import type { AppNotification } from '../../store/useNotificationStore';

/** What a notification opens, small enough to keep (22 Dec 2026): after a restart a press still opens the exact item.
 * Names, IDs and addresses stay; a whole article or layer does not, because its owner still has it. */
export type NotificationAction = NonNullable<AppNotification['action']>;
const MOST = 1_500, WORD = 600;
const plain = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const word = (value: unknown): value is string => typeof value === 'string' && value.length <= WORD;
/** One level of short texts, numbers and switches, and the same one level deeper. */
function short(value: unknown, depth = 0): Record<string, unknown> {
  if (!plain(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([key]) => key.length <= 60).flatMap(([key, item]): Array<[string, unknown]> =>
    word(item) || typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item)) ? [[key, item]] : plain(item) && depth < 1 && Object.keys(short(item, depth + 1)).length ? [[key, short(item, depth + 1)]] : []).slice(0, 24));
}
const READER = ['id', 'title', 'link', 'source', 'pubDate', 'image', 'canonicalArticleId', 'canonicalRevisionId', 'canonicalStoryId'];

export function keptAction(action: unknown): NotificationAction | undefined {
  if (!plain(action)) return undefined;
  const kept = ((): NotificationAction | undefined => { switch (action.type) {
    case 'news-alerts': return { type: 'news-alerts' };
    case 'alerts': return { type: 'alerts', ...(word(action.alertId) ? { alertId: action.alertId } : {}) };
    case 'market': return word(action.symbol) && action.symbol ? { type: 'market', symbol: action.symbol } : undefined;
    case 'map': return word(action.workspaceId) && action.workspaceId ? { type: 'map', workspaceId: action.workspaceId } : undefined;
    case 'hub': return { type: 'hub', ...(word(action.owner) ? { owner: action.owner } : {}), ...(word(action.app) ? { app: action.app } : {}), ...(word(action.place) ? { place: action.place } : {}), ...(word(action.item) ? { item: action.item } : {}), ...(plain(action.mailSource) && word(action.mailSource.messageId) && typeof action.mailSource.mailboxKey === 'string' && /^[a-f0-9]{64}$/.test(action.mailSource.mailboxKey) ? { mailSource: { messageId: action.mailSource.messageId, mailboxKey: action.mailSource.mailboxKey } } : {}) };
    case 'screen': return word(action.feature) && action.feature ? { type: 'screen', feature: action.feature, title: word(action.title) ? action.title : '', ...(word(action.windowId) ? { windowId: action.windowId } : {}), ...(Object.keys(short(action.data)).length ? { data: short(action.data) } : {}) } : undefined;
    case 'open-window': return word(action.app) && action.app ? { type: 'open-window', app: action.app, title: word(action.title) ? action.title : '', data: short(action.data) } : undefined;
    case 'open-reader': { const article = short(action.data);
      return word(action.readerKey) && word(action.tabId) && action.readerKind === 'article' && word(article.link) && article.link ? { type: 'open-reader', readerKind: 'article', readerKey: action.readerKey, tabId: action.tabId, data: Object.fromEntries(READER.filter(key => key in article).map(key => [key, article[key]])) } : undefined; }
    default: return undefined;
  } })();
  return kept && JSON.stringify(kept).length <= MOST ? kept : kept?.type === 'open-window' ? { ...kept, data: {} } : undefined;
}
