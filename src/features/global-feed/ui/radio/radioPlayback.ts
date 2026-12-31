import { useSyncExternalStore } from 'react';
import type { RadioStation } from '../../shared/radio';
import type { Article } from '../../../../store/useNewsStore';

/** The one radio station of the app (6 Dec 2026). The audio element lives at the app root (RadioAudio.tsx), so a station
 * keeps playing after Global Feed closes; Global Feed's player bar and the window dock's radio tab both show and control
 * it from here. Nothing is saved: a restart starts silent. Only the volume is kept, in this browser. */
export type RadioState = 'connecting' | 'playing' | 'paused' | 'failed';
/** What the stream does beyond its state (12 Dec 2026): `buffering` after a wait of more than a moment; `retry`, the
 * reconnect attempt after the stream dropped; `picture`, the size of the station's video when it sends one; `reason`,
 * why it stopped. */
export type RadioDetail = { buffering?: boolean; retry?: number; picture?: { width: number; height: number }; reason?: string };
/** `startedAt`: when the operator chose the station, the time Ask Feed gives what was heard. */
export type RadioPlayback = { station: RadioStation; state: RadioState; startedAt: string; detail: RadioDetail } | null;

const VOLUME_KEY = 'gods-eye.radio.volume';
const listeners = new Set<() => void>();
let playback: RadioPlayback = null;
let volume = readVolume();
/** Global Feed instances on screen; the dock shows the radio tab only while there are none. */
let feedHosts = 0;
/** The dock tab asked Global Feed to show Radio (to change station); the next Global Feed on screen takes it. */
let radioViewPending = false;
/** The full-screen Now playing view (owner, 11 Dec 2026: "a full screen radio view"); it is drawn at the app root. */
let full = false;
/** A station handed to Ask Feed from outside Global Feed; the next Global Feed on screen takes it once. */
let askPending: Article | null = null;
/** Now playing views whose stage is on screen; Global Feed's player bar hides while one is (it would repeat it). */
let stagesOnScreen = 0;

function readVolume() {
  try {
    const kept = globalThis.localStorage?.getItem(VOLUME_KEY);
    const value = Number(kept);
    return kept !== null && kept !== undefined && Number.isFinite(value) && value >= 0 && value <= 1 ? value : 0.8;
  } catch { return 0.8; }
}
function changed() { for (const listener of listeners) listener(); }
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function playRadio(station: RadioStation) { playback = { station, state: 'connecting', startedAt: new Date().toISOString(), detail: {} }; changed(); }
/** A new state; leaving a state clears what belonged to it (buffering, the reason for a failure). */
export function setRadioState(state: RadioState) {
  if (!playback || playback.state === state) return;
  const { picture, retry } = playback.detail;
  playback = { ...playback, state, detail: { ...(picture ? { picture } : {}), ...(state === 'connecting' && retry ? { retry } : {}) } };
  changed();
}
/** The stream dropped: connect again (attempt 1, 2, 3), keeping the picture size so the view does not jump. */
export function retryRadio(attempt: number) {
  if (!playback) return;
  playback = { ...playback, state: 'connecting', detail: { ...(playback.detail.picture ? { picture: playback.detail.picture } : {}), retry: attempt } };
  changed();
}
/** The most reconnect attempts after a stream that played drops. */
export const RADIO_RETRIES = 3;
/** One line for every view (stage, player bar, dock): what the station does now. */
export function radioStatusText(value: NonNullable<RadioPlayback>, short = false): string {
  const { state, detail } = value;
  if (state === 'connecting') return detail.retry ? (short ? 'Reconnecting…' : `Reconnecting… try ${detail.retry} of ${RADIO_RETRIES}`) : 'Connecting…';
  if (state === 'paused') return 'Paused';
  if (state === 'failed') return short ? 'Did not play' : detail.reason || 'This station did not play. Try another one.';
  return detail.buffering ? 'Buffering…' : 'Live';
}
/** The stream stopped for good: the state and the reason together, in one change. */
export function failRadio(reason: string) {
  if (!playback) return;
  playback = { ...playback, state: 'failed', detail: { ...(playback.detail.picture ? { picture: playback.detail.picture } : {}), reason } };
  changed();
}
const sameDetail = (a: RadioDetail, b: RadioDetail) => a.buffering === b.buffering && a.retry === b.retry && a.reason === b.reason
  && a.picture?.width === b.picture?.width && a.picture?.height === b.picture?.height;
/** Changes part of the detail; a key given as undefined is removed. Nothing changes when the result is the same. */
export function setRadioDetail(part: Partial<RadioDetail>) {
  if (!playback) return;
  const next: RadioDetail = { ...playback.detail, ...part };
  for (const key of Object.keys(next) as (keyof RadioDetail)[]) if (next[key] === undefined || next[key] === false || next[key] === 0) delete next[key];
  if (sameDetail(next, playback.detail)) return;
  playback = { ...playback, detail: next }; changed();
}
/** Pause while it plays or connects; play again after a pause; try again after a failure. */
export function toggleRadio() {
  if (!playback) return;
  setRadioState(playback.state === 'playing' || playback.state === 'connecting' ? 'paused' : playback.state === 'failed' ? 'connecting' : 'playing');
}
/** Stops the station and releases its stream. */
export function closeRadio() { if (playback || full) { playback = null; full = false; changed(); } }
export function setRadioVolume(value: number) {
  volume = Math.min(1, Math.max(0, value));
  try { globalThis.localStorage?.setItem(VOLUME_KEY, String(volume)); } catch { /* kept for this session */ }
  changed();
}
/** Called by each Global Feed on screen; returns its release. */
export function registerFeedHost() {
  feedHosts += 1; changed();
  let released = false;
  return () => { if (!released) { released = true; feedHosts -= 1; changed(); } };
}
export function requestRadioView() { radioViewPending = true; changed(); }
/** Called while a Now playing stage is on screen; returns its release. */
export function markStageOnScreen() {
  stagesOnScreen += 1; changed();
  let released = false;
  return () => { if (!released) { released = true; stagesOnScreen -= 1; changed(); } };
}
export function clearRadioViewRequest() { if (radioViewPending) { radioViewPending = false; changed(); } }
export const radioViewRequested = () => radioViewPending;
export function setRadioFull(value: boolean) { const next = value && Boolean(playback); if (full !== next) { full = next; changed(); } }
/** Hands the station to Ask Feed: Global Feed opens on Radio and attaches it. */
export function requestRadioAsk(article: Article) { askPending = article; radioViewPending = true; full = false; changed(); }
/** Taken once, by the first Global Feed that asks. */
export function takeRadioAsk() { const article = askPending; if (article) { askPending = null; changed(); } return article; }

export const useRadioPlayback = () => useSyncExternalStore(subscribe, () => playback, () => playback);
export const useRadioVolume = () => useSyncExternalStore(subscribe, () => volume, () => volume);
export const useFeedOnScreen = () => useSyncExternalStore(subscribe, () => feedHosts > 0, () => false);
export const useRadioViewRequested = () => useSyncExternalStore(subscribe, () => radioViewPending, () => false);
export const radioPlaybackNow = () => playback;
export const useRadioFull = () => useSyncExternalStore(subscribe, () => full, () => false);
export const useRadioAskPending = () => useSyncExternalStore(subscribe, () => askPending !== null, () => false);
export const useStageOnScreen = () => useSyncExternalStore(subscribe, () => stagesOnScreen > 0, () => false);
