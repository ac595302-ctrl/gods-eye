import { useEffect, useState } from 'react';
import { LOCAL_TRASH_KEY as KEY } from '../../../shared/localTrashKey';

/** Local Trash (3 Dec 2026). Saved work that lives only in a feature's own store on this computer (Notepad notes and
 * goals, Stock Desk saved screeners, Tactical Tools workflows and automations) moves here on Delete instead of being dropped at once. The Recycle Bin lists it
 * with everything else; Restore hands the item back to its feature, and Delete forever drops it. It is kept in this
 * window's app storage under one bounded key (newest first, with no eviction on overflow). Nothing
 * is sent anywhere and nothing here starts a model. */
export type LocalTrashKind = 'note' | 'screener' | 'flow';
export interface LocalTrashEntry { id: string; kind: LocalTrashKind; title: string; detail: string; trashedAt: number; payload: unknown }

const MAX_ENTRIES = 200, MAX_CHARS = 3_000_000;
export const LOCAL_TRASH_EVENT = 'gods-eye:local-trash';
const KINDS: LocalTrashKind[] = ['note', 'screener', 'flow'];

const valid = (value: unknown): value is LocalTrashEntry => {
  const entry = value as LocalTrashEntry;
  return Boolean(entry) && typeof entry.id === 'string' && KINDS.includes(entry.kind) && typeof entry.title === 'string' && Number.isFinite(entry.trashedAt);
};
const unreadable = 'Could not read the app items in Trash. No app items were changed.';
export function listLocalTrash(): LocalTrashEntry[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? '[]');
    if (Array.isArray(value) && value.every(valid)) return value;
  } catch { /* Never use an empty fallback for a write. */ }
  throw new Error(unreadable);
}

// All feature writes use this origin-wide lock. A synchronous fallback covers non-browser harnesses.
export async function withLocalTrashLock<T>(change: () => T | Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request('gods-eye:local-trash-write', async () => change());
  }
  return change();
}

function save(entries: LocalTrashEntry[]): boolean {
  if (entries.length > MAX_ENTRIES || !entries.every(valid) || new Set(entries.map(entry => entry.id)).size !== entries.length) return false;
  try {
    const text = JSON.stringify([...entries].sort((a, b) => b.trashedAt - a.trashedAt));
    if (text.length > MAX_CHARS) return false;
    window.localStorage.setItem(KEY, text);
    if (window.localStorage.getItem(KEY) !== text) return false;
  } catch { return false; }
  window.dispatchEvent(new Event(LOCAL_TRASH_EVENT));
  return true;
}

/** Refuse the entire batch if it would displace any existing item. The caller keeps its originals. */
export function moveToLocalTrash(items: Array<Omit<LocalTrashEntry, 'id' | 'trashedAt'> & { id: string }>): boolean {
  if (!items.length) return true;
  if (items.length > MAX_ENTRIES) return false;
  const at = Date.now();
  const added = items.map((item, index) => ({ ...item, id: `${item.kind}:${item.id}:${at}`, trashedAt: at - index }));
  try { return save([...added, ...listLocalTrash()]); }
  catch { return false; }
}

/** Only acknowledge removals that were persisted. Read again after any asynchronous owner work. */
export function takeFromLocalTrash(ids: string[]): LocalTrashEntry[] {
  const wanted = new Set(ids), all = listLocalTrash();
  const taken = all.filter(entry => wanted.has(entry.id));
  if (taken.length && !save(all.filter(entry => !wanted.has(entry.id)))) {
    throw new Error('Could not update Trash. The selected app items are still there.');
  }
  return taken;
}

function snapshot() {
  try { return { entries: typeof window === 'undefined' ? [] : listLocalTrash(), error: '' }; }
  catch { return { entries: [] as LocalTrashEntry[], error: unreadable }; }
}

export function useLocalTrash() {
  const [state, setState] = useState(snapshot);
  const refresh = () => setState(snapshot());
  useEffect(() => {
    const storage = (event: StorageEvent) => { if (event.key === KEY || event.key === null) refresh(); };
    window.addEventListener(LOCAL_TRASH_EVENT, refresh); window.addEventListener('storage', storage);
    return () => { window.removeEventListener(LOCAL_TRASH_EVENT, refresh); window.removeEventListener('storage', storage); };
  }, []);
  return { ...state, refresh };
}
