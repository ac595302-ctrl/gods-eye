import type { RedditPost } from '../../../external-apps/ui/redditClient';
import type { VideoItem } from '../../shared/videoFeed';

/** A Reddit post with Reddit-hosted video as the shared video record. It is read through the operator's Reddit
 * connection and is not retained by viewing it. */
export function redditPostVideo(post: RedditPost): VideoItem | null {
  if (!post.videoHlsUrl && !post.videoMp4Url) return null;
  const observedAt = new Date().toISOString();
  const media: VideoItem['media'] = post.videoHlsUrl
    ? { kind: 'hls', url: post.videoHlsUrl, ...(post.videoMp4Url ? { fallbackMp4: post.videoMp4Url, fallbackSilent: post.videoHasAudio !== false } : {}) }
    : { kind: 'mp4', url: post.videoMp4Url! };
  return {
    schema: 'gods-eye.video.v1', key: `video:reddit:${post.id}`, platform: 'reddit', platformId: post.id, url: post.sourceUrl,
    title: post.title, description: post.text, hashtags: [], ...(post.previewUrl || post.thumbnailUrl ? { thumbnail: post.previewUrl || post.thumbnailUrl } : {}),
    channel: { id: post.subreddit || 'reddit', name: post.subreddit ? `r/${post.subreddit}` : 'Reddit', url: post.subreddit ? `https://www.reddit.com/r/${post.subreddit}/` : post.sourceUrl },
    publishedAt: post.createdAt || '', live: 'none', ...(post.videoDurationSeconds ? { duration: `PT${post.videoDurationSeconds}S` } : {}),
    stats: { ...(post.score !== undefined ? { likes: Math.max(0, post.score) } : {}), ...(post.commentCount !== undefined ? { comments: post.commentCount } : {}), observedAt, source: 'Reddit API (your connection)' },
    media, categories: [], source: 'Reddit API (your connection)', licence: 'platform-terms',
  };
}
