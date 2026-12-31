import { noJson } from '../../../../shared/noJson';
import type { VideoComments, VideoItem } from '../../shared/videoFeed';
import { speechFrom } from '../../../../platform/speech/client/speechClient';

/** One client for every video surface (Global Feed Watch, the YouTube app view in External Apps): the same routes,
 * so both read the same records and the same Memory IDs. */
export type ChannelState = { id: string; name: string; state: 'ok' | 'unavailable' };
export type Enrichment = { state: 'applied' | 'no_key' | 'failed'; message?: string };
export type VideoRead = { category: string; retrievedAt: string; items: VideoItem[]; channels: ChannelState[]; enrichment?: Enrichment; memory: { sourceId: string } | null; page?: number; pages?: number; total?: number;
  /** Channels are still being read, or a closed one is asked again soon: how long to wait before asking once more. */
  askAgainMs?: number };
export type VideoStatus = { youtube: { keyConfigured: boolean; quota: { day: string; used: number; budget: number }; setting: string; limits?: { min: number; max: number; defaultUnits: number } } };
export type CommentsRead = VideoComments & { objectId: string | null };

async function json<T>(response: Response, fallback: string): Promise<T> {
  const body = await response.json().catch(noJson);
  if (!response.ok) throw Object.assign(Error(body?.error || fallback), { problem: body?.problem as string | undefined });
  return body as T;
}

export const readVideos = (category: string, refresh: boolean, signal?: AbortSignal, page = 0) =>
  fetch(`/api/global-feed/videos?category=${encodeURIComponent(category)}${page ? `&page=${page}` : ''}${refresh ? '&refresh=1' : ''}`, { credentials: 'same-origin', signal })
    .then((response) => json<Partial<VideoRead>>(response, 'Videos are unavailable right now.'))
    // A short or older answer must not take Watch down with it (6 Dec 2026: a missing channel list crashed Global Feed).
    .then((body): VideoRead => ({ ...body, category: typeof body.category === 'string' ? body.category : category, retrievedAt: typeof body.retrievedAt === 'string' ? body.retrievedAt : '',
      items: Array.isArray(body.items) ? body.items : [], channels: Array.isArray(body.channels) ? body.channels : [], memory: body.memory ?? null }));

export const readVideoComments = (videoId: string, signal?: AbortSignal) =>
  fetch(`/api/global-feed/videos/${encodeURIComponent(videoId)}/comments`, { credentials: 'same-origin', signal })
    .then((response) => json<CommentsRead>(response, 'Comments are unavailable right now.'));

export const readVideoDetails = (videoId: string, signal?: AbortSignal) =>
  fetch(`/api/global-feed/videos/${encodeURIComponent(videoId)}/details`, { credentials: 'same-origin', signal, cache: 'no-store' })
    .then((response) => json<VideoItem>(response, 'Video details are unavailable.'));

export const saveVideoLink = (videoId: string) =>
  fetch(`/api/global-feed/videos/${encodeURIComponent(videoId)}/save`, { method: 'POST', credentials: 'same-origin' })
    .then((response) => json<{ objectId: string }>(response, 'The video link was not saved.'));

export const readVideoStatus = (signal?: AbortSignal) =>
  fetch('/api/global-feed/videos/status', { credentials: 'same-origin', signal }).then((response) => json<VideoStatus>(response, 'Video status is unavailable.'));

/** Saves the key in the app's local key store (the same store as every other provider key) and then checks it with
 * one real request, so "connected" means YouTube answered. */
export async function saveYoutubeKey(key: string) {
  await fetch('/api/config/keys', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ updates: { YOUTUBE_API_KEY: key.trim() } }) })
    .then((response) => json(response, 'The key was not saved.'));
  return checkYoutubeKey();
}
export const checkYoutubeKey = () => fetch('/api/global-feed/videos/youtube-key/check', { method: 'POST', credentials: 'same-origin' })
  .then((response) => json<{ ok: true; quota: VideoStatus['youtube']['quota'] }>(response, 'YouTube did not accept the key.'));

/** A local transcript of a short X clip, made on this computer; not saved. */
export const transcribeClip = (url: string, signal?: AbortSignal) => fetch('/api/global-feed/videos/transcribe', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }), signal })
  .then((response) => speechFrom<{ text: string; provider: string; madeAt: string }>(response, 'The clip could not be transcribed.', signal));

/** Followed channels and search (owner, 24 Nov 2026), shared by Watch and External Apps → YouTube. */
export type FollowedChannel = { id: string; name: string; categories: string[]; addedAt: string; liveChannel?: boolean };
export type ChannelList = { curated: Array<{ id: string; name: string; categories: string[]; liveChannel?: boolean }>; followed: FollowedChannel[] };
export const readChannels = (signal?: AbortSignal) => fetch('/api/global-feed/videos/channels', { credentials: 'same-origin', signal }).then((response) => json<ChannelList>(response, 'Channels are unavailable.'));
export const addChannel = (input: string, category: string) => fetch('/api/global-feed/videos/channels', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input, category }) })
  .then((response) => json<{ channel: FollowedChannel; videos: number }>(response, 'The channel was not added.'));
export const removeChannel = (id: string) => fetch(`/api/global-feed/videos/channels/${encodeURIComponent(id)}`, { method: 'DELETE', credentials: 'same-origin' })
  .then((response) => json<{ removed: true }>(response, 'The channel was not removed.'));
/** YouTube's own search filters (official Data API): what to find, the order, and video-only filters. */
export type SearchFilters = { type: 'video' | 'channel' | 'playlist'; order: 'relevance' | 'date' | 'viewCount' | 'rating'; duration: 'any' | 'short' | 'medium' | 'long';
  date: 'any' | 'hour' | 'today' | 'week' | 'month' | 'year'; live: 'any' | 'live' | 'upcoming' | 'completed'; captions: boolean; hd: boolean };
export const DEFAULT_FILTERS: SearchFilters = { type: 'video', order: 'relevance', duration: 'any', date: 'any', live: 'any', captions: false, hd: false };
export type ChannelResult = { id: string; name: string; description: string; thumbnail?: string; url: string };
export type PlaylistResult = { id: string; title: string; description: string; thumbnail?: string; channel: { id: string; name: string }; url: string };
export type SearchRead = { query: string; scope: 'youtube' | 'collected'; items: VideoItem[]; channels?: ChannelResult[]; playlists?: PlaylistResult[]; nextPageToken?: string | null;
  totalResults?: number | null; options?: SearchFilters; quota?: VideoStatus['youtube']['quota']; note?: string };
export const searchYoutube = (query: string, filters: SearchFilters = DEFAULT_FILTERS, pageToken?: string, signal?: AbortSignal) => {
  const params = new URLSearchParams({ q: query, type: filters.type, order: filters.order, duration: filters.duration, date: filters.date, live: filters.live,
    ...(filters.captions ? { captions: '1' } : {}), ...(filters.hd ? { hd: '1' } : {}), ...(pageToken ? { pageToken } : {}) });
  return fetch(`/api/global-feed/videos/search?${params}`, { credentials: 'same-origin', signal }).then((response) => json<SearchRead>(response, 'Search is unavailable right now.'));
};
export const readPlaylist = (id: string, pageToken?: string, signal?: AbortSignal) => fetch(`/api/global-feed/videos/playlist/${encodeURIComponent(id)}${pageToken ? `?pageToken=${encodeURIComponent(pageToken)}` : ''}`, { credentials: 'same-origin', signal })
  .then((response) => json<{ id: string; items: VideoItem[]; nextPageToken: string | null; totalResults: number | null; quota: VideoStatus['youtube']['quota'] }>(response, 'That playlist did not answer.'));
export const saveYoutubeBudget = (dailyUnits: number) => fetch('/api/global-feed/videos/budget', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dailyUnits }) })
  .then((response) => json<{ quota: VideoStatus['youtube']['quota'] }>(response, 'The allowance was not saved.'));
/** Videos the operator saw or played join Unified Memory; nothing else does (owner, 24 Nov 2026). */
export const VIDEO_SEEN_ENDPOINT = '/api/global-feed/videos/seen';
export const readChannelVideos = (id: string, signal?: AbortSignal) => fetch(`/api/global-feed/videos/channel/${encodeURIComponent(id)}`, { credentials: 'same-origin', signal })
  .then((response) => json<{ channel: { id: string; name: string }; state: 'ok' | 'unavailable'; items: VideoItem[] }>(response, 'That channel did not answer.'));
