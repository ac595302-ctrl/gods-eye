import type { VideoItem } from '../shared/videoFeed';
import { youtubeReference, YOUTUBE_RSS_SOURCE } from '../shared/youtubeRetention';
import type { Post } from './GlobalFeedBluesky';

/** A retained Memory record as the feed search and Timeline receive it (server: search/feedSearch.ts cardFor). */
export type RetainedCard = { id: string; title: string; summary?: string; url?: string; publishedAt?: string; source?: string; image?: string; meta?: Record<string, any> };

/** A retained video record back into the Watch player's shape (its Memory record stays the identity). */
export function videoFromCard(card: RetainedCard): VideoItem | null {
  const meta = card.meta || {};
  if (!meta.key || !meta.platform || !card.url) return null;
  if (meta.platform === 'youtube' && meta.videoRetention === 'link') return { ...youtubeReference(String(meta.platformId || '')), objectId: card.id };
  return { schema: 'gods-eye.video.v1', key: String(meta.key), platform: meta.platform, platformId: String(meta.platformId || ''), url: card.url, title: card.title, description: card.summary || '',
    hashtags: Array.isArray(meta.hashtags) ? meta.hashtags : [], thumbnail: card.image, channel: meta.channel || { id: '', name: card.source || '', url: '' }, publishedAt: card.publishedAt || '',
    live: meta.live || 'unknown', duration: meta.duration, stats: meta.stats, categories: Array.isArray(meta.categories) ? meta.categories : [], source: meta.videoRetention === 'rss' ? YOUTUBE_RSS_SOURCE : 'Unified Memory', ...(meta.videoRetention === 'rss' ? { retention: 'listing' as const } : {}), licence: 'platform-terms', objectId: card.id };
}
/** A retained post into the post view's shape; the view reads its conversation from the network again. */
export function postFromCard(card: RetainedCard): Post | null {
  const meta = card.meta || {}, author = meta.author || {};
  if (!meta.uri || !card.url) return null;
  return { id: String(meta.uri), url: card.url, handle: String(author.handle || ''), publisher: card.source || String(author.handle || 'Bluesky'), lean: meta.publisherRating?.lean || 'center', bias: meta.publisherRating?.bias || 'not rated',
    text: card.title, pieces: [{ text: card.title }], createdAt: card.publishedAt || '', ...(String(meta.uri).startsWith('x:') ? { platform: 'x' as const } : {}), likes: meta.stats?.likes || 0, reposts: meta.stats?.reposts || 0, replies: meta.stats?.replies || 0, author, objectId: card.id };
}

