import type { VideoItem } from '../../shared/videoFeed';

/** How long ago; nothing when the date is not known (it said "just now" or an invalid date). */
export const ago = (iso: string, now = Date.now()) => {
  if (!Number.isFinite(Date.parse(iso))) return '';
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  return minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min ago` : minutes < 1440 ? `${Math.round(minutes / 60)} h ago` : minutes < 60 * 24 * 30 ? `${Math.round(minutes / 1440)} d ago` : new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};
export const compact = (value?: number) => value === undefined ? '' : value >= 1e9 ? `${(value / 1e9).toFixed(1)}B` : value >= 1e6 ? `${(value / 1e6).toFixed(1)}M` : value >= 1e3 ? `${(value / 1e3).toFixed(value >= 1e4 ? 0 : 1)}K` : String(value);
export const clock = (seconds: number) => {
  const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60, rest = Math.floor(seconds % 60);
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}` : `${minutes}:${String(rest).padStart(2, '0')}`;
};
/** ISO 8601 duration (PT1H2M3S) as the platform's own clock text (1:02:03); undefined when it states none. */
export function durationText(iso?: string) {
  const match = iso?.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!match) return undefined;
  const seconds = (Number(match[1] || 0) * 86400) + (Number(match[2] || 0) * 3600) + (Number(match[3] || 0) * 60) + Number(match[4] || 0);
  return seconds > 0 ? clock(seconds) : undefined;
}
/** YouTube keeps each video's picture in several sizes under the same address. The large one stands on the stage (the
 * player goes back to the given one where a video has none); the 320 px one fills a queue row with a third of the memory. */
const PICTURE = /^(https:\/\/i\d?\.ytimg\.com\/vi\/[\w-]{6,20}\/)hqdefault\.jpg$/;
export const largePicture = (url: string) => url.replace(PICTURE, '$1maxresdefault.jpg');
export const rowPicture = (url: string) => url.replace(PICTURE, '$1mqdefault.jpg');
/** The one-line state a card shows: on air with its audience, scheduled, or its age and views. */
export function videoByline(item: VideoItem) {
  if (item.live === 'live') return `Live${item.liveDetails?.concurrentViewers !== undefined ? ` · ${compact(item.liveDetails.concurrentViewers)} watching` : ''}`;
  if (item.live === 'upcoming') return item.liveDetails?.scheduledStart ? `Scheduled ${new Date(item.liveDetails.scheduledStart).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : 'Scheduled';
  return [item.embeddable === false ? `Plays on ${platformLabel(item)}` : '', item.stats?.views !== undefined ? `${compact(item.stats.views)} views` : '', ago(item.publishedAt)].filter(Boolean).join(' · ');
}
export const platformLabel = (item: VideoItem) => item.platform === 'youtube' ? 'YouTube' : item.platform === 'x' ? 'X' : 'Reddit';
