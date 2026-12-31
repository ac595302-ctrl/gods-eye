/**
 * Search results group the same story told by several publishers (equity-thesis tester, 7 Dec 2026: "duplicate stories
 * not grouped in search results"). Deterministic and local: no model and no request. Two reports are one story when
 * their titles share at least three meaningful words and half of all their words and they were published within three days of each other; a
 * report without a date joins only on a near-identical title. The first report in rank order leads its group, so the
 * search's own order is kept. Grouping never merges records: every report stays listed and opens on its own.
 */
export type CoverageCandidate = { id: string; title: string; source?: string; pubDate?: string; link?: string; url?: string };
export type CoverageGroup<T extends CoverageCandidate> = { lead: T; also: T[] };

const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'over', 'after', 'about', 'amid', 'says', 'said', 'will', 'its', 'are', 'was', 'has', 'have', 'new', 'live', 'update', 'updates', 'report', 'reports']);
const DAY = 86_400_000;
const words = (title: string) => new Set(title.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').split(' ').filter((word) => (word.length >= 3 || /\d/.test(word)) && !STOP.has(word)));
const address = (item: CoverageCandidate) => { try { const url = new URL(item.link || item.url || ''); url.hash = ''; url.search = ''; return url.hostname.replace(/^www\./, '') + url.pathname.replace(/\/$/, ''); } catch { return ''; } };

/** Meaningful words two titles have in common, and their share of all the words of both (Jaccard). Numbers count as
 * words, so "Q3 2025" and "Q3 2026" are told apart. */
export function titleOverlap(a: string, b: string) {
  const left = words(a), right = words(b);
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return { shared, share: left.size && right.size ? shared / (left.size + right.size - shared) : 0 };
}

/** Titles that both carry numbers (a year, a quarter, a count, a day) must carry the same ones: "day 3" and "day 4"
 * of a strike are two reports. A title without numbers does not decide. */
function sameNumbers(a: string, b: string) {
  const left = [...words(a)].filter((word) => /\d/.test(word)).sort().join(' '), right = [...words(b)].filter((word) => /\d/.test(word)).sort().join(' ');
  return !left || !right || left === right;
}

export function sameStory(a: CoverageCandidate, b: CoverageCandidate) {
  const where = address(a);
  if (where && where === address(b)) return true;
  // At least three shared words: two short titles that share a name and one word are not one story.
  const { shared, share } = titleOverlap(a.title, b.title), at = Date.parse(a.pubDate || ''), bt = Date.parse(b.pubDate || '');
  if (shared < 3 || !sameNumbers(a.title, b.title)) return false;
  if (!Number.isFinite(at) || !Number.isFinite(bt)) return share >= 0.85;
  return share >= 0.5 && Math.abs(at - bt) <= 3 * DAY;
}

/** Groups in rank order; at most `limit` reports are compared (search pages are small). */
export function groupCoverage<T extends CoverageCandidate>(items: readonly T[], limit = 300): Array<CoverageGroup<T>> {
  const groups: Array<CoverageGroup<T>> = [];
  for (const item of items.slice(0, limit)) {
    const home = groups.find((group) => sameStory(group.lead, item));
    if (home) home.also.push(item); else groups.push({ lead: item, also: [] });
  }
  return groups;
}
