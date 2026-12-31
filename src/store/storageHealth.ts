import { useSyncExternalStore } from 'react';

/** Which saved parts of the app could not be written because this device's storage for the app is full (24 Dec 2026: the
 * newest words of a note were dropped without a word). A part leaves the list with its next good write. The parts that a
 * person makes are told in App (platform/notifications/storageFullNotice.ts) and in their own screen (useStorageFull);
 * caches are read again and need no word. */
const full = new Set<string>(), listeners = new Set<() => void>();
const changed = () => { for (const listener of [...listeners]) listener(); };

export function markStorageFull(name: string) { if (!full.has(name)) { full.add(name); changed(); } }
export function markStorageOk(name: string) { if (full.delete(name)) changed(); }
export const isStorageFull = (name: string) => full.has(name);
export function subscribeStorageHealth(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export const useStorageFull = (name: string) => useSyncExternalStore(subscribeStorageHealth, () => full.has(name), () => false);

/** The name for the drafts of documents and decks: each has its own entry, all of them share one place. */
export const STUDIO_DRAFTS = 'report-studio-drafts';
