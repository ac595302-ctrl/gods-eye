import type { OriginalProvider, OriginalSaveResult, OriginalView } from '../shared/originalContract';
import { originalIds, originalOf, type OriginalDocument, type OriginalKind } from '../shared/originalKinds';

/** The window's side of saving into the original file (21 Dec 2026): what each open document is linked to, shared by its
 * tab and its editor. The server keeps the links; this holds only the last answer for the documents open here. */

const views = new Map<string, OriginalView | null>(), watchers = new Set<() => void>();
export const originalView = (docId: string) => views.get(docId);
export function setOriginalView(docId: string, view: OriginalView | null) { views.set(docId, view); for (const tell of watchers) tell(); }
export function watchOriginals(tell: () => void) { watchers.add(tell); return () => { watchers.delete(tell); }; }

/** An error with the account's own code (`sign_in`, `offline`), so the line beside the save state can offer what helps. */
export class OriginalProblem extends Error { constructor(message: string, readonly code?: string) { super(message); this.name = 'OriginalProblem'; } }
async function answer<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null) as (T & { error?: string; code?: string }) | null;
  if (!response.ok) throw new OriginalProblem(body?.error || 'The app’s server did not answer. The file was not changed.', body?.code);
  return body as T;
}
const at = (docId: string, step = '') => `/api/studio-originals/${encodeURIComponent(docId)}${step}`;
const asked = (values: Record<string, string | undefined>) => { const query = new URLSearchParams(Object.entries(values).filter((entry): entry is [string, string] => Boolean(entry[1]))).toString(); return query && `?${query}`; };
const send = (docId: string, step: string, body?: unknown, signal?: AbortSignal) => fetch(at(docId, step), { method: 'POST', signal, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
/** The document goes as bytes, so the server's own reading of JSON (and its smaller limit) stays out of the way. */
const sendDocument = (docId: string, step: string, doc: OriginalDocument, accept: readonly string[], seen?: string) =>
  fetch(at(docId, `${step}${asked({ accept: accept.join('|'), seen })}`), { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: new Blob([JSON.stringify(doc)]) });

const desktop = () => (window as unknown as { desktopFiles?: { pathForFile?(file: File): string } }).desktopFiles;
/** Files that were read from an account, and which one. They go with the File itself. */
const accounts = new WeakMap<File, Exclude<OriginalProvider, 'file'>>();
export const cameFromAccount = (file: File, provider: Exclude<OriginalProvider, 'file'>) => { accounts.set(file, provider); };
/** Why a document that came from a file is not saved into it, for the documents opened in this window. */
const reasons = new Map<string, string>();
/** Links a document to the file it was just opened from, when this window knows where the file is (the desktop app) and
 * the app can write its kind back. Never holds the opening up; why a file cannot be linked is said at the next Save.
 * `review`: the file came back with changes that the person looks at first, so the two are not alike yet. */
export async function linkOpenedFile(kind: OriginalKind, file: File, doc: { id: string; source?: { sha256?: string } }, ids: string[], review = false): Promise<void> {
  const provider = accounts.get(file), path = provider ? '' : desktop()?.pathForFile?.(file) || '', sha256 = doc.source?.sha256;
  reasons.delete(doc.id);
  if (!(path || provider) || !sha256 || originalOf(file.name)?.kind !== kind) return;
  try { setOriginalView(doc.id, await answer<OriginalView>(await fetch(at(doc.id), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, name: file.name, ids, sha256, ...(provider ? { provider } : { path }), ...(review ? { review } : {}) }) }))); }
  catch (problem) { reasons.set(doc.id, (problem as Error).message); }
}
/** Why Save keeps a document in the app only, in words; null when there is nothing to say. */
export function onlyHere(docId: string, source: { name?: string } | undefined): { text: string; again: boolean } | null {
  const known = reasons.get(docId), name = source?.name;
  if (known) return { text: `Save keeps this in the app only. ${known}`, again: true };
  if (!name || !desktop()) return null;
  if (!originalOf(name)) return { text: `Save keeps this in the app only. This app does not write ${/\.[a-z]+$/i.exec(name)?.[0].toLowerCase() ?? 'this kind of'} files back.`, again: false };
  return { text: `Save keeps this in the app only. Open ${name} again to save into the file too.`, again: false };
}
export const openedIds = (kind: OriginalKind, doc: OriginalDocument) => originalIds(kind, doc);

/** Asks what a document is linked to, once; a question without an answer is asked again at the next Save. */
const reading = new Map<string, Promise<void>>();
export function readOriginalView(docId: string): Promise<void> {
  if (views.has(docId)) return Promise.resolve();
  let read = reading.get(docId);
  if (!read) {
    read = (async () => { const view = await answer<OriginalView | null>(await fetch(at(docId))); if (!views.has(docId)) { if (view) setOriginalView(docId, view); else views.set(docId, null); } })().finally(() => { reading.delete(docId); });
    reading.set(docId, read);
  }
  return read;
}
async function noted(docId: string, response: Response): Promise<OriginalSaveResult> { const result = await answer<OriginalSaveResult>(response); setOriginalView(docId, result.view); return result; }
/** `seen`: the version of the file that this document was last alike with. */
export const saveToOriginal = async (doc: OriginalDocument, accept: readonly string[], seen: string | undefined) => noted(doc.id, await sendDocument(doc.id, '/save', doc, accept, seen));
export const saveCopyOfOriginal = async (doc: OriginalDocument, accept: readonly string[] = []) => noted(doc.id, await sendDocument(doc.id, '/copy', doc, accept));
export const undoOriginalSave = async (docId: string) => noted(docId, await send(docId, '/undo'));
export type TheirContent = { theirs: { doc: OriginalDocument; ids: string[] }; base: { doc: OriginalDocument; ids: string[] } | null; version: string; name: string };
export const readTheirContent = async (docId: string, seen: string | undefined) => answer<TheirContent>(await send(docId, `/theirs${asked({ seen })}`));
export const settleOriginal = async (docId: string, version: string, ids: string[]) => { const view = await answer<OriginalView>(await send(docId, '/settle', { version, ids })); setOriginalView(docId, view); return view; };
export async function unlinkOriginal(docId: string) { await answer(await fetch(at(docId), { method: 'DELETE' })); setOriginalView(docId, null); }
