import React, { useMemo } from 'react';
import { Pause, Play } from 'lucide-react';
import type { FeatureWidgetProps } from '../../../platform/widgets/types';
import { useReportEmpty, useWidgetRead } from '../../../platform/widgets/widgetRead';
import { WidgetHead, WidgetProblem, WidgetWaiting } from '../../../platform/widgets/WidgetParts';
import { radioDisplayName, type RadioStation } from '../shared/radio';
import { radioLogoUrl, stationList, stationObservation, useRadioFavourites } from '../ui/radio/radioClient';
import { playRadio, radioStatusText, requestRadioView, toggleRadio, useRadioPlayback } from '../ui/radio/radioPlayback';

/** Radio on the overview (22 Dec 2026): what plays now, then the person's favourites, then news stations from the same
 * directory as Radio. A press on a row plays or pauses it; the app's one player goes on while features change. */
export default React.memo(function RadioWidget({ variant, onOpen, onEmpty, refreshKey = 0 }: FeatureWidgetProps) {
  const playback = useRadioPlayback(), favourites = useRadioFavourites();
  const read = useWidgetRead<RadioStation[]>('radio', (signal, refresh) => stationList({ tag: 'news' }, signal, { refresh, limit: 12 }), { refreshKey, transient: true });
  const stations = useMemo(() => [...new Map([...(playback ? [playback.station] : []), ...favourites, ...(read.value || [])].map(station => [station.id, station])).values()]
    .filter(station => radioDisplayName(station).basis !== 'none').slice(0, variant === 'detail' ? 8 : 4), [playback, favourites, read.value, variant]);
  useReportEmpty(read.value ? !stations.length : null, onEmpty);
  const playing = (station: RadioStation) => playback?.station.id === station.id && (playback.state === 'playing' || playback.state === 'connecting');
  return <section className="cw-card cw-radio" aria-label="Radio widget">
    <WidgetHead title="Radio" onOpen={() => { requestRadioView(); onOpen({ initialView: 'radio' }); }} openLabel="Open Radio in Global Feed" />
    {stations.length ? <ul>{stations.map(station => { const name = radioDisplayName(station), here = playback?.station.id === station.id, on = playing(station);
      return <li key={station.id}><button type="button" aria-pressed={on} aria-label={`${on ? 'Pause' : 'Play'} ${name.fullName}`} onClick={() => here ? toggleRadio() : playRadio(station)}>
        <img src={radioLogoUrl(station)} alt="" loading="lazy" decoding="async" onError={event => { event.currentTarget.style.visibility = 'hidden'; }} />
        <span><strong>{name.title}</strong><small>{here ? radioStatusText(playback!, true) : stationObservation(station) || [station.country, station.language && station.language.split(',')[0].replace(/^./, letter => letter.toUpperCase())].filter(Boolean).join(', ')}</small></span>
        {on ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
      </button></li>; })}</ul>
      : read.state === 'failed' ? <WidgetProblem onRetry={read.retry}>{read.problem}</WidgetProblem> : read.value ? <p className="cw-quiet">The station directory lists nothing now.</p> : <WidgetWaiting label="Finding stations" rows={4} height={52} />}
  </section>;
});
