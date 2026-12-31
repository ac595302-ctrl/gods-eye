import type { NavigateFunction } from 'react-router-dom';
import { needsSpeechModel, speechFrom } from '../../../../platform/speech/client/speechClient';
import { useAppStore } from '../../../../store/useAppStore';
import { requestAskHandoff } from '../../../../platform/navigation/askHandoff';
import { useSyncExternalStore } from 'react';
import type { Article } from '../../../../store/useNewsStore';
import { radioDisplayName, type RadioStation } from '../../shared/radio';

/** What was heard from a station: about twenty seconds, transcribed on this computer (owner, 11 Dec 2026: "ask Feed
 * about it and transcribe it"). Kept only in this window; nothing is saved. One station is transcribed at a time; the
 * next one waits for it, and each station keeps its own result (24 Dec 2026). */
export type RadioHeard =
  | { stationId: string; state: 'waiting'; behind: string }
  | { stationId: string; state: 'working'; since: number }
  | { stationId: string; state: 'done'; text: string; heardAt: string }
  | { stationId: string; state: 'failed'; message: string; needsModel?: boolean };

/** The newest results that this window keeps. */
const KEPT = 12;
const listeners = new Set<() => void>(), heard = new Map<string, RadioHeard>();
let atWork: RadioStation | null = null, next: RadioStation[] = [];
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const put = (value: RadioHeard) => {
  heard.delete(value.stationId); heard.set(value.stationId, value);
  for (const [id, old] of heard) { if (heard.size <= KEPT) break; if (old.state === 'done' || old.state === 'failed') heard.delete(id); }
  for (const listener of listeners) listener();
};

export function transcribeStation(station: RadioStation) {
  const now = heard.get(station.id)?.state;
  if (now === 'working' || now === 'waiting') return;
  if (atWork) { const before = next.at(-1) || atWork; next.push(station); put({ stationId: station.id, state: 'waiting', behind: radioDisplayName(before).title }); return; }
  atWork = station;
  put({ stationId: station.id, state: 'working', since: Date.now() });
  fetch(`/api/radio/transcribe/${encodeURIComponent(station.id)}`, { method: 'POST', credentials: 'same-origin' })
    .then((response) => speechFrom<{ text: string; heardAt?: string }>(response, 'The station could not be transcribed.'))
    .then((body) => put({ stationId: station.id, state: 'done', text: body.text || '', heardAt: body.heardAt || new Date().toISOString() }))
    .catch((error: unknown) => put({ stationId: station.id, state: 'failed', message: error instanceof Error ? error.message : 'The station could not be transcribed.', needsModel: needsSpeechModel(error) }))
    .finally(() => { atWork = null; const [first, ...rest] = next; next = rest; if (first) { heard.delete(first.id); transcribeStation(first); } });
}
/** The person does not want the waiting station any more. */
export function leaveTranscriptLine(stationId: string) {
  if (heard.get(stationId)?.state !== 'waiting') return;
  const at = next.findIndex((station) => station.id === stationId), after = next[at + 1];
  next = next.filter((station) => station.id !== stationId); heard.delete(stationId);
  // The one behind it now waits for the one before it.
  if (after && atWork) heard.set(after.id, { stationId: after.id, state: 'waiting', behind: radioDisplayName(next[at - 1] || atWork).title });
  for (const listener of listeners) listener();
}

export const heardFrom = (stationId: string | undefined): RadioHeard | null => (stationId && heard.get(stationId)) || null;
export const useRadioHeard = (stationId: string | undefined) => useSyncExternalStore(subscribe, () => heardFrom(stationId), () => null);

/** The station as Ask Feed's selected evidence: its directory listing and, when there is one, the machine transcript
 * with the time it was heard. The time is when it was heard or when the station was chosen, never invented. */
export function radioAsArticle(station: RadioStation, startedAt: string, transcript?: { text: string; heardAt: string }): Article {
  // A name with unreadable letters is given as its readable part or the station's website, and says so (radioDisplayName).
  const named = radioDisplayName(station);
  const listing = [
    `Live radio station ${named.fullName}${station.country ? ` (${station.country})` : ''}, playing since ${startedAt}.${named.note ? ` ${named.note}.` : ''}`,
    `Listed by Radio Browser, an open directory. Tags: ${station.tags.join(', ') || 'none'}. Language: ${station.language || 'not stated'}.`,
  ];
  const said = transcript
    ? `About twenty seconds heard at ${transcript.heardAt}, transcribed on this computer (a machine transcript; it can mishear names and numbers): ${transcript.text || 'no speech was heard.'}`
    : 'Nothing was transcribed: only the station listing is attached, not what the station is saying.';
  const link = station.homepage.startsWith('http') ? station.homepage : station.stream;
  return {
    id: `radio:${station.id}${transcript ? `:${transcript.heardAt}` : ''}`, title: `${named.title} · live radio`, link, url: link,
    pubDate: transcript?.heardAt || startedAt, source: named.fullName, contentSnippet: [...listing, said].join('\n').slice(0, 3200),
    image: station.logo || '', category: 'RADIO', tags: station.tags.slice(0, 5), provider: 'Radio Browser',
  };
}

/** Ask Map about the station (owner, 11 Dec 2026): Ask Map opens with its composer holding the same listing (and
 * transcript) as editable text with room for the question, and the globe turns to where the directory lists the
 * station when it gives a place. Like Ask Feed: a floating World Map is brought forward, otherwise its page opens.
 * Nothing runs until Send. */
export function askMapAboutStation(station: RadioStation, startedAt: string, transcript: { text: string; heardAt: string } | undefined, navigate: NavigateFunction) {
  const article = radioAsArticle(station, startedAt, transcript);
  requestAskHandoff('world-map', { text: `${article.contentSnippet || article.title}\n\n`, ...(station.place ? { place: station.place } : {}) });
  const { windows, restoreWindow, focusWindow } = useAppStore.getState();
  const floating = windows.find((window) => window.type === 'world-map');
  if (floating) { restoreWindow(floating.id); focusWindow(floating.id); }
  else if (globalThis.location?.pathname !== '/dashboard/world-map') navigate('/dashboard/world-map');
}
