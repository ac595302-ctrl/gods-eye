import fs from 'node:fs';
import type { CuratedChannel, VideoItem } from '../../shared/videoFeed';
import { isYoutubeRss, YOUTUBE_UPLOADS_MS } from '../../shared/youtubeRetention';

/** The last videos read from each Watch channel's public feed (22 Dec 2026). YouTube's feeds answer 503 in long spells
 * (25 of 34 channels at once on 22 Dec), and one failure used to empty a channel for ten minutes. Now the last good
 * videos stay, a channel that failed is asked again with growing waits, and Watch opens with what it showed before.
 *
 * Owner: Global Feed Watch. A copy of public feeds that can be rebuilt at any time, never research data (videos seen or
 * played live in Unified Memory). Bounds: 80 channels of 15 videos, descriptions of 1,500 characters in the file, 14
 * days; a damaged file, row or video is ignored. There is no timer that reads: a channel is read when a view asks. */
export type ChannelRead = { at: number; items: VideoItem[]; state: 'ok' | 'unavailable'; failures: number; nextTry: number; freshMs?: number };
/** `freshMs`: how long this answer counts as current, when it is not ten minutes (a read that costs the person's quota). */
export type ChannelAnswer = VideoItem[] | { items: VideoItem[]; freshMs: number };
const FRESH_MS = 10 * 60_000, KEEP_MS = 14 * 24 * 60 * 60_000, CHANNEL_LIMIT = 80, VIDEO_LIMIT = 15, TEXT_LIMIT = 1500, FILE_BYTES = 12_000_000, SAVE_MS = 5_000;
/** Waits after a first, second, ... failure in a row. The first ones fit a page that is open; the last is once an hour,
 * so a channel that stays closed costs at most five requests in its first hour and one in each later hour of use. */
export const RETRY_WAITS = [4_000, 20_000, 2 * 60_000, 10 * 60_000, 30 * 60_000, 60 * 60_000];

const text = (value: unknown) => typeof value === 'string';
const usable = (value: unknown): value is VideoItem => {
  const item = (value || {}) as Record<string, any>;
  return item.schema === 'gods-eye.video.v1' && [item.key, item.platformId, item.url, item.title, item.description, item.publishedAt, item.channel?.id, item.channel?.name, item.channel?.url].every(text)
    && Array.isArray(item.hashtags) && Array.isArray(item.categories);
};

export function createChannelReads(deps: { read(channel: CuratedChannel, observedAt: string): Promise<ChannelAnswer>; file?: string; now?: () => number }) {
  const now = deps.now || Date.now, reads = new Map<string, ChannelRead>(), inflight = new Map<string, Promise<ChannelRead>>();
  let loaded = !deps.file, timer: ReturnType<typeof setTimeout> | undefined, version = 0;
  const load = () => {
    if (loaded) return;
    loaded = true;
    try {
      let removedApi = false;
      if (fs.statSync(deps.file!).size > FILE_BYTES) return;
      const saved = JSON.parse(fs.readFileSync(deps.file!, 'utf8')) as { version?: unknown; channels?: unknown };
      if (saved.version !== 1 || !Array.isArray(saved.channels)) return;
      for (const row of saved.channels.slice(0, CHANNEL_LIMIT)) {
        const { id, at, items } = (row || {}) as Record<string, unknown>;
        if (Array.isArray(items) && items.some(item => usable(item) && !isYoutubeRss(item))) removedApi = true;
        if (!text(id) || typeof at !== 'number' || !(at <= now()) || now() - at > KEEP_MS || !Array.isArray(items)) continue;
        const good = items.filter(usable).filter(isYoutubeRss);
        if (good.length && !reads.has(id as string)) reads.set(id as string, { at, items: good, state: 'ok', failures: 0, nextTry: 0 });
      }
      if (removedApi) scheduleSave();
    } catch { /* first use, or a damaged file: start empty */ }
  };
  const save = async () => {
    timer = undefined;
    const channels = [...reads].filter(([, read]) => read.items.some(isYoutubeRss)).sort((a, b) => b[1].at - a[1].at).slice(0, CHANNEL_LIMIT)
      .map(([id, read]) => ({ id, at: read.at, items: read.items.filter(isYoutubeRss).slice(0, VIDEO_LIMIT).map((item) => ({ ...item, description: item.description.slice(0, TEXT_LIMIT) })) }));
    const temp = `${deps.file}.${process.pid}.tmp`;
    try { await fs.promises.writeFile(temp, JSON.stringify({ version: 1, channels }), { mode: 0o600 }); await fs.promises.rename(temp, deps.file!); }
    catch { await fs.promises.rm(temp, { force: true }).catch(() => undefined); /* kept in memory; the next read tries again */ }
  };
  const scheduleSave = () => { if (deps.file && !timer) { timer = setTimeout(() => void save(), SAVE_MS); timer.unref?.(); } };
  const prune = (dropApi = false) => {
    for (const [id, read] of reads) {
      const items = read.items.filter(item => isYoutubeRss(item) ? now() - read.at <= KEEP_MS : !dropApi && now() - read.at < YOUTUBE_UPLOADS_MS);
      if (items.length === read.items.length) continue;
      reads.set(id, { ...read, items, nextTry: 0, failures: 0, at: 0 }); version += 1;
      scheduleSave();
    }
  };
  const keep = (id: string, read: ChannelRead, changed: boolean) => {
    reads.delete(id);
    while (reads.size >= CHANNEL_LIMIT) reads.delete(reads.keys().next().value as string);
    reads.set(id, read);
    if (changed) version += 1;
    if (changed) scheduleSave();
  };
  const api = {
    /** What is kept now, without reading anything. */
    peek(id: string) { load(); prune(); return reads.get(id); },
    all() { load(); prune(); return [...reads.values()]; },
    /** Grows when a read brought other videos, so a view knows whether to build its list again. */
    version() { prune(); return version; },
    prune(dropApi = false) { prune(dropApi); },
    /** Whether this channel should be asked now: older than ten minutes, or failed and its wait is over. */
    due(id: string) { load(); prune(); const read = reads.get(id); return !read || (read.failures ? read.nextTry <= now() : now() - read.at >= (read.freshMs ?? FRESH_MS)); },
    /** A read of the public feed; it never rejects. A failure keeps the videos of the last good read. */
    refresh(channel: CuratedChannel): Promise<ChannelRead> {
      load(); prune();
      let pending = inflight.get(channel.id);
      if (!pending) {
        pending = deps.read(channel, new Date(now()).toISOString())
          .then((answer): ChannelRead => ({ at: now(), state: 'ok', failures: 0, nextTry: 0, ...(Array.isArray(answer) ? { items: answer } : answer) }))
          .catch((): ChannelRead => {
            const last = reads.get(channel.id), failures = (last?.failures || 0) + 1;
            return { at: last?.at ?? 0, items: last?.items || [], state: 'unavailable', failures, nextTry: now() + RETRY_WAITS[Math.min(failures, RETRY_WAITS.length) - 1] };
          })
          .then((read) => {
            const before = reads.get(channel.id);
            const changed = read.state === 'ok' && (before?.at !== read.at || JSON.stringify(before?.items) !== JSON.stringify(read.items));
            keep(channel.id, read, changed);
            return read;
          })
          .finally(() => inflight.delete(channel.id));
        inflight.set(channel.id, pending);
      }
      return pending;
    },
    /** Kept when it is current, otherwise read now. */
    get(channel: CuratedChannel, force = false): Promise<ChannelRead> {
      return force || api.due(channel.id) ? api.refresh(channel) : Promise.resolve(reads.get(channel.id)!);
    },
    set(id: string, items: VideoItem[]) { load(); keep(id, { at: now(), items, state: 'ok', failures: 0, nextTry: 0 }, true); },
    delete(id: string) { load(); if (reads.delete(id)) { version += 1; scheduleSave(); } },
    /** The person has left: what the file holds goes out of memory, and the next view reads it again. A channel whose
     * failure is still counted stays, so its waits go on; without a file, or with a save that waits, nothing goes. */
    release() { if (!deps.file || timer || !loaded) return; for (const [id, read] of reads) if (!read.failures && !inflight.has(id)) reads.delete(id); loaded = false; },
    /** Writes a waiting save now (tests). */
    async flush() { if (timer) { clearTimeout(timer); await save(); } },
  };
  return api;
}
