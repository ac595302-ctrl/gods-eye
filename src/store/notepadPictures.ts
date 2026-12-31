/** Where the pictures of notes are kept (24 Dec 2026). Until then they were text inside the notebook's one entry in
 * localStorage, which holds about ten megabytes for the whole app: a dozen pictures filled it, and every letter typed
 * wrote all of them again. Now each picture is written once, in its own row of the device's database, and the notebook
 * keeps only its name. A picture stays inside the notebook until its row is confirmed, and always where there is no
 * database. */
const DB_NAME = 'gods-eye-notepad', STORE = 'pictures';
export interface PictureStore {
  put(id: string, dataUrl: string, at: number): Promise<void>;
  get(ids: readonly string[]): Promise<Map<string, string>>;
  list(): Promise<Array<{ id: string; at: number }>>;
  remove(ids: readonly string[]): Promise<void>;
}
type Row = { id: string; dataUrl: string; at: number };
const answer = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error ?? new Error('The picture store failed.')); });
const finished = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('The picture store stopped.')); });
let opening: Promise<IDBDatabase> | null = null;
function database(): Promise<IDBDatabase> {
  return opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    const fail = (error?: Error | null) => { opening = null; reject(error ?? new Error('This device cannot keep pictures.')); };
    request.onupgradeneeded = () => { const store = request.result.createObjectStore(STORE, { keyPath: 'id' }); store.createIndex('at', 'at'); };
    request.onsuccess = () => { request.result.onversionchange = () => { request.result.close(); opening = null; }; resolve(request.result); };
    request.onerror = () => fail(request.error);
    request.onblocked = () => fail();
  });
}
// Picture handles are immutable across notebook windows and Trash. Combine
// comparison and insert in a single writer transaction, including a whole restore.
async function writePictures(items: readonly Picture[], at: number, signal?: AbortSignal) {
  if (!items.length) return;
  const db = await database();
  signal?.throwIfAborted();
  const tx = db.transaction(STORE, 'readwrite'), store = tx.objectStore(STORE);
  let conflict = false;
  const cancel = () => { try { tx.abort(); } catch { /* already settled */ } };
  signal?.addEventListener('abort', cancel, {once:true});
  const done = finished(tx);
  try {
    for (const {id,dataUrl} of items) {
      const current = store.get(id) as IDBRequest<Row | undefined>;
      current.onsuccess = () => {
        if (!current.result) store.add({ id, dataUrl, at } satisfies Row);
        else if (current.result.dataUrl !== dataUrl) { conflict = true; cancel(); }
        else if (at - current.result.at > 60_000) store.put({ id, dataUrl, at } satisfies Row);
      };
    }
    await done;
    signal?.throwIfAborted();
  } catch (error) {
    if (conflict) throw Error('Another picture already uses this identifier. Both notes have been preserved.');
    throw error;
  } finally { signal?.removeEventListener('abort', cancel); }
}

export async function prepareRestoredPictures(items: readonly Picture[], signal: AbortSignal) {
  signal.throwIfAborted();
  if (!items.length) return;
  if (!available()) throw Error('The picture store is unavailable. The saved note remains in Memory.');
  await writePictures(items, Date.now(), signal);
}

const deviceStore: PictureStore = {
  async put(id, dataUrl, at) {
    await writePictures([{id,dataUrl}], at);
  },
  async get(ids) {
    const store = (await database()).transaction(STORE).objectStore(STORE), rows = await Promise.all(ids.map(id => answer(store.get(id) as IDBRequest<Row | undefined>)));
    return new Map(rows.flatMap(row => row ? [[row.id, row.dataUrl] as const] : []));
  },
  // The index gives the age of each row without reading its picture.
  async list() {
    const index = (await database()).transaction(STORE).objectStore(STORE).index('at');
    return new Promise((resolve, reject) => {
      const rows: Array<{ id: string; at: number }> = [], request = index.openKeyCursor();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => { const cursor = request.result; if (!cursor) return resolve(rows); rows.push({ id: String(cursor.primaryKey), at: Number(cursor.key) }); cursor.continue(); };
    });
  },
  async remove(ids) { const tx = (await database()).transaction(STORE, 'readwrite'); for (const id of ids) tx.objectStore(STORE).delete(id); await finished(tx); },
};
const available = () => typeof indexedDB === 'undefined' ? null : deviceStore;

export async function storedNotepadPictures(ids: readonly string[], signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (!ids.length) return new Map<string, string>();
  const store = available();
  if (!store) throw Error('The picture store is unavailable.');
  const rows = await store.get([...new Set(ids)]);
  signal?.throwIfAborted();
  return rows;
}

interface Picture { id: string; dataUrl: string; stored?: boolean }
interface Note { attachments: Picture[] }
interface Notebook<N extends Note> { getNotes(): N[]; setNotes(change: (notes: N[]) => N[]): void; /** The notebook's entry is written again, now without the pictures that have their own row. */ save(): void; /** The notebook as this device holds it, other windows' last save included. */ raw(): string | null }

/** A row nobody names is removed after a day: another window may have added it a moment ago. */
const FORGOTTEN_AFTER_MS = 24 * 60 * 60_000, SWEEP_AFTER_MS = 45_000;

export function createNotepadPictures<N extends Note>(notebook: Notebook<N>, store: PictureStore | null = available(), now = Date.now) {
  const kept = new Set<string>(), under = new Set<string>(), lost = new Set<string>();
  let looked: N[] | null = null, present = new Set<string>(), filling = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const pictures = (notes: N[]) => notes.flatMap(note => note.attachments);

  /** Every picture that came in is written to its own row; when all are there the notebook is written without them. */
  async function keepNew() {
    const notes = notebook.getNotes();
    if (!store || notes === looked) return;
    looked = notes;
    const all = pictures(notes);
    // A picture that came back (a note from Trash) is written again: its row may be gone.
    for (const picture of all) if (picture.dataUrl && !present.has(picture.id)) kept.delete(picture.id);
    present = new Set(all.map(picture => picture.id));
    if (!filling && all.some(picture => picture.stored && !picture.dataUrl && !lost.has(picture.id))) void fill();
    const fresh = all.filter(picture => picture.dataUrl && !kept.has(picture.id) && !under.has(picture.id));
    if (!fresh.length) return;
    for (const picture of fresh) under.add(picture.id);
    let done = 0;
    for (const picture of fresh) {
      try { await store.put(picture.id, picture.dataUrl, now()); kept.add(picture.id); done += 1; }
      catch { /* It stays inside the notebook, as before. */ }
      finally { under.delete(picture.id); }
    }
    if (done) notebook.save();
  }
  /** The pictures of a notebook that was just read (at the start, or after another window saved). */
  async function fill(retrying = false) {
    const wanted = [...new Set(pictures(notebook.getNotes()).filter(picture => picture.stored && !picture.dataUrl).map(picture => picture.id))];
    if (!wanted.length || !store || filling) return;
    let found = new Map<string, string>();
    filling = true;
    try {
      found = await store.get(wanted);
      clearTimeout(retry); retry = undefined;
    } catch {
      // A database interruption says nothing about whether an attachment still exists.
      if (!retrying && !retry) retry = setTimeout(() => { retry = undefined; void fill(true); }, 1500);
      return;
    } finally { filling = false; }
    for (const id of wanted) if (found.has(id)) { kept.add(id); present.add(id); lost.delete(id); } else lost.add(id);
    notebook.setNotes(notes => notes.map(note => note.attachments.some(picture => !picture.dataUrl && wanted.includes(picture.id))
      ? { ...note, attachments: note.attachments.map(picture => !picture.dataUrl && found.has(picture.id) ? { ...picture, dataUrl: found.get(picture.id)! } : picture) } : note));
  }
  async function sweep() {
    if (!store) return;
    const rows = await store.list(), old = rows.filter(row => now() - row.at > FORGOTTEN_AFTER_MS);
    if (!old.length) return;
    const named = new Set(pictures(notebook.getNotes()).map(picture => picture.id)), raw = notebook.raw();
    if (raw === null) return;
    const gone = old.map(row => row.id).filter(id => !named.has(id) && !raw.includes(id));
    if (gone.length) { for (const id of gone) kept.delete(id); await store.remove(gone); }
  }
  return {
    keepNew, fill, sweep,
    /** The picture as the notebook's entry holds it: its name only when its row is confirmed. */
    forNotebook: <P extends Picture>(picture: P): P => kept.has(picture.id) || (picture.stored && !picture.dataUrl) ? { ...picture, dataUrl: '', stored: true } : picture,
    /** The device no longer has this picture. */
    isLost: (id: string) => lost.has(id),
    SWEEP_AFTER_MS,
  };
}
