import React, { useEffect, useMemo, useState } from 'react';
import { MonitorPlay, Pause, Play, Star } from 'lucide-react';
import { Bone } from '../../../../shared/ui/loadingBones';
import type { Article } from '../../../../store/useNewsStore';
import { radioDisplayName, radioStationIsHls, type RadioQuery, type RadioStation } from '../../shared/radio';
import { browserPlaysHls, peekRadioStations, trimRadioAnswers, radioLogoUrl, stationList, stationObservation, toggleRadioFavourite, useRadioFavourites, useRadioVideoIds } from './radioClient';

import RadioNowPlaying from './RadioNowPlaying';
import { keepSharp } from './RadioPicture';
import RadioVolume from './RadioVolume';
import { radioPlace, radioStationFacts } from './radioFacts';
import type { RadioPlayback } from './radioPlayback';
export type { RadioPlayback } from './radioPlayback';

/** Stations for the current topic or niche, the operator's favourites, and a station search. The player itself stays
 * outside this view (RadioPlayer), so switching views keeps the station playing. */
type StationRead = { key: string; state: 'loading' | 'ready' | 'failed'; stations: RadioStation[]; error?: string };
/** One station list for one query; a changed query clears the old list at once. A recent answer in this browser shows at
 * once (returning to Radio, or after pointing at its tab), without a "Finding stations" step. */
const keptRead = (key: string, query: RadioQuery | null): StationRead => {
  const kept = query ? peekRadioStations(query) : undefined;
  return kept ? { key, state: 'ready', stations: kept.stations } : { key, state: 'loading', stations: [] };
};
function useStations(query: RadioQuery | null): StationRead & { retry(): void } {
  const key = query ? JSON.stringify(query) : '';
  const [read, setRead] = useState<StationRead>(() => keptRead(key, query));
  const [attempt, setAttempt] = useState(0), retryKey = React.useRef('');
  useEffect(() => trimRadioAnswers, []);
  useEffect(() => {
    if (!query) return;
    const owner = new AbortController();
    if (retryKey.current !== key) retryKey.current = '';
    setRead((current) => current.key === key && current.state === 'ready' && !attempt ? current : keptRead(key, query));
    const ready = (stations: RadioStation[]) => {
      if (!owner.signal.aborted) setRead({ key, state: 'ready', stations });
    };
    stationList(query, owner.signal, { refresh: attempt > 0 && retryKey.current === key, progress: ready })
      .then(ready)
      .catch((error: Error) => { if (!owner.signal.aborted) setRead({ key, state: 'failed', stations: [], error: error.message }); });
    return () => owner.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);
  return { ...(read.key === key ? read : keptRead(key, query)), retry: () => { retryKey.current = key; setAttempt((value) => value + 1); } };
}

/** The station that Radio offers before anything plays: the same place, picture and size as the station that plays, so
 * pressing Play moves nothing. */
function RadioReady({ station, onPlay }: { station: RadioStation; onPlay(station: RadioStation): void }) {
  const named = radioDisplayName(station), facts = radioStationFacts(station);
  return <section className="radio-now" data-variant="stage" aria-label="Station to start with">
    <div className="radio-now-art"><img src={radioLogoUrl(station)} alt="" onLoad={(event) => keepSharp(event.currentTarget)} onError={(event) => { event.currentTarget.hidden = true; }} /></div>
    <div className="radio-now-body">
      <div className="radio-now-heading">
        <h2 title={named.fullName}>{named.title}</h2>
        {facts && <p className="radio-now-meta">{facts}</p>}
        {station.retained && <p className="radio-now-meta">{stationObservation(station)}
          {station.retained.directory === 'checking' ? ' · Checking directory…' : station.retained.directory === 'unavailable' ? ' · Directory unavailable' : ' · Directory not yet confirmed'}</p>}
      </div>
      <div className="radio-now-controls">
        <button type="button" className="radio-now-play" onClick={() => onPlay(station)} aria-label={`Listen to ${named.fullName}`}><Play aria-hidden="true" /></button>
        <RadioVolume />
      </div>
    </div>
  </section>;
}

/** Radio: the station on air (or the one to start with) above the topic's stations, a niche's, the favourites or the search
 * results, as one quiet list. The sound stays outside this view (RadioAudio), so it goes on in every other view. */
export default function RadioView({ query, label, niche, searched, onClearSearch, playback, onPlay, onToggle, onAsk, onFull }: { query: RadioQuery; label: string; niche?: string; searched: string; onClearSearch(): void; playback: RadioPlayback; onPlay(station: RadioStation): void; onToggle(): void; onAsk(article: Article): void; onFull(): void }) {
  const favourites = useRadioFavourites();
  const favouriteIds = useMemo(() => new Set(favourites.map((station) => station.id)), [favourites]);
  const videoIds = useRadioVideoIds();
  const [broken, setBroken] = useState<Set<string>>(() => new Set());
  // An HLS station is listed only where this browser plays HLS (the desktop app does).
  const shown = (stations: RadioStation[]) => stations.filter((station) => !broken.has(station.id) && (!radioStationIsHls(station) || browserPlaysHls()));
  const main = useStations(searched ? { text: searched } : query);
  const nicheRead = useStations(!searched && niche ? { text: niche } : null);
  const topicTag = query.tag?.toLowerCase();
  // A niche keeps only stations that also carry the topic's own tag ("sport" for Sports): a city's music station that
  // shares the niche's name is not a Barcelona sports station (tester, 4 Dec 2026). Custom topics have no tag to require.
  const nicheStations = useMemo(() => {
    const stem = topicTag?.replace(/s$/, '');
    return stem ? nicheRead.stations.filter((station) => station.tags.some((tag) => tag.toLowerCase().includes(stem))) : nicheRead.stations;
  }, [nicheRead.stations, topicTag]);

  const card = (station: RadioStation) => {
    const current = playback?.station.id === station.id;
    const playing = current && (playback?.state === 'playing' || playback?.state === 'connecting');
    // The directory stores some names with unreadable letters ("????? ?????"): its readable part or the station's
    // website is shown instead, with a note saying which (radioDisplayName).
    const named = radioDisplayName(station);
    const favourite = favouriteIds.has(station.id), video = station.video || videoIds.has(station.id);
    return <li key={station.id} className={`radio-card ${current ? 'is-current' : ''}`}>
      <button type="button" className="radio-card-main" aria-label={`${playing ? 'Pause' : 'Play'} ${named.fullName}`} title={station.tags.slice(0, 6).join(', ') || undefined} onClick={() => current ? onToggle() : onPlay(station)}>
        {/* Every listed station has a logo checked by the server; one that still fails to load takes its row away. */}
        <span className="radio-card-logo" aria-hidden="true"><img src={radioLogoUrl(station)} alt="" loading="lazy" onError={() => setBroken((ids) => new Set(ids).add(station.id))} />
          <span className="radio-card-play">{playing ? <Pause /> : <Play />}</span></span>
        <span className="radio-card-text">
          <strong title={named.fullName}>{named.title}</strong>
          <small>{radioPlace(station)}{video && <span className="radio-card-video"><MonitorPlay aria-hidden="true" />Video</span>}</small>
          {station.retained && <small>{stationObservation(station)}</small>}
          {named.note && <small>{named.note}</small>}
        </span>
      </button>
      <button type="button" className="radio-card-favourite" disabled={Boolean(station.retained && !favourite)} aria-pressed={favourite} aria-label={`${favourite ? 'Remove' : 'Add'} ${named.fullName} ${favourite ? 'from' : 'to'} favourites`} title={favourite ? 'Remove from favourites' : station.retained ? 'Check the directory before adding a favourite' : 'Add to favourites'} onClick={() => toggleRadioFavourite(station)}><Star aria-hidden="true" /></button>
    </li>;
  };
  const list = (read: ReturnType<typeof useStations>, name: string, empty: string, stations = read.stations) => <section aria-label={name} aria-busy={read.state === 'loading'}>
    {!searched && <h3 className="radio-heading">{name}</h3>}
    {read.state === 'loading' && <><p className="sr-only" role="status">Finding stations</p>
      <ul className="radio-grid" aria-hidden="true">{Array.from({ length: 12 }, (_, index) => <li key={index} className="radio-card radio-card-wait"><Bone style={{ width: 44, height: 44, borderRadius: 10 }} /><span><Bone style={{ width: `${62 - index % 3 * 12}%`, height: 11 }} /><Bone style={{ width: `${44 - index % 2 * 10}%`, height: 9 }} /></span></li>)}</ul></>}
    {stations[0]?.retained && stations[0].retained.directory !== 'checking' && <p className="radio-note" role="status">
      Showing saved stations. <button className="radio-link" type="button" onClick={read.retry}>Check directory</button>
    </p>}
    {read.state === 'failed' && <p className="radio-note" role="alert">{read.error} <button type="button" className="radio-link" onClick={read.retry}>Retry</button></p>}
    {read.state === 'ready' && !shown(stations).length && <p className="radio-note">{empty}</p>}
    {shown(stations).length > 0 && <ul className="radio-grid">{shown(stations).map(card)}</ul>}
  </section>;

  const first = shown(favourites)[0] || shown(main.stations)[0];
  return <section className="radio-view" aria-label="Radio">
    {playback ? <RadioNowPlaying variant="stage" onAsk={onAsk} onFull={onFull} />
      : first && !searched ? <RadioReady station={first} onPlay={onPlay} />
        : main.state === 'loading' && !searched ? <div className="radio-now" data-variant="stage" aria-hidden="true"><div className="radio-now-art"><Bone style={{ width: '100%', height: '100%' }} /></div>
          <div className="radio-now-body"><div className="radio-now-heading"><Bone style={{ width: '46%', height: 26 }} /><Bone style={{ width: '32%', height: 12 }} /></div><Bone style={{ width: 56, height: 56, borderRadius: 28 }} /></div></div> : null}
    {searched && <h3 className="radio-heading radio-scope">Stations matching “{searched}”<button type="button" className="radio-link" onClick={onClearSearch}>Back to {label} stations</button></h3>}
    {shown(favourites).length > 0 && !searched && <section aria-label="Favourite stations"><h3 className="radio-heading">Favourites</h3><ul className="radio-grid">{shown(favourites).map(card)}</ul></section>}
    {niche && !searched && list(nicheRead, `Matching ${niche}`, `No ${label} station names ${niche}. Find one by its name above.`, nicheStations)}
    {list(main, searched ? 'Search results' : `${label} stations`, 'No station found. Try its name, a city or a word such as news or sport.')}
    <p className="radio-note">Stations from Radio Browser, an open directory.</p>
  </section>;
}
