import React from 'react';
import { ExternalLink, Maximize2, Pause, Play, X } from 'lucide-react';
import { radioLogoUrl } from './radioClient';
import { closeRadio, radioStatusText, setRadioFull, toggleRadio, useRadioPlayback, useStageOnScreen } from './radioPlayback';
import { radioDisplayName } from '../../shared/radio';
import RadioVolume from './RadioVolume';

/** Global Feed's radio bar under the feed. It controls the app's one station (radioPlayback.ts); the sound comes from
 * RadioAudio at the app root, so leaving Global Feed keeps the station playing and the window dock shows it. While the
 * Now playing stage is on screen the bar hides: it would repeat the same controls (12 Dec 2026). */
export default function RadioPlayer() {
  const playback = useRadioPlayback();
  const stageOnScreen = useStageOnScreen();
  if (!playback || stageOnScreen) return null;
  const { station, state } = playback;
  const status = radioStatusText(playback);
  const active = state === 'playing' || state === 'connecting';
  const named = radioDisplayName(station);
  return <div className="radio-player" role="region" aria-label="Radio player">
    <img src={radioLogoUrl(station)} alt="" onError={(event) => { event.currentTarget.hidden = true; }} />
    <span className="radio-player-text"><strong title={named.note ? `${named.fullName}. ${named.note}` : named.fullName}>{named.title}</strong><small className={state === 'failed' ? 'is-error' : ''} role="status">{status}{state === 'playing' && !playback.detail.buffering ? ` · ${[station.country, station.codec].filter(Boolean).join(' · ')}` : ''}</small></span>
    <button type="button" className="ge-btn ge-btn-small" aria-label={active ? 'Pause radio' : 'Play radio'} onClick={toggleRadio}>{active ? <Pause /> : <Play />}</button>
    <RadioVolume />
    {station.homepage.startsWith('http') && <a className="ge-btn ge-btn-small" href={station.homepage} target="_blank" rel="noreferrer noopener" aria-label={`Open ${named.fullName}’s website`}><ExternalLink /></a>}
    <button type="button" className="ge-btn ge-btn-small" aria-label="Radio, full screen" title="Full screen" onClick={() => setRadioFull(true)}><Maximize2 /></button>
    <button type="button" className="ge-btn ge-btn-small" aria-label="Stop and close the radio" onClick={closeRadio}><X /></button>
  </div>;
}
