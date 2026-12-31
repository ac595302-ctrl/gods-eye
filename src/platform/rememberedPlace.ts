import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';

/** Where the operator was in a feature, for this window only (owner, 6 Dec 2026: "make sure that every app feature saves
 * your last view/status whenever u leave it and come back ... i dont want to lose what i was viewing in global feed after
 * checking an intel search").
 *
 * A feature's route unmounts when the operator opens another feature, so a view held only in component state was lost.
 * A place is kept in sessionStorage: a visit to another feature, or a reload, returns to it; a new app start begins fresh
 * (Global Feed opens on For You). An explicit launch (a shortcut, a handoff, a deep link) still wins: the caller passes
 * `explicit` and the remembered value is skipped. A place is view state only (a tab, a query, a scroll position), never
 * saved work, so losing it in a private window is harmless. A scroll position is kept by `useRememberedScroll`, in its
 * own file so that features which keep no scroll position do not load it. */

const PREFIX = 'gods-eye:place:';
type PlaceStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const session = (): PlaceStorage | undefined => { try { return typeof sessionStorage === 'undefined' ? undefined : sessionStorage; } catch { return undefined; } };

export type Accept<T> = (value: unknown) => value is T;
export const isText: Accept<string> = (value): value is string => typeof value === 'string';
export const isFlag: Accept<boolean> = (value): value is boolean => typeof value === 'boolean';
export const isCount: Accept<number> = (value): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
export const isTextOrNull: Accept<string | null> = (value): value is string | null => value === null || typeof value === 'string';
export const oneOf = <T extends string>(values: readonly T[]): Accept<T> => (value): value is T => typeof value === 'string' && (values as readonly string[]).includes(value);
export const isTextList: Accept<string[]> = (value): value is string[] => Array.isArray(value) && value.length <= 64 && value.every(item => typeof item === 'string');

export function readPlace<T>(key: string, accept: Accept<T>, storage: PlaceStorage | undefined = session()): T | undefined {
  try {
    const raw = storage?.getItem(PREFIX + key);
    if (raw == null) return undefined;
    const value: unknown = JSON.parse(raw);
    return accept(value) ? value : undefined;
  } catch { return undefined; }
}

export function writePlace(key: string, value: unknown, storage: PlaceStorage | undefined = session()) {
  try {
    if (value === undefined) storage?.removeItem(PREFIX + key);
    else storage?.setItem(PREFIX + key, JSON.stringify(value));
  } catch { /* storage full or unavailable: the place is simply not kept */ }
}

/** useState that returns to its last value when the feature opens again in this window. With `explicit` (a launch asked
 * for a particular view) it starts from `initial` and remembers from there. A null key (an embedded copy of the feature,
 * such as a picker inside another feature) is plain state: it neither reads nor overwrites the feature's own place. */
export function useRememberedState<T>(key: string | null, initial: T | (() => T), accept: Accept<T>, explicit = false): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    const held = explicit || key === null ? undefined : readPlace(key, accept);
    if (held !== undefined) return held;
    return typeof initial === 'function' ? (initial as () => T)() : initial;
  });
  useEffect(() => { if (key !== null) writePlace(key, value); }, [key, value]);
  return [value, setValue];
}
