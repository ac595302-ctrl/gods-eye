import { isPost, timeBetween } from '../shared/firstReports';
import type { Alert, AlertSource } from '../shared/alertTypes';
import { ALERT_TIER_LABEL, headlineShingles, shingleSimilarity } from '../shared/alertRanking';
import { normalizeCanonicalNewsPublisher } from '../../global-feed/runtime/canonical-news/canonicalNewsIdentity';

/** Small, shared wording for the Alerts window: whole words, no cut text. */
export function relativeTime(value: string | null | undefined, now = Date.now()): string {
  if (!value) return '';
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return '';
  if (time > now) return clockTime(value);
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function clockTime(value: string): string {
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) : '';
}

export const inboxTier = { ...ALERT_TIER_LABEL, interrupt: 'High priority' };

/** The card is an excerpt. The evidence list and source link keep the supplied wording. */
export function alertExcerpt(title: string, limit = 114) {
  const text = title.replace(/\s+/g, ' ').trim().replace(/\bat(?=\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?\b)/gi, '$& ');
  const chars = Array.from(text);
  if (chars.length <= limit) return text;
  const start = chars.slice(0, limit).join('');
  const clause = Math.max(start.lastIndexOf(' and '), start.lastIndexOf(', '), start.lastIndexOf(' for '));
  const space = clause >= limit * 0.65 ? clause : start.lastIndexOf(' ');
  return (space > limit / 2 ? start.slice(0, space) : start).trimEnd() + '…';
}

export const networkOf = (source: AlertSource) => source.socialPost?.platform || (source.articleId.startsWith('bluesky:') ? 'bluesky' : 'x');
export const accountOf = (source: AlertSource) => '@' + (source.socialPost?.handle || source.publisher.replace(/ on (?:X|Bluesky)$/i, '')).replace(/^@/, '');

export function evidenceOf(sources: AlertSource[]) {
  const seen = new Set<string>(), accounts = new Map<string, AlertSource>(), publishers = new Set<string>();
  const listed = sources.filter(source => {
    const id = source.socialPost?.postId ? networkOf(source) + ':' + source.socialPost.postId : source.articleId;
    if (seen.has(id)) return false;
    seen.add(id);
    if (isPost(source)) accounts.set(networkOf(source) + ':' + accountOf(source).toLowerCase(), source);
    else publishers.add(normalizeCanonicalNewsPublisher(source.publisher) || source.publisher);
    return true;
  });
  const posts = listed.filter(isPost);
  return { listed, posts, accounts: [...accounts.values()], publishers: publishers.size };
}

/** Older records substituted receipt time for unknown publication time. Require
 * the publisher's own matching timestamp before comparing it with a post. */
export function publisherTime(alert: Pick<Alert, 'first' | 'sources'>) {
  const publisher = alert.first?.publisher;
  if (!publisher?.at) return null;
  const source = alert.sources.find(item => !isPost(item) && item.url === publisher.url);
  return source && source.publishedAt === publisher.at && validPublication(source) ? publisher.at : null;
}
export function validPublication(source: AlertSource) {
  return !!source.publishedAt && Date.parse(source.publishedAt) <= Date.parse(source.addedAt)
    && /T\d\d:\d\d/.test(source.publishedAt);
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
    const count = evidenceOf(alert.sources).accounts.length;
    const who = `${count} account${count === 1 ? '' : 's'} on X`;
    const published = publisherTime(alert);
    if (!published || !alert.first.publisher) return who;
    const { at, publisher } = alert.first;
    const delta = Date.parse(published) - Date.parse(at);
    return Math.abs(delta) < 60_000 ? who : `${who}, ${delta > 0 ? timeBetween(at, published) : timeBetween(published, at)} ${delta > 0 ? 'before' : 'after'} ${publisher.name}.`;
  }
  const first = alert.signals[0];
  if (!first) return '';
  const names = /^(.*?(?:carry this story|carry one shared text|carries this story)[^:]*):\s/.exec(first.text);
  if (!names) return publisherWords(first.text, alert.sources);
  const all = Number(/^\d+/.exec(first.text)?.[0]), own = first.count ?? all;
  return `${names[1]}.${own > 1 && own < all ? ` ${own} of them wrote their own report.` : ''}`;
}
/** The reports with the same headline, or nearly the same, stand together: one headline, then who printed it. The order
 * of the first report of each group is kept. */
export function reportGroups(sources: AlertSource[]): Array<{ title: string; sources: AlertSource[] }> {
  const groups: Array<{ title: string; sources: AlertSource[]; words: Set<string> }> = [];
  for (const source of sources) {
    if (isPost(source)) { groups.push({ title: source.title, sources: [source], words: new Set() }); continue; }
    const words = headlineShingles(source.title), same = source.title.trim().toLowerCase();
    const group = groups.find(item => !isPost(item.sources[0]) && (item.title.trim().toLowerCase() === same || (words.size >= 4 && item.words.size >= 4 && shingleSimilarity(words, item.words) >= 0.6)));
    if (group) group.sources.push(source); else groups.push({ title: source.title, sources: [source], words });
  }
  return groups.map(({ title, sources: found }) => ({ title, sources: found }));
}

/** What an alert stands on: publishers' reports, posts on X, or both. */
export function standsOn(alert: Pick<Alert, 'sources' | 'sourceCount'>): string {
  const { posts, listed } = evidenceOf(alert.sources);
  const x = posts.filter(source => networkOf(source) === 'x').length;
  const count = (n: number, network: string) => n ? `${n} post${n === 1 ? '' : 's'} on ${network}` : '';
  return [listed.length > posts.length ? reports(listed.length - posts.length) : '', count(x, 'X'), count(posts.length - x, 'Bluesky')].filter(Boolean).join(', ') || 'No reports listed';
}
export const reports = (count: number) => `${count} report${count === 1 ? '' : 's'}`;
export const alertOrigin = (alert: Pick<Alert, 'kind' | 'ruleName'>) => alert.kind === 'developing' ? alert.ruleName || 'Developing story' : alert.kind === 'desk' ? `Desk rule · ${alert.ruleName}` : alert.kind === 'dataset' ? `Data rule · ${alert.ruleName}` : alert.kind === 'first' ? `Public posts on X${alert.ruleName ? ` · ${alert.ruleName}` : ''}` : alert.kind === 'filing' ? `Filing${alert.ruleName ? ` · ${alert.ruleName}` : ''}` : alert.ruleName || 'Rule';

const ACTION_WORDS: Record<string, string> = {
  created: 'opened it', upgraded: 'raised it', lowered: 'moved it down', seen: 'read it', handled: 'marked it handled', dismissed: 'dismissed it', snoozed: 'snoozed it',
  reopened: 'reopened it', important: 'marked it important', 'not-important': 'marked it not important', delivered: 'delivered it', 'handed-off': 'handed it off',
};
export const actionWords = (action: string) => ACTION_WORDS[action] || action;
