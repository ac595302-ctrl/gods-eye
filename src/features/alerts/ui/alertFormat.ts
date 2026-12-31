import { isPost, timeBetween } from '../shared/firstReports';
import type { Alert, AlertSource } from '../shared/alertTypes';
import { headlineShingles, shingleSimilarity } from '../shared/alertRanking';
import { normalizeCanonicalNewsPublisher } from '../../global-feed/runtime/canonical-news/canonicalNewsIdentity';

/** Small, shared wording for the Alerts window: whole words, no cut text. */
export function relativeTime(value: string | null | undefined, now = Date.now()): string {
  if (!value) return '';
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return '';
  const minutes = Math.round((now - time) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function clockTime(value: string): string {
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
}

/** Alerts raised before 22 Dec 2026 name publishers by the store's key ("kcbx-org"): the name comes from the alert's own
 * reports, else the key reads as the address it was made from. */
export function publisherWords(text: string, sources: Alert['sources']): string {
  const known = new Map(sources.map(source => [normalizeCanonicalNewsPublisher(source.publisher), source.publisher]));
  return text.replace(/(?<=[:,]\s|and\s)[a-z0-9]+(?:-[a-z0-9]+)*(?=[,.\s])/g, key => known.get(key) || key.replace(/-(co-uk|com-au|org|com|net|gov|edu|info|news|io|tv|ca|de|fr|eu)$/, end => `.${end.slice(1).replace('-', '.')}`));
}

/** The first reason of an alert for its line in the list: whole, but without the names of the publishers, which stand in the
 * opened alert. */
export function shortReason(alert: Pick<Alert, 'signals' | 'sources' | 'first'>): string {
  if (alert.first && alert.signals[0]?.id === 'first-report') {
    const { at, publisher } = alert.first, accounts = new Set(alert.sources.filter(isPost).map(source => source.publisher)).size, who = `${accounts} account${accounts === 1 ? '' : 's'} on X`;
    return !publisher ? `${who}. No publisher yet, not confirmed.` : Date.parse(publisher.at) > Date.parse(at) ? `${who}, ${timeBetween(at, publisher.at)} before ${publisher.name}.` : `${who}. ${publisher.name} had it before.`;
  }
  const first = alert.signals[0];
  if (!first) return '';
  const names = /^(.*?(?:carry this story|carry one shared text|carries this story)[^:]*):\s/.exec(first.text);
  if (!names) return publisherWords(first.text, alert.sources);
  const all = Number(/^\d+/.exec(first.text)?.[0]), own = first.count ?? all;
  return `${names[1]}.${own > 1 && own < all ? ` ${own} of them wrote their own report.` : ''}`;
}
/** How many sources an alert stands on: the independent ones when the ranking counted them, else its publishers. */
export function sourceCountOf(alert: Pick<Alert, 'signals' | 'sources'>): number {
  return alert.signals.find(signal => signal.id === 'corroboration')?.count ?? new Set(alert.sources.map(source => source.publisher)).size;
}
/** The reports with the same headline, or nearly the same, stand together: one headline, then who printed it. The order
 * of the first report of each group is kept. */
export function reportGroups(sources: AlertSource[]): Array<{ title: string; sources: AlertSource[] }> {
  const groups: Array<{ title: string; sources: AlertSource[]; words: Set<string> }> = [];
  for (const source of sources) {
    const words = headlineShingles(source.title), same = source.title.trim().toLowerCase();
    const group = groups.find(item => item.title.trim().toLowerCase() === same || (words.size >= 4 && item.words.size >= 4 && shingleSimilarity(words, item.words) >= 0.6));
    if (group) group.sources.push(source); else groups.push({ title: source.title, sources: [source], words });
  }
  return groups.map(({ title, sources: found }) => ({ title, sources: found }));
}

/** What an alert stands on: publishers' reports, posts on X, or both. */
export function standsOn(alert: Pick<Alert, 'sources' | 'sourceCount'>): string {
  const posts = alert.sources.filter(isPost).length, others = alert.sourceCount - posts, postWords = `${posts} post${posts === 1 ? '' : 's'} on X`;
  return !posts ? reports(alert.sourceCount) : others > 0 ? `${reports(others)}, ${postWords}` : postWords;
}
export const reports = (count: number) => `${count} report${count === 1 ? '' : 's'}`;
export const alertOrigin = (alert: Pick<Alert, 'kind' | 'ruleName'>) => alert.kind === 'developing' ? alert.ruleName || 'Developing story' : alert.kind === 'desk' ? `Desk rule · ${alert.ruleName}` : alert.kind === 'dataset' ? `Data rule · ${alert.ruleName}` : alert.kind === 'first' ? `First report from X${alert.ruleName ? ` · ${alert.ruleName}` : ''}` : alert.kind === 'filing' ? `Filing${alert.ruleName ? ` · ${alert.ruleName}` : ''}` : alert.ruleName || 'Rule';

const ACTION_WORDS: Record<string, string> = {
  created: 'opened it', upgraded: 'raised it', lowered: 'moved it down', seen: 'read it', handled: 'marked it handled', dismissed: 'dismissed it', snoozed: 'snoozed it',
  reopened: 'reopened it', important: 'marked it important', 'not-important': 'marked it not important', delivered: 'delivered it', 'handed-off': 'handed it off',
};
export const actionWords = (action: string) => ACTION_WORDS[action] || action;
