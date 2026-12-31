import type { BlueskyFeed, BlueskyPost } from './blueskyFeed';

/** Bluesky and X as one shelf (owner, 23 Dec 2026). A publisher stands in the lists once, and a story that it posted on
 * both networks is shown once: the post that more people answered stays. */
export type Network = 'bluesky' | 'x';
/** `networks` of a request: "bluesky", "x", both, or "all" (every network that is on). Without it: Bluesky. */
export function networksOf(value: unknown, xOn: boolean): Network[] {
  const asked = String(value || 'bluesky').split(',');
  if (asked.includes('all')) return xOn ? ['bluesky', 'x'] : ['bluesky'];
  return (['bluesky', 'x'] as const).filter((network) => asked.includes(network));
}
const said = (post: BlueskyPost) => post.text.replace(/https?:\/\/\S+/g, '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 90);
const engaged = (post: BlueskyPost) => post.replies + post.reposts + post.likes / 4;

export function joinNetworks(bluesky: BlueskyFeed | null, x: BlueskyFeed | null): BlueskyFeed | null {
  if (!bluesky || !x) return bluesky || x;
  // Each network's figures are weighed against its own usual figures: X has many more readers.
  const usual = (posts: BlueskyPost[]) => posts.reduce((sum, post) => sum + engaged(post), 0) / Math.max(1, posts.length) || 1;
  const left = bluesky.pool || bluesky.posts, right = x.pool || x.posts, usualLeft = usual(left), usualRight = usual(right), held = new Map<string, BlueskyPost>(), out = new Set<BlueskyPost>(left);
  for (const post of left) { const words = said(post); if (words.length >= 24) held.set(`${post.publisher}|${words}`, post); }
  for (const post of right) {
    const words = said(post), same = words.length >= 24 ? held.get(`${post.publisher}|${words}`) : undefined;
    if (!same) { out.add(post); continue; }
    if (engaged(post) / usualRight > engaged(same) / usualLeft) { out.delete(same); out.add(post); }
  }
  const accounts = new Map(bluesky.accounts.map((account) => [account.publisher, account]));
  for (const account of x.accounts) {
    const known = accounts.get(account.publisher);
    // A publisher that answers on one network answers; only silence on both is named.
    if (!known) accounts.set(account.publisher, account);
    else { const { error, ...rest } = known; accounts.set(account.publisher, { ...rest, count: known.count + account.count, ...(known.avatar || account.avatar ? { avatar: known.avatar || account.avatar } : {}), ...(error && account.error ? { error } : {}) }); }
  }
  return { ...bluesky, posts: [], pool: [...out].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), accounts: [...accounts.values()], retrievedAt: bluesky.retrievedAt < x.retrievedAt ? bluesky.retrievedAt : x.retrievedAt };
}
