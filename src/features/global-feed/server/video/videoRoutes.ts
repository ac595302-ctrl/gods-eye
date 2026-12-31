import { createHash } from 'node:crypto';
import { publisherArea } from '../../../world-map/server/sourceArea';
import type express from 'express';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import { readBoundedResponseBody } from '../../../../platform/network/server/boundedResponseBody';
import { createHttpRequestLifetime } from '../../../../server/httpRequestLifetime';
import { CURATED_CHANNELS, channelsFor, isVideoCategory, type CuratedChannel, type VideoCategory, type VideoComments, type VideoItem } from '../../shared/videoFeed';
import { createFollowedChannels, parseChannelInput } from './followedChannels';
import { createChannelReads, type ChannelAnswer } from './channelReads';
import { godsEyeDataPath } from '../../../../server/dataDirectory';
import { parseYoutubeFeed } from './youtubeRss';
import { findRetainedVideo, linkVideosToArticles, retainVideos, retainYoutubeLink } from './videoMemory';
import { isYoutubeRss, youtubeReference, YOUTUBE_PREVIEW_MS, YOUTUBE_UPLOADS_MS } from '../../shared/youtubeRetention';
import { matchStoryVideos, type StoryArticle } from '../../shared/storyVideos';
import fs from 'node:fs';
import { createQuotaLedger, DAILY_UNIT_BUDGET, enrichVideos, MAX_DAILY_UNITS, MIN_DAILY_UNITS, readComments, readPlaylist, readYoutubeVideo, resolveChannelHandle, searchYoutube, YoutubeApiError, type SafeFetch } from './youtubeDataApi';
import { liveSources } from '../../../../platform/live-sources/server/liveSources';
import { youtubeLiveSource } from '../live/feedLiveSources';
import { mediaProjection, needSpeechModel } from '../../../ask-ai/server/research/mediaReader';
import { SPEECH_PROVIDER } from '../../../../platform/speech/shared/speech';
import { speechProblemOf, speechStatus } from '../../../../platform/speech/server/speechService';
import { yieldToForeground } from '../../../../server/foregroundPriority';
import { arrangeVideos } from './videoArrangement';
import { videoPlaceItem } from '../../../world-map/runtime/geographic-data/mediaPlaces';
import type { ArticlePlaceRequestItem } from '../../../world-map/runtime/geographic-data/articlePlaceRequest';
import type { ArticlePlaceResult } from '../../../world-map/runtime/geographic-data/articlePlace';

type ChannelState = { id: string; name: string; state: 'ok' | 'unavailable' };
type Enrichment = { state: 'applied' | 'no_key' | 'failed'; message?: string };
type CategoryRead = { at: number; version: string; items: VideoItem[]; enrichment: Enrichment };
type Deps = {
  /** Local speech to text for one clip; the app's speech model by default. */
  transcribe?: (bytes: Buffer, signal: AbortSignal) => Promise<{ text: string }>; read: express.RequestHandler; mutate: express.RequestHandler; safeFetch: SafeFetch; store: () => IntelRuntimeStore; getEnv: (...names: string[]) => string | undefined; channelsFile?: string; settingsFile?: string;
  /** The universal geolocator (the shared article place service): the place each video's own words name, kept on its record. */
  places?: (items: ArticlePlaceRequestItem[]) => Promise<Record<string, ArticlePlaceResult>> };

const FRESH_MS = YOUTUBE_PREVIEW_MS, COMMENTS_FRESH_MS = YOUTUBE_PREVIEW_MS, MAX_ITEMS = 360, PAGE_SIZE = 30, SERVED = 30 * 30, CHANNEL_POOL = 3, CHANNEL_GAP_MS = 120, FIRST_CHANNELS = 8, FIRST_WAIT_MS = 2_500, LONGEST_WAIT_MS = 8_000, MAX_COMMENT_READS = 200;
const CATEGORY = /^(ALL|WORLD|TECHNOLOGY|FINANCE|SPORTS|CYBERSECURITY)$/, VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/** Global Feed videos (video plan batches 1 and 3). Curated channels' public feeds, three at a time, each current for ten
 * minutes; the last good videos stay and are shown first (channelReads.ts). With the operator's YouTube Data API key, one
 * `videos.list` call per 50 videos adds the platform's live state, schedule, audience, counts, duration and chapters;
 * comments are read on demand. Only videos the operator sees (reported by the page) or opens are retained in Unified
 * Memory (owner, 24 Nov 2026: "only have what's visible save into unified memory"); the response carries each retained
 * video's Memory ID. A channel without one good answer is listed as unavailable; an API problem keeps the feed values and
 * says why. */
const videoOwners = new WeakMap<express.Express, { release(): void; stop(): void }>();
/** Gives back the video lists, comments and details when nobody has used the app for a while (idleMemory.ts). */
export const releaseVideoReads = (app: express.Express) => videoOwners.get(app)?.release();
export function stopVideoReads(app: express.Express) {
  videoOwners.get(app)?.stop();
  videoOwners.delete(app);
}

export function registerVideoRoutes(app: express.Express, deps: Deps) {
  const cache = new Map<string, CategoryRead>(), building = new Map<string, Promise<CategoryRead>>();
  const memoryIds = new Map<string, string>(), retainedHash = new Map<string, string>();
  const comments = new Map<string, { at: number; value: VideoComments }>(), commentsInflight = new Map<string, Promise<VideoComments>>();
  // The app's daily YouTube allowance, adjustable by the operator up to the key's 10,000 units.
  const settingsFile = deps.settingsFile || godsEyeDataPath('global-feed-video-settings.json');
  let dailyUnits = (() => { try { const value = Number(JSON.parse(fs.readFileSync(settingsFile, 'utf8')).dailyUnits); return Number.isFinite(value) ? Math.min(MAX_DAILY_UNITS, Math.max(MIN_DAILY_UNITS, Math.round(value))) : DAILY_UNIT_BUDGET; } catch { return DAILY_UNIT_BUDGET; } })();
  // Units spent today survive a restart (kept per Pacific-time day beside the settings).
  const quotaFile = settingsFile.replace(/\.json$/, '') + '-quota.json';
  const quota = createQuotaLedger(Date.now, () => dailyUnits, {
    read: () => JSON.parse(fs.readFileSync(quotaFile, 'utf8')),
    write: (value) => fs.writeFileSync(quotaFile, JSON.stringify(value), { mode: 0o600 }) });
  // Videos this server showed, so a "seen" report can only retain what the page actually displayed: thirty pages (under
  // 5 MB at the longest descriptions, about 1 MB as a rule), and the last three pages after the person has left.
  const served = new Map<string, VideoItem>();
  // Same-publisher story videos remember which of the story's articles they belong to, for the link made when seen.
  const storyLinks = new Map<string, { urls: string[]; reason: string }>();
  const channelAreas = new Map(CURATED_CHANNELS.map(channel => [channel.id, publisherArea(channel.name, 'channel-country')]));
  const serve = (items: VideoItem[]) => {
    const shown = items.map(item => {
      const sourceArea = item.platform === 'youtube' && channelAreas.get(item.channel.id);
      const original = isYoutubeRss(item) ? item : findRss(item.platformId) || served.get(item.key);
      const originalArea = original && channelAreas.get(original.channel.id);
      const clean = original && isYoutubeRss(original) ? { ...original, ...(originalArea ? { sourceArea: originalArea } : {}) } : youtubeReference(item.platformId);
      served.delete(item.key); served.set(item.key, clean);
      return { ...item, ...(sourceArea ? { sourceArea } : {}), retention: isYoutubeRss(clean) ? 'listing' as const : 'reference' as const };
    });
    while (served.size > SERVED) served.delete(served.keys().next().value!);
    return shown;
  };
  /** Small notes (an ID, a reason) for the newest 3,000 videos; an older one is found again when its video is shown. */
  const trimNotes = () => { for (const notes of [storyLinks, memoryIds, retainedHash] as Map<string, unknown>[]) while (notes.size > 3_000) notes.delete(notes.keys().next().value!); };
  const youtubeKey = () => deps.getEnv('YOUTUBE_API_KEY')?.trim() || '';
  const followed = createFollowedChannels(deps.channelsFile || godsEyeDataPath('global-feed-video-channels.json'));
  /** The curated channels for a section plus the ones the operator follows there (ALL holds every channel once). */
  const channelsIn = (category: string): CuratedChannel[] => {
    const own = followed.list().filter((channel) => category === 'ALL' || channel.categories.includes(category as VideoCategory));
    const curated = channelsFor(category);
    return [...curated, ...own.filter((channel) => !curated.some((entry) => entry.id === channel.id))];
  };

  const readChannel = async (channel: CuratedChannel, signal: AbortSignal, observedAt: string) => {
    const { response } = await deps.safeFetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channel.id}`,
      { headers: { 'User-Agent': 'GodsEye-desktop/1.0 (news reader)', Accept: 'application/atom+xml' } }, { timeoutMs: 6000, maxRedirects: 1, signal });
    if (!response.ok) throw Error(`HTTP ${response.status}`);
    return parseYoutubeFeed(new TextDecoder().decode(await readBoundedResponseBody(response, 600_000, { timeoutMs: 6000, signal })), channel, observedAt);
  };
  /** The public feed first. When it does not answer and the operator has a YouTube key, the channel's own upload list from
   * the Data API (two units), kept for an hour so that a closed feed never eats the day's allowance. */
  const readAnyWay = async (channel: CuratedChannel, observedAt: string): Promise<ChannelAnswer> => {
    try { return await readChannel(channel, AbortSignal.timeout(15_000), observedAt); }
    catch (error) {
      const key = youtubeKey();
      if (!key) throw error;
      const { videos } = await readPlaylist('UU' + channel.id.slice(2), undefined, key, { safeFetch: deps.safeFetch, quota, enrich: false });
      if (youtubeKey() !== key || !videos.length) throw error;
      return { items: videos.slice(0, 15).map((item) => ({ ...item, categories: channel.categories })), freshMs: YOUTUBE_UPLOADS_MS };
    }
  };
  // Every channel's last videos, shared by every category (24 Nov 2026: switching category re-read the same feeds).
  const reads = createChannelReads({ read: readAnyWay, file: (deps.channelsFile || godsEyeDataPath('global-feed-video-channels.json')).replace(/\.json$/, '') + '-videos.json' });
  // Read the bounded rebuildable file once so legacy API rows can be discarded even before Watch opens.
  reads.all();
  /** Channels that wait for their read: at most three requests at a time, started a little apart, and the channels of the
   * view that asked last go first. Nothing is read unless a view asks. */
  const waiting: CuratedChannel[] = [], running = new Set<string>();
  const start = () => {
    while (running.size < CHANNEL_POOL && waiting.length) {
      const channel = waiting.shift()!;
      running.add(channel.id);
      void reads.refresh(channel).finally(() => { running.delete(channel.id); const next = setTimeout(start, CHANNEL_GAP_MS); next.unref?.(); });
    }
  };
  /** Puts the channels that are due (all of them on an explicit refresh) in front of the line: those with nothing to show
   * first, and one channel of each section in turn, so the first answers already hold every section. */
  const ask = (channels: CuratedChannel[], force = false) => {
    const turns = new Map<string, number>(), turn = new Map(channels.map((channel) => { const section = channel.categories[0] || '', next = turns.get(section) || 0; turns.set(section, next + 1); return [channel.id, next]; }));
    const wanted = channels.filter((channel) => (force ? Date.now() - (reads.peek(channel.id)?.at ?? 0) > 5_000 : reads.due(channel.id)) && !running.has(channel.id))
      .sort((a, b) => Number(Boolean(reads.peek(a.id)?.items.length)) - Number(Boolean(reads.peek(b.id)?.items.length)) || turn.get(a.id)! - turn.get(b.id)!);
    const ids = new Set(wanted.map((channel) => channel.id));
    for (let index = waiting.length - 1; index >= 0; index -= 1) if (ids.has(waiting[index].id)) waiting.splice(index, 1);
    waiting.unshift(...wanted); start();
  };
  const busy = (channels: CuratedChannel[]) => channels.filter((channel) => running.has(channel.id) || waiting.some((entry) => entry.id === channel.id)).length;
  /** How soon a page that is open should ask again: while channels are being read, or when a failed one is due soon. */
  const askAgainIn = (channels: CuratedChannel[]) => {
    if (busy(channels)) return 1_500;
    const next = Math.min(...channels.map((channel) => reads.peek(channel.id)).filter((read) => read?.failures).map((read) => read!.nextTry - Date.now()));
    return next < 60_000 ? Math.max(1_500, next + 200) : undefined;
  };
  const until = async (ready: () => boolean, ms: number) => { const end = Date.now() + ms; while (!ready() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 60)); };
  /** Comments are a short-lived preview, never attached to durable input. */
  const withComments = (item: VideoItem) => { const read = comments.get(item.key); return youtubeKey() && read && Date.now() - Date.parse(read.value.readAt) < COMMENTS_FRESH_MS ? { ...item, comments: read.value } : item; };
  /** Memory retention per channel, after the answer and between view requests (24 Nov 2026: retaining before
   * answering held every Watch read). Unchanged channels are not written again; IDs join the next read. */
  let retaining: Promise<void> | null = null, lastSourceId: string | null = null;
  const seenQueue: VideoItem[] = [];
  const revision = (item: VideoItem) => createHash('sha256').update(JSON.stringify([item.updatedAt || item.publishedAt, item.title, item.description])).digest('hex');
  const retainSeen = (items: VideoItem[]) => {
    for (const item of items.filter(isYoutubeRss)) if (!seenQueue.some(queued => queued.key === item.key)) seenQueue.push(item);
    if (seenQueue.length > SERVED) seenQueue.splice(0, seenQueue.length - SERVED);
    if (retaining) return;
    retaining = (async () => {
      while (seenQueue.length) {
        await yieldToForeground();
        const slice = seenQueue.splice(0, 30).filter((item) => retainedHash.get(item.key) !== revision(item) || storyLinks.has(item.key));
        if (!slice.length) continue;
        try {
          // A place the words name, found before the record is written; a place answer that fails leaves the video unplaced.
          const places = deps.places ? await deps.places(slice.map(videoPlaceItem)).catch(() => ({})) : {};
          const retained = retainVideos(deps.store(), slice, 'seen', places);
          for (const [key, id] of retained.ids) memoryIds.set(key, id);
          for (const item of slice) retainedHash.set(item.key, revision(item));
          lastSourceId = retained.sourceId || lastSourceId; trimNotes();
          const links = slice.flatMap((item) => { const story = storyLinks.get(item.key), objectId = memoryIds.get(item.key);
            return story && objectId && retained.written.has(item.key) ? story.urls.map((articleUrl) => ({ videoObjectId: objectId, articleUrl, reason: story.reason })) : []; });
          if (links.length && retained.sourceId) { try { linkVideosToArticles(deps.store(), retained.sourceId, links); for (const item of slice) if (retained.written.has(item.key)) storyLinks.delete(item.key); } catch (error) { console.warn('Story videos were kept but not linked to their articles:', error instanceof Error ? error.message : 'unknown error'); } }
        } catch (error) { console.warn('Seen videos were not retained in Memory:', error instanceof Error ? error.message : 'unknown error'); }
      }
    })().finally(() => { retaining = null; });
  };
  const withMemoryId = (item: VideoItem) => {
    try {
      const known = memoryIds.get(item.key), memory = deps.store();
      const record = known ? memory.getWorldMemoryObjectIdentity(known) : findRetainedVideo(memory, item.key);
      if (record && record.reviewStatus !== 'rejected' && record.quarantineStatus === 'clear') { memoryIds.set(item.key, record.id); trimNotes(); return { ...item, objectId: record.id }; }
      memoryIds.delete(item.key);
    } catch { /* Memory access never disables the provider preview. */ }
    return item;
  };
  /** What the platform said about a video, for ten minutes, so a list that grows asks only about the new videos. */
  const enriched = new Map<string, { at: number; item: VideoItem }>();
  const enrich = async (items: VideoItem[], key: string) => {
    const since = Date.now() - FRESH_MS, missing = items.slice(0, 100).filter((item) => (enriched.get(item.key)?.at ?? 0) < since);
    if (missing.length) {
      const fresh = await enrichVideos(missing, key, { safeFetch: deps.safeFetch, quota });
      if (key !== youtubeKey()) return items.filter(isYoutubeRss);
      for (const item of fresh) { enriched.delete(item.key); enriched.set(item.key, { at: Date.now(), item }); }
    }
    while (enriched.size > 800) enriched.delete(enriched.keys().next().value!);
    return items.map((item) => { const known = enriched.get(item.key); return known && known.at >= since ? { ...known.item, categories: item.categories } : item; });
  };
  const release = () => {
    for (const map of [cache, enriched, comments]) map.clear();
    while (served.size > 3 * PAGE_SIZE) served.delete(served.keys().next().value!);
    reads.release();
  };
  let previousKey = youtubeKey();
  const sweep = () => {
    const current = youtubeKey(), switched = current !== previousKey;
    const cutoff = Date.now() - FRESH_MS;
    for (const map of [cache, enriched, comments]) {
      for (const [id, value] of map) if (switched || value.at <= cutoff) map.delete(id);
    }
    if (switched) commentsInflight.clear();
    reads.prune(switched || !current);
    previousKey = current;
  };
  stopVideoReads(app);
  const expiryTimer = setInterval(sweep, 60_000);
  expiryTimer.unref?.();
  videoOwners.set(app, {
    release,
    stop() {
      clearInterval(expiryTimer);
      release();
      served.clear();
    },
  });
  app.use('/api/global-feed/videos', (_req, _res, next) => { sweep(); next(); });
  const buildCategory = async (category: string): Promise<CategoryRead> => {
    const channels = channelsIn(category), key = youtubeKey(), version = `${reads.version()}|${key ? 1 : 0}`, held = cache.get(category);
    if (held && held.version === version && Date.now() - held.at < FRESH_MS && held.items.every(item => !item.apiObservation?.detailsAt || Date.now() - Date.parse(item.apiObservation.detailsAt) < FRESH_MS)) return held;
    const items = channels.flatMap((channel) => reads.peek(channel.id)?.items || []), seen = new Set<string>();
    let sorted = arrangeVideos(items.filter((item) => !seen.has(item.key) && seen.add(item.key)), category, PAGE_SIZE).slice(0, MAX_ITEMS);
    let enrichment: Enrichment = { state: 'no_key' };
    if (key && sorted.length) {
      try { sorted = await enrich(sorted, key); enrichment = { state: 'applied' }; }
      catch (error) { enrichment = { state: 'failed', message: error instanceof YoutubeApiError ? error.message : 'YouTube did not answer.' }; }
    }
    // Live first and scheduled last: a stream that has not started has nothing to play, so it never takes the main place
    // (30 Nov 2026). The arrangement above is kept otherwise (a stable sort).
    const rank = (item: VideoItem) => item.live === 'live' ? 0 : item.live === 'upcoming' ? 2 : 1;
    sorted.sort((a, b) => rank(a) - rank(b));
    if (key !== youtubeKey()) { sorted = sorted.filter(isYoutubeRss); enrichment = { state: 'no_key' }; }
    const built = { at: Date.now(), version, items: sorted, enrichment };
    cache.set(category, built); if (cache.size > 12) cache.delete(cache.keys().next().value!);
    return built;
  };
  /** A category's videos now. What is kept is the answer, and channels that are due are read behind it. Only when
   * less than half of the channels ever answered (the first opening) does it wait: for every channel, or 2.5 seconds once eight have answered, 8 seconds at most. */
  const readCategory = async (category: string, force = false): Promise<CategoryRead> => {
    const channels = channelsIn(category), have = () => channels.filter((channel) => reads.peek(channel.id)?.items.length).length;
    const known = have() * 2 >= channels.length, asked = Date.now();
    ask(channels, force);
    if (force || !known) await until(() => !busy(channels) || (!force && Date.now() - asked >= FIRST_WAIT_MS && have() >= FIRST_CHANNELS), LONGEST_WAIT_MS);
    let pending = building.get(category);
    if (!pending) { pending = buildCategory(category).finally(() => building.delete(category)); building.set(category, pending); }
    return pending;
  };
  /** Channels without one good answer: they have nothing to show. One that shows its last videos is not named here. */
  const channelStates = (category: string): ChannelState[] => channelsIn(category).map((channel): ChannelState => {
    const read = reads.peek(channel.id);
    return { id: channel.id, name: channel.name, state: read?.state === 'unavailable' && !read.items.length ? 'unavailable' : 'ok' };
  }).sort((a, b) => a.name.localeCompare(b.name));
  const findRss = (videoId: string) => { for (const read of reads.all()) { const item = read.items.find((entry) => entry.platformId === videoId && isYoutubeRss(entry)); if (item) return item; } return null; };

  // Every AI surface can look for videos (platform/live-sources).
  liveSources.register(youtubeLiveSource({ connected: () => Boolean(youtubeKey()),
    accessKey: () => { const key = youtubeKey(); return key ? createHash('sha256').update(key).digest('hex') : 'collected-channels'; },
    search: async (query, signal) => (await searchYoutube(query, { type: 'video', order: 'relevance', date: 'week' }, youtubeKey(), { safeFetch: deps.safeFetch, quota, signal })).videos.map(item => findRss(item.platformId) || item),
    collected: async () => { sweep(); await readCategory('ALL'); const seen = new Set<string>(); return reads.all().flatMap((read) => read.items).filter((item) => !seen.has(item.key) && seen.add(item.key)); } }));
  app.get('/api/global-feed/videos/status', deps.read, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ youtube: { keyConfigured: Boolean(youtubeKey()), quota: quota.status(), setting: 'YOUTUBE_API_KEY', limits: { min: MIN_DAILY_UNITS, max: MAX_DAILY_UNITS, defaultUnits: DAILY_UNIT_BUDGET } } });
  });
  /** The app's daily allowance on the operator's key (500 to 10,000 units; a search page uses 100). */
  app.put('/api/global-feed/videos/budget', deps.mutate, (req, res) => {
    const value = Number(req.body?.dailyUnits);
    if (!Number.isFinite(value)) return void res.status(400).json({ error: 'Give a number of units.' });
    dailyUnits = Math.min(MAX_DAILY_UNITS, Math.max(MIN_DAILY_UNITS, Math.round(value)));
    try { fs.writeFileSync(settingsFile, JSON.stringify({ dailyUnits }), { mode: 0o600 }); } catch { /* applies until restart */ }
    res.json({ quota: quota.status() });
  });
  /** The videos that were on screen (at least 60% visible for a moment) or played, reported by the page in batches. */
  app.post('/api/global-feed/videos/seen', deps.mutate, (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((id: unknown): id is string => typeof id === 'string').slice(0, 60) : [];
    const items = ids.flatMap((id: string) => { const item = served.get(id); return item ? [item] : []; });
    retainSeen(items);
    res.json({ accepted: items.length, queued: items.filter(isYoutubeRss).length });
  });

  /** Explicitly save a user-selected YouTube locator. Browser-supplied provider metadata is never accepted. */
  app.post('/api/global-feed/videos/:videoId/save', deps.mutate, (req, res) => {
    const id = String(req.params.videoId || '');
    if (!VIDEO_ID.test(id)) return void res.status(400).json({ error: 'Not a YouTube video ID.' });
    const key = `video:youtube:${id}`, original = findRss(id) || served.get(key);
    try {
      const result = original && isYoutubeRss(original) ? retainVideos(deps.store(), [original], 'saved-listing') : retainYoutubeLink(deps.store(), id);
      const objectId = result.ids.get(key);
      if (!objectId) return void res.status(409).json({ error: 'This record is unavailable in Unified Memory. Check its review or Trash state.' });
      memoryIds.set(key, objectId); trimNotes();
      res.json({ objectId });
    } catch { res.status(502).json({ error: 'The video link was not saved. Try again.' }); }
  });
  /** Reopen a saved locator with a current, separately fetched preview. Never retains data. */
  app.get('/api/global-feed/videos/:videoId/details', deps.read, async (req, res) => {
    const id = String(req.params.videoId || ''), key = youtubeKey();
    if (!VIDEO_ID.test(id)) return void res.status(400).json({ error: 'Not a YouTube video ID.' });
    if (!key) return void res.status(409).json({ error: 'Video details need the YouTube Data API key.', problem: 'no_key' });
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const canonical = `video:youtube:${id}`, known = enriched.get(canonical);
      const item = known && known.item.apiObservation?.detailsAt && Date.now() - Date.parse(known.item.apiObservation.detailsAt) < FRESH_MS && known.item.apiObservation.listingAt
        ? known.item : await readYoutubeVideo(id, key, { safeFetch: deps.safeFetch, quota, signal: lifetime.signal });
      if (lifetime.signal.aborted) return;
      if (youtubeKey() !== key) return void res.status(409).json({ error: 'The YouTube key changed. Try again.', problem: 'no_key' });
      enriched.set(canonical, { at: Date.now(), item });
      while (enriched.size > 800) enriched.delete(enriched.keys().next().value!);
      res.setHeader('Cache-Control', 'no-store');
      res.json(withMemoryId(serve([item])[0]));
    } catch (error) {
      if (!lifetime.signal.aborted) res.status(error instanceof YoutubeApiError ? error.problem === 'not_found' ? 404 : 400 : 502).json({ error: error instanceof YoutubeApiError ? error.message : 'Video details are unavailable right now.', problem: error instanceof YoutubeApiError ? error.problem : 'unavailable' });
    } finally { lifetime.dispose(); }
  });
  /** Checks a saved key with one unit: a real `videos.list` read, so "accepted" means YouTube answered. */
  app.post('/api/global-feed/videos/youtube-key/check', deps.mutate, async (_req, res) => {
    const key = youtubeKey();
    if (!key) return res.status(409).json({ error: 'No YouTube API key is saved yet.' });
    try {
      await enrichVideos([{ schema: 'gods-eye.video.v1', key: 'video:youtube:jNQXAC9IVRw', platform: 'youtube', platformId: 'jNQXAC9IVRw', url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw', title: 'Key check', description: '', hashtags: [], channel: { id: '', name: '', url: '' }, publishedAt: new Date(0).toISOString(), live: 'unknown', categories: [], source: 'Key check', licence: 'platform-terms' }], key, { safeFetch: deps.safeFetch, quota });
      cache.clear();
      res.json({ ok: true, quota: quota.status() });
    } catch (error) {
      res.status(error instanceof YoutubeApiError && error.problem !== 'unavailable' ? 400 : 502).json({ error: error instanceof YoutubeApiError ? error.message : 'YouTube did not answer.', problem: error instanceof YoutubeApiError ? error.problem : 'unavailable' });
    }
  });

  app.get('/api/global-feed/videos/:videoId/comments', deps.read, async (req, res) => {
    const videoId = String(req.params.videoId || '');
    if (!VIDEO_ID.test(videoId)) return res.status(400).json({ error: 'Not a YouTube video ID.' });
    const key = youtubeKey();
    if (!key) return res.status(409).json({ error: 'Comments need the YouTube Data API key (External Apps → YouTube).', problem: 'no_key' });
    const lifetime = createHttpRequestLifetime(req, res), canonical = `video:youtube:${videoId}`;
    try {
      let read = comments.get(canonical);
      if (!read || Date.now() - read.at > COMMENTS_FRESH_MS || req.query.refresh === '1') {
        const inflightKey = `${createHash('sha256').update(key).digest('hex')}:${canonical}`;
        let pending = commentsInflight.get(inflightKey);
        if (!pending) { pending = readComments(videoId, key, { safeFetch: deps.safeFetch, quota }).finally(() => { if (commentsInflight.get(inflightKey) === pending) commentsInflight.delete(inflightKey); }); commentsInflight.set(inflightKey, pending); }
        read = { at: Date.now(), value: await pending };
        if (youtubeKey() !== key) return void res.status(409).json({ error: 'The YouTube key changed. Try again.', problem: 'no_key' });
        comments.set(canonical, read);
        if (comments.size > MAX_COMMENT_READS) comments.delete(comments.keys().next().value!);
        const original = findRss(videoId) || served.get(canonical);
        if (original && isYoutubeRss(original)) retainSeen([original]);
      }
      if (lifetime.signal.aborted) return;
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ...read.value, objectId: withMemoryId(youtubeReference(videoId)).objectId || null });
    } catch (error) {
      if (!lifetime.signal.aborted) res.status(error instanceof YoutubeApiError && error.problem !== 'unavailable' ? 400 : 502).json({ error: error instanceof YoutubeApiError ? error.message : 'Comments are unavailable right now.', problem: error instanceof YoutubeApiError ? error.problem : 'unavailable' });
    } finally { lifetime.dispose(); }
  });

  /** A local transcript of a short X video clip, made on this computer (the app's speech
   * model): the MP4 is read from X's own video host, bounded, decoded with file-only protocols and deleted. Nothing goes
   * to a model provider and the transcript is not saved; the operator decides what to keep. YouTube offers no
   * terms-compliant download, so its videos are not transcribed. */
  let transcribing = false;
  app.post('/api/global-feed/videos/transcribe', deps.mutate, async (req, res) => {
    const raw = typeof req.body?.url === 'string' ? req.body.url : '';
    let url: URL;
    try { url = new URL(raw); } catch { return res.status(400).json({ error: 'Not a video address.' }); }
    if (url.protocol !== 'https:' || url.hostname !== 'video.twimg.com' || url.username || url.password || !/\.mp4$/i.test(url.pathname)) return res.status(400).json({ error: 'Only X video files can be transcribed here.' });
    if (transcribing) return res.status(409).json({ error: 'Another clip is being transcribed. Try again when it finishes.' });
    transcribing = true;
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      if (!deps.transcribe) needSpeechModel();
      const { response } = await deps.safeFetch(url.href, { headers: { 'User-Agent': 'GodsEye-desktop/1.0 (news reader)' } }, { timeoutMs: 20_000, maxRedirects: 0, signal: lifetime.signal });
      if (!response.ok) throw Error('X did not return the video file.');
      const bytes = Buffer.from(await readBoundedResponseBody(response, 40 * 1024 * 1024, { timeoutMs: 60_000, signal: lifetime.signal }));
      const about = () => ({ provider: SPEECH_PROVIDER, madeAt: new Date().toISOString() });
      const read = await (deps.transcribe || ((sound, signal) => mediaProjection(sound, false, signal).then((made) => ({ text: made.spoken }))))(bytes, lifetime.signal).catch((error) => { if (speechProblemOf(error) === 'speech-decode') return null; throw error; });
      if (lifetime.signal.aborted) return;
      res.setHeader('Cache-Control', 'no-store');
      if (read) return void res.json({ text: read.text, ...about() });
      // No media tool on this computer: the page opens the clip and sends its sound to the speech model.
      res.setHeader('X-Speech-About', encodeURIComponent(JSON.stringify(about())));
      res.type('application/octet-stream').send(bytes);
    } catch (error) {
      // The shared media path words its limits for research attachments; say them for a video clip.
      const message = error instanceof Error ? error.message : '', problem = speechProblemOf(error);
      if (problem && !lifetime.signal.aborted) return void res.status(speechStatus(error)).json({ error: message, problem });
      const said = /three minutes/.test(message) ? 'Clips up to three minutes can be transcribed here; open longer videos on X.'
        : /expected media stream/.test(message) ? 'This clip has no sound to transcribe.' : message || 'The clip could not be transcribed.';
      if (!lifetime.signal.aborted) res.status(422).json({ error: said });
    } finally { transcribing = false; lifetime.dispose(); }
  });


  // Channels: the curated list and the operator's own (owner, 24 Nov 2026). A channel is checked by reading its public
  // feed before it is kept; an @handle needs the key to find its channel ID.
  app.get('/api/global-feed/videos/channels', deps.read, (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json({ curated: CURATED_CHANNELS, followed: followed.list() }); });
  app.post('/api/global-feed/videos/channels', deps.mutate, async (req, res) => {
    const parsed = parseChannelInput(String(req.body?.input || '')), categories = (Array.isArray(req.body?.categories) ? req.body.categories : [req.body?.category]).filter(isVideoCategory) as VideoCategory[];
    if (!parsed) return void res.status(400).json({ error: 'Paste a YouTube channel address (youtube.com/channel/UC… or youtube.com/@name) or an @handle.' });
    try {
      let id = 'id' in parsed ? parsed.id : '';
      if ('handle' in parsed) {
        const key = youtubeKey();
        if (!key) return void res.status(409).json({ error: 'Adding by @handle needs your YouTube key. Without it, paste the channel\'s youtube.com/channel/UC… address.', problem: 'no_key' });
        ({ id } = await resolveChannelHandle(parsed.handle, key, { safeFetch: deps.safeFetch, quota }));
      }
      if (CURATED_CHANNELS.some((channel) => channel.id === id)) return void res.status(409).json({ error: 'That channel is already in Watch.' });
      const probe: CuratedChannel = { id, name: 'YouTube channel', categories: categories.length ? categories : ['WORLD'] };
      const items = await readChannel(probe, new AbortController().signal, new Date().toISOString());
      const added = followed.add({ ...probe, name: items[0]?.channel.name || 'YouTube channel' });
      reads.set(id, items.map((item) => ({ ...item, categories: added.categories })));
      cache.clear();
      res.status(201).json({ channel: added, videos: items.length });
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      res.status(status === 409 ? 409 : error instanceof YoutubeApiError ? 400 : 502).json({ error: error instanceof Error && (status || error instanceof YoutubeApiError) ? error.message : 'YouTube did not return that channel\'s feed. Check the address.' });
    }
  });
  /** One channel's own videos (native check, 24 Nov: choosing a channel only filtered the page already loaded, so a
   * channel whose newest videos were older than the section's latest showed none). Cached like every channel read. */
  app.get('/api/global-feed/videos/channel/:id', deps.read, async (req, res) => {
    const channel = channelsIn('ALL').find((entry) => entry.id === String(req.params.id));
    if (!channel) return void res.status(404).json({ error: 'That channel is not in Watch.' });
    const read = await reads.get(channel, req.query.refresh === '1');
    res.setHeader('Cache-Control', 'no-store');
    const key = youtubeKey();
    let items = read.items;
    if (key) { try { items = await enrich(items, key); } catch { /* original listing remains usable */ } }
    res.json({ channel: { id: channel.id, name: channel.name }, state: read.state, items: serve(items).map((item) => withMemoryId(withComments(item))) });
  });
  app.delete('/api/global-feed/videos/channels/:id', deps.mutate, (req, res) => {
    if (!followed.remove(String(req.params.id))) return void res.status(404).json({ error: 'You do not follow that channel.' });
    reads.delete(String(req.params.id)); cache.clear(); res.json({ removed: true });
  });
  /** Search: all of YouTube with the operator's key (100 units a page, with YouTube's own filters and pages: videos,
   * channels or playlists; sort; length; upload date; live); without it, every video the app has read from its channels.
   * Results are kept in Memory only when seen. */
  app.get('/api/global-feed/videos/search', deps.read, async (req, res) => {
    const query = String(req.query.q || '').trim().slice(0, 200);
    if (query.length < 2) return void res.status(400).json({ error: 'Type at least two characters.' });
    const key = youtubeKey(), lifetime = createHttpRequestLifetime(req, res);
    try {
      if (key) {
        const found = await searchYoutube(query, req.query as Record<string, string>, key, { safeFetch: deps.safeFetch, quota });
        if (lifetime.signal.aborted) return;
        if (key !== youtubeKey()) return void res.status(409).json({ error: 'The YouTube key changed. Try again.' });
        res.setHeader('Cache-Control', 'no-store');
        return void res.json({ query, scope: 'youtube', items: serve(found.videos).map((item) => withMemoryId(withComments(item))), channels: found.channels, playlists: found.playlists,
          nextPageToken: found.nextPageToken, totalResults: found.totalResults, options: found.options, quota: quota.status() });
      }
      await readCategory('ALL');
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      const items = reads.all().flatMap((read) => read.items)
        .filter((item, index, list) => list.findIndex((other) => other.key === item.key) === index)
        .filter((item) => words.every((word) => `${item.title} ${item.description} ${item.channel.name} ${item.hashtags.join(' ')}`.toLowerCase().includes(word)))
        .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, 60);
      if (lifetime.signal.aborted) return;
      res.json({ query, scope: 'collected', items: serve(items).map((item) => withMemoryId(withComments(item))), channels: [], playlists: [], nextPageToken: null, note: 'Searched the videos read from your channels. Searching all of YouTube needs your free key.' });
    } catch (error) {
      if (!lifetime.signal.aborted) res.status(error instanceof YoutubeApiError ? 400 : 502).json({ error: error instanceof YoutubeApiError ? error.message : 'Search is unavailable right now.', problem: error instanceof YoutubeApiError ? error.problem : 'unavailable' });
    } finally { lifetime.dispose(); }
  });
  /** Videos on a Coverage Lens story: a free title-and-time match over every channel video read, with the story's own
   * publishers first; with the key and an explicit request, one YouTube search for the story's headline (100 units). */
  app.post('/api/global-feed/videos/story', deps.read, async (req, res) => {
    const articles: StoryArticle[] = (Array.isArray(req.body?.articles) ? req.body.articles : []).slice(0, 40).flatMap((article: any) => typeof article?.title === 'string' && article.title.trim()
      ? [{ title: article.title.slice(0, 400), ...(typeof article.publisher === 'string' ? { publisher: article.publisher.slice(0, 200) } : {}), ...(typeof article.publishedAt === 'string' ? { publishedAt: article.publishedAt.slice(0, 40) } : {}),
        ...(typeof article.link === 'string' && /^https?:\/\//.test(article.link) ? { link: article.link.slice(0, 2000) } : {}) }] : []);
    if (!articles.length) return void res.status(400).json({ error: 'A story needs at least one headline.' });
    const lifetime = createHttpRequestLifetime(req, res), key = youtubeKey(), search = req.body?.search === true;
    try {
      await readCategory('ALL');
      let pool = reads.all().flatMap((read) => read.items), searched = false, searchedItems: VideoItem[] = [];
      if (search) {
        if (!key) return void res.status(409).json({ error: 'Searching YouTube for a story needs your YouTube key.', problem: 'no_key' });
        const found = await searchYoutube(articles[0].title, { type: 'video', order: 'relevance', date: 'week' }, key, { safeFetch: deps.safeFetch, quota });
        if (key !== youtubeKey()) return void res.status(409).json({ error: 'The YouTube key changed. Try again.' });
        pool = [...found.videos, ...pool]; searched = true; searchedItems = found.videos;
      }
      const matches = matchStoryVideos(articles, pool.map(withComments));
      // After an explicit search, YouTube's own results for the headline are shown too, apart and labelled: the strict
      // title match needs two shared words, which a foreign-language or differently worded video rarely has (native
      // check 25 Nov: 'Colombia' was the only shared word in every result).
      const youtube = searchedItems.filter((item) => !matches.some((match) => match.item.key === item.key)).slice(0, 8);
      if (lifetime.signal.aborted) return;
      // Compute durable associations independently of API-enriched search results.
      for (const match of matchStoryVideos(articles, reads.all().flatMap(read => read.items).filter(isYoutubeRss))) {
        if (match.samePublisher && match.articleLinks.length) storyLinks.set(match.item.key, { urls: match.articleLinks, reason: `${match.item.channel.name}'s video on the same story as its article (matching title words: ${match.shared.join(', ')}).` });
      }
      while (storyLinks.size > 1000) storyLinks.delete(storyLinks.keys().next().value!);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ searched, keyConfigured: Boolean(key), channelsRead: reads.all().length, quota: quota.status(),
        videos: serve(matches.map((match) => match.item)).map((item, index) => ({ ...withMemoryId(item), match: { samePublisher: matches[index].samePublisher, shared: matches[index].shared } })),
        youtube: serve(youtube).map((item) => ({ ...withMemoryId(item), match: { samePublisher: null, shared: [] } })) });
    } catch (error) {
      if (!lifetime.signal.aborted) res.status(error instanceof YoutubeApiError ? 400 : 502).json({ error: error instanceof YoutubeApiError ? error.message : 'Videos are unavailable right now.', problem: error instanceof YoutubeApiError ? error.problem : 'unavailable' });
    } finally { lifetime.dispose(); }
  });
  /** A playlist's videos from search (needs the key; 2 units a page). */
  app.get('/api/global-feed/videos/playlist/:id', deps.read, async (req, res) => {
    const id = String(req.params.id || ''), key = youtubeKey();
    if (!/^[\w-]{10,64}$/.test(id)) return void res.status(400).json({ error: 'Not a YouTube playlist ID.' });
    if (!key) return void res.status(409).json({ error: 'Playlists need your YouTube key.', problem: 'no_key' });
    const pageToken = typeof req.query.pageToken === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(req.query.pageToken) ? req.query.pageToken : undefined;
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const read = await readPlaylist(id, pageToken, key, { safeFetch: deps.safeFetch, quota });
      if (lifetime.signal.aborted) return;
      if (key !== youtubeKey()) return void res.status(409).json({ error: 'The YouTube key changed. Try again.' });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ id, items: serve(read.videos).map((item) => withMemoryId(withComments(item))), nextPageToken: read.nextPageToken, totalResults: read.totalResults, quota: quota.status() });
    } catch (error) {
      if (!lifetime.signal.aborted) res.status(error instanceof YoutubeApiError && error.problem !== 'unavailable' ? 400 : 502).json({ error: error instanceof YoutubeApiError ? error.message : 'YouTube did not answer.', problem: error instanceof YoutubeApiError ? error.problem : 'unavailable' });
    } finally { lifetime.dispose(); }
  });

  app.get('/api/global-feed/videos', deps.read, async (req, res) => {
    const category = CATEGORY.test(String(req.query.category || '')) ? String(req.query.category) : 'WORLD';
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const read = await readCategory(category, req.query.refresh === '1'), again = askAgainIn(channelsIn(category));
      if (lifetime.signal.aborted) return;
      res.setHeader('Cache-Control', 'no-store');
      // Pages of 30 (owner, 24 Nov 2026: "add multiple pages"); `total` and `pages` let the view number them.
      const page = Math.max(0, Math.min(Number.parseInt(String(req.query.page || '0'), 10) || 0, Math.ceil(read.items.length / PAGE_SIZE)));
      res.json({ category, retrievedAt: new Date(read.at).toISOString(), page, pageSize: PAGE_SIZE, total: read.items.length, pages: Math.max(1, Math.ceil(read.items.length / PAGE_SIZE)),
        items: serve(read.items.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)).map((item) => withMemoryId(withComments(item))), channels: channelStates(category), enrichment: read.enrichment, ...(again ? { askAgainMs: again } : {}),
        memory: lastSourceId ? { sourceId: lastSourceId } : null });
    } catch {
      if (!lifetime.signal.aborted) res.status(502).json({ error: 'Videos are unavailable right now.' });
    } finally { lifetime.dispose(); }
  });
}
