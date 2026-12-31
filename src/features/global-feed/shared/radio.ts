import type { MediaSourceArea } from '../../../shared/mediaSourceArea';
/** Global Feed radio (4 Dec 2026). Stations come from Radio Browser, a free, open directory of internet radio.
 * Only stations with an HTTPS stream that the browser can play are listed: a direct stream (MP3, AAC, Ogg) or, since
 * 12 Dec 2026, an HLS stream (a playlist of short segments, which can also carry a picture). The app's media policy
 * allows HTTPS media only, and no stream passes through the app's server. */
export const RADIO_SCHEMA = 'gods-eye.radio-station/v1';

export interface RadioStation {
  schema: typeof RADIO_SCHEMA;
  /** Radio Browser's station UUID. */
  id: string;
  name: string;
  /** The HTTPS stream address from the directory. Playing asks the directory again (it counts the play). */
  stream: string;
  homepage: string;
  /** The directory's icon address (HTTP or HTTPS). The page never loads it: the server checks it and serves `logo`. */
  favicon: string;
  /** This app's copy of the station logo (`/api/radio/logo/<id>`); only stations with a usable logo are listed. */
  logo?: string;
  tags: string[];
  country: string;
  countryCode: string;
  language: string;
  /** The directory's codec names ("AAC", "AAC, H.264"); empty when the directory does not know them. */
  codec: string;
  bitrate: number;
  /** Directory votes, when the directory supplied them. Older Memory records did not retain this count. */
  votes?: number;
  /** An HLS stream (12 Dec 2026): many news stations stream only this way. Favourites saved earlier lack the field;
   * `radioStationIsHls` also reads the address. */
  hls?: boolean;
  /** The directory names a video codec. Most video streams are not marked: the player shows a picture when one arrives. */
  video?: boolean;
  /** Where the directory lists the station (its own location, not where its news happens). Only when given. */
  place?: { lat: number; lng: number };
  sourceArea?: MediaSourceArea;
  /** A saved directory observation, not a claim that the station is currently available. */
  retained?: { knownAt: string; directory: 'checking' | 'unavailable' | 'unconfirmed'; recordId: string };
}

/** `logosPending`: stations whose logo check had not finished; asking again a few seconds later can list more. */
export interface RadioStationsResponse { stations: RadioStation[]; query: RadioQuery; source: 'Radio Browser'; observedAt: string; cached: boolean; logosPending?: number; directoryState?: 'checking' | 'unavailable' }
export interface RadioQuery { tag?: string; text?: string; countryCode?: string }

/** The directory tag that best fits each feed topic's sources. Custom keyword-only topics search by their name. */
export const RADIO_TAG_FOR_BASE: Record<string, string> = {
  ALL: 'news', WORLD: 'news', TECHNOLOGY: 'technology', FINANCE: 'business', SPORTS: 'sports', CYBERSECURITY: 'technology',
  ENTERTAINMENT: 'entertainment', SCIENCE: 'science', HEALTH: 'health', CLIMATE: 'news',
};
export const PLAYABLE_RADIO_CODECS = new Set(['MP3', 'AAC', 'AAC+', 'OGG', 'OPUS']);
const VIDEO_CODEC = /^(?:H\.?26[45]|HEVC|AVC1?|VP[89]|AV1)$/i;
const HLS_ADDRESS = /\.m3u8(?:[?#]|$)/i;

/** True for an HLS station, including a favourite saved before the `hls` field existed. */
export const radioStationIsHls = (station: Pick<RadioStation, 'hls' | 'stream'>) => station.hls ?? HLS_ADDRESS.test(station.stream);

const text = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const httpsUrl = (value: unknown) => { const raw = text(value, 800); try { return new URL(raw).protocol === 'https:' ? raw : ''; } catch { return ''; } };
const webUrl = (value: unknown) => { const raw = text(value, 800); try { return /^https?:$/.test(new URL(raw).protocol) ? raw : ''; } catch { return ''; } };

/** One directory record → a station the browser can play, or null (broken, not HTTPS, or an unplayable codec).
 * A direct stream must name a codec the browser decodes. An HLS stream is opened by the browser's own HLS player, which
 * reads the codecs from the playlist, so an unknown codec is allowed; a named sound codec must still be a playable one. */
export function radioStationFromDirectory(raw: Record<string, unknown>): RadioStation | null {
  const id = text(raw.stationuuid, 64), name = text(raw.name, 400), codecText = text(raw.codec, 32).toUpperCase();
  const stream = httpsUrl(raw.url_resolved) || httpsUrl(raw.url);
  if (!/^[0-9a-f-]{36}$/i.test(id) || !name || !stream || Number(raw.lastcheckok) === 0) return null;
  const hls = Number(raw.hls) === 1 || HLS_ADDRESS.test(stream);
  const codecs = codecText === 'UNKNOWN' ? [] : codecText.split(/\s*,\s*/).filter(Boolean);
  const video = codecs.some((codec) => VIDEO_CODEC.test(codec));
  const sound = codecs.filter((codec) => !VIDEO_CODEC.test(codec));
  const playable = hls ? !sound.length || sound.some((codec) => PLAYABLE_RADIO_CODECS.has(codec)) : PLAYABLE_RADIO_CODECS.has(codecText);
  if (!playable) return null;
  return {
    schema: RADIO_SCHEMA, id, name, stream, homepage: httpsUrl(raw.homepage) || text(raw.homepage, 300), favicon: webUrl(raw.favicon),
    tags: text(raw.tags, 400).split(',').map((tag) => tag.trim()).filter(Boolean).slice(0, 5),
    country: text(raw.country, 60), countryCode: text(raw.countrycode, 4).toUpperCase(), language: text(raw.language, 60),
    codec: codecs.join(', '), bitrate: Math.max(0, Math.trunc(Number(raw.bitrate) || 0)), votes: Math.max(0, Math.trunc(Number(raw.votes) || 0)),
    ...(hls ? { hls: true } : {}), ...(video ? { video: true } : {}),
    ...listedPlace(raw.geo_lat, raw.geo_long),
  };
}

/** A trailing name part that only names a stream format ("MP3 128k", "AAC 192k", "OPUS 24k", "128 kbps", "HLS", "720P"). */
const FORMAT_PART = /^(?:(?:MP3|AAC\+?|HE-?AAC|OGG|OPUS|FLAC|HLS|HQ|LQ|\d{3,4}P)(?:\s+|$)|\d{2,3}\s*k(?:bps|bit\/?s|b\/s)?(?:\s+|$))+$/i;
/** The station's name without a trailing format part: "Deutschlandfunk | DLF | MP3 128k" → "Deutschlandfunk | DLF". */
export function radioNameWithoutFormat(name: string): string {
  let rest = name.trim();
  for (let guard = 0; guard < 3; guard += 1) {
    const match = /^(.*\S)\s*(?:\||-|–|—|\/)\s*([^|\-–—/]+)$/.exec(rest) || /^(.*\S)\s*[([]([^()[\]]+)[)\]]$/.exec(rest);
    if (!match || !FORMAT_PART.test(match[2].trim())) break;
    rest = match[1].replace(/\s*(?:\||-|–|—|\/)\s*$/, '').trim();
  }
  return rest.length >= 2 ? rest : name;
}

/** How well a stream suits this app: one with a picture first, then AAC, MP3, other formats; a higher bitrate up to
 * 192 kbit/s. */
const formatScore = (station: RadioStation) => (station.video ? 4 : 0)
  + (/\bAAC/.test(station.codec) ? 3 : /\bMP3/.test(station.codec) ? 2 : radioStationIsHls(station) ? 1.5 : 1) + Math.min(station.bitrate, 192) / 192;

/** One card per station (owner, 12 Dec 2026): the directory lists some stations once per format ("… | MP3 128k",
 * "… | AAC 192k", "… | OPUS 24k"). Entries with the same name without its format part and the same country become one,
 * at the place of the first, with the best format. A name with unreadable letters ("????? ?????") says nothing about
 * which station it is, so such entries become one only when their website is also the same. */
export function mergeRadioFormats(stations: RadioStation[]): RadioStation[] {
  const at = new Map<string, number>(), merged: RadioStation[] = [];
  for (const station of stations) {
    const lost = LOST_LETTERS.test(station.name) ? `|${radioHomepageHost(station.homepage)}` : '';
    const key = `${radioNameWithoutFormat(station.name).toLowerCase()}|${station.countryCode}${lost}`;
    const index = at.get(key);
    if (index === undefined) { at.set(key, merged.length); merged.push(station); continue; }
    if (formatScore(station) > formatScore(merged[index])) merged[index] = station;
  }
  return merged;
}

/** The directory's station coordinates, when both are given and in range. 0,0 is the directory's empty value. */
function listedPlace(lat: unknown, lng: unknown): { place?: { lat: number; lng: number } } {
  if (lat === null || lng === null || lat === undefined || lng === undefined || lat === '' || lng === '') return {};
  const y = Number(lat), x = Number(lng);
  if (!Number.isFinite(y) || !Number.isFinite(x) || Math.abs(y) > 90 || Math.abs(x) > 180 || (y === 0 && x === 0)) return {};
  return { place: { lat: y, lng: x } };
}

/** The station's own name for a card: many directory names carry a keyword list after a separator ("IBIZA CHILLOUT
 * LOUNGE - Ambient, Deep House, Balearic, …"). The part before the first separator whose remainder is such a list is
 * the name; the full directory name stays the accessible name and tooltip. Nothing is cut with an ellipsis. */
export function radioStationTitle(fullName: string): string {
  const name = radioNameWithoutFormat(fullName);
  const separators = /\s+(?:-|–|—|\|\||\||::)\s+|:\s+/g;
  for (let match = separators.exec(name); match; match = separators.exec(name)) {
    const head = name.slice(0, match.index).trim(), rest = name.slice(match.index + match[0].length);
    const listLike = (rest.match(/,/g) || []).length >= 2 || (rest.match(/\s\|\|?\s/g) || []).length >= 2;
    if (head.length >= 3 && listLike) return head;
  }
  return name;
}

/** Unreadable letters (15 Dec 2026). The directory itself stores some names with every letter outside its character set
 * replaced by "?": its record for a Ukrainian station reads "????? ????? (???????)" byte for byte (0x3F), and others read
 * "POPFM ??????????" or "Russian Bards (??????? ?????)". The app decodes the directory's answer as UTF-8, so the letters
 * are lost before they arrive. A run of two or more "?" (or U+FFFD, a decoder's replacement character) is lost text;
 * one "?" alone, as in "Who's Next?", is part of a name. */
const LOST_LETTERS = /[?�]{2,}|�/;
const LOST_RUNS = /[?�]{2,}|�/g;
const READABLE = /[\p{L}\p{N}]/u;

/** The host of a station's own website ("homer.in.ua"), or '' when it has none. */
export function radioHomepageHost(homepage: string): string {
  try {
    const url = new URL(homepage);
    return /^https?:$/.test(url.protocol) ? url.hostname.replace(/^www\./i, '').toLowerCase() : '';
  } catch { return ''; }
}

/** The readable part of a name with lost letters: the lost runs, a lone "?" between them, and the brackets or separators
 * they leave empty go; every remaining character is the directory's own. */
function readablePart(name: string): string {
  let rest = name.replace(LOST_RUNS, ' ').replace(/(^|\s)\?(?=\s|$)/g, '$1');
  for (let guard = 0; guard < 3; guard += 1) rest = rest.replace(/\(\s*\)|\[\s*\]|\{\s*\}/g, ' ');
  return rest.replace(/\s*([-–—|:/·])\s*(?:[-–—|:/·]\s*)+/g, ' $1 ').replace(/^[\s\-–—|:/·,]+|[\s\-–—|:/·,]+$/g, '').replace(/\s+/g, ' ').trim();
}

/** What a station is called on screen.
 * - `name`: the directory's name (a card shows `radioStationTitle`, the tooltip and accessible name the full name).
 * - `name-part`: some letters are unreadable in the directory; the readable part is shown, with a note saying so.
 * - `website`: no letter is readable; the station's website host is shown, labelled as its website.
 * - `none`: no letter is readable and there is no website. The station list leaves such a station out; a favourite saved
 *   earlier says that its name is unreadable rather than showing question marks.
 * No name is made up: every title is the directory's own text or the station's own website host. */
export interface RadioDisplayName { title: string; fullName: string; basis: 'name' | 'name-part' | 'website' | 'none'; note?: string }
export function radioDisplayName(station: Pick<RadioStation, 'name' | 'homepage'>): RadioDisplayName {
  const name = station.name.trim();
  if (!LOST_LETTERS.test(name)) return { title: radioStationTitle(name), fullName: name, basis: 'name' };
  const part = readablePart(name);
  if (READABLE.test(part)) return { title: radioStationTitle(part), fullName: part, basis: 'name-part', note: 'Name partly unreadable in the directory' };
  const host = radioHomepageHost(station.homepage);
  if (host) return { title: host, fullName: `${host} (station website)`, basis: 'website', note: 'Website · name unreadable in the directory' };
  return { title: 'Station name unreadable', fullName: 'Station with an unreadable name', basis: 'none', note: 'The directory’s name for this station is unreadable' };
}
