import React, { useEffect, useRef } from 'react';
import { radioDisplayName, radioStationIsHls } from '../../shared/radio';
import { browserPlaysHls, noteRadioVideo, radioLogoUrl, radioRepairFor, radioStreamFor } from './radioClient';
import {
  closeRadio, failRadio, RADIO_RETRIES, radioPlaybackNow, retryRadio, setRadioDetail, setRadioState, toggleRadio, useRadioPlayback, useRadioVolume,
} from './radioPlayback';
import { adoptRadioElement, setRadioPip, useRadioHolder, useRadioPip } from './radioMedia';
import { useAppStore } from '../../../../store/useAppStore';

/** Waits before a reconnect attempt: a short break first, then longer ones. */
const RETRY_DELAYS_MS = [1_500, 4_000, 10_000];
/** A wait shorter than this is not shown; a longer one reads "Buffering…". */
const BUFFERING_AFTER_MS = 1_200;
/** A stream that waits this long, or does not start in `CONNECT_LIMIT_MS`, counts as dropped. */
const STALL_LIMIT_MS = 15_000;
const CONNECT_LIMIT_MS = 20_000;
/** A paused station gives its buffer back after this long, unless its picture is on the screen. */
const PAUSED_KEEP_MS = 15_000;

const NOT_HERE = 'This station’s stream does not play here. Try another one.';
const reasonFor = (error: MediaError | null, played: boolean) =>
  error?.code === 4 ? NOT_HERE
    : error?.code === 3 ? 'This station sent sound that cannot be played here. Try another one.'
      : played ? 'The station’s stream stopped and did not come back. Play to try again, or choose another station.'
        : 'This station did not answer. Play to try again, or choose another one.';

/** The one media element for radio, at the app root (6 Dec 2026; a video element since 12 Dec 2026, so a station that
 * sends a picture can show it). It plays whatever page is open. Mounted only while a station is chosen; closing the
 * station unmounts it and releases the stream at once. Its home draws nothing: Now playing views borrow the element to
 * show the picture (radioMedia.ts). */
export default function RadioAudio() {
  const playback = useRadioPlayback();
  if (!playback) return null;
  return <RadioStream />;
}

function RadioStream() {
  const playback = useRadioPlayback();
  const volume = useRadioVolume();
  const privacy = useAppStore((state) => state.privacyBlur);
  const homeRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  /** The current connection: a newer one (or a closed station) makes every older callback stale. */
  const generation = useRef(0);
  /** The station has played since it was chosen: a drop is retried three times, a first failure once. */
  const played = useRef(false);
  /** The address the directory gave for this station: a reconnect reuses it, so the open directory counts one play. */
  const address = useRef<{ stationId: string; url: string } | null>(null);
  /** The HLS repair was asked for this start: a station whose repaired playlist also fails is not repaired again. */
  const repairAsked = useRef(false);
  const stationId = playback?.station.id;
  const connecting = playback?.state === 'connecting';
  const retry = playback?.detail.retry ?? 0;

  // The element: made once, kept in this component's home, handed to Now playing views by radioMedia. A passive effect, not
  // a layout effect: React clears layout effects while a loading boundary above hides this tree, and that would stop
  // and restart the stream.
  useEffect(() => {
    const homeBox = homeRef.current;
    if (!homeBox) return;
    const video = homeBox.ownerDocument.createElement('video');
    video.className = 'radio-video';
    video.preload = 'none';
    video.playsInline = true;
    video.setAttribute('aria-label', 'Station picture');
    homeBox.appendChild(video);
    videoRef.current = video;
    let waiting: ReturnType<typeof setTimeout> | undefined, stalled: ReturnType<typeof setTimeout> | undefined;
    const clearWaits = () => { clearTimeout(waiting); clearTimeout(stalled); waiting = stalled = undefined; };
    const drop = () => {
      const now = radioPlaybackNow();
      if (!now || now.state === 'paused' || now.state === 'failed') return;
      clearWaits();
      const mine = ++generation.current;
      // An HLS station that the browser cannot open may name a rendition that is missing: this app's copy of its playlist
      // without the missing ones is tried once, still under "Connecting…".
      if (!played.current && radioStationIsHls(now.station) && !repairAsked.current) {
        repairAsked.current = true;
        const reason = reasonFor(video.error, false);
        void radioRepairFor(now.station).then((url) => {
          if (generation.current !== mine || radioPlaybackNow()?.station.id !== now.station.id) return;
          if (!url) { failRadio(reason); return; }
          if (!url) {
          failRadio('The station directory is unavailable, so this saved listing cannot play yet.');
          return;
        }
        address.current = { stationId: now.station.id, url };
          video.src = url;
          waiting = setTimeout(() => { if (generation.current === mine && radioPlaybackNow()?.state === 'connecting') drop(); }, CONNECT_LIMIT_MS);
          video.play().catch((error: DOMException) => {
            if (generation.current !== mine || error?.name === 'AbortError' || error?.name === 'NotSupportedError') return;
            failRadio('The app could not start this station. Try again.');
          });
        });
        return;
      }
      const attempt = (now.detail.retry ?? 0) + 1;
      // A stream that played and dropped is tried again; one that never played (or that the browser cannot open) fails at
      // once, so the operator can choose another station without waiting.
      const limit = video.error?.code === 4 || !played.current ? 0 : RADIO_RETRIES;
      if (attempt <= limit) retryRadio(attempt);
      else failRadio(reasonFor(video.error, played.current));
    };
    const onPlaying = () => {
      clearWaits();
      played.current = true;
      if (radioPlaybackNow()?.state === 'connecting') setRadioState('playing');
      setRadioDetail({ buffering: undefined, retry: undefined });
    };
    const onWaiting = () => {
      if (radioPlaybackNow()?.state !== 'playing') return;
      clearWaits();
      waiting = setTimeout(() => setRadioDetail({ buffering: true }), BUFFERING_AFTER_MS);
      stalled = setTimeout(drop, STALL_LIMIT_MS);
    };
    const onPicture = () => {
      const now = radioPlaybackNow();
      if (!now) return;
      if (video.videoWidth > 0 && video.videoHeight > 0) { setRadioDetail({ picture: { width: video.videoWidth, height: video.videoHeight } }); noteRadioVideo(now.station.id); }
      else setRadioDetail({ picture: undefined });
    };
    // The picture-in-picture window's own play and pause buttons, and the keyboard's media keys, change the state here.
    // A stream that ends also pauses the element first: that is a drop (the ended event follows), not the operator.
    const onPause = () => { if (radioPlaybackNow()?.state === 'playing' && video.src && !video.error && !video.ended) { clearWaits(); setRadioState('paused'); } };
    const onPlay = () => { if (radioPlaybackNow()?.state === 'paused') setRadioState('playing'); };
    const onPip = () => setRadioPip(video.ownerDocument.pictureInPictureElement === video);
    const events: [string, () => void][] = [['playing', onPlaying], ['waiting', onWaiting], ['loadedmetadata', onPicture], ['resize', onPicture],
      ['error', drop], ['ended', drop], ['pause', onPause], ['play', onPlay], ['enterpictureinpicture', onPip], ['leavepictureinpicture', onPip]];
    for (const [name, handler] of events) video.addEventListener(name, handler);
    const release = adoptRadioElement(video, homeBox);
    return () => {
      clearWaits();
      generation.current += 1;
      for (const [name, handler] of events) video.removeEventListener(name, handler);
      if (video.ownerDocument.pictureInPictureElement === video) void video.ownerDocument.exitPictureInPicture().catch(() => undefined);
      video.pause(); video.removeAttribute('src'); video.load();
      release();
      video.remove();
      videoRef.current = null;
    };
  }, []);

  // A new station is a new start.
  useEffect(() => { played.current = false; }, [stationId]);

  // Connecting: a new station, Play after a failure, or a reconnect after a drop (after its wait). A new start asks the
  // directory for the station's current address (it counts the play); a reconnect uses the same address again.
  useEffect(() => {
    const video = videoRef.current;
    const now = radioPlaybackNow();
    if (!video || !now || !connecting) return;
    if (radioStationIsHls(now.station) && !browserPlaysHls()) { failRadio(NOT_HERE); return; }
    const mine = ++generation.current;
    const stale = () => generation.current !== mine;
    if (!retry) repairAsked.current = false;
    // Another station's stream stops at once: it must not play on under "Connecting…" while the new address arrives.
    if (address.current && address.current.stationId !== now.station.id && video.getAttribute('src')) {
      video.pause(); video.removeAttribute('src'); video.load();
    }
    let limit: ReturnType<typeof setTimeout> | undefined;
    const start = setTimeout(() => {
      const kept = retry && address.current?.stationId === now.station.id ? address.current.url : '';
      void (kept ? Promise.resolve(kept) : radioStreamFor(now.station)).then((url) => {
        if (stale()) return;
        address.current = { stationId: now.station.id, url };
        if (video.src !== url) video.src = url; else video.load();
        limit = setTimeout(() => { if (!stale() && radioPlaybackNow()?.state === 'connecting') video.dispatchEvent(new Event('error')); }, CONNECT_LIMIT_MS);
        video.play().catch((error: DOMException) => {
          if (stale() || error?.name === 'AbortError') return;
          // An unsupported stream also fires the element's error event; the drop handles both once.
          if (error?.name === 'NotSupportedError') return;
          failRadio('The app could not start this station. Try again.');
        });
      });
    }, retry ? RETRY_DELAYS_MS[Math.min(retry, RETRY_DELAYS_MS.length) - 1] : 0);
    return () => { clearTimeout(start); clearTimeout(limit); };
  }, [stationId, connecting, retry]);

  // Pause stops the element; Play after a pause reloads the stream, so it starts at the live point rather than where it
  // paused.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (playback?.state === 'paused' && !video.paused) video.pause();
    if (playback?.state === 'playing' && video.paused) {
      if (!video.src && address.current?.stationId === stationId) video.src = address.current!.url;
      if (video.src) { video.load(); void video.play().catch(() => setRadioState('connecting')); }
      else setRadioState('connecting');
    }
  }, [playback?.state]);
  // Paused and seen nowhere, the stream and its buffer leave memory (22 Dec 2026); the station and its address stay, and
  // Play starts it again at the live point as it always did.
  const shown = useRadioHolder() !== null, inPicture = useRadioPip(), paused = playback?.state === 'paused';
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !paused || shown || inPicture) return;
    const timer = setTimeout(() => { video.removeAttribute('src'); video.load(); }, PAUSED_KEEP_MS);
    return () => clearTimeout(timer);
  }, [paused, shown, inPicture, stationId]);
  useEffect(() => { if (videoRef.current) videoRef.current.volume = volume; }, [volume]);

  // The system's Now Playing controls and media keys (12 Dec 2026). Privacy mode shows "Radio" without the station.
  const station = playback?.station;
  const state = playback?.state;
  useEffect(() => {
    const session = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined;
    if (!session || !station) return;
    try {
      session.metadata = privacy ? new MediaMetadata({ title: 'Radio' }) : new MediaMetadata({
        title: radioDisplayName(station).title, artist: [station.country, 'Live radio'].filter(Boolean).join(' · '), album: 'God’s Eye',
        artwork: [{ src: new URL(radioLogoUrl(station), window.location.href).href }],
      });
    } catch { /* no metadata on this system */ }
  }, [station, privacy]);
  useEffect(() => {
    const session = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined;
    if (!session) return;
    const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => { try { session.setActionHandler(action, handler); } catch { /* not offered here */ } };
    set('play', () => { const now = radioPlaybackNow(); if (now && (now.state === 'paused' || now.state === 'failed')) toggleRadio(); });
    set('pause', () => { const now = radioPlaybackNow(); if (now && (now.state === 'playing' || now.state === 'connecting')) toggleRadio(); });
    set('stop', () => closeRadio());
    return () => { set('play', null); set('pause', null); set('stop', null); try { session.metadata = null; session.playbackState = 'none'; } catch { /* gone */ } };
  }, []);
  useEffect(() => {
    const session = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined;
    if (session) try { session.playbackState = state === 'paused' || state === 'failed' ? 'paused' : 'playing'; } catch { /* not offered here */ }
  }, [state]);

  return <div ref={homeRef} className="radio-media-home" hidden />;
}
