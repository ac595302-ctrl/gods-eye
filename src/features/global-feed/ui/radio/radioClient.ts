import { notify } from '../../../../platform/notifications/notify';
import { noJson } from '../../../../shared/noJson';
import { useSyncExternalStore } from 'react';
import { RADIO_SCHEMA, type RadioQuery, type RadioStation, type RadioStationsResponse } from '../../shared/radio';

/** All Radio surfaces follow the same bounded logo checks. A partial directory is useful immediately,
 * but an empty pending check is neither a negative answer nor a reason to repeat a directory lookup. */
export async function stationList(query: RadioQuery, signal: AbortSignal, options: {
  refresh?: boolean; limit?: number; progress?(stations: RadioStation[]): void;
} = {}): Promise<RadioStation[]> {
  const limit = options.limit ?? 40;
  let shown: RadioStation[] = [], retained: RadioStation[] = [];
  const saved = () => retained.map(station => station.retained
    ? { ...station, retained: { ...station.retained, directory: 'unavailable' as const } } : station);
  for (const delay of [0, 750, 1_600, 3_200, 5_000]) {
    signal.throwIfAborted();
    if (delay) await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { signal.removeEventListener('abort', cancel); resolve(); }, delay);
      function cancel() { clearTimeout(timer); reject(signal.reason); }
      signal.addEventListener('abort', cancel, { once: true });
    });
    let page: RadioStationsResponse;
    try { page = await readRadioStations(query, signal, delay ? true : options.refresh ? 'directory' : false); }
    catch (error) {
      signal.throwIfAborted();
      if (retained.length) return saved();
      if (shown.length) return shown;
      throw error;
    }
    signal.throwIfAborted();
    // A retained answer is provisional. Even a shorter, or empty, completed
    // directory must replace it. Never combine different snapshots.
    if (page.directoryState) {
      retained = page.stations.filter(station => station.retained).slice(0, limit);
      if (page.directoryState === 'unavailable') {
        if (!retained.length) throw Error('The station directory is unavailable. Try again in a moment.');
        return saved();
      }
      if (retained.length) options.progress?.(retained);
      continue;
    }
    retained = [];
    const seen = new Set(shown.map(item => item.id));
    const added = page.stations.filter(item => !seen.has(item.id));
    if (added.length) {
      shown = [...shown, ...added].slice(0, limit);
      if (shown.length >= limit || !page.logosPending) return shown;
      options.progress?.(shown);
    }
    if (!page.logosPending) return shown;
  }
  if (retained.length) return retained.map(station => station.retained
    ? { ...station, retained: { ...station.retained, directory: 'unconfirmed' as const } } : station);
  if (!shown.length) throw Error('Station artwork is still being checked. Try again in a moment.');
  return shown;
}

/** Browser side of Global Feed radio: one bounded answer cache per query, favourites in this browser, and Play. */
const FAVOURITES_KEY = 'gods-eye.radio.favourites.v1';
const FAVOURITE_LIMIT = 50;
const answers = new Map<string, { at: number; body: RadioStationsResponse }>();

const ANSWER_MS = 5 * 60_000;
const warming = new Map<string, Promise<RadioStationsResponse>>();
function queryKey(query: RadioQuery) {
  const params = new URLSearchParams(query.text ? { q: query.text } : { tag: query.tag || 'news' });
  if (query.countryCode) params.set('country', query.countryCode);
  return params.toString();
}

/** This browser's recent answer for the query, if any: Radio shows it at once instead of "Finding stations". */
export function peekRadioStations(query: RadioQuery): RadioStationsResponse | undefined {
  const kept = answers.get(queryKey(query));
  return kept && Date.now() - kept.at < ANSWER_MS ? kept.body : undefined;
}

/** Leaving Radio keeps the two newest answers, so it opens with its last list; the others are read again. */
export function trimRadioAnswers() { while (answers.size > 2) answers.delete(answers.keys().next().value as string); }

/** Asks for a query's stations ahead (pointing at the Radio tab), once at a time; a later read takes the answer. */
export function warmRadioStations(query: RadioQuery) {
  const key = queryKey(query);
  if (peekRadioStations(query) || warming.has(key)) return;
  warming.set(key, readRadioStations(query).finally(() => warming.delete(key)));
  warming.get(key)!.catch(() => undefined);
}

/** `fresh`: skip this browser's copy (used once when the server was still checking station logos). */
export async function readRadioStations(query: RadioQuery, signal?: AbortSignal, fresh: boolean | 'directory' = false): Promise<RadioStationsResponse> {
  const key = queryKey(query), kept = answers.get(key);
  if (!fresh && kept && Date.now() - kept.at < ANSWER_MS) return kept.body;
  // A read started ahead (warmRadioStations) is joined, not repeated; a caller's abort still ends its own wait.
  const ahead = !fresh && warming.get(key);
  if (ahead && signal?.aborted) throw signal.reason;
  if (ahead) return signal ? Promise.race([ahead, new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))]) : ahead;
  const response = await fetch(`/api/radio/stations?${key}${fresh === 'directory' ? '&refresh=1' : ''}`, { credentials: 'same-origin', signal });
  const body = await response.json().catch(noJson) as RadioStationsResponse & { error?: string };
  // A read that its caller ended while the answer arrived is no answer: kept, it would stand for five minutes.
  signal?.throwIfAborted();
  if (!response.ok || !Array.isArray(body.stations)) throw Error(body.error || 'The station directory does not answer now.');
  // A logo check in progress, or an empty directory, must never become a five-minute negative answer.
  if (!body.stations.length || body.directoryState || body.stations.some(station => station.retained)) {
    answers.delete(key);
    return body;
  }
  answers.delete(key); if (answers.size >= 12) answers.delete(answers.keys().next().value as string);
  answers.set(key, { at: Date.now(), body });
  return body;
}

export function stationObservation(station: RadioStation) {
  if (!station.retained) return '';
  const seen = new Date(station.retained.knownAt);
  const when = Number.isFinite(seen.getTime()) ? seen.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
  return when ? 'Saved listing · seen ' + when : 'Saved listing';
}

/** The station logo, always from this app (the server checks and keeps it); never the directory's own address. */
export const radioLogoUrl = (station: Pick<RadioStation, 'id' | 'logo'>) =>
  station.logo?.startsWith('/api/radio/logo/') ? station.logo : `/api/radio/logo/${encodeURIComponent(station.id)}`;

/** Asks the directory for the station's current address (and counts the play); the listed address is the fallback. */
export async function radioStreamFor(station: RadioStation): Promise<string> {
  try {
    const response = await fetch(`/api/radio/play/${encodeURIComponent(station.id)}`, { method: 'POST', credentials: 'same-origin' });
    const body = await response.json().catch(noJson) as { url?: string };
    return typeof body.url === 'string' && body.url.startsWith('https://') ? body.url : station.stream;
  } catch { return station.stream; }
}

/** After an HLS station fails before it plays: this app's copy of its playlist without the renditions that do not load,
 * or '' when there is nothing to leave out (radioRoutes.ts, HLS repair). */
export async function radioRepairFor(station: RadioStation): Promise<string> {
  try {
    const response = await fetch(`/api/radio/repair/${encodeURIComponent(station.id)}`, { method: 'POST', credentials: 'same-origin' });
    const body = await response.json().catch(noJson) as { url?: string };
    return typeof body.url === 'string' && body.url.startsWith('/api/radio/hls/') ? body.url : '';
  } catch { return ''; }
}

const listeners = new Set<() => void>();
let favourites: RadioStation[] = readFavourites();
function readFavourites(): RadioStation[] {
  try {
    const parsed = JSON.parse(globalThis.localStorage?.getItem(FAVOURITES_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((item) => item?.schema === RADIO_SCHEMA && !item.retained && typeof item.id === 'string' && typeof item.stream === 'string').slice(0, FAVOURITE_LIMIT) : [];
  } catch { return []; }
}
export function toggleRadioFavourite(station: RadioStation) {
  const known = favourites.some((item) => item.id === station.id);
  // A retained listing confirms neither stream availability nor a current directory entry.
  if (!known && station.retained) return;
  // The fiftieth is the last: the oldest one never goes in silence.
  if (!known && favourites.length >= FAVOURITE_LIMIT) { notify({ featureId: 'global-feed', level: 'warning', passing: true, title: `Radio keeps ${FAVOURITE_LIMIT} favourites`, message: 'Remove one, then add this station.' }); return; }
  favourites = favourites.some((item) => item.id === station.id) ? favourites.filter((item) => item.id !== station.id) : [station, ...favourites].slice(0, FAVOURITE_LIMIT);
  try { globalThis.localStorage?.setItem(FAVOURITES_KEY, JSON.stringify(favourites)); }
  catch { notify({ featureId: 'global-feed', level: 'warning', passing: true, title: 'This favourite is kept only until you close the app', message: 'The storage of this device is full.' }); }
  for (const listener of listeners) listener();
}
export const useRadioFavourites = () => useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => favourites, () => favourites);

/** Stations that sent a picture here (12 Dec 2026): the directory rarely names a video codec, so a station's card shows
 * "Video" once it has been seen to send one. The newest 200, in this browser. */
const VIDEO_KEY = 'gods-eye.radio.video.v1';
const VIDEO_LIMIT = 200;
const videoListeners = new Set<() => void>();
let videoIds: ReadonlySet<string> = readVideoIds();
function readVideoIds(): ReadonlySet<string> {
  try {
    const parsed = JSON.parse(globalThis.localStorage?.getItem(VIDEO_KEY) || '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)).slice(0, VIDEO_LIMIT) : []);
  } catch { return new Set(); }
}
export function noteRadioVideo(stationId: string) {
  if (videoIds.has(stationId)) return;
  videoIds = new Set([stationId, ...videoIds].slice(0, VIDEO_LIMIT));
  try { globalThis.localStorage?.setItem(VIDEO_KEY, JSON.stringify([...videoIds])); } catch { /* kept for this session */ }
  for (const listener of videoListeners) listener();
}
export const useRadioVideoIds = () => useSyncExternalStore((listener) => { videoListeners.add(listener); return () => { videoListeners.delete(listener); }; }, () => videoIds, () => videoIds);

/** HLS plays only where the browser has its own HLS player (the desktop app has; 12 Dec 2026). Asked once. */
let hlsAnswer: boolean | undefined;
export function browserPlaysHls() {
  if (hlsAnswer === undefined) {
    try { hlsAnswer = typeof document !== 'undefined' && document.createElement('video').canPlayType('application/vnd.apple.mpegurl') !== ''; } catch { hlsAnswer = false; }
  }
  return hlsAnswer;
}
