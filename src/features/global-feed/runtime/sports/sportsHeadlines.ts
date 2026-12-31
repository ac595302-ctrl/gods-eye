/** Headlines on the Sports Desk (owner, 28 Nov 2026: "make headlines richer"). Pure rules shared by the desk and its
 * server: which league teams a headline names, which headlines are the same story from several publishers, and how a
 * team's current or next game reads. Deterministic text rules only, no model and no guessed identity: a team is named
 * when its full name or its listed short name appears as a capitalised word, and two items are one story when their
 * links match or their titles share most of their words. Copies from one publisher are one source, never two. */

export type HeadlineTeam = { id: string; name: string; shortName?: string; abbreviation?: string; logo?: string };
export type HeadlineItem = { id?: string; title: string; summary?: string; url?: string; source?: string; publishedAt?: string; imageUrl?: string };
export type HeadlineStory<T extends HeadlineItem = HeadlineItem> = { lead: T; others: T[]; publishers: string[] };
export type HeadlineMatchSide = { id: string; name: string; score?: string };
export type HeadlineMatch = { id: string; status: string; statusDetail?: string; startTime?: string; home: HeadlineMatchSide; away: HeadlineMatchSide };

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A short name too common as a plain word ("Heat", "Sun") still counts only capitalised and whole. */
const named = (text: string, name: string) => name.trim().length >= 3 && new RegExp(`(^|[^A-Za-z0-9])${escape(name.trim())}($|[^A-Za-z0-9])`).test(text);

/** League teams the text names, in the order they first appear; at most `limit`. */
export function teamsNamed<T extends HeadlineTeam>(text: string, teams: readonly T[], limit = 3): T[] {
  const found: Array<{ team: T; at: number }> = [];
  for (const team of teams) {
    const names = [team.name, team.shortName].filter((value): value is string => Boolean(value && value.trim()));
    if (!names.some((name) => named(text, name))) continue;
    const at = Math.min(...names.map((name) => { const index = text.indexOf(name); return index < 0 ? Infinity : index; }));
    found.push({ team, at });
  }
  return found.sort((a, b) => a.at - b.at).slice(0, limit).map((entry) => entry.team);
}

const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'at', 'with', 'from', 'by', 'as', 'is', 'are', 'after', 'vs', 'v', 'how', 'why', 'what', 'who']);
const words = (title: string) => new Set(title.toLowerCase().replace(/['’]s\b/g, '').split(/[^a-z0-9]+/).filter((word) => word.length > 1 && !STOP.has(word)));
const link = (url?: string) => String(url || '').replace(/^https?:\/\/(www\.)?/i, '').replace(/[?#].*$/, '').replace(/\/$/, '').toLowerCase();
const similar = (a: Set<string>, b: Set<string>) => {
  if (a.size < 3 || b.size < 3) return false;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  return shared / Math.min(a.size, b.size) >= 0.7 && shared / (a.size + b.size - shared) >= 0.5;
};

/** One story per event as reported: the first item leads; later items join it when the link matches or most title
 * words are shared. A second copy from the same publisher is dropped (one source, not corroboration). */
export function groupHeadlineStories<T extends HeadlineItem>(items: readonly T[]): HeadlineStory<T>[] {
  const stories: Array<HeadlineStory<T> & { keys: Array<{ link: string; words: Set<string> }> }> = [];
  for (const item of items) {
    if (!item?.title?.trim()) continue;
    const key = { link: link(item.url), words: words(item.title) };
    const story = stories.find((entry) => entry.keys.some((other) => (key.link && other.link === key.link) || similar(key.words, other.words)));
    if (!story) { stories.push({ lead: item, others: [], publishers: [item.source || ''].filter(Boolean), keys: [key] }); continue; }
    const publisher = item.source || '';
    if (publisher && story.publishers.includes(publisher)) continue;
    if (!publisher && key.link && story.keys.some((other) => other.link === key.link)) continue;
    story.others.push(item);
    if (publisher) story.publishers.push(publisher);
    story.keys.push(key);
  }
  return stories.map(({ keys: _keys, ...story }) => story);
}

/** An injury-list entry reports an injury or absence unless its status is plain "Active": the provider lists
 * activations and game notes there too (seen in the installed build, 28 Nov 2026: seven of eight NFL entries were
 * "Active"). Activations still appear in roster moves. A missing status is kept: it is not evidence of availability. */
export const reportsInjury = (status?: string) => !/^\s*active\s*$/i.test(status || '');

const phase = (match: HeadlineMatch) => /final|full time|\bft\b|ended|post/i.test(`${match.status} ${match.statusDetail || ''}`) ? 'post'
  : /scheduled|pre|tbd|postponed/i.test(match.status) ? 'pre' : 'in';

/** The team's game to show beside a headline: one in progress, else the next one, else the latest result. */
export function teamGame<T extends HeadlineMatch>(teamId: string, matches: readonly T[], now = Date.now()): { match: T; label: string; phase: 'pre' | 'in' | 'post' } | null {
  const mine = matches.filter((match) => match.home?.id === teamId || match.away?.id === teamId);
  const time = (match: T) => Date.parse(match.startTime || '') || 0;
  const live = mine.find((match) => phase(match) === 'in');
  const next = mine.filter((match) => phase(match) === 'pre' && (!time(match) || time(match) >= now - 6 * 3600_000)).sort((a, b) => time(a) - time(b))[0];
  const last = mine.filter((match) => phase(match) === 'post').sort((a, b) => time(b) - time(a))[0];
  const match = live || next || last;
  if (!match) return null;
  const home = match.home.id === teamId, own = home ? match.home : match.away, other = home ? match.away : match.home;
  const opponent = `${home ? 'vs' : 'at'} ${other.name}`;
  const which = phase(match);
  if (which === 'in') return { match, phase: which, label: `Live ${own.score ?? '0'}-${other.score ?? '0'} ${opponent}` };
  if (which === 'post') {
    const a = Number(own.score), b = Number(other.score);
    const result = Number.isFinite(a) && Number.isFinite(b) ? (a > b ? 'W' : a < b ? 'L' : 'D') : '';
    return { match, phase: which, label: `${result ? result + ' ' : ''}${own.score ?? ''}-${other.score ?? ''} ${opponent}`.trim() };
  }
  const start = time(match);
  const when = start ? new Date(start).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : 'Next';
  return { match, phase: which, label: `${when} ${opponent}` };
}
