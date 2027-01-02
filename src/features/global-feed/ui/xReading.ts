import { useEffect, useState, useSyncExternalStore } from 'react';
import { noJson } from '../../../shared/noJson';

/** Public X posts without an X account, as the pages see it: on or off, and the people followed (server: xReading.ts).
 * One copy for the whole app, so a person followed from a post stands in every view at once. */
export type XPerson = { handle: string; name: string; avatar?: string };
export type XSource = { handle: string; name: string; lean: 'left' | 'center' | 'right'; bias: string; category?: 'news' | 'quick' | 'official' | 'custom'; recentCount?: number; collectedAt?: string };
export type XReading = { on: boolean; people: XPerson[]; sources?: XSource[]; suggested?: XSource[]; revision?: number };
let held: XReading | null = null;
const EVENT = 'ge:x-reading', tell = (value: XReading) => { held = value; window.dispatchEvent(new Event(EVENT)); };
const subscribe = (read: () => void) => {
  window.addEventListener(EVENT, read);
  return () => window.removeEventListener(EVENT, read);
};
const revision = () => held?.revision ?? 0;
/** Map reads already ask the server which networks are enabled. Observe edits
 * from other routes without fetching the source catalogue again. */
export const useXReadingRevision = () => useSyncExternalStore(subscribe, revision, revision);
async function ask(path: string, init?: RequestInit): Promise<XReading> {
  const response = await fetch(`/api/social/x${path}`, { credentials: 'same-origin', ...(init ? { headers: { 'Content-Type': 'application/json' }, ...init } : {}) }), body = await response.json().catch(noJson);
  if (!response.ok || typeof body.on !== 'boolean') throw Error(body.error || 'X did not answer.');
  const value: XReading = { on: body.on, people: Array.isArray(body.people) ? body.people : [],
    ...(Array.isArray(body.sources) ? { sources: body.sources } : {}), ...(Array.isArray(body.suggested) ? { suggested: body.suggested } : {}),
    ...(typeof body.revision === 'number' ? { revision: body.revision } : {}) };
  tell(value); return value;
}
export const turnXReading = (on: boolean) => ask('/reading', { method: 'POST', body: JSON.stringify({ on }) });
export const followOnX = (account: string) => ask('/people', { method: 'POST', body: JSON.stringify({ account }) });
export const followLocalOnX = (accounts: string[]) => ask('/people/local', { method: 'POST', body: JSON.stringify({ accounts }) });
export const unfollowOnX = (handle: string) => ask(`/people/${encodeURIComponent(handle)}`, { method: 'DELETE' });
export const setXPublicSources = (handles: string[] | null) => ask('/sources', { method: 'POST', body: JSON.stringify({ handles }) });
/** Local source catalogue/account cache state only. No provider request. */
export const refreshXReading = () => ask('');
/** null until the first answer. A page that cannot ask reads as off. */
export function useXReading(active = true): XReading | null {
  const [value, setValue] = useState(held);
  useEffect(() => {
    if (!active) return;
    const read = () => setValue(held), stop = subscribe(read); read();
    if (!held) ask('').catch(() => setValue({ on: false, people: [] }));
    return stop;
  }, [active]);
  return value;
}
