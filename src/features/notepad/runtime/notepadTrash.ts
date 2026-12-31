import { storedNotepadPictures } from '../../../store/notepadPictures';
import { flushNotebookTransfer, persistedNotebookNotes, sameNotepadItem, noteForTrash, useNotepadStore, type NotepadNote } from '../../../store/useNotepadStore';
import { moveToLocalTrash, withLocalTrashLock } from '../../recycle-bin/runtime/localTrash';

/** Notepad and the Recycle Bin (3 Dec 2026): Delete moves a note or goal, with its attachments, to the local Trash
 * instead of dropping it. Restore puts it back in Notepad under the same ID. */
export async function trashNotepadItem(id: string): Promise<boolean> {
  const expected = useNotepadStore.getState().notes.find(item => item.id === id);
  if (!expected) return false;
  try {
    return await withLocalTrashLock(() => {
      if (useNotepadStore.getState().notes.find(item => item.id === id) !== expected) return false;
      const kept = moveNote(id);
      if (kept) flushNotebookTransfer();
      return kept;
    });
  } catch { return false; }
}
function moveNote(id: string) {
  const note = useNotepadStore.getState().notes.find((item) => item.id === id);
  if (!note) return false;
  const kept = moveToLocalTrash([{ id: note.id, kind: 'note', title: note.title.trim() || (note.kind === 'goal' ? 'Untitled goal' : 'Untitled note'),
    detail: `Notepad ${note.kind === 'goal' ? 'goal' : 'note'}${note.attachments.length ? ` · ${note.attachments.length} attachment${note.attachments.length === 1 ? '' : 's'}` : ''}`, payload: noteForTrash(note) }]);
  if (kept) useNotepadStore.getState().deleteNote(id);
  return kept;
}

/** Null when the item is back in Notepad; otherwise the reason it stays in Trash. */
export async function restoreNotepadItem(payload: unknown): Promise<string | null> {
  const note = payload as NotepadNote | null;
  if (!note || !note.id || typeof note.id !== 'string' || typeof note.title !== 'string' || typeof note.body !== 'string'
    || !Array.isArray(note.attachments) || (note.kind !== 'note' && note.kind !== 'goal')) return 'This note could not be read.';
  const failed = 'Notepad could not confirm a saved copy. The original stays in Trash. Free some storage and retry.';
  const different = 'A different copy is already in Notepad. Both copies are kept. Review them before restoring.';
  const ids = note.attachments.filter(item => item.stored && !item.dataUrl).map(item => item.id);
  if (ids.length) {
    try {
      const found = await storedNotepadPictures(ids);
      if (ids.some(id => !found.get(id))) return 'A picture is missing on this device. The note stays in Trash.';
    } catch { return 'Pictures could not be checked. Retry when the picture store is available.'; }
  }
  try {
    const state = useNotepadStore.getState();
    const current = state.notes.find(item => item.id === note.id);
    const durable = persistedNotebookNotes();
    const saved = durable.find(item => item.id === note.id);
    if ((current && !sameNotepadItem(current, note)) || (saved && !sameNotepadItem(saved, note))) return different;
    if (durable.some(item => !state.notes.some(visible => visible.id === item.id) && item.id !== note.id)) {
      return 'Another window saved changes. Reopen Notepad and retry. The note stays in Trash.';
    }
    if (!state.restoreNote(note)) return 'Notepad is full (48 items). Remove one, then restore this one.';
    flushNotebookTransfer();
    const confirmed = persistedNotebookNotes().filter(item => item.id === note.id);
    return confirmed.length === 1 && sameNotepadItem(confirmed[0], note) ? null : failed;
  } catch { return failed; }
}
