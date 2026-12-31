import type { VideoItem } from './videoFeed';

export const YOUTUBE_RSS_SOURCE = 'YouTube channel feed';
export const YOUTUBE_REFERENCE_SOURCE = 'Saved YouTube link';
export const YOUTUBE_PREVIEW_MS = 10 * 60_000;
export const YOUTUBE_UPLOADS_MS = 60 * 60_000;

/** Only an unmodified, independently read Atom listing can supply durable video evidence. */
export function isYoutubeRss(item: VideoItem): boolean {
  return item.platform === 'youtube' && item.source === YOUTUBE_RSS_SOURCE && !item.apiObservation &&
    !item.comments && !item.liveDetails && !item.duration && !item.embeddable && item.live === 'unknown' &&
    (!item.stats || item.stats.source === YOUTUBE_RSS_SOURCE);
}

/** Stable, user-selected locator. No publisher claims or API observations are represented here. */
export function youtubeReference(id: string): VideoItem {
  return { schema: 'gods-eye.video.v1', key: `video:youtube:${id}`, platform: 'youtube', platformId: id,
    url: `https://www.youtube.com/watch?v=${id}`, title: `YouTube video ${id}`, description: '', hashtags: [],
    channel: { id: '', name: 'YouTube', url: '' }, publishedAt: '', live: 'unknown', categories: [],
    source: YOUTUBE_REFERENCE_SOURCE, licence: 'platform-terms', retention: 'reference' };
}

/** Model/report handoffs can preserve a source link without copying the temporary provider payload. */
export function videoForResearch(item: VideoItem): VideoItem {
  return item.platform === 'youtube' && !isYoutubeRss(item) ? { ...youtubeReference(item.platformId), objectId: item.objectId } : item;
}
