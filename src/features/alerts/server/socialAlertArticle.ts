import crypto from 'node:crypto';
import type { BlueskyPost } from '../../global-feed/server/social/blueskyFeed';
import type { AlertArticle } from './alertRules';
import { safePublicSocialReport } from './breakingReports';

/** Maps a post already obtained through a public source into the alerts owner without a second provider request. */
export function publicSocialAlertArticle(post: BlueskyPost, now = Date.now()): AlertArticle | null {
  const platform = post.platform || 'bluesky';
  const date = Date.parse(post.createdAt), age = now - date;
  if (!post.id || !post.handle || post.sensitive || !post.text?.trim() || !Number.isFinite(date) || age < -300_000 || age > 3 * 3_600_000) return null;
  try {
    const url = new URL(post.url);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (platform === 'x' ? !/^(?:www\.)?(?:x|twitter)\.com$/i.test(url.hostname) : url.hostname !== 'bsky.app') return null;
  } catch { return null; }
  const text = post.text.replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text || !safePublicSocialReport(text)) return null;
  const source = platform === 'x' ? 'X' : 'Bluesky';
  const id = platform === 'x' ? `x:${post.id}` : `bluesky:${crypto.createHash('sha256').update(post.id).digest('hex')}`;
  const name = post.author?.displayName || post.publisher || post.handle;
  return { articleId: id, revisionId: id, title: text.slice(0, 500), summary: text.slice(0, 2200),
    publisher: `@${post.handle} on ${source}`, url: post.url, publishedAt: post.createdAt, topic: null,
    socialPost: { platform, postId: post.id, handle: post.handle, name, ...(post.objectId ? { objectId: post.objectId } : {}) } };
}
