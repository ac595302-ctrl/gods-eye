import { groupCoverageStories } from '../../runtime/sources-review/newsCoverageLens';
import type { Article } from '../../../../store/useNewsStore';
import { sentencesWithin } from '../../../../shared/wordLines';
import { balance, PER_SIDE, type BlueskyPost, type Lean } from './blueskyFeed';

/** The arrangements of the posts that Social has read (owner, 20 Dec 2026: the approved drawing). No provider is read
 * and no model runs here: every figure is counted from the posts in hand.
 *  - balanced: the publishers' newest posts, left, centre, right in turn (the standard shelf);
 *  - talked: the same turn, each side led by the posts that people answered most, and the stories that more than one
 *    publisher posts about;
 *  - newest: the same number of posts from each side, newest first. */
export type SocialView = 'balanced' | 'talked' | 'newest';
export const SOCIAL_VIEWS: readonly SocialView[] = ['balanced', 'talked', 'newest'];
export type SocialStory = { id: string; title: string; url?: string; image?: string; publishers: number; sides: Lean[]; replies: number; posts: BlueskyPost[] };
const HOUR = 3_600_000, TALK_HOURS = 48;

/** What people did with a post, lowered as it ages, so yesterday's large thread does not hold today's first place. */
export const answered = (post: BlueskyPost, now: number) => (post.replies + post.reposts + (post.quotes || 0) + post.likes / 4 + 1) / (Math.max(0, now - Date.parse(post.createdAt)) / HOUR + 2) ** 0.8;

/** The same, measured against the usual figure of the post's own network: X has many times more readers than Bluesky, and
 * its posts would otherwise take every first place. */
export function answeredInTurn(posts: BlueskyPost[], now: number) {
  const totals = new Map<string, { sum: number; count: number }>(), score = new Map<BlueskyPost, number>();
  for (const post of posts) { const network = post.platform || 'bluesky', held = totals.get(network) || { sum: 0, count: 0 }, value = answered(post, now); score.set(post, value); held.sum += value; held.count += 1; totals.set(network, held); }
  const of = (post: BlueskyPost) => { const total = totals.get(post.platform || 'bluesky'); return (score.get(post) ?? answered(post, now)) / (total && total.sum > 0 ? total.sum / total.count : 1); };
  return (a: BlueskyPost, b: BlueskyPost) => of(b) - of(a);
}

const bigPicture = (post: BlueskyPost) => post.images?.[0]?.fullsize || post.link?.thumb || post.video?.thumbnail || post.image;
/** The picture over a story is a wide strip: a wide photo or an article's picture first, then a video's still, then a tall one. */
const storyPicture = (posts: BlueskyPost[]) => {
  const fit = (post: BlueskyPost) => { const photo = post.images?.[0]; return photo ? (photo.aspect || 1.5) >= 1.3 ? 0 : 2 : post.link?.thumb ? 0 : 1; };
  return posts.filter(bigPicture).map((post, index) => ({ post, order: fit(post) * 100 + index })).sort((a, b) => a.order - b.order).map(({ post }) => bigPicture(post))[0];
};
/** A headline that already exists: an article title from the group, else a whole first sentence. Never a cut one. */
function storyTitle(posts: BlueskyPost[]) {
  for (const post of posts) if (post.link?.title && post.link.title.length >= 18) return post.link.title;
  for (const post of posts) { const opening = sentencesWithin(post.text.replace(/\s*https?:\/\/\S+/g, ''), 150); if (opening) return opening; }
  return posts[0].text;
}

/** Stories that two or more publishers posted about in the last two days, most publishers first, then most sides, then
 * most replies. The grouping is Coverage Lens's own (shared words and headlines), so both name the same stories. */
export function discussedStories(pool: BlueskyPost[], now: number, limit = 4): SocialStory[] {
  const recent = pool.filter((post) => now - Date.parse(post.createdAt) <= TALK_HOURS * HOUR && post.text.trim());
  const byId = new Map(recent.map((post) => [post.id, post])), order = answeredInTurn(recent, now);
  const groups = groupCoverageStories(recent.map((post) => ({ id: post.id, source: post.publisher, title: post.link?.title || post.text.slice(0, 220),
    contentSnippet: `${post.text} ${post.link?.description || ''}`.slice(0, 400), pubDate: post.createdAt }) as unknown as Article));
  return groups.flatMap((group): SocialStory[] => {
    const posts = group.map((item) => byId.get(item.id)!), best = new Map<string, BlueskyPost>();
    for (const post of posts) { const held = best.get(post.publisher); if (!held || order(held, post) > 0) best.set(post.publisher, post); }
    if (best.size < 2) return [];
    const ranked = [...best.values()].sort(order);
    const sides = (['left', 'center', 'right'] as const).filter((lean) => ranked.some((post) => post.bias !== 'not rated' && post.lean === lean));
    // One post of each side first, so the two sides of a story stand next to each other.
    const first = sides.map((lean) => ranked.find((post) => post.bias !== 'not rated' && post.lean === lean)!);
    const ordered = [...first, ...ranked.filter((post) => !first.includes(post))];
    const withLink = ranked.filter((post) => post.link?.url);
    return [{ id: ranked[0].id, title: storyTitle(withLink.length ? [...withLink, ...ranked] : ranked), ...(withLink[0] ? { url: withLink[0].link!.url } : {}),
      ...(storyPicture(ranked) ? { image: storyPicture(ranked) } : {}), publishers: best.size, sides, replies: posts.reduce((sum, post) => sum + post.replies, 0), posts: ordered }];
  }).sort((a, b) => b.publishers - a.publishers || b.sides.length - a.sides.length || b.replies - a.replies).slice(0, limit);
}

/** The shelf in one arrangement. `without` leaves publishers out by name (the operator's own choice), on every network;
 * each side then still gives the same number of posts. */
export function arrange(pool: BlueskyPost[], view: SocialView, now: number, without: ReadonlySet<string> = new Set()) {
  const kept = without.size ? pool.filter((post) => !without.has(post.publisher)) : pool;
  const hasX = kept.some(post => post.platform === 'x');
  if (hasX && view === 'newest') return [...kept].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (view === 'talked') {
    const recent = kept.filter((post) => now - Date.parse(post.createdAt) <= TALK_HOURS * HOUR);
    const candidates = recent.length >= 30 ? recent : kept, order = answeredInTurn(candidates, now);
    const rated = candidates.filter(post => post.bias !== 'not rated'), unrated = candidates.filter(post => post.bias === 'not rated').sort(order);
    const balanced = balance(rated, PER_SIDE, order);
    if (!hasX) return balanced;
    // Incomplete provider coverage must remain readable. An unrated account is not a center account.
    const selected = balanced.length ? [...balanced] : [...rated].sort(order);
    for (const [index, post] of unrated.entries()) selected.splice(Math.min(selected.length, index * 4 + 3), 0, post);
    for (const network of ['x', 'bluesky'] as const) {
      const isNetwork = (post: BlueskyPost) => (post.platform || 'bluesky') === network;
      if (selected.slice(0, 18).some(isNetwork)) continue;
      const best = candidates.filter(isNetwork).sort(order)[0];
      if (best) {
        const existing = selected.indexOf(best);
        if (existing >= 0) selected.splice(existing, 1);
        selected.splice(Math.min(3, selected.length), 0, best);
      }
    }
    return selected;
  }
  const shelf = balance(kept, PER_SIDE);
  return view === 'newest' ? shelf.sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : shelf;
}

/** Hashtags in a set of posts, most used first: the topics a search can narrow to. */
export function topicsOf(posts: BlueskyPost[], limit = 8): Array<{ tag: string; count: number }> {
  const found = new Map<string, { tag: string; count: number }>();
  for (const post of posts) for (const tag of new Set((post.pieces || []).flatMap((piece) => piece.tag ? [piece.tag] : []))) {
    const key = tag.toLowerCase(), held = found.get(key);
    if (held) held.count += 1; else found.set(key, { tag, count: 1 });
  }
  return [...found.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)).slice(0, limit);
}

/** Posts in hand that carry every word of the question: in the text, the publisher, the handle, the link or a hashtag.
 * Words may be the start of a longer one, so results narrow while a person types. */
export function searchLoaded(pool: BlueskyPost[], query: string, limit = 60): BlueskyPost[] {
  const words = query.toLowerCase().replace(/[#@]/g, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return pool.filter((post) => { const text = `${post.text} ${post.publisher} ${post.handle} ${post.link?.title || ''} ${post.quote?.text || ''}`.toLowerCase(); return words.every((word) => text.includes(word)); }).slice(0, limit);
}
