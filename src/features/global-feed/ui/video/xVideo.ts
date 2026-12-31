import type { XPost } from '../../../external-apps/ui/client';
import type { VideoItem } from '../../shared/videoFeed';

const seconds = (ms?: number) => ms === undefined ? undefined : `PT${Math.max(1, Math.round(ms / 1000))}S`;
/** An X post with a playable video as the shared video record, so the same card, player and detail show it. It is read
 * through the operator's X connection and is not retained by viewing it; saving it uses the X evidence review. */
export function xPostVideo(post: XPost): VideoItem | null {
  const media = post.media.find((item) => (item.type === 'video' || item.type === 'animated_gif') && item.videoUrl);
  if (!media?.videoUrl) return null;
  const firstLine = post.text.split('\n').find((line) => line.trim())?.trim() || 'Video post';
  const handle = post.author.username ? `@${post.author.username}` : undefined;
  const observedAt = new Date().toISOString();
  return {
    schema: 'gods-eye.video.v1', key: `video:x:${post.id}`, platform: 'x', platformId: post.id, url: post.url,
    title: firstLine.length > 140 ? (firstLine.match(/^.{20,140}?[.!?](?=\s|$)/)?.[0] || firstLine) : firstLine, description: post.text, hashtags: post.hashtags,
    ...(media.previewImageUrl ? { thumbnail: media.previewImageUrl } : {}),
    channel: { id: post.author.username || handle || 'x', name: post.author.name || handle || 'X account', url: post.author.username ? `https://x.com/${post.author.username}` : post.url },
    publishedAt: post.createdAt || '', live: 'none', ...(seconds(media.durationMs) ? { duration: seconds(media.durationMs) } : {}),
    stats: { ...(media.viewCount !== undefined ? { views: media.viewCount } : {}), ...(post.publicMetrics?.likeCount !== undefined ? { likes: post.publicMetrics.likeCount } : {}),
      ...(post.publicMetrics?.replyCount !== undefined ? { comments: post.publicMetrics.replyCount } : {}), observedAt, source: 'X API v2 (your connection)' },
    media: { kind: 'mp4', url: media.videoUrl }, categories: [], source: 'X API v2 (your connection)', licence: 'platform-terms',
  };
}
