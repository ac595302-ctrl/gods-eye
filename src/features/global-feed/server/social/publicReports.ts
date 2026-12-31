import { createHash } from 'node:crypto';
import { freshGroundReport, safePublicSocialReport } from '../../../../shared/groundReports';
import type { BlueskyPost } from './blueskyFeed';

/** Public publisher reads only. Keep one bounded foreground-friendly batch in
 * flight. Only a successful canonical receipt suppresses the next attempt. */
export function publicReportIntake(
  retain: (posts: BlueskyPost[]) => Promise<Map<string,string>>,
  alert: (posts: BlueskyPost[]) => void,
  now = Date.now,
  matchesAlert?: (post: BlueskyPost) => boolean,
) {
  const seen = new Map<string,string>(), pending = new Map<string,{ post: BlueskyPost; revision: string }>();
  let draining = false;
  async function drain() {
    try {
      while (pending.size) {
        await new Promise<void>(resolve => setImmediate(resolve));
        const batch = [...pending.values()].slice(0, 16);
        try {
          const ids = await retain(batch.map(row => row.post));
          const acknowledged: BlueskyPost[] = [];
          for (const {post,revision} of batch) {
            const objectId = ids.get(post.id);
            if (!objectId) continue;
            seen.set(post.id,revision);
            acknowledged.push({ ...post, objectId });
          }
          if (acknowledged.length) alert(acknowledged);
          while (seen.size > 4000) seen.delete(seen.keys().next().value!);
        } catch { console.warn('Public reports could not be processed. Retrying unacknowledged posts on the next read.'); }
        finally {
          for (const row of batch) if (pending.get(row.post.id) === row) pending.delete(row.post.id);
        }
      }
    } finally { draining = false; }
  }
  return (posts: BlueskyPost[]) => {
    const at = now();
    const recent = posts.filter(post => {
      const age = at - Date.parse(post.createdAt);
      return age >= 0 && age <= 3 * 3600_000 && !post.answers && !post.repostedBy && safePublicSocialReport(post.text);
    });
    for (const post of recent) {
      if (pending.size >= 160) break;
      if (!matchesAlert?.(post) && !freshGroundReport(post.text, post.createdAt, at) && !/^(?:🔴\s*)?(?:#?breaking(?: news)?|urgent|just in)\b/i.test(post.text.trim())) continue;
      const revision = createHash('sha256').update(post.text).digest('hex');
      if (seen.get(post.id) !== revision && pending.get(post.id)?.revision !== revision) pending.set(post.id, {post, revision});
    }
    if (pending.size && !draining) { draining = true; void drain(); }
  };
}
