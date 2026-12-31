import { useEffect, useRef, useState } from 'react';
import { Pause, Play, Volume2 } from 'lucide-react';
import { RADIO_SCHEMA, type RadioStation } from '../../../global-feed/shared/radio';
import { closeRadio, playRadio, radioPlaybackNow, radioStatusText, setRadioVolume, toggleRadio, useRadioPlayback, useRadioVolume } from '../../../global-feed/ui/radio/radioPlayback';
import { transcribeStation, useRadioHeard } from '../../../global-feed/ui/radio/radioAsk';
import { useScreenShown } from '../../../../platform/sessions/screenShown';
import { startVisibilityOwnedInterval } from '../../../../utils/visibilityScheduler';
import type { PinnedMedium } from '../../contracts/situationCoverage';

function Elapsed({ start }: { start: string }) {
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {
    const timer = startVisibilityOwnedInterval(() => setClock(Date.now()), 1000, { ownerWindow: window });
    return () => timer.stop();
  }, []);
  const seconds = Math.max(0, Math.floor((clock - Date.parse(start)) / 1000));
  return <time title="Time since tuning in">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</time>;
}

/** A pin is an identity. The main player resolves its current stream only after Play. */
export function WidgetRadio({ item, expanded, hidden, expand }: {
  item: PinnedMedium; expanded: boolean; hidden: boolean; expand(): void;
}) {
  const station: RadioStation = { schema: RADIO_SCHEMA, id: item.key.split(':')[2], name: item.title, country: item.place || '',
    countryCode: item.countryCode || '', codec: item.codec || '', language: item.language || '', homepage: item.url || '',
    stream: '', favicon: '', tags: [], bitrate: 0 };
  const playback = useRadioPlayback(), volume = useRadioVolume(), shown = useScreenShown();
  const active = playback?.station.id === station.id ? playback : null;
  const playing = active?.state === 'playing' || active?.state === 'connecting';
  const owner = useRef<string | undefined>(undefined);
  const heard = useRadioHeard(station.id);
  const waiting = heard?.state === 'working' || heard?.state === 'waiting';
  useEffect(() => {
    if (!shown) return;
    return () => {
      const current = radioPlaybackNow();
      if (current?.station.id === station.id && current.startedAt === owner.current) closeRadio();
      owner.current = undefined;
    };
  }, [station.id, shown]);
  function toggle() {
    if (active) { toggleRadio(); return; }
    playRadio(station);
    owner.current = radioPlaybackNow()?.startedAt;
  }
  return <div className="map-widget-radio">
    <div className="map-widget-player">
      <button type="button" aria-label={(playing ? 'Pause ' : 'Play ') + station.name} disabled={!shown} onClick={toggle}>
        {playing ? <Pause size={13} fill="currentColor"/> : <Play size={13} fill="currentColor"/>}
      </button>
      <input type="range" aria-label="Station volume" min={0} max={100} value={Math.round(volume * 100)}
        onChange={event => setRadioVolume(event.currentTarget.valueAsNumber / 100)}/>
      <Volume2 size={15} aria-hidden="true"/>
    </div>
    <div className="map-widget-line">
      <small>{active ? radioStatusText(active, true) : station.language || station.codec || 'Radio Browser'}</small>
      {shown && !hidden && active?.state === 'playing' && <Elapsed start={active.startedAt}/>}
      <button type="button" disabled={waiting} onClick={() => {
        if (!expanded) expand();
        if (heard?.state !== 'done') transcribeStation(station);
      }}>{waiting ? 'Transcribing…' : heard?.state === 'failed' ? 'Retry transcript' : heard?.state === 'done' ? 'Transcript' : 'Transcribe'}</button>
    </div>
    {expanded && heard && <div className="map-widget-transcript" tabIndex={0} role="region" aria-label="Radio transcript">
      {heard.state === 'done' ? <><small>{new Date(heard.heardAt).toLocaleString()}</small><p>{heard.text}</p></>
        : heard.state === 'failed' ? heard.message : heard.state === 'waiting' ? 'Queued' : 'Transcribing this station…'}
    </div>}
  </div>;
}
