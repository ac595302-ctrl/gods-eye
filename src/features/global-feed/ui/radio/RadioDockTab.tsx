import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Maximize2, Pause, Play, Radio, X } from 'lucide-react';
import { radioLogoUrl } from './radioClient';
import { closeRadio, radioStatusText, setRadioFull, toggleRadio, useRadioPlayback } from './radioPlayback';
import { showGlobalFeedRadio } from './radioNavigation';
import { radioDisplayName } from '../../shared/radio';

/** The playing station in the window dock while Global Feed is not on screen (owner, 6 Dec 2026): small, with play or
 * pause and close. Its name opens Radio in Global Feed, to change the station. Privacy mode hides the station's name and
 * logo and keeps the controls. */
export default function RadioDockTab({ hidden }: { hidden: boolean }) {
  const playback = useRadioPlayback();
  const navigate = useNavigate();
  if (!playback) return null;
  const { station, state } = playback;
  const active = state === 'playing' || state === 'connecting';
  const named = radioDisplayName(station);
  const name = hidden ? 'Radio' : named.title;
  const note = state === 'playing' && !playback.detail.buffering ? '' : radioStatusText(playback, true);
  const openRadio = () => showGlobalFeedRadio(navigate);
  return <div className="window-dock-radio" role="group" aria-label="Radio">
    <button type="button" className="window-dock-radio-open" onClick={openRadio}
      aria-label={hidden ? 'Open Radio in Global Feed' : `Open Radio in Global Feed to change station. Playing ${named.fullName}`}
      title={hidden ? 'Open Radio in Global Feed' : `${named.fullName}: open Radio in Global Feed`}>
      {hidden ? <Radio aria-hidden="true" className="window-dock-icon" />
        : <img src={radioLogoUrl(station)} alt="" onError={(event) => { event.currentTarget.hidden = true; }} />}
      <span className="window-dock-radio-text"><span className="window-dock-label">{name}</span>{note && <small className={state === 'failed' ? 'is-error' : ''}>{note}</small>}</span>
    </button>
    <button type="button" className="window-dock-radio-action" onClick={toggleRadio} aria-label={active ? 'Pause radio' : 'Play radio'} title={active ? 'Pause' : 'Play'}>{active ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}</button>
    <button type="button" className="window-dock-radio-action" onClick={() => setRadioFull(true)} aria-label="Radio, full screen" title="Full screen"><Maximize2 aria-hidden="true" /></button>
    <button type="button" className="window-dock-radio-action" onClick={closeRadio} aria-label="Stop and close the radio" title="Stop and close"><X aria-hidden="true" /></button>
  </div>;
}
