import { moveToLocalTrash, withLocalTrashLock } from '../../../recycle-bin/runtime/localTrash';
import { markStockListEdited } from './stockListsMemory';

/** Saved screeners and the Recycle Bin (3 Dec 2026): Delete moves a screener to the local Trash; Restore puts it back
 * in the saved list on this computer and marks the list as changed, so the next open sends it to Unified Memory. */
export const SAVED_SCREENERS_KEY = 'saved_screeners_v2';
export const SAVED_SCREENERS_LIMIT = 24;
export const SCREENERS_RESTORED_EVENT = 'gods-eye:screeners-restored';
interface TrashableScreener { id: string; title: string; results: unknown[] }

export function trashScreeners(items: TrashableScreener[]): boolean {
  return moveToLocalTrash(items.map(item => ({ id: item.id, kind: 'screener' as const, title: item.title || 'Untitled screener',
    detail: `Stock Desk screener · ${item.results.length} result${item.results.length === 1 ? '' : 's'}`, payload: item })));
}

// Serialize displacement, insertion and deletion with other windows' restores. A
// stale selection must never remove an item that the operator hasn't seen.
export async function changeSavedScreeners<T extends TrashableScreener>(before: T[], after: T[], leaving: T[]): Promise<string | null> {
  try {
    return await withLocalTrashLock(() => {
      const store = window.localStorage;
      const current = JSON.parse(store.getItem(SAVED_SCREENERS_KEY) ?? '[]');
      if (JSON.stringify(before) !== JSON.stringify(current)) return 'Saved screens changed. Review the current list and try again.';
      if (leaving.length && !trashScreeners(leaving)) return 'Trash is full. The original screens are still saved.';
      const text = JSON.stringify(after);
      store.setItem(SAVED_SCREENERS_KEY, text);
      if (store.getItem(SAVED_SCREENERS_KEY) !== text) return 'The updated list could not be confirmed. Review saved screens and Trash.';
      markStockListEdited('screeners');
      window.dispatchEvent(new Event(SCREENERS_RESTORED_EVENT));
      return null;
    });
  } catch { return 'Could not save these changes. Check storage, saved screens and Trash.'; }
}

/** Null when the screener is back in the saved list; otherwise the reason it stays in Trash. */
export function restoreScreener(payload: unknown): string | null {
  const id = (payload as { id?: unknown } | null)?.id;
  if (typeof id !== 'string') return 'This screener could not be read.';
  let list: unknown[] = [];
  try {
    const value = JSON.parse(window.localStorage.getItem(SAVED_SCREENERS_KEY) ?? '[]');
    if (!Array.isArray(value)) throw new Error();
    list = value;
  } catch { return 'Saved screeners could not be read. This screener stays in Trash.'; }
  const existing = list.find(item => (item as { id?: unknown } | null)?.id === id);
  if (existing) return JSON.stringify(existing) === JSON.stringify(payload) ? null : 'A different version of this screen is saved. Both copies were kept.';
  if (list.length >= SAVED_SCREENERS_LIMIT) return `Stock Desk keeps ${SAVED_SCREENERS_LIMIT} saved screeners. Remove one, then restore this one.`;
  try {
    const text = JSON.stringify([payload, ...list]);
    window.localStorage.setItem(SAVED_SCREENERS_KEY, text);
    if (window.localStorage.getItem(SAVED_SCREENERS_KEY) !== text) throw new Error();
  }
  catch { return 'Storage is full; the screener stays in Trash.'; }
  markStockListEdited('screeners');
  window.dispatchEvent(new Event(SCREENERS_RESTORED_EVENT));
  return null;
}
