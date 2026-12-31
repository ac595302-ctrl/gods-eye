import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { emptyRecordCaches, WindowCache } from './windowCache';

/** What a screen last showed, for as long as this window lives (owner, 22 Dec 2026: "make sure everything loads in
 * instantly"). A feature's route unmounts when another feature opens; its lists then came back as "Reading…" and filled
 * in a moment later, on every return. A screen that keeps its last answer here shows it in its first frame while it reads
 * again, so nothing appears late and nothing moves.
 *
 * Owner: the screen that reads the data; Unified Memory and the servers stay the only home of the records. In memory only:
 * nothing is written, a restart begins empty. The screen always reads again when it opens, and that answer replaces the
 * kept one. A key names the exact scope that was read (its filter, its query), so an answer never shows under another
 * scope. `rememberedPlace.ts` keeps where the person was; this keeps what they saw there.
 *
 * Limits: 32 answers, 4 MB, and empty after ten quiet minutes (windowCache.ts). When the server says that a kept answer is
 * gone or may not be read, it leaves the screen and this store (`refusedRead`, `forgetKept`). */
const kept = new WindowCache<unknown>('screens', 32, 4 * 2 ** 20);

export function readKept<T>(key: string): T | undefined { return kept.get(key) as T | undefined; }
export function keep(key: string, value: unknown) {
  if (value === undefined || value === null) kept.delete(key); else kept.set(key, value);
}
/** Drops one kept answer, or every one under a prefix that ends with a colon ("record:"). */
export function forgetKept(...names: string[]) {
  for (const key of [...kept.keys()]) if (names.some(name => name.endsWith(':') ? key.startsWith(name) : key === name)) kept.delete(key);
}
/** Records went to Trash or were deleted: nothing that may show one of them stays, not even for the first frame. */
export const forgetKeptRecords = () => { forgetKept('record:', 'dossier:', 'follow:', 'attention:', 'library:', 'trash:', 'predictions:', 'desk-facts:'); emptyRecordCaches(); };
/** The answer "not signed in, not permitted, not found, gone". A read that only failed (no connection, a server fault) is
 * not one: what is on the screen then stays, beside the reason. */
export const refusedRead = (error: unknown) => [401, 403, 404, 410].includes(Number((error as { status?: unknown } | null)?.status));
/** The error of a refused or failed request, with its status for `refusedRead`. */
export const requestError = (message: string, status: number) => Object.assign(new Error(message), { status });

/** useState that starts from the value it had when the screen was left. Another key is another scope: it starts from what
 * was seen there, or from `initial`, never from the last scope's value. */
export function useKeptState<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [state, setState] = useState(() => ({ key, value: readKept<T>(key) ?? initial }));
  let shown = state;
  if (state.key !== key) { shown = { key, value: readKept<T>(key) ?? initial }; setState(shown); }
  const setValue = useCallback<Dispatch<SetStateAction<T>>>(next => setState(current => ({ key: current.key, value: typeof next === 'function' ? (next as (value: T) => T)(current.value) : next })), []);
  useEffect(() => keep(state.key, state.value), [state]);
  return [shown.value, setValue];
}
