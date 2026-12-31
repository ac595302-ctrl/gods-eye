import { useSyncExternalStore } from 'react';

/** Text one feature hands to another feature's Ask (12 Dec 2026: a radio station to Ask Map). Kept only in this
 * window's memory and taken once by the receiving Ask, which puts it in its composer as editable text: what the
 * operator sees is what is sent (each Ask keeps its own scope, so this is not a hidden attachment). Nothing runs until
 * Send, and nothing is saved: window data is saved with sessions, so the text does not travel there. */
/** `place`: where the receiving map may turn (the globe keeps its height); only a place the source gives. */
export type AskHandoff = { text: string; place?: { lat: number; lng: number } };
export type AskHandoffTarget = 'world-map';

const pending = new Map<AskHandoffTarget, AskHandoff>();
const listeners = new Set<() => void>();
const changed = () => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** Replaces any text not yet taken for the same target. At most 4,000 characters (the composer's limit). */
export function requestAskHandoff(target: AskHandoffTarget, context: AskHandoff) {
  pending.set(target, { text: context.text.slice(0, 4_000), ...(context.place ? { place: { lat: context.place.lat, lng: context.place.lng } } : {}) });
  changed();
}
/** Taken once, by the first Ask of that target that reads it. */
export function takeAskHandoff(target: AskHandoffTarget): AskHandoff | null {
  const context = pending.get(target) || null;
  if (context) { pending.delete(target); changed(); }
  return context;
}
export const useAskHandoffPending = (target: AskHandoffTarget) => useSyncExternalStore(subscribe, () => pending.has(target), () => false);
