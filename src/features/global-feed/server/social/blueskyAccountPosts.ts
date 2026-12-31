import type { BlueskyAccount } from './blueskyAccount';
import type { BlueskyPost } from './blueskyFeed';

// Account annotations are for answering the post on screen. Seeing its URI alone
// cannot confer public access. Reacquire the exact CID without credentials.
export function accountPosts(account: BlueskyAccount, fetchJson: (url: string, signal?: AbortSignal) => Promise<unknown>,
  label: (view: unknown) => BlueskyPost | null, retain: (posts: BlueskyPost[]) => void) {
  const held = new Map<string, BlueskyPost>(), pending = new Map<string, string>();
  let revision = account.version(), reading = false;
  const current = () => {
    const now = account.version();
    if (now !== revision) { held.clear(); pending.clear(); revision = now; }
    return revision;
  };
  const remember = (posts: BlueskyPost[], expected: string) => {
    account.requireVersion(expected);
    current();
    for (const post of posts) {
      held.delete(post.id);
      held.set(post.id, post);
      if (held.size > 600) held.delete(held.keys().next().value!);
    }
    return posts;
  };
  const find = (uri: string) => { current(); return held.get(uri); };
  const read = async () => {
    if (reading) return;
    reading = true;
    try {
      while (pending.size) {
        const expected = current();
        if (!pending.size) break;
        const batch = new Map([...pending].slice(0, 25));
        const query = new URLSearchParams();
        for (const id of batch.keys()) query.append('uris', id);
        try {
          const body = await fetchJson('https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts?' + query,
            AbortSignal.timeout(8000)) as { posts?: unknown[] } | null;
          if (current() !== expected) continue;
          const verified: BlueskyPost[] = [];
          for (const view of Array.isArray(body?.posts) ? body.posts.slice(0, 25) : []) {
            const post = label(view);
            if (post?.cid && batch.get(post.id) === post.cid && held.get(post.id)?.cid === post.cid) {
              verified.push(post);
              batch.delete(post.id);
              pending.delete(post.id);
            }
          }
          if (verified.length) retain(verified);
        } catch { /* No matching public evidence. Keep account-only data out of public Memory. */ }
        finally {
          if (current() === expected) {
            for (const [id, cid] of batch) if (pending.get(id) === cid) pending.delete(id);
          }
        }
      }
    } finally { reading = false; }
  };
  const verifySeen = (ids: string[]) => {
    current();
    for (const id of ids) {
      const post = held.get(id);
      if (pending.size < 125 && id.length <= 300 && id.startsWith('at://did:') && post?.cid) pending.set(id, post.cid);
    }
    if (pending.size) void read();
  };
  return { remember, find, verifySeen };
}
