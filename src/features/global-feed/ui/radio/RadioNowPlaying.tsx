import { useNavigate } from 'react-router-dom';
import React, { useEffect, useRef, useState } from 'react';
import { AudioLines, ExternalLink, Globe2, Maximize2, Minimize2, Pause, PictureInPicture2, Play, Sparkles, Star, X } from 'lucide-react';
import type { Article } from '../../../../store/useNewsStore';
import { radioDisplayName } from '../../shared/radio';
import { radioLogoUrl, toggleRadioFavourite, useRadioFavourites } from './radioClient';
import { closeRadio, markStageOnScreen, playRadio, radioStatusText, toggleRadio, useRadioPlayback } from './radioPlayback';
import { radioPipAvailable, toggleRadioPip, useRadioPip } from './radioMedia';
import RadioPicture from './RadioPicture';
import SpeechSetup from '../../../../platform/speech/client/SpeechSetup';
import RadioVolume from './RadioVolume';
import { useRadioOnAir } from './useRadioOnAir';
import { radioStationFacts } from './radioFacts';
import { askMapAboutStation, leaveTranscriptLine, radioAsArticle, transcribeStation, useRadioHeard } from './radioAsk';
import { startVisibilityOwnedInterval } from '../../../../utils/visibilityScheduler';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import './radioNow.css';

const TRANSCRIBE_NOTE = 'Listens to about twenty seconds and turns it into text on this computer. Nothing is saved or sent away.';
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** Now playing (owner, 11 Dec 2026: a Spotify-like player, a full-screen view, Ask Feed and transcription). The same
 * view is the stage at the top of Radio and the full-screen view; both control the app's one station. 22 Dec 2026: what
 * the station says is on air, large and calm, one large Play, and no box around it. */
export default function RadioNowPlaying({ variant, onAsk, onFull, onExit }: { variant: 'stage' | 'full'; onAsk(article: Article): void; onFull?(): void; onExit?(): void }) {
  const navigate = useNavigate();
  const playback = useRadioPlayback();
  const favourites = useRadioFavourites();
  const pip = useRadioPip();
  const root = useRef<HTMLElement>(null);
  const heard = useRadioHeard(playback?.station.id);
  const onAir = useRadioOnAir(playback);
  const [, tick] = useState(0);
  const ownerWindow = useOwnerWindow();
  const working = heard?.state === 'working';
  // The seconds count while a transcript is made; it pauses while the window is hidden.
  useEffect(() => { if (!working) return; const timer = startVisibilityOwnedInterval(() => tick((value) => value + 1), 1000, { ownerWindow, runOnResume: true }); return () => timer.stop(); }, [working, ownerWindow]);
  // While the stage is on screen Global Feed's player bar hides: it would repeat the same controls (12 Dec 2026).
  const present = Boolean(playback);
  useEffect(() => {
    const node = root.current;
    const Observer = (ownerWindow as Window & { IntersectionObserver?: typeof IntersectionObserver }).IntersectionObserver;
    if (variant !== 'stage' || !present || !node || !Observer) return;
    let release: (() => void) | undefined;
    const observer = new Observer(([entry]) => {
      if (entry?.isIntersecting && !release) release = markStageOnScreen();
      else if (!entry?.isIntersecting && release) { release(); release = undefined; }
    }, { threshold: 0.35 });
    observer.observe(node);
    return () => { observer.disconnect(); release?.(); };
  }, [variant, present, ownerWindow]);
  if (!playback) return null;
  const { station, state, startedAt, detail } = playback;
  const active = state === 'playing' || state === 'connecting';
  const favourite = favourites.some((item) => item.id === station.id);
  const status = radioStatusText(playback);
  const pipOffered = Boolean(detail.picture) && ownerWindow === window && radioPipAvailable();
  const facts = radioStationFacts(station);
  const transcript = heard?.state === 'done' ? heard : undefined;
  const named = radioDisplayName(station);
  return (
    <section ref={root} className="radio-now" data-variant={variant} data-picture={detail.picture ? '' : undefined} aria-label="Now playing">
      {variant === 'full' && <span className="radio-now-backdrop" style={{ backgroundImage: `url("${radioLogoUrl(station)}")` }} aria-hidden="true" />}
      <RadioPicture station={station} />
      <div className="radio-now-body">
        <div className="radio-now-heading">
          <div className="radio-now-head">
            <h2 title={named.fullName}>{named.title}</h2>
            <span className="radio-now-tools">
              {pipOffered && <button type="button" aria-pressed={pip} aria-label={pip ? 'Show the picture here' : 'Picture in picture'} title={pip ? 'Show the picture here' : 'Picture in picture'} onClick={() => void toggleRadioPip()}><PictureInPicture2 aria-hidden="true" /></button>}
              <button type="button" aria-pressed={favourite} aria-label={favourite ? `Remove ${named.fullName} from favourites` : `Add ${named.fullName} to favourites`} title={favourite ? 'Remove from favourites' : 'Add to favourites'} onClick={() => toggleRadioFavourite(station)}><Star aria-hidden="true" /></button>
              {station.homepage.startsWith('http') && <a href={station.homepage} target="_blank" rel="noreferrer noopener" aria-label={`Open ${named.fullName}’s website`} title="Station website"><ExternalLink aria-hidden="true" /></a>}
              {variant === 'stage' ? <button type="button" aria-label="Full screen" title="Full screen" onClick={onFull}><Maximize2 aria-hidden="true" /></button>
                : <button type="button" aria-label="Exit full screen" title="Exit full screen (Esc)" onClick={onExit}><Minimize2 aria-hidden="true" /></button>}
              <button type="button" aria-label="Stop and close the radio" title="Stop and close" onClick={closeRadio}><X aria-hidden="true" /></button>
            </span>
          </div>
          <p className="radio-now-meta"><span className={`radio-now-state${state === 'failed' ? ' is-error' : ''}`} role="status">{status}</span>{facts && <>{state !== 'failed' && ' · '}{facts}</>}</p>
          {onAir && <p className="radio-now-on-air">{onAir}</p>}
          {named.note && <p className="radio-now-meta">{named.note}</p>}
        </div>
        <div className="radio-now-bar"><div className="radio-now-controls">
          <button type="button" className="radio-now-play" onClick={toggleRadio} aria-label={active ? 'Pause radio' : 'Play radio'}>{active ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}</button>
          <RadioVolume />
        </div>
        <div className="radio-now-actions">
          <button type="button" className="ge-btn" aria-label={transcript ? 'Ask Feed about what was said' : 'Ask Feed about it'} title={transcript ? 'Ask Feed about what was said' : 'Ask Feed about this station'} onClick={() => onAsk(radioAsArticle(station, startedAt, transcript))}><Sparkles aria-hidden="true" />Ask Feed</button>
          <button type="button" className="ge-btn" onClick={() => { askMapAboutStation(station, startedAt, transcript, navigate); if (variant === 'full') onExit?.(); }} aria-label={transcript ? 'Ask Map about what was said' : 'Ask Map about it'} title={transcript ? 'Ask Map about what was said' : 'Ask Map about this station'}><Globe2 aria-hidden="true" />Ask Map</button>
          <button type="button" className="ge-btn" onClick={() => (heard?.state === 'waiting' ? leaveTranscriptLine(station.id) : transcribeStation(station))} disabled={working} aria-label={working || heard?.state === 'waiting' ? undefined : transcript ? 'Transcribe again' : 'Transcribe 20 seconds'} title={TRANSCRIBE_NOTE}>
            <AudioLines aria-hidden="true" />{heard?.state === 'working' ? `Listening… ${Math.max(0, Math.round((Date.now() - heard.since) / 1000))} s` : heard?.state === 'waiting' ? 'Do not wait' : transcript ? 'Transcribe again' : 'Transcribe'}</button>
        </div></div>
        {working && <p className="radio-now-note">{TRANSCRIBE_NOTE}</p>}
        {heard?.state === 'waiting' && <p className="radio-now-note" role="status">One station is transcribed at a time. This one starts when {heard.behind} is done.</p>}
        {transcript && <figure className="radio-now-transcript"><figcaption>Heard at {timeOf(transcript.heardAt)} · machine transcript, can mishear names</figcaption><p>{transcript.text || 'No speech was heard in this sample.'}</p></figure>}
        {heard?.state === 'failed' && (heard.needsModel ? <SpeechSetup reason={heard.message} /> : <p className="radio-now-note is-error" role="alert">{heard.message}</p>)}
      </div>
      {variant === 'full' && favourites.length > 0 && <nav className="radio-now-favourites" aria-label="Favourite stations">
        <h3>Favourites</h3>
        <ul>{favourites.slice(0, 12).map((item) => <li key={item.id}><button type="button" aria-current={item.id === station.id || undefined} onClick={() => item.id === station.id ? toggleRadio() : playRadio(item)} aria-label={`Play ${radioDisplayName(item).fullName}`}>
          <img src={radioLogoUrl(item)} alt="" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} /><span>{radioDisplayName(item).title}</span></button></li>)}</ul>
      </nav>}
    </section>
  );
}
