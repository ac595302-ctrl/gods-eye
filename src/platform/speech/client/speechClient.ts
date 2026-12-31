import { noJson } from '../../../shared/noJson';
import { useEffect, useSyncExternalStore } from 'react';
import { speechWave, SPEECH_RATE, SPEECH_SECONDS, type SpeechProblem, type SpeechState, type SpeechText } from '../shared/speech';
import { SpeechProblemError } from './speechProblem';

export { needsSpeechModel, SpeechProblemError } from './speechProblem';

export async function speechAnswer<T>(response: Response, fallback: string): Promise<T> {
  const value = await response.json().catch(noJson) as { error?: string; problem?: SpeechProblem };
  if (response.ok) return value as T;
  const message = typeof value.error === 'string' && value.error ? value.error : fallback;
  throw value.problem ? new SpeechProblemError(value.problem, message) : Error(message);
}

/** One copy of the speech state for every screen of this window. It is read when a screen asks, and again each second
 * only while a download runs and somebody looks at it. */
let state: SpeechState | null = null, failure = '', timer: ReturnType<typeof setTimeout> | undefined;
const watchers = new Set<() => void>();
const publish = () => { for (const watcher of watchers) watcher(); };
const follow = () => {
  clearTimeout(timer); timer = undefined;
  if (watchers.size && state?.model === 'downloading') timer = setTimeout(() => void readSpeech().catch(() => { follow(); }), 1000);
};
async function ask(path: string, init: RequestInit = {}) {
  try { state = await speechAnswer<SpeechState>(await fetch(`/api/speech/${path}`, { credentials: 'same-origin', ...init }), 'Speech setup did not answer. Try again.'); failure = ''; }
  catch (error) { if (init.signal?.aborted) throw error; failure = error instanceof Error && !/fetch/i.test(error.message) ? error.message : 'The app’s server does not answer. Try again.'; throw error; }
  finally { publish(); follow(); }
  return state;
}
export const readSpeech = (signal?: AbortSignal) => ask('state', { signal });
export const downloadSpeech = () => ask('model', { method: 'POST' });
export const stopSpeechDownload = () => ask('model/stop', { method: 'POST' });
export const removeSpeech = () => ask('model', { method: 'DELETE' });
export const chooseSpeechLanguage = (language: string) => ask('language', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ language }) });

export function useSpeech() {
  const current = useSyncExternalStore((watcher) => { watchers.add(watcher); follow(); return () => { watchers.delete(watcher); if (!watchers.size) { clearTimeout(timer); timer = undefined; } }; }, () => state, () => null);
  const problem = useSyncExternalStore((watcher) => { watchers.add(watcher); return () => { watchers.delete(watcher); }; }, () => failure, () => '');
  useEffect(() => { void readSpeech().catch(() => undefined); }, []);
  return { state: current, failure: problem };
}

/** Writes one recording of at most three minutes with the model on this computer. */
export async function writeSpeech(wave: ArrayBuffer, options: { signal?: AbortSignal; recording?: boolean } = {}): Promise<SpeechText> {
  const value = await speechAnswer<SpeechText>(await fetch(`/api/speech/text${options.recording ? '?for=recording' : ''}`, {
    method: 'POST', credentials: 'same-origin', signal: options.signal, headers: { 'Content-Type': 'application/octet-stream' }, body: wave,
  }), 'The speech could not be written. Try again.');
  if (typeof value.text !== 'string') throw Error('The speech could not be written. Try again.');
  return value;
}

/** Opens a sound or video file in the page (MP3, AAC, OGG, WAV, MP4 and WebM) as 16 kHz mono samples. */
export async function openSound(bytes: ArrayBuffer, maxSeconds = SPEECH_SECONDS): Promise<{ samples: Int16Array; seconds: number }> {
  const context = new OfflineAudioContext(1, 1, SPEECH_RATE);
  let sound: AudioBuffer;
  try { sound = await context.decodeAudioData(bytes); } catch { throw Error('This file has no sound that can be opened here.'); }
  if (!sound.length) throw Error('This file has no sound that can be opened here.');
  if (sound.duration > maxSeconds) throw Error(`Choose a recording of at most ${Math.round(maxSeconds / 60)} minutes. The original is unchanged.`);
  const samples = new Int16Array(sound.length), channels = Array.from({ length: sound.numberOfChannels }, (_, index) => sound.getChannelData(index));
  for (let at = 0; at < samples.length; at += 1) {
    let sum = 0;
    for (const channel of channels) sum += channel[at];
    samples[at] = Math.round(Math.max(-1, Math.min(1, sum / channels.length)) * 32767);
  }
  return { samples, seconds: sound.duration };
}

/** An answer that is either the written speech or, when the server cannot open sound files itself, the sound: then the
 * page opens it and sends the samples back. Extra facts about the sample travel in `X-Speech-About`. */
export async function speechFrom<T extends { text: string }>(response: Response, fallback: string, signal?: AbortSignal): Promise<T> {
  if (!response.ok || !(response.headers.get('content-type') || '').startsWith('application/octet-stream')) return speechAnswer<T>(response, fallback);
  const about = JSON.parse(decodeURIComponent(response.headers.get('x-speech-about') || '%7B%7D')) as Omit<T, 'text'>;
  const { samples } = await openSound(await response.arrayBuffer());
  signal?.throwIfAborted();
  const { text } = await writeSpeech(speechWave([samples]), { signal, recording: true });
  return { ...about, text } as T;
}
