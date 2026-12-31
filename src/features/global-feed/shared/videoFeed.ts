import type { MediaSourceArea } from '../../../shared/mediaSourceArea';
/** Global Feed video (plan: docs/GLOBAL_FEED_VIDEO_AND_SOCIAL_PLAN_2026-11-24.md). One record shape for every video,
 * live stream or Space, whatever the platform, so the feed, the player, Memory and Ask Feed read the same fields. */
export type VideoPlatform = 'youtube' | 'x' | 'reddit';
export type VideoLiveState = 'live' | 'upcoming' | 'ended' | 'none' | 'unknown';
export type VideoCategory = 'WORLD' | 'TECHNOLOGY' | 'FINANCE' | 'SPORTS' | 'CYBERSECURITY';
export type VideoStats = { views?: number; likes?: number; comments?: number; observedAt: string; source: string };
/** A public comment as the platform shows it: the author's public handle, never more. */
export type VideoComment = { id: string; author: string; authorUrl?: string; text: string; likes?: number; replies?: number; publishedAt: string };
export type VideoComments = { items: VideoComment[]; readAt: string; source: string; order: 'relevance' | 'time'; disabled?: boolean };
/** A chapter the publisher wrote into the description (a time and a title). */
export type VideoChapter = { at: number; title: string };
export type VideoLiveDetails = { scheduledStart?: string; actualStart?: string; actualEnd?: string; concurrentViewers?: number };
export type VideoItem = {
  sourceArea?: MediaSourceArea;
  schema: 'gods-eye.video.v1';
  /** `video:{platform}:{platform id}`: the canonical identity in Memory. */
  key: string;
  platform: VideoPlatform;
  platformId: string;
  url: string;
  title: string;
  description: string;
  hashtags: string[];
  thumbnail?: string;
  channel: { id: string; name: string; url: string };
  publishedAt: string;
  updatedAt?: string;
  live: VideoLiveState;
  /** ISO 8601 duration from the platform, when it states one. */
  duration?: string;
  stats?: VideoStats;
  /** False when the publisher lets it play on the platform only (YouTube `status.embeddable`); unknown without the key. */
  embeddable?: false;
  /** Live schedule and audience, from the platform API (YouTube Data API `liveStreamingDetails`). */
  liveDetails?: VideoLiveDetails;
  /** Chapters the publisher wrote into the description, in order. */
  chapters?: VideoChapter[];
  /** A directly playable file the platform's API lists (an X post's MP4 variant, a Reddit video's HLS stream with its
   * MP4 fallback), played by the browser's own player. */
  media?: { kind: 'mp4'; url: string } | { kind: 'hls'; url: string; fallbackMp4?: string; fallbackSilent?: boolean };
  /** A bounded sample of public comments, read on demand. */
  comments?: VideoComments;
  categories: VideoCategory[];
  /** Where the record came from (the feed or API), for provenance chips. */
  source: string;
  licence: 'platform-terms';
  /** Provider acquisition clocks, distinct from publish time and durable Memory admission. */
  apiObservation?: { listingAt?: string; detailsAt?: string };
  /** What this view may save in Unified Memory. */
  retention?: 'listing' | 'reference';
  /** Memory object ID, once retained. */
  objectId?: string;
};

export type CuratedChannel = { id: string; name: string; categories: VideoCategory[]; liveChannel?: boolean };
/** Channels whose public feeds were checked on 24 Nov 2026 (all returned their own titles). `liveChannel` marks
 * broadcasters that usually run a continuous live stream; whether one is on air is read, never assumed. */
export const CURATED_CHANNELS: CuratedChannel[] = [
  { id: 'UChqUTb7kYRX8-EiaN3XFrSQ', name: 'Reuters', categories: ['WORLD', 'FINANCE'] },
  { id: 'UC52X5wxOL_s5yw0dQk7NtgA', name: 'Associated Press', categories: ['WORLD'] },
  { id: 'UC16niRr50-MSBwiO3YDb3RA', name: 'BBC News', categories: ['WORLD'] },
  { id: 'UCoMdktPbSTixAyNGwb-UYkQ', name: 'Sky News', categories: ['WORLD'], liveChannel: true },
  { id: 'UCNye-wNBqNL5ZzHSJj3l8Bg', name: 'Al Jazeera English', categories: ['WORLD'], liveChannel: true },
  { id: 'UCknLrEdhRCp1aegoMqRaCZg', name: 'DW News', categories: ['WORLD'], liveChannel: true },
  { id: 'UCQfwfsi5VrQ8yKZ-UWmAEFg', name: 'FRANCE 24 English', categories: ['WORLD'], liveChannel: true },
  { id: 'UCBi2mrWuNuyYy4gbM6fU18Q', name: 'ABC News', categories: ['WORLD'], liveChannel: true },
  { id: 'UCeY0bbntWzzVIaj2z3QigXg', name: 'NBC News', categories: ['WORLD'], liveChannel: true },
  { id: 'UC8p1vwvWtl6T73JiExfWs1g', name: 'CBS News', categories: ['WORLD'], liveChannel: true },
  // Balance (owner, 24 Nov 2026: impartial sources): right-of-centre and centre outlets beside the networks above.
  // Feeds checked 24 Nov 2026 (each returned its own title). LiveNOW from FOX and GB News stream continuously.
  { id: 'UCJg9wBPyKMNA5sRDnvzmkdg', name: 'LiveNOW from FOX', categories: ['WORLD'], liveChannel: true },
  { id: 'UCXIJgqnII2ZOINSWNOGFThA', name: 'Fox News', categories: ['WORLD'] },
  { id: 'UCCjG8NtOig0USdrT5D1FpxQ', name: 'NewsNation', categories: ['WORLD'] },
  { id: 'UCx6h-dWzJ5NpAlja1YsApdg', name: 'Newsmax', categories: ['WORLD'] },
  { id: 'UC0vn8ISa4LKMunLbzaXLnOQ', name: 'GB News', categories: ['WORLD'], liveChannel: true },
  { id: 'UC6ZFN9Tx6xh-skXCuRHCDpQ', name: 'PBS NewsHour', categories: ['WORLD'] },
  { id: 'UCb--64Gl51jIEVE-GLDAVTg', name: 'C-SPAN', categories: ['WORLD'] },
  { id: 'UCIALMKvObZNtJ6AmdCLP7Lg', name: 'Bloomberg Television', categories: ['FINANCE'], liveChannel: true },
  { id: 'UCvJJ_dzjViJCoLf5uKUTwoA', name: 'CNBC', categories: ['FINANCE'] },
  { id: 'UCrp_UI8XtuYfpiqluWLD7Lw', name: 'CNBC Television', categories: ['FINANCE'] },
  { id: 'UCEAZeUIeJs0IjQiqTCdVSIg', name: 'Yahoo Finance', categories: ['FINANCE'], liveChannel: true },
  { id: 'UCK7tptUDHh-RYDsdxO1-5QQ', name: 'The Wall Street Journal', categories: ['FINANCE', 'WORLD'] },
  { id: 'UCoUxsWakJucWg46KW5RsvPw', name: 'Financial Times', categories: ['FINANCE'] },
  { id: 'UCrM7B7SL_g1edFOnmj-SDKg', name: 'Bloomberg Tech', categories: ['TECHNOLOGY'] },
  { id: 'UCddiUEpeqJcYeBxX1IVBKvQ', name: 'The Verge', categories: ['TECHNOLOGY'] },
  { id: 'UCCjyq_K1Xwfg8Lndy7lKMpA', name: 'TechCrunch', categories: ['TECHNOLOGY'] },
  { id: 'UCBJycsmduvYEL83R_U4JriQ', name: 'Marques Brownlee', categories: ['TECHNOLOGY'] },
  { id: 'UCiWLfSweyRNmLpgEHekhoAg', name: 'ESPN', categories: ['SPORTS'] },
  { id: 'UCDVYQ4Zhbm3S2dlz7P1GBDg', name: 'NFL', categories: ['SPORTS'] },
  { id: 'UCWJ2lWNubArHWmf3FIHbfcQ', name: 'NBA', categories: ['SPORTS'] },
  { id: 'UCJ6q9Ie29ajGqKApbLqfBOg', name: 'Black Hat', categories: ['CYBERSECURITY'] },
  { id: 'UC6Om9kAkl32dWlDSNlDS9Iw', name: 'DEF CON', categories: ['CYBERSECURITY'] },
  { id: 'UCVeW9qkBjo3zosnqUbG7CFw', name: 'John Hammond', categories: ['CYBERSECURITY'] },
  { id: 'UC9x0AN7BWHpCDHSm9NiJFJQ', name: 'NetworkChuck', categories: ['CYBERSECURITY', 'TECHNOLOGY'] },
];
export const VIDEO_CATEGORIES: VideoCategory[] = ['WORLD', 'TECHNOLOGY', 'FINANCE', 'SPORTS', 'CYBERSECURITY'];
export const isVideoCategory = (value: unknown): value is VideoCategory => VIDEO_CATEGORIES.includes(value as VideoCategory);
/** The channels for a Global Feed category ("ALL" reads every category's channels). */
export const channelsFor = (category: string) => category === 'ALL' ? CURATED_CHANNELS : CURATED_CHANNELS.filter((channel) => channel.categories.includes(category as VideoCategory));
/** Hashtags as the publisher wrote them, in order, without duplicates (case-insensitive). */
export function hashtagsIn(text: string) {
  const seen = new Set<string>(), tags: string[] = [];
  for (const match of text.matchAll(/(^|\s)#([\p{L}\p{N}_]{2,40})/gu)) { const key = match[2].toLowerCase(); if (!seen.has(key)) { seen.add(key); tags.push(match[2]); } }
  return tags.slice(0, 12);
}

/** Publisher chapters: description lines that start with a time (0:00, 1:02:03), YouTube's own chapter convention. A
 * list counts only when it starts at 0:00 and has at least three rising times, as YouTube requires. */
export function chaptersIn(description: string): VideoChapter[] {
  const chapters: VideoChapter[] = [];
  for (const line of description.split(/\r?\n/)) {
    const match = line.match(/^\s*[\[(]?((?:\d{1,2}:)?\d{1,2}:\d{2})[\])]?\s*[-–—:|]?\s*(.{2,120})$/);
    if (!match) continue;
    const at = match[1].split(':').map(Number).reduce((sum, part) => sum * 60 + part, 0);
    if (chapters.length && at <= chapters[chapters.length - 1].at) continue;
    chapters.push({ at, title: match[2].trim() });
  }
  return chapters.length >= 3 && chapters[0].at === 0 ? chapters.slice(0, 60) : [];
}
