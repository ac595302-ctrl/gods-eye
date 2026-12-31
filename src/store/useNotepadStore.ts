import {investigationContextSchema,type InvestigationContext} from '../shared/investigationContext';
import { followOtherWindows } from '../platform/sessions/crossWindowStores';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { createDebouncedQuotaSafeStorage, createQuotaSafeStorage } from './safeStorage';
import { createProjectedJSONStorage } from './projectedJSONStorage';
import { createNotepadPictures } from './notepadPictures';
import { LOCAL_TRASH_KEY } from '../shared/localTrashKey';

export interface NotepadAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  /** Empty while the picture is read from its own row on this device (notepadPictures.ts). */
  dataUrl: string;
  stored?: boolean;
  width?: number;
  height?: number;
  note?: string;
  createdAt: number;
}

export interface NotepadSourceRef {
  context?: InvestigationContext;
  source: string;
  title?: string;
  locator?: string;
  createdAt: number;
}

export type NotepadItemKind = 'note' | 'goal';

export interface NotepadNote {
  id: string;
  kind: NotepadItemKind;
  title: string;
  body: string;
  tags: string[];
  attachments: NotepadAttachment[];
  sourceRefs: NotepadSourceRef[];
  pinned: boolean;
  completed: boolean;
  createdAt: number;
  updatedAt: number;
  lastMemoryId?: string | null;
  lastMemoryPin?: string | null;
  missingMemoryImages?: string[];
}

interface NotepadStore {
  notes: NotepadNote[];
  activeNoteId: string | null;
  createNote: (seed?: Partial<Pick<NotepadNote, 'kind' | 'title' | 'body' | 'tags' | 'sourceRefs' | 'pinned' | 'completed'>>) => string;
  setActiveNote: (id: string) => void;
  bindMemory: (id: string, itemId: string, pin: string) => void;
  updateNote: (id: string, updates: Partial<Omit<NotepadNote, 'id' | 'createdAt'>>) => void;
  deleteNote: (id: string) => void;
  /** Puts back an item restored from the Recycle Bin. False when the notebook is full. */
  restoreNote: (note: NotepadNote) => boolean;
  addAttachment: (noteId: string, attachment: Omit<NotepadAttachment, 'id' | 'createdAt'>) => boolean;
  removeAttachment: (noteId: string, attachmentId: string) => void;
  reset: () => void;
}

const MAX_NOTES = 48;
/** Recovery adapters must never evict existing notes to import old data. */
export const NOTEPAD_CAPACITY = MAX_NOTES;
/** The titles a new note or goal gets before the operator names it. They say nothing about its subject. */
export const UNTITLED_NOTE_TITLE = 'Untitled Intel Note', UNTITLED_GOAL_TITLE = 'Untitled Goal';
export const isUntitledNoteTitle = (title?: string) => title === UNTITLED_NOTE_TITLE || title === UNTITLED_GOAL_TITLE;
export class NotepadCapacityError extends Error {
  constructor() { super('This notebook has reached its 48-item limit. Existing notes are preserved. Copy or export an item before removing it to make room.'); this.name = 'NotepadCapacityError'; }
}
const MAX_ATTACHMENTS_PER_NOTE = 10;
export const MAX_BODY_CHARS = 80_000;
export const MAX_ATTACHMENT_DATA_URL_CHARS = 450_000;

function createId(prefix: string) {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function compactNote(note: NotepadNote): NotepadNote {
  const kind: NotepadItemKind = note.kind === 'goal' ? 'goal' : 'note';
  return {
    ...note,
    kind,
    body: (note.body || '').slice(0, MAX_BODY_CHARS),
    tags: (note.tags || []).map((tag) => tag.trim()).filter(Boolean).slice(0, 24),
    attachments: (note.attachments || [])
      .filter((attachment) => attachment.stored || (attachment.dataUrl && attachment.dataUrl.length <= MAX_ATTACHMENT_DATA_URL_CHARS))
      .slice(0, MAX_ATTACHMENTS_PER_NOTE)
      .map((attachment) => ({
        ...attachment,
        note: attachment.note?.slice(0, 1000),
      })),
    sourceRefs: (note.sourceRefs || []).slice(0, 24).map(ref=>{const {context,...rest}=ref;const parsed=investigationContextSchema.safeParse(context);return {...rest,...(parsed.success?{context:parsed.data}:{})};}),
    pinned: Boolean(note.pinned),
    completed: kind === 'goal' ? Boolean(note.completed) : false,
  };
}

/** Set once the store exists; the first read of the notebook comes before it. */
let pictures: ReturnType<typeof createNotepadPictures<NotepadNote>> | null = null;
const STORAGE_KEY = 'gods-eye-notepad-store';

/** The note as the notebook's entry holds it: a picture with its own row is only named. */
const withoutPictures = (note: NotepadNote): NotepadNote => note.attachments?.length && pictures
  ? { ...note, attachments: note.attachments.map((attachment) => pictures!.forNotebook(attachment)) } : note;

function compactNotepadPersisted(value: unknown) {
  const persisted = value as { state?: Partial<NotepadStore> };
  if (!persisted.state) return value;
  const notes = [...(persisted.state.notes || [])]
    .sort((left, right) => Number(Boolean(right.pinned)) - Number(Boolean(left.pinned)) || right.updatedAt - left.updatedAt)
    .map(compactNote)
    .map(withoutPictures);
  return {
    ...persisted,
    state: {
      ...persisted.state,
      notes,
      activeNoteId: notes.some((note) => note.id === persisted.state?.activeNoteId) ? persisted.state?.activeNoteId : notes[0]?.id || null,
    },
  };
}

function createNotepadStorage() {
  return typeof window === 'undefined'
    ? createQuotaSafeStorage(compactNotepadPersisted)
    : createDebouncedQuotaSafeStorage(compactNotepadPersisted, 400);
}

function buildNote(seed?: Partial<Pick<NotepadNote, 'kind' | 'title' | 'body' | 'tags' | 'sourceRefs' | 'pinned' | 'completed'>>): NotepadNote {
  const now = Date.now();
  const kind: NotepadItemKind = seed?.kind === 'goal' ? 'goal' : 'note';
  return {
    id: createId(kind),
    kind,
    title: seed?.title?.trim() || (kind === 'goal' ? UNTITLED_GOAL_TITLE : UNTITLED_NOTE_TITLE),
    body: seed?.body || '',
    tags: seed?.tags || [],
    attachments: [],
    sourceRefs: seed?.sourceRefs || [],
    pinned: Boolean(seed?.pinned),
    completed: kind === 'goal' ? Boolean(seed?.completed) : false,
    createdAt: now,
    updatedAt: now,
    lastMemoryId: null,
  };
}

/** The instructions that the first note held until 22 Dec 2026; saved notes may still have them. */
const STARTER_BODY = 'Drop raw findings, screenshots, links, hypotheses, or app context here. Send it to Intel Search when it is ready to become evidence.';
/** What a note asks Memory for: its own words. The starter note's instructions and an untitled title are not a subject
 * (30 Nov 2026: the starter note listed ice hockey and raw milk as related). */
export function noteMemoryQuery(note?: { title?: string; body?: string } | null) {
  const body = (note?.body || '').trim() === STARTER_BODY ? '' : (note?.body || '').slice(0, 280);
  const title = isUntitledNoteTitle(note?.title) || (!body && note?.title === 'Intel scratchpad') ? '' : note?.title || '';
  return [title, body].filter(Boolean).join(' ');
}

const notebookStorage = createNotepadStorage();
const initialNote = buildNote({ title: 'Intel scratchpad' });

export const useNotepadStore = create<NotepadStore>()(
  persist(
    (set, get) => ({
      notes: [initialNote],
      activeNoteId: initialNote.id,

      createNote: (seed) => {
        if (get().notes.length >= MAX_NOTES) throw new NotepadCapacityError();
        const note = buildNote(seed);
        set((state) => ({
          notes: [note, ...state.notes],
          activeNoteId: note.id,
        }));
        return note.id;
      },

      setActiveNote: (id) => set({ activeNoteId: id }),
      bindMemory: (id,itemId,pin) => set(state=>({notes:state.notes.map(note=>note.id===id?{...note,lastMemoryId:itemId,lastMemoryPin:pin}:note)})),

      updateNote: (id, updates) => set((state) => ({
        notes: state.notes.map((note) => note.id === id
          ? compactNote({ ...note, ...updates, updatedAt: Date.now() })
          : note),
      })),

      deleteNote: (id) => set((state) => {
        const notes = state.notes.filter((note) => note.id !== id);
        if (notes.length) {
          return {
            notes,
            activeNoteId: state.activeNoteId === id ? notes[0].id : state.activeNoteId,
          };
        }
        const replacement = buildNote({ title: 'Intel scratchpad' });
        return { notes: [replacement], activeNoteId: replacement.id };
      }),

      restoreNote: (note) => {
        if (get().notes.some((item) => item.id === note.id)) return true;
        if (get().notes.length >= MAX_NOTES) return false;
        set((state) => ({ notes: [compactNote({ ...note, attachments: Array.isArray(note.attachments) ? note.attachments : [], tags: Array.isArray(note.tags) ? note.tags : [], sourceRefs: Array.isArray(note.sourceRefs) ? note.sourceRefs : [] }), ...state.notes], activeNoteId: note.id }));
        return true;
      },

      addAttachment: (noteId, attachment) => {
        const note = get().notes.find((item) => item.id === noteId);
        if (!note || note.attachments.length >= MAX_ATTACHMENTS_PER_NOTE) return false;
        if (!attachment.dataUrl || attachment.dataUrl.length > MAX_ATTACHMENT_DATA_URL_CHARS) return false;
        const nextAttachment: NotepadAttachment = {
          ...attachment,
          id: createId('att'),
          createdAt: Date.now(),
        };
        get().updateNote(noteId, {
          attachments: [nextAttachment, ...note.attachments].slice(0, MAX_ATTACHMENTS_PER_NOTE),
        });
        return true;
      },

      removeAttachment: (noteId, attachmentId) => {
        const note = get().notes.find((item) => item.id === noteId);
        if (!note) return;
        get().updateNote(noteId, {
          attachments: note.attachments.filter((attachment) => attachment.id !== attachmentId),
        });
      },

      reset: () => {
        const note = buildNote({ title: 'Intel scratchpad' });
        set({ notes: [note], activeNoteId: note.id });
      },
    }),
    {
      name: STORAGE_KEY,
      version: 2,
      storage: createProjectedJSONStorage(() => notebookStorage,
        ({ state, ...value }) => ({ ...value, state: { ...state as NotepadStore, notes: (state as NotepadStore).notes.map(withoutPictures) } })),
      migrate: (persistedState) => {
        const state = (persistedState || {}) as Partial<NotepadStore>;
        const notes = Array.isArray(state.notes)
          ? state.notes.map((note) => compactNote(note as NotepadNote))
          : [];
        return {
          ...state,
          notes,
          activeNoteId: notes.some((note) => note.id === state.activeNoteId)
            ? state.activeNoteId
            : notes[0]?.id || null,
        } as NotepadStore;
      },
      partialize: (state) => ({
        notes: state.notes,
        activeNoteId: state.activeNoteId,
      }),
      // Another window saved: the pictures that this window shows already stay, and are not read again.
      merge: (persisted, current) => {
        const next = { ...current, ...(persisted as Partial<NotepadStore> | undefined) };
        const here = new Map(current.notes.flatMap((note) => note.attachments.flatMap((picture) => picture.stored || picture.dataUrl ? [[picture.id, picture.dataUrl] as const] : [])));
        return here.size ? { ...next, notes: next.notes.map((note) => note.attachments?.some((picture) => !picture.dataUrl && here.get(picture.id))
          ? { ...note, attachments: note.attachments.map((picture) => picture.dataUrl ? picture : { ...picture, dataUrl: here.get(picture.id) || '' }) } : note) } : next;
      },
    },
  ),
);

// Pictures have their own rows on this device: read after the notebook, written when they come in.
if (typeof window !== 'undefined') {
  const notebook = pictures = createNotepadPictures<NotepadNote>({
    getNotes: () => useNotepadStore.getState().notes,
    setNotes: (change) => useNotepadStore.setState((state) => ({ notes: change(state.notes) })),
    save: () => useNotepadStore.setState({}),
    // A note in Trash still names its pictures.
    raw: () => {
      try {
        const notes = window.localStorage.getItem(STORAGE_KEY), trash = window.localStorage.getItem(LOCAL_TRASH_KEY);
        if ((notes !== null && !Array.isArray(JSON.parse(notes)?.state?.notes)) || (trash !== null && !Array.isArray(JSON.parse(trash)))) return null;
        return (notes || '') + (trash || '');
      } catch { return null; }
    },
  });
  const read = () => { void notebook.fill().then(() => notebook.keepNew()); };
  useNotepadStore.persist.onFinishHydration(read);
  if (useNotepadStore.persist.hasHydrated()) read();
  useNotepadStore.subscribe((state, before) => { if (state.notes !== before.notes) void notebook.keepNew(); });
  setTimeout(() => { void notebook.sweep().catch(() => undefined); }, notebook.SWEEP_AFTER_MS);
}
/** The note for Trash: its pictures stay in their own rows, so Trash holds their names only. */
export const noteForTrash = (note: NotepadNote): NotepadNote => withoutPictures(note);
/** The device no longer has this picture of a note. */
export const isNotepadPictureLost = (id: string) => pictures?.isLost(id) ?? false;

// Cross-feature transfers need a backing-store receipt. The debounce queue may return
// an in-memory snapshot even when the disk write was refused.
export function flushNotebookTransfer() {
  if ('flushPending' in notebookStorage) notebookStorage.flushPending(STORAGE_KEY);
}
export function persistedNotebookNotes(): NotepadNote[] {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (raw == null) return [];
  const value = JSON.parse(raw);
  if (!Array.isArray(value?.state?.notes) || value.state.notes.some((item: NotepadNote) => !item || typeof item.id !== 'string')) {
    throw new Error('The notebook could not be verified.');
  }
  return value.state.notes;
}
export function sameNotepadItem(a: NotepadNote, b: NotepadNote) {
  // Explicitly compare the persisted form, including text, tags, provenance and each picture ID.
  const encode = (item: NotepadNote) => JSON.stringify(withoutPictures(item), (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : value);
  return encode(a) === encode(b);
}

// Two sessions at once: read another window's save before the next one (platform/sessions/crossWindowStores.ts).
followOtherWindows(useNotepadStore, ['activeNoteId']);
