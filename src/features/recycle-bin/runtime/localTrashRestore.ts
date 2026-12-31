import { listLocalTrash, takeFromLocalTrash, withLocalTrashLock, type LocalTrashKind } from './localTrash';

/** Restore hands a local Trash item back to the feature that owns it (loaded only when needed). */
const RESTORERS: Record<LocalTrashKind, () => Promise<(payload: unknown) => string | null | Promise<string | null>>> = {
  note: () => import('../../notepad/runtime/notepadTrash').then(module => module.restoreNotepadItem),
  flow: () => import('../../automation/runtime/flowTrash').then(module => module.restoreFlow),
  screener: () => import('../../stock-desk/ui/lib/screenerTrash').then(module => module.restoreScreener),
};

const restoring = new Set<string>();
/** Keep the recoverable copy until its owner confirms success. Refusal requires no rollback write. */
export async function restoreLocalTrash(ids: string[]) {
  const wanted = new Set(ids), done: string[] = [], reasons = new Set<string>();
  const entries = listLocalTrash().filter(entry => wanted.has(entry.id));
  const owned = entries.filter(entry => !restoring.has(entry.id));
  if (owned.length !== entries.length) reasons.add('A restore is already in progress.');
  for (const entry of owned) restoring.add(entry.id);
  try {
    // Load code outside the write lock. A different window may have acted in the meantime.
    for (const entry of owned) {
      try {
        const restore = await RESTORERS[entry.kind]();
        await withLocalTrashLock(async () => {
          const live = listLocalTrash().find(item => item.id === entry.id);
          if (!live || JSON.stringify(live) !== JSON.stringify(entry)) {
            reasons.add('This item changed in another window. Check the current copy.');
            return;
          }
          const reason = await restore(live.payload);
          if (reason) { reasons.add(reason); return; }
          done.push(entry.id);
          try { takeFromLocalTrash([entry.id]); }
          catch { reasons.add('Restored items may still appear in Trash. Check their app before retrying.'); }
        });
      } catch { reasons.add('The app that owns this item could not be opened.'); }
    }
    return { restored: done.length, reasons: [...reasons] };
  } finally {
    for (const entry of owned) restoring.delete(entry.id);
  }
}
