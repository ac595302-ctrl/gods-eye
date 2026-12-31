import type { VideoComment, VideoComments, VideoItem, VideoLiveState } from '../../shared/videoFeed';
import { chaptersIn, hashtagsIn } from '../../shared/videoFeed';

/** YouTube Data API v3 with the operator's own key (video plan batch 3). Official and read-only: `videos.list` gives live
 * state, schedule, audience, counts and duration (1 quota unit per 50 videos); `commentThreads.list` gives public
 * top-level comments (1 unit per call). The key comes from the local key store (Settings → keys, YOUTUBE_API_KEY) and
 * never leaves the server: it travels in Google's API-key header (never a URL) and is never sent to the page. */
/** `finalUrl`: the address after redirects, which the app's safe fetch reports (an HLS playlist resolves its parts against it). */
export type SafeFetch = (url: string, init: RequestInit, options: { timeoutMs: number; maxRedirects: number; signal?: AbortSignal }) => Promise<{ response: Response; finalUrl?: string }>;
export type YoutubeApiProblem = 'key_invalid' | 'api_disabled' | 'quota_exceeded' | 'comments_disabled' | 'not_found' | 'unavailable' | 'budget_reached';

const API = 'https://www.googleapis.com/youtube/v3';
/** The app's own daily ceiling by default, under YouTube's default 10,000 units, so other tools on the same key keep room.
 * The operator can raise it up to the key's 10,000 (owner, 24 Nov 2026: full YouTube search). */
export const DAILY_UNIT_BUDGET = 2000, MIN_DAILY_UNITS = 500, MAX_DAILY_UNITS = 10_000;

export class YoutubeApiError extends Error {
  constructor(readonly problem: YoutubeApiProblem, message: string) { super(message); this.name = 'YoutubeApiError'; }
}

/** Units spent today on YouTube's quota day (midnight Pacific time), held in this process. */
/** Optional persistence, so a restart does not forget the units already spent (YouTube's own counter does not reset). */
export type QuotaStore = { read(): { day: string; used: number } | null; write(value: { day: string; used: number }): void };
export function createQuotaLedger(now: () => number = Date.now, budget: () => number = () => DAILY_UNIT_BUDGET, store?: QuotaStore) {
  const saved = (() => { try { return store?.read() || null; } catch { return null; } })();
  let day = saved?.day || '', used = Number.isFinite(saved?.used) ? Math.max(0, saved!.used) : 0;
  const keep = () => { try { store?.write({ day, used }); } catch { /* the count still applies until restart */ } };
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(now());
  return {
    spend(units: number) {
      if (today() !== day) { day = today(); used = 0; }
      if (used + units > budget()) { keep(); throw new YoutubeApiError('budget_reached', `The app's YouTube allowance for today (${budget()} units) is used; it renews at midnight Pacific time. You can raise it in External Apps → YouTube → key.`); }
      used += units; keep();
    },
    status() { if (today() !== day) { day = today(); used = 0; } return { day, used, budget: budget() }; },
  };
}
export type QuotaLedger = ReturnType<typeof createQuotaLedger>;

const MESSAGES: Record<Exclude<YoutubeApiProblem, 'budget_reached'>, string> = {
  key_invalid: 'YouTube did not accept the API key. Check it in External Apps → YouTube.',
  api_disabled: 'The YouTube Data API is not enabled for this key\'s Google Cloud project. Enable it there, then try again.',
  quota_exceeded: 'This key\'s YouTube quota for today is used up; it renews at midnight Pacific time.',
  comments_disabled: 'The publisher turned comments off for this video.',
  not_found: 'YouTube has no public video with this ID.',
  unavailable: 'YouTube did not answer. Try again shortly.',
};

async function call(path: string, params: Record<string, string>, key: string, deps: { safeFetch: SafeFetch; quota: QuotaLedger; signal?: AbortSignal }) {
  deps.quota.spend(1);
  // The key travels in Google's API-key header, not the URL, so no URL log can hold it.
  const url = `${API}/${path}?${new URLSearchParams(params)}`;
  let response: Response;
  try {
    ({ response } = await deps.safeFetch(url, { headers: { Accept: 'application/json', 'X-Goog-Api-Key': key } }, { timeoutMs: 8000, maxRedirects: 0, signal: deps.signal }));
  } catch { throw new YoutubeApiError('unavailable', MESSAGES.unavailable); }
  const body = await response.json().catch(() => ({})) as any;
  if (response.ok) return body;
  const reason = String(body?.error?.errors?.[0]?.reason || body?.error?.status || '');
  const problem: YoutubeApiProblem = /keyInvalid|API_KEY_INVALID|badRequest/i.test(reason) && response.status === 400 ? 'key_invalid'
    : /accessNotConfigured|SERVICE_DISABLED/i.test(reason) ? 'api_disabled'
      : /quotaExceeded|dailyLimitExceeded|rateLimitExceeded/i.test(reason) ? 'quota_exceeded'
        : /commentsDisabled/i.test(reason) ? 'comments_disabled'
          : response.status === 404 || /videoNotFound/i.test(reason) ? 'not_found' : 'unavailable';
  throw new YoutubeApiError(problem, MESSAGES[problem]);
}

const count = (value: unknown) => { const number = Number(value); return Number.isSafeInteger(number) && number >= 0 ? number : undefined; };
const iso = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : undefined;

/** One `videos.list` resource onto the feed's record: the platform's own state and counts replace the feed's guesses. */
export function applyVideoResource(item: VideoItem, resource: any, observedAt: string): VideoItem {
  const snippet = resource?.snippet || {}, stats = resource?.statistics || {}, liveDetails = resource?.liveStreamingDetails;
  const broadcast = String(snippet.liveBroadcastContent || '');
  const live: VideoLiveState = broadcast === 'live' ? 'live' : broadcast === 'upcoming' ? 'upcoming' : liveDetails?.actualEndTime ? 'ended' : 'none';
  const description = typeof snippet.description === 'string' ? snippet.description.slice(0, 5000) : item.description;
  const duration = typeof resource?.contentDetails?.duration === 'string' && resource.contentDetails.duration !== 'P0D' ? resource.contentDetails.duration : undefined;
  const chapters = chaptersIn(description);
  const details = liveDetails ? Object.fromEntries(Object.entries({
    scheduledStart: iso(liveDetails.scheduledStartTime), actualStart: iso(liveDetails.actualStartTime), actualEnd: iso(liveDetails.actualEndTime), concurrentViewers: count(liveDetails.concurrentViewers),
  }).filter(([, value]) => value !== undefined)) : undefined;
  return {
    ...item, live, description, hashtags: hashtagsIn(description), apiObservation: { ...item.apiObservation, detailsAt: observedAt },
    embeddable: resource?.status?.embeddable === false ? false : undefined, duration, chapters: chapters.length ? chapters : undefined,
    liveDetails: details && Object.keys(details).length ? details : undefined,
    stats: { views: count(stats.viewCount), likes: count(stats.likeCount), comments: count(stats.commentCount), observedAt, source: 'YouTube Data API' },
    source: item.source.includes('YouTube Data API') ? item.source : `${item.source} + YouTube Data API`,
  };
}

/** Live state, counts and duration for up to 100 videos (two calls, two units). Videos YouTube no longer lists keep
 * their feed values. */
export async function enrichVideos(items: VideoItem[], key: string, deps: { safeFetch: SafeFetch; quota: QuotaLedger; signal?: AbortSignal }) {
  const youtube = items.filter((item) => item.platform === 'youtube').slice(0, 100), byId = new Map<string, any>(), observedAt = new Date().toISOString();
  for (let index = 0; index < youtube.length; index += 50) {
    const body = await call('videos', { part: 'snippet,statistics,liveStreamingDetails,contentDetails,status', id: youtube.slice(index, index + 50).map((item) => item.platformId).join(','), maxResults: '50' }, key, deps);
    for (const resource of Array.isArray(body?.items) ? body.items : []) if (typeof resource?.id === 'string') byId.set(resource.id, resource);
  }
  return items.map((item) => item.platform === 'youtube' && byId.has(item.platformId) ? applyVideoResource(item, byId.get(item.platformId), observedAt) : item);
}

/** Up to 20 public top-level comments, most relevant first (one unit). Live streams usually run live chat instead,
 * which this does not read. */
export async function readComments(videoId: string, key: string, deps: { safeFetch: SafeFetch; quota: QuotaLedger; signal?: AbortSignal }): Promise<VideoComments> {
  const readAt = new Date().toISOString();
  try {
    const body = await call('commentThreads', { part: 'snippet', videoId, maxResults: '20', order: 'relevance', textFormat: 'plainText' }, key, deps);
    const items: VideoComment[] = (Array.isArray(body?.items) ? body.items : []).map((thread: any) => {
      const top = thread?.snippet?.topLevelComment?.snippet || {};
      return { id: String(thread?.id || ''), author: String(top.authorDisplayName || 'A viewer').slice(0, 80), ...(typeof top.authorChannelUrl === 'string' && top.authorChannelUrl.startsWith('http') ? { authorUrl: top.authorChannelUrl } : {}),
        text: String(top.textDisplay || top.textOriginal || '').slice(0, 1200), likes: count(top.likeCount), replies: count(thread?.snippet?.totalReplyCount), publishedAt: iso(top.publishedAt) || readAt };
    }).filter((comment: VideoComment) => comment.id && comment.text);
    return { items, readAt, source: 'YouTube Data API commentThreads', order: 'relevance' };
  } catch (error) {
    if (error instanceof YoutubeApiError && error.problem === 'comments_disabled') return { items: [], readAt, source: 'YouTube Data API commentThreads', order: 'relevance', disabled: true };
    throw error;
  }
}

/** Search filters, as YouTube's own search offers them through `search.list` (owner, 24 Nov 2026: "full parity with
 * YouTube, almost"). Duration, live and definition filters apply to videos only, as in YouTube. */
export type SearchType = 'video' | 'channel' | 'playlist';
export type SearchOptions = { type?: SearchType; order?: 'relevance' | 'date' | 'viewCount' | 'rating'; duration?: 'any' | 'short' | 'medium' | 'long';
  date?: 'any' | 'hour' | 'today' | 'week' | 'month' | 'year'; live?: 'any' | 'live' | 'upcoming' | 'completed'; captions?: boolean; hd?: boolean; pageToken?: string };
export type ChannelResult = { id: string; name: string; description: string; thumbnail?: string; url: string };
export type PlaylistResult = { id: string; title: string; description: string; thumbnail?: string; channel: { id: string; name: string }; url: string };
export type SearchPage = { videos: VideoItem[]; channels: ChannelResult[]; playlists: PlaylistResult[]; nextPageToken: string | null; totalResults: number | null; options: Required<Omit<SearchOptions, 'pageToken'>> };
const SINCE: Record<string, number> = { hour: 3_600_000, today: 86_400_000, week: 7 * 86_400_000, month: 30 * 86_400_000, year: 365 * 86_400_000 };
const pick = <T extends string,>(value: unknown, allowed: readonly T[], fallback: T): T => allowed.includes(value as T) ? value as T : fallback;
export function searchOptions(raw: Record<string, unknown>): Required<Omit<SearchOptions, 'pageToken'>> & { pageToken?: string } {
  const live = pick(raw.live, ['any', 'live', 'upcoming', 'completed'] as const, 'any');
  const options = { type: pick(raw.type, ['video', 'channel', 'playlist'] as const, 'video'), order: pick(raw.order, ['relevance', 'date', 'viewCount', 'rating'] as const, 'relevance'),
    duration: pick(raw.duration, ['any', 'short', 'medium', 'long'] as const, 'any'), date: pick(raw.date, ['any', 'hour', 'today', 'week', 'month', 'year'] as const, 'any'), live,
    captions: raw.captions === true || raw.captions === '1', hd: raw.hd === true || raw.hd === '1' };
  // Video-only filters make the search a video search, as YouTube does.
  if (options.live !== 'any' || options.duration !== 'any' || options.captions || options.hd) options.type = 'video';
  const pageToken = typeof raw.pageToken === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(raw.pageToken) ? raw.pageToken : undefined;
  return { ...options, ...(pageToken ? { pageToken } : {}) };
}
const thumb = (thumbnails: any) => thumbnails?.high?.url || thumbnails?.medium?.url || thumbnails?.default?.url || undefined;
const videoFromSnippet = (id: string, snippet: any, observedAt: string, source: string): VideoItem => {
  const description = String(snippet.description || '').slice(0, 5000);
  return { schema: 'gods-eye.video.v1', key: `video:youtube:${id}`, platform: 'youtube', platformId: id, url: `https://www.youtube.com/watch?v=${id}`,
    title: String(snippet.title || 'Untitled video').slice(0, 300), description, hashtags: hashtagsIn(description),
    thumbnail: thumb(snippet.thumbnails) || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    channel: { id: String(snippet.videoOwnerChannelId || snippet.channelId), name: String(snippet.videoOwnerChannelTitle || snippet.channelTitle || 'YouTube channel').slice(0, 120), url: `https://www.youtube.com/channel/${snippet.videoOwnerChannelId || snippet.channelId}` },
    publishedAt: iso(snippet.publishedAt) || observedAt, live: snippet.liveBroadcastContent === 'live' ? 'live' : snippet.liveBroadcastContent === 'upcoming' ? 'upcoming' : 'unknown',
    categories: [], source, apiObservation: { listingAt: observedAt }, licence: 'platform-terms' };
};

/** One page of YouTube search with the operator's key. `search.list` costs 100 units, booked in full before it is sent;
 * videos then get their counts and live state from `videos.list` (1 unit). 25 results a page; the next page continues
 * with YouTube's own page token. */
export async function searchYoutube(query: string, raw: SearchOptions, key: string, deps: { safeFetch: SafeFetch; quota: QuotaLedger; signal?: AbortSignal; now?: () => number }): Promise<SearchPage> {
  const options = searchOptions(raw as Record<string, unknown>), now = deps.now?.() ?? Date.now();
  deps.quota.spend(99);
  const params: Record<string, string> = { part: 'snippet', type: options.type, q: query.slice(0, 200), maxResults: '25', order: options.order, safeSearch: 'moderate' };
  if (options.pageToken) params.pageToken = options.pageToken;
  if (options.date !== 'any') params.publishedAfter = new Date(now - SINCE[options.date]).toISOString();
  if (options.type === 'video') {
    if (options.duration !== 'any') params.videoDuration = options.duration;
    if (options.live !== 'any') params.eventType = options.live;
    if (options.captions) params.videoCaption = 'closedCaption';
    if (options.hd) params.videoDefinition = 'high';
  }
  const body = await call('search', params, key, deps);
  const observedAt = new Date(now).toISOString(), entries = Array.isArray(body?.items) ? body.items : [];
  const videos = entries.flatMap((entry: any): VideoItem[] => {
    const id = entry?.id?.videoId, snippet = entry?.snippet || {};
    return typeof id === 'string' && /^[\w-]{6,20}$/.test(id) && typeof snippet.channelId === 'string' ? [videoFromSnippet(id, snippet, observedAt, 'YouTube Data API search')] : [];
  });
  const channels = entries.flatMap((entry: any): ChannelResult[] => {
    const id = entry?.id?.channelId, snippet = entry?.snippet || {};
    return entry?.id?.kind === 'youtube#channel' && typeof id === 'string' && /^UC[\w-]{20,24}$/.test(id)
      ? [{ id, name: String(snippet.channelTitle || snippet.title || 'YouTube channel').slice(0, 120), description: String(snippet.description || '').slice(0, 400), thumbnail: thumb(snippet.thumbnails), url: `https://www.youtube.com/channel/${id}` }] : [];
  });
  const playlists = entries.flatMap((entry: any): PlaylistResult[] => {
    const id = entry?.id?.playlistId, snippet = entry?.snippet || {};
    return typeof id === 'string' && /^[\w-]{10,64}$/.test(id)
      ? [{ id, title: String(snippet.title || 'Playlist').slice(0, 200), description: String(snippet.description || '').slice(0, 400), thumbnail: thumb(snippet.thumbnails),
        channel: { id: String(snippet.channelId || ''), name: String(snippet.channelTitle || 'YouTube channel').slice(0, 120) }, url: `https://www.youtube.com/playlist?list=${id}` }] : [];
  });
  const { pageToken: _pageToken, ...applied } = options;
  return { videos: videos.length ? await enrichVideos(videos, key, deps) : videos, channels, playlists,
    nextPageToken: typeof body?.nextPageToken === 'string' ? body.nextPageToken : null, totalResults: count(body?.pageInfo?.totalResults) ?? null, options: applied };
}

/** Twenty videos, most relevant first (kept for callers that only need videos). */
export async function searchVideos(query: string, key: string, deps: { safeFetch: SafeFetch; quota: QuotaLedger; signal?: AbortSignal }): Promise<VideoItem[]> {
  return (await searchYoutube(query, { type: 'video' }, key, deps)).videos;
}

/** A playlist's videos, 25 a page (`playlistItems.list`, 1 unit, then `videos.list`, 1 unit). Private and deleted
 * entries are left out, as YouTube shows them. */
export async function readPlaylist(playlistId: string, pageToken: string | undefined, key: string, deps: { safeFetch: SafeFetch; quota: QuotaLedger; signal?: AbortSignal; enrich?: boolean }) {
  const body = await call('playlistItems', { part: 'snippet,contentDetails', playlistId, maxResults: '25', ...(pageToken ? { pageToken } : {}) }, key, deps);
  const observedAt = new Date().toISOString();
  const videos = (Array.isArray(body?.items) ? body.items : []).flatMap((entry: any): VideoItem[] => {
    const id = entry?.contentDetails?.videoId, snippet = entry?.snippet || {};
    if (typeof id !== 'string' || !/^[\w-]{6,20}$/.test(id) || /^(Private|Deleted) video$/.test(String(snippet.title)) || !(snippet.videoOwnerChannelId || snippet.channelId)) return [];
    return [videoFromSnippet(id, { ...snippet, publishedAt: entry?.contentDetails?.videoPublishedAt || snippet.publishedAt }, observedAt, 'YouTube Data API playlistItems')];
  });
  return { videos: videos.length && deps.enrich !== false ? await enrichVideos(videos, key, deps) : videos, nextPageToken: typeof body?.nextPageToken === 'string' ? body.nextPageToken : null, totalResults: count(body?.pageInfo?.totalResults) ?? null };
}

/** A channel's @handle to its channel ID (1 unit). Without a key, a channel is added by its /channel/UC… address. */
export async function resolveChannelHandle(handle: string, key: string, deps: { safeFetch: SafeFetch; quota: QuotaLedger; signal?: AbortSignal }) {
  const body = await call('channels', { part: 'snippet', forHandle: handle.startsWith('@') ? handle : '@' + handle }, key, deps);
  const item = Array.isArray(body?.items) ? body.items[0] : null;
  if (!item || typeof item.id !== 'string') throw new YoutubeApiError('not_found', 'YouTube has no channel with that handle.');
  return { id: String(item.id), name: String(item.snippet?.title || handle).slice(0, 120) };
}

/** One fresh public resource for reopening a saved locator. An omitted video is unavailable. */
export async function readYoutubeVideo(id: string, key: string, deps: { safeFetch: SafeFetch; quota: QuotaLedger; signal?: AbortSignal }): Promise<VideoItem> {
  const observedAt = new Date().toISOString();
  const body = await call('videos', { part: 'snippet,statistics,liveStreamingDetails,contentDetails,status', id }, key, deps);
  const resource = (Array.isArray(body?.items) ? body.items : []).find((row: any) => row?.id === id);
  if (!resource?.snippet) throw new YoutubeApiError('not_found', MESSAGES.not_found);
  return applyVideoResource(videoFromSnippet(id, resource.snippet, observedAt, 'YouTube Data API details'), resource, observedAt);
}
