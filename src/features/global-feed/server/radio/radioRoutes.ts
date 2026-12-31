import { countryArea } from '../../../world-map/server/sourceArea';
import type express from 'express';
import dns from 'node:dns/promises';
import { z } from 'zod';
import { readBoundedResponseBody } from '../../../../platform/network/server/boundedResponseBody';
import type { SafeFetch } from '../video/youtubeDataApi';
import { mergeRadioFormats, radioDisplayName, radioStationFromDirectory, radioStationIsHls, type RadioQuery, type RadioStation, type RadioStationsResponse } from '../../shared/radio';
import { createStationLogos, type LogoFetch } from './radioLogos';
import { createStationLists } from './radioLists';
import { SPEECH_PROVIDER } from '../../../../platform/speech/shared/speech';
import { speechProblemOf, speechStatus } from '../../../../platform/speech/server/speechService';
import { transportStreamSound } from './transportStream';
import { ON_AIR_MOST_BYTES, onAirText, streamTitle } from './radioOnAir';
import { hlsMasterWithout, notAudioStream, parseHlsPlaylist, readHlsSample, readStreamSample } from './radioSample';

/** Radio Browser (https://api.radio-browser.info): find mirrors through DNS, send a descriptive User-Agent, keep answers
 * for ten minutes (an older one is shown while a new one is read), and tell the directory about a play only when the operator presses Play. No stream passes through
 * this server; the browser plays the station's own HTTPS address. */
const USER_AGENT = 'GodsEye-desktop/1.0 (news reader; radio directory client)';
const FALLBACK_MIRRORS = ['de1.api.radio-browser.info', 'nl1.api.radio-browser.info', 'at1.api.radio-browser.info'];
const MIRROR_TTL_MS = 60 * 60_000;
/** With this many logos ready, a list is shown at once; the rest are checked behind it and the browser asks again. */
const LOGOS_ENOUGH = 12;

/** `transcribe`: local speech to text for a short sound sample (the app's speech model on this computer by default). */
type Transcribe = (bytes: Buffer, signal: AbortSignal) => Promise<{ text: string }>;
type Deps = { read: express.RequestHandler; mutate: express.RequestHandler; safeFetch: SafeFetch; now?: () => number; resolveMirrors?: () => Promise<string[]>; logoWaitMs?: number; transcribe?: Transcribe; sampleMs?: number;
  /** Keeps the stations shown in Unified Memory with their listed location (radioMemory.ts); runs after the answer. */
  retain?: (stations: RadioStation[], observedAt: string) => void;
  /** Approved canonical observations; checked again for every recovery, never cached by this route. */
  recover?: (signal: AbortSignal) => Promise<RadioStation[]>;
  recoveryWaitMs?: number;
  /** Where station logos are kept between launches; without it they stay in memory. */
  logoFolder?: string };
/** About twenty seconds of a station, at most 1.5 MB (320 kbit/s for 37 s). */
const SAMPLE_MS = 20_000, SAMPLE_BYTES = 1_500_000, SAMPLE_MIN_BYTES = 16_000;
const localTranscribe: Transcribe = async (bytes, signal) => {
  const { mediaProjection } = await import('../../../ask-ai/server/research/mediaReader');
  // HLS segments are MPEG transport streams; this call alone adds that container to the fixed list.
  return { text: (await mediaProjection(bytes, false, signal, ['mpegts'])).spoken };
};
/** An HLS sample can come from a picture rendition when the playlist has no sound-only one: more bytes than sound alone. */
const HLS_SAMPLE_BYTES = 4_000_000;
const PLAYLIST_BYTES = 512_000;
/** HLS repair: how long a repaired playlist is kept, how many are kept, and how many renditions are checked. */
const REPAIR_TTL_MS = 30 * 60_000, REPAIR_LIMIT = 32, REPAIR_RENDITIONS = 12;
/** How long a station list waits for logo checks it has not seen before; the rest finish in the background. */
// 1.5 s, not 3 s (6 Dec 2026: Radio was slow to open): the browser asks again after 2.5 s and adds the late stations.
const LOGO_WAIT_MS = 1_500;

async function discoverMirrors(): Promise<string[]> {
  const addresses = await dns.resolve4('all.api.radio-browser.info');
  const names = await Promise.all(addresses.slice(0, 8).map((address) => dns.reverse(address).then((found) => found[0] || '').catch(() => '')));
  const mirrors = [...new Set(names.filter((name) => /^[a-z0-9-]+\.api\.radio-browser\.info$/.test(name)))];
  return mirrors.length ? mirrors : FALLBACK_MIRRORS;
}

const queryInput = z.object({
  tag: z.string().trim().max(60).optional(),
  q: z.string().trim().max(60).optional(),
  country: z.string().trim().regex(/^[A-Za-z]{2}$/).optional(),
  limit: z.coerce.number().int().min(1).max(60).default(40),
  refresh: z.literal('1').optional(),
});

const releases = new Set<() => void>();
/** Gives back the station lists when nobody has used the app for a while (idleMemory.ts); their file stays. */
export const releaseRadioLists = () => { for (const release of releases) release(); };

export function registerRadioRoutes(app: express.Express, deps: Deps) {
  const now = deps.now || Date.now;
  let mirrors: { list: string[]; at: number } | null = null;
  const answers = createStationLists({ now, file: deps.logoFolder ? deps.logoFolder + '-lists.json' : undefined });
  releases.add(() => answers.release());
  const inflight = new Map<string, Promise<RadioStation[]>>();
  // Marks only arrays actually received in this process; a restored provider-cache file is not a new observation.
  const observedHere = new WeakSet<RadioStation[]>();
  // A first explicit retry should work even immediately after a cached empty answer.
  const manualReads = new Map<string, number>();
  const logos = createStationLogos({ fetch: deps.safeFetch as unknown as LogoFetch, now, folder: deps.logoFolder });
  // Coalesce concurrent recovery reads; do not cache their results across Memory withdrawals or revisions.
  let recovery: { controller: AbortController; promise: Promise<RadioStation[]>; users: number } | undefined;
  let lastRecoveryAt: number | undefined;
  const acquireRecovery = (signal: AbortSignal) => {
    if (!deps.recover || signal.aborted) return null;
    if (!recovery && lastRecoveryAt !== undefined && now() >= lastRecoveryAt && now() - lastRecoveryAt < 2_500) return null;
    if (!recovery) {
      const controller = new AbortController();
      const entry = { controller, users: 0, promise: undefined as unknown as Promise<RadioStation[]> };
      lastRecoveryAt = now();
      const deadline = setTimeout(() => controller.abort('Radio Memory read timed out'), 10_000);
      deadline.unref?.();
      entry.promise = Promise.resolve().then(() => deps.recover!(controller.signal)).finally(() => {
        clearTimeout(deadline);
        if (recovery === entry) recovery = undefined;
      });
      recovery = entry;
    }
    const entry = recovery;
    entry.users++;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      signal.removeEventListener('abort', release);
      entry.users--;
      if (!entry.users && recovery === entry) entry.controller.abort('No radio callers remain');
    };
    signal.addEventListener('abort', release, { once: true });
    return { promise: entry.promise, release };
  };

  let discovering: Promise<string[]> | undefined;
  const mirrorList = async () => {
    if (mirrors && now() - mirrors.at < MIRROR_TTL_MS) return mirrors.list;
    // One discovery per hour. A slow reverse DNS lookup must not block the first station list.
    if (!discovering) discovering = (deps.resolveMirrors || discoverMirrors)()
      .then(names => names.length ? names : FALLBACK_MIRRORS, () => FALLBACK_MIRRORS)
      .then(list => {
        mirrors = { list: [...list].sort(() => Math.random() - 0.5), at: now() };
        return mirrors.list;
      }).finally(() => { discovering = undefined; });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([discovering, new Promise<string[]>(resolve => {
        timer = setTimeout(() => resolve(mirrors?.list || FALLBACK_MIRRORS), 750);
      })]);
    } finally { clearTimeout(timer); }
  };
  /** Tries up to two mirrors; a failing mirror moves to the end of the list. */
  const directory = async (path: string, signal: AbortSignal, init: RequestInit = {}) => {
    const list = await mirrorList();
    let failure: unknown;
    for (const host of list.slice(0, 2)) {
      try {
        const { response } = await deps.safeFetch(`https://${host}${path}`, { ...init, headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...(init.headers || {}) } }, { timeoutMs: 7000, maxRedirects: 1, signal });
        if (!response.ok) throw Error(`Radio Browser answered ${response.status}`);
        return JSON.parse(new TextDecoder().decode(await readBoundedResponseBody(response, 1_500_000, { timeoutMs: 7000, signal }))) as unknown;
      } catch (error) {
        if (signal.aborted) throw error;
        failure = error;
        if (mirrors) mirrors.list = [...mirrors.list.filter((item) => item !== host), host];
      }
    }
    throw failure instanceof Error ? failure : Error('The radio directory is unavailable.');
  };
  const search = (params: Record<string, string>, limit: number, signal: AbortSignal) => {
    const query = new URLSearchParams({ ...params, is_https: 'true', hidebroken: 'true', order: 'clickcount', reverse: 'true', limit: String(Math.min(100, limit * 2)) });
    // A station whose directory name has no readable letter and that has no website has nothing true to be called on
    // a card, so it is not listed (15 Dec 2026). One with a website is listed under its website host (radioDisplayName).
    return directory(`/json/stations/search?${query}`, signal).then((rows) => (Array.isArray(rows) ? rows : [])
      .map((row) => radioStationFromDirectory(row as Record<string, unknown>))
      .filter((station): station is RadioStation => Boolean(station) && radioDisplayName(station!).basis !== 'none'));
  };
  /** Shared by every caller of the same search, so one caller leaving does not cancel it for the others. */
  const stationsFor = (query: RadioQuery, limit: number, refresh = false) => {
    const key = JSON.stringify([query.tag?.toLowerCase() || '', query.text?.toLowerCase() || '', query.countryCode || '', limit]);
    const kept = answers.get(key);
    // A manual retry can replace an empty directory. Coalesce repeated clicks and keep ordinary reads local.
    const lastManual = manualReads.get(key);
    const reread = refresh && (lastManual === undefined || now() - lastManual >= 10_000);
    if (reread) {
      manualReads.delete(key);
      if (manualReads.size >= 64) manualReads.delete(manualReads.keys().next().value!);
      manualReads.set(key, now());
    }
    if (kept?.fresh && !reread && (kept.stations.length || now() - kept.at < 10_000)) return { stations: Promise.resolve(kept.stations), cached: true, at: kept.at,
      observed: observedHere.has(kept.stations) && now() >= kept.at && now() - kept.at <= 5 * 60_000 };
    let pending = inflight.get(key);
    if (!pending) {
      const signal = AbortSignal.timeout(15_000);
      const country = query.countryCode ? { countrycode: query.countryCode } : {};
      pending = (async () => {
        // Free text looks in tags first (a station tagged "fc barcelona"), then names; a topic reads its tag.
        const lists = query.text
          ? await Promise.all([search({ tag: query.text, ...country }, limit, signal), search({ name: query.text, ...country }, limit, signal)])
          : [await search({ tag: query.tag || 'news', ...country }, limit, signal)];
        const seen = new Set<string>(), stations: RadioStation[] = [];
        // One card per station: entries that differ only in their format part become one, with the best format.
        for (const station of mergeRadioFormats(lists.flat())) {
          const identity = `${station.name.toLowerCase()}|${station.stream}`;
          if (seen.has(station.id) || seen.has(identity)) continue;
          seen.add(station.id); seen.add(identity); stations.push(station);
          // Twice the list: stations without a logo are left out when the list is shown.
          if (stations.length >= limit * 2) break;
        }
        answers.set(key, stations);
        observedHere.add(stations);
        return stations;
      })().finally(() => inflight.delete(key));
      inflight.set(key, pending);
    }
    // The directory takes about two seconds. An older list is shown at once and read again behind it (19 Dec 2026), so
    // Radio opens with stations; Play asks the directory for the station's current address anyway.
    if (kept?.stations.length && !reread) { pending.catch(() => undefined); return { stations: Promise.resolve(kept.stations), cached: true, at: kept.at, observed: false }; }
    return { stations: pending, cached: false, at: undefined, observed: true };
  };

  // Stations shown are kept once a day each, 30 at a time after answering, with requests answered first between sets.
  const retainedOn = new Map<string, string>(), retainQueue: Array<{ stations: RadioStation[]; observedAt: string }> = [];
  let retaining: Promise<void> | null = null;
  const retainShown = (stations: RadioStation[], observedAt: string) => {
    const day = observedAt.slice(0, 10);
    const accepted = stations.filter((station) => (retainedOn.get(station.id) || '') < day);
    if (accepted.length) retainQueue.push({ stations: accepted, observedAt });
    if (retaining || !retainQueue.length) return;
    retaining = (async () => {
      while (retainQueue.length) {
        await new Promise<void>((resolve) => setImmediate(resolve));
        const batch = retainQueue.shift()!;
        const slice = batch.stations.splice(0, 30).filter((station, index, list) => (retainedOn.get(station.id) || '') < batch.observedAt.slice(0, 10) && list.findIndex((other) => other.id === station.id) === index);
        if (batch.stations.length) retainQueue.unshift(batch);
        if (!slice.length) continue;
        try { deps.retain!(slice, batch.observedAt); for (const station of slice) retainedOn.set(station.id, batch.observedAt.slice(0, 10)); }
        catch (error) { console.warn('Radio stations were shown but not kept in Memory:', error instanceof Error ? error.message : 'unknown error'); }
        while (retainedOn.size > 5_000) retainedOn.delete(retainedOn.keys().next().value as string);
      }
    })().finally(() => { retaining = null; });
  };

  app.get('/api/radio/stations', deps.read, async (req, res) => {
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
      const input = queryInput.parse(req.query);
      const query: RadioQuery = { ...(input.q ? { text: input.q } : { tag: input.tag || 'news' }), ...(input.country ? { countryCode: input.country.toUpperCase() } : {}) };
      const answer = stationsFor(query, input.limit, input.refresh === '1');
      const live = answer.stations.then(pool => ({ kind: 'live' as const, pool }), error => ({ kind: 'failure' as const, error }));
      let result: Awaited<typeof live> | { kind: 'checking' };
      // Do not substitute a saved list for a filtered search, or for a completed empty answer.
      if (deps.recover && !answer.cached && !query.text && !query.countryCode && query.tag?.toLowerCase() === 'news') {
        let timer: ReturnType<typeof setTimeout> | undefined;
        result = await Promise.race([live, new Promise<{ kind: 'checking' }>(resolve => { timer = setTimeout(() => resolve({ kind: 'checking' }), deps.recoveryWaitMs ?? 400); })]);
        clearTimeout(timer);
        if (result.kind !== 'live') {
          const lease = acquireRecovery(controller.signal);
          if (!lease) {
            result = await live;
          } else try {
            const directoryState = result.kind === 'checking' ? 'checking' as const : 'unavailable' as const;
            const recovered = lease.promise.then(async rows => {
              const withLogos = await Promise.all(rows.slice(0, input.limit).map(async station =>
                await logos.readRetained(station.id) ? { ...station, retained: { ...station.retained!, directory: directoryState }, logo: `/api/radio/logo/${station.id}?retained=1` } : null));
              return withLogos.filter((station): station is NonNullable<typeof station> => station !== null);
            }).catch(() => []);
            let fallback = result.kind === 'checking'
              ? await Promise.race([live, recovered.then(stations => ({ kind: 'recovered' as const, stations }))])
              : { kind: 'recovered' as const, stations: await recovered };
            if (fallback.kind === 'failure') {
              fallback = { kind: 'recovered', stations: (await recovered).map(station => ({
                ...station, retained: { ...station.retained!, directory: 'unavailable' as const },
              })) };
            }
            if (fallback.kind === 'recovered' && fallback.stations.length) {
              if (controller.signal.aborted) return;
              const observedAt = fallback.stations.map(station => station.retained!.knownAt).sort().at(-1)!;
              res.setHeader('Cache-Control', 'no-store');
              res.json({ stations: fallback.stations, query, source: 'Radio Browser', observedAt, cached: true, directoryState: fallback.stations[0].retained!.directory } satisfies RadioStationsResponse);
              return;
            }
            result = fallback.kind === 'recovered' ? await live : fallback;
          } finally { lease.release(); }
        }
      } else result = await live;
      if (result.kind !== 'live') throw result.kind === 'failure' ? result.error : Error('The radio directory is unavailable.');
      const pool = result.pool;
      const observedAt = new Date(answer.at ?? now()).toISOString();
      // Every listed station shows its logo (owner, 4 Dec 2026): unchecked stations get up to a few seconds, and a
      // station without a usable logo is not listed. Checks still running finish in the background for the next read.
      if (controller.signal.aborted) return;
      // Check the cache once per response. Scanning the whole directory again after every single logo was quadratic.
      let ready = pool.reduce((count, station) => count + Number(!!logos.peek(station.id)), 0);
      const enough = () => ready >= Math.min(LOGOS_ENOUGH, input.limit);
      // The answer goes out as soon as a screen of stations has logos (21 Dec 2026: it waited the whole time before).
      let reached: () => void = () => undefined;
      const screenful = new Promise<void>((resolve) => { reached = resolve; });
      const checks = Promise.allSettled(pool.map(async station => {
        const known = logos.peek(station.id);
        if (known !== undefined) return;
        if (await logos.check(station)) { ready++; if (enough()) reached(); }
      }));
      let timer: ReturnType<typeof setTimeout> | undefined;
      if (!enough()) await Promise.race([checks, screenful, new Promise((resolve) => { timer = setTimeout(resolve, deps.logoWaitMs ?? LOGO_WAIT_MS); })]);
      clearTimeout(timer);
      const stations = pool.filter((station) => logos.peek(station.id)).slice(0, input.limit).map((station) => ({
        ...station, sourceArea: countryArea(station.country, 'station-country', station.countryCode), logo: `/api/radio/logo/${station.id}`,
      }));
      const logosPending = pool.filter((station) => logos.peek(station.id) === undefined).length;
      const body: RadioStationsResponse = { stations, query, source: 'Radio Browser', observedAt, cached: answer.cached, logosPending };
      res.setHeader('Cache-Control', 'no-store');
      res.json(body);
      if (deps.retain && stations.length && answer.observed) retainShown(stations, observedAt);
    } catch (error: any) {
      if (controller.signal.aborted) return;
      const invalid = error?.name === 'ZodError';
      res.status(invalid ? 400 : 502).json({ error: invalid ? 'The radio search is not valid.' : 'The radio directory did not answer. Try again in a moment.' });
    }
  });

  /** A station's logo, from this app's kept copy. A favourite from an earlier session is looked up once by its id. */
  app.get('/api/radio/logo/:id', deps.read, async (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).end();
    if (req.query.retained === '1') {
      const logo = await logos.readRetained(id);
      if (!logo) return res.status(404).end();
      res.setHeader('Content-Type', logo.mime); res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
      return res.send(logo.bytes);
    }
    let logo = logos.peek(id) === undefined ? undefined : await logos.read(id);
    if (logo === undefined || (logo === null && logos.peek(id) === undefined)) {
      try {
        const rows = await directory(`/json/stations/byuuid?uuids=${encodeURIComponent(id)}`, AbortSignal.timeout(10_000));
        const station = Array.isArray(rows) ? radioStationFromDirectory(rows[0] as Record<string, unknown>) : null;
        logo = station ? await logos.resolve(station) : null;
      } catch { logo = null; }
    }
    if (!logo) return res.status(404).end();
    res.setHeader('Content-Type', logo.mime); res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.send(logo.bytes);
  });

  /** Pressing Play: the directory counts the play and gives the current stream address (it can change). */
  app.post('/api/radio/play/:id', deps.mutate, async (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Unknown station.' });
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
      const answer = await directory(`/json/url/${encodeURIComponent(id)}`, controller.signal) as { ok?: unknown; url?: unknown };
      const url = typeof answer?.url === 'string' && answer.url.startsWith('https://') ? answer.url : '';
      res.json({ url, counted: answer?.ok === true || answer?.ok === 'true' });
    } catch {
      if (!controller.signal.aborted) res.json({ url: '', counted: false });
    }
  });

  /** One HLS playlist (a few kilobytes), or null when the station does not send it. */
  const fetchPlaylist = async (address: string, signal: AbortSignal, timeoutMs = 15_000) => {
    const { response, finalUrl } = await deps.safeFetch(address, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/vnd.apple.mpegurl, application/x-mpegurl, */*' } }, { timeoutMs, maxRedirects: 2, signal });
    if (!response.ok) { void response.body?.cancel().catch(() => undefined); return null; }
    const bytes = await readStreamSample(response, { maxBytes: PLAYLIST_BYTES, sampleMs: timeoutMs, signal });
    return { text: new TextDecoder().decode(bytes), url: finalUrl || response.url || address };
  };

  /** HLS repair (12 Dec 2026). The browser's own HLS player stops when the rendition it chose is missing (one station's
   * 1080p playlist answered 404 while the others played); it does not try another. After such a failure the page asks
   * here once. Each rendition's playlist is read (a few kilobytes each, four at a time, at most twelve). When some load
   * and some do not, a copy of the station's master playlist without the missing ones is kept here for thirty minutes
   * and the browser plays that copy. Its segments still come from the station, not through this server. The station is
   * looked up by its id in the directory, never by an address from the page. */
  const repaired = new Map<string, { at: number; text: string }>();
  const repairedUrl = (id: string) => `/api/radio/hls/${id}.m3u8`;
  app.post('/api/radio/repair/:id', deps.mutate, async (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Unknown station.' });
    const kept = repaired.get(id);
    if (kept && now() - kept.at < REPAIR_TTL_MS) return res.json({ url: repairedUrl(id) });
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    const signal = controller.signal;
    try {
      if (!deps.transcribe) (await import('../../../ask-ai/server/research/mediaReader')).needSpeechModel();
      const rows = await directory(`/json/stations/byuuid?uuids=${encodeURIComponent(id)}`, signal);
      const first = Array.isArray(rows) && rows[0] && typeof rows[0] === 'object' ? rows[0] as Record<string, unknown> : null;
      const station = first ? radioStationFromDirectory(first) : null;
      const master = station && radioStationIsHls(station) ? await fetchPlaylist(station.stream, signal, 8_000) : null;
      const playlist = master ? parseHlsPlaylist(master.text, master.url) : null;
      if (!master || playlist?.kind !== 'master') return void res.json({ url: '' });
      const renditions = [...new Set(playlist.variants.map((item) => item.uri))];
      const checked = renditions.slice(0, REPAIR_RENDITIONS), loads = new Set<string>();
      for (let index = 0; index < checked.length; index += 4) {
        await Promise.all(checked.slice(index, index + 4).map(async (uri) => {
          const found = await fetchPlaylist(uri, signal, 8_000).catch(() => null);
          try { const media = found && parseHlsPlaylist(found.text, found.url); if (media && media.kind === 'media' && media.segments.length) loads.add(uri); } catch { /* not a playlist */ }
        }));
      }
      // Nothing to leave out, or nothing that plays: the page reports the failure as before.
      if (!loads.size || loads.size === renditions.length) return void res.json({ url: '' });
      if (repaired.size >= REPAIR_LIMIT) repaired.delete(repaired.keys().next().value as string);
      repaired.set(id, { at: now(), text: hlsMasterWithout(master.text, master.url, (uri) => loads.has(uri)) });
      res.json({ url: repairedUrl(id), kept: loads.size, left: renditions.length - loads.size });
    } catch {
      if (!signal.aborted) res.json({ url: '' });
    }
  });
  app.get('/api/radio/hls/:file', deps.read, (req, res) => {
    const id = /^([0-9a-f-]{36})\.m3u8$/i.exec(String(req.params.file || ''))?.[1];
    const kept = id ? repaired.get(id) : undefined;
    if (!kept || now() - kept.at >= REPAIR_TTL_MS) return res.status(404).end();
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    res.setHeader('Cache-Control', 'no-store');
    res.send(kept.text);
  });

  /** The newest seconds of an HLS station (12 Dec 2026): its playlist, then its latest segments (radioSample.ts). */
  const hlsSample = (url: string, signal: AbortSignal) => readHlsSample({
    url, sampleSeconds: (deps.sampleMs ?? SAMPLE_MS) / 1000, maxBytes: HLS_SAMPLE_BYTES,
    readText: async (address) => {
      const found = await fetchPlaylist(address, signal);
      if (!found) throw Error('The station did not send its playlist. Try again in a moment.');
      return found;
    },
    readBytes: async (address, maxBytes) => {
      const { response } = await deps.safeFetch(address, { headers: { 'User-Agent': USER_AGENT, Accept: '*/*' } }, { timeoutMs: 20_000, maxRedirects: 2, signal });
      if (!response.ok) { void response.body?.cancel().catch(() => undefined); throw Error('The station did not send its sound. Try again in a moment.'); }
      return readStreamSample(response, { maxBytes, sampleMs: 20_000, signal });
    },
  }).then((sample) => sample.bytes);
  /** About twenty seconds of a station: a direct stream is read as it plays; an HLS station (or a direct address that
   * answers with a playlist) is read from its newest segments. */
  const stationSample = async (station: RadioStation, signal: AbortSignal): Promise<Uint8Array> => {
    if (radioStationIsHls(station)) return hlsSample(station.stream, signal);
    const { response, finalUrl } = await deps.safeFetch(station.stream, { headers: { 'User-Agent': USER_AGENT, Accept: 'audio/*' } }, { timeoutMs: 45_000, maxRedirects: 2, signal });
    if (!response.ok) { void response.body?.cancel().catch(() => undefined); throw Error('The station did not send its sound. Try again in a moment.'); }
    const type = response.headers.get('content-type') || '';
    if (/mpegurl/i.test(type)) { void response.body?.cancel().catch(() => undefined); return hlsSample(finalUrl || station.stream, signal); }
    if (notAudioStream(type)) { void response.body?.cancel().catch(() => undefined); throw Error('This station sends a page, not sound, so it cannot be transcribed here.'); }
    return readStreamSample(response, { maxBytes: SAMPLE_BYTES, sampleMs: deps.sampleMs ?? SAMPLE_MS, signal });
  };

  /** "On air": the programme or track that the station itself names in its stream, read from the first second of sound and
   * then closed. The page asks when a station starts and once a minute while it plays; one answer serves everyone for 40
   * seconds. A station that names nothing says so and is not asked again. Bounded to 60 stations, kept in memory only. */
  const onAir = new Map<string, { at: number; title: string; silent: boolean }>(), onAirReading = new Map<string, Promise<void>>();
  app.get('/api/radio/on-air/:id', deps.read, async (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return void res.status(400).json({ error: 'Unknown station.' });
    const held = onAir.get(id);
    if (!held || (!held.silent && now() - held.at > 40_000)) {
      let pending = onAirReading.get(id);
      if (!pending) {
        pending = (async () => {
          const signal = AbortSignal.timeout(12_000);
          let title = '', silent = true;
          try {
            const rows = await directory(`/json/stations/byuuid?uuids=${encodeURIComponent(id)}`, signal);
            const station = Array.isArray(rows) && rows[0] ? radioStationFromDirectory(rows[0] as Record<string, unknown>) : null;
            if (station && !radioStationIsHls(station)) {
              const { response } = await deps.safeFetch(station.stream, { headers: { 'User-Agent': USER_AGENT, Accept: 'audio/*', 'Icy-MetaData': '1' } }, { timeoutMs: 8_000, maxRedirects: 2, signal });
              const every = Number(response.headers.get('icy-metaint'));
              if (response.ok && every > 0 && every < ON_AIR_MOST_BYTES - 4_100) {
                silent = false;
                title = onAirText(streamTitle(await readStreamSample(response, { maxBytes: every + 4_081, sampleMs: 8_000, signal }), every), station.name);
              } else void response.body?.cancel().catch(() => undefined);
            }
          } catch { silent = false; /* asked again in a minute */ }
          onAir.delete(id); onAir.set(id, { at: now(), title, silent });
          while (onAir.size > 60) onAir.delete(onAir.keys().next().value as string);
        })().finally(() => onAirReading.delete(id));
        onAirReading.set(id, pending);
      }
      await pending;
    }
    const answer = onAir.get(id);
    res.setHeader('Cache-Control', 'no-store');
    if (!res.destroyed) res.json({ title: answer?.title || '', silent: Boolean(answer?.silent) });
  });

  /** "Transcribe": about twenty seconds of the station, heard now and transcribed on this computer (the app's speech
   * model). The station is looked up by its id in the directory (never an address from the page), the
   * sample is read from the station's own HTTPS stream, and nothing is saved or sent to a model provider. One at a time. */
  let transcribing = false;
  app.post('/api/radio/transcribe/:id', deps.mutate, async (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Unknown station.' });
    if (transcribing) return res.status(409).json({ error: 'A station is being transcribed. Try again when it finishes.' });
    transcribing = true;
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
      const rows = await directory(`/json/stations/byuuid?uuids=${encodeURIComponent(id)}`, controller.signal);
      const first = Array.isArray(rows) && rows[0] && typeof rows[0] === 'object' ? rows[0] as Record<string, unknown> : null;
      const station = first ? radioStationFromDirectory(first) : null;
      if (!station) return void res.status(404).json({ error: 'The directory no longer lists this station.' });
      const started = now();
      const sample = await stationSample(station, controller.signal);
      if (sample.byteLength < SAMPLE_MIN_BYTES) throw Error('The station sent too little sound to transcribe.');
      const about = () => ({ provider: SPEECH_PROVIDER, heardAt: new Date(started).toISOString(), seconds: Math.round((now() - started) / 1000), station: station.name });
      const heard = await (deps.transcribe || localTranscribe)(Buffer.from(sample), controller.signal).catch((error) => { if (speechProblemOf(error) === 'speech-decode') return null; throw error; });
      if (controller.signal.aborted) return;
      res.setHeader('Cache-Control', 'no-store');
      if (heard) return void res.json({ text: heard.text.trim(), ...about() });
      // No media tool on this computer: the page opens the sample and sends its sound to the speech model.
      res.setHeader('X-Speech-About', encodeURIComponent(JSON.stringify(about())));
      res.type('application/octet-stream').send(Buffer.from(transportStreamSound(sample) || sample));
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = error instanceof Error ? error.message : '', problem = speechProblemOf(error);
      if (problem) return void res.status(speechStatus(error)).json({ error: message, problem });
      const said = /expected media stream/.test(message) ? 'The sample had no sound to transcribe.' : /three minutes/.test(message) ? 'The sample was too long to transcribe.' : message || 'The station could not be transcribed.';
      res.status(422).json({ error: said });
    } finally { transcribing = false; }
  });
}
