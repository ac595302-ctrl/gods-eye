/** Sends what this window keeps only in its own storage (notes, drafts, saved views, layouts) to the data folder, so that a
 * Google Drive backup holds it, and brings it back on the first start of a restored profile (27 Dec 2026).
 *
 * Only changed parts are sent, at a quiet moment: five minutes after the start, then every three hours, and right before a
 * backup that the person starts. Names or fields that look like a key, password or token stay in the window. */
import { startVisibilityOwnedInterval } from '../../../utils/visibilityScheduler';

const BASE = '/api/workspace/window-state', MARK = 'gods-eye:window-state:v1', EVERY_MS = 3 * 60 * 60_000, FIRST_MS = 5 * 60_000;
const SKIP = /cache|perf|probe|delivery|dead-letter|last-quotes|sparkline|window-state|request-id/i;
const SECRET = /token|secret|password|passwd|credential|api[-_.]?key|recovery[-_.]?key/i, SECRET_FIELD = /"[^"\\]{0,60}(?:token|secret|password|passwd|credential|api_?-?key|recovery_?-?key)"\s*:/i;
const DATABASES = [{ kind: 'sheet', name: 'gods-eye-sheets', store: 'drafts' }, { kind: 'sheet-index', name: 'gods-eye-sheets', store: 'index' }, { kind: 'picture', name: 'gods-eye-notepad', store: 'pictures' }] as const;
type Row = { id: string; savedAt?: number; updatedAt?: number; at?: number };

const quiet = () => new Promise<void>(resolve => 'requestIdleCallback' in window ? requestIdleCallback(() => resolve(), { timeout: 2_000 }) : setTimeout(resolve, 50));
/** 53 bits are enough to see that a text changed. */
export function textVersion(text: string) {
  let a = 0xdeadbeef ^ text.length, b = 0x41c6ce57 ^ text.length;
  for (let at = 0; at < text.length; at++) { const code = text.charCodeAt(at); a = Math.imul(a ^ code, 2654435761); b = Math.imul(b ^ code, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${text.length}-${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}
/** The text that may leave the window, or null when it must stay. */
export function keepable(key: string, text: string): string | null {
  if (key === MARK || SKIP.test(key) || SECRET.test(key)) return null;
  if (!SECRET_FIELD.test(text)) return text;
  try { return JSON.stringify(JSON.parse(text, (name, value) => typeof value === 'string' && value && SECRET.test(name) ? undefined : value)); } catch { return null; }
}
/** An open database only when it is there already: opening makes an empty one, which its owner would then find without its stores. */
async function openExisting(name: string): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined' || !indexedDB.databases || !(await indexedDB.databases()).some(item => item.name === name)) return null;
  return new Promise(resolve => { const request = indexedDB.open(name); request.onsuccess = () => resolve(request.result); request.onerror = request.onblocked = () => resolve(null); });
}
const answer = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

async function call(path: string, init?: RequestInit) {
  const response = await fetch(BASE + path, { credentials: 'same-origin', ...init });
  if (!response.ok) throw new Error((await response.json().catch(() => null) as { error?: string } | null)?.error || 'The window\'s storage could not be copied.');
  return response;
}
let sending: Promise<number> | null = null;
/** The number of parts sent. Calls that overlap share one pass. */
export function sendWindowState(): Promise<number> { return sending ??= send().finally(() => { sending = null; }); }
async function send() {
  const versions: Record<string, string> = {}, texts = new Map<string, () => Promise<string | null>>();
  for (const key of Object.keys(localStorage)) {
    await quiet();
    const text = keepable(key, localStorage.getItem(key) ?? ''); if (text === null) continue;
    versions[`local:${key}`] = textVersion(text); texts.set(`local:${key}`, async () => keepable(key, localStorage.getItem(key) ?? ''));
  }
  const open = new Map<string, IDBDatabase | null>();
  try {
    for (const { kind, name, store } of DATABASES) {
      if (!open.has(name)) open.set(name, await openExisting(name));
      const db = open.get(name); if (!db?.objectStoreNames.contains(store)) continue;
      for (const id of await answer(db.transaction(store).objectStore(store).getAllKeys())) {
        const read = () => answer(db.transaction(store).objectStore(store).get(id) as IDBRequest<Row | undefined>);
        // A picture never changes under its name; the others say when they were written.
        const row = kind === 'picture' ? null : await read();
        versions[`${kind}:${id}`] = kind === 'picture' ? '1' : String(row?.savedAt ?? row?.updatedAt ?? 0);
        texts.set(`${kind}:${id}`, async () => { const value = await read(); return value ? JSON.stringify(value) : null; });
      }
    }
    const { send: wanted } = await (await call('/plan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ versions }) })).json() as { send: string[] };
    let sent = 0;
    for (const name of wanted) {
      await quiet();
      const text = await texts.get(name)?.(); if (text == null) continue;
      const version = name.startsWith('local:') ? textVersion(text) : versions[name];
      await call(`/part?name=${encodeURIComponent(name)}&version=${encodeURIComponent(version)}`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: new Blob([text], { type: 'application/octet-stream' }) });
      sent++;
    }
    return sent;
  } finally { for (const db of open.values()) db?.close(); }
}

const LAYOUT: Record<string, (db: IDBDatabase) => void> = {
  'gods-eye-sheets': db => { for (const name of ['drafts', 'index']) db.createObjectStore(name, { keyPath: 'id' }); },
  'gods-eye-notepad': db => { db.createObjectStore('pictures', { keyPath: 'id' }).createIndex('at', 'at'); },
};
/** Runs before the app reads its storage. A window with a mark, or with work of its own, is never written over. */
export async function bringWindowStateBack(): Promise<number> {
  if (localStorage.getItem(MARK)) return 0;
  const mine = Object.keys(localStorage).filter(key => !SKIP.test(key)).length;
  if (mine > 3) { localStorage.setItem(MARK, new Date().toISOString()); return 0; }
  const { parts } = await (await call('')).json() as { parts: string[] };
  let back = 0;
  for (const name of parts) {
    const text = await (await call(`/part?name=${encodeURIComponent(name)}`)).text(), at = name.indexOf(':'), kind = name.slice(0, at), key = name.slice(at + 1);
    if (kind === 'local') { if (localStorage.getItem(key) === null) { localStorage.setItem(key, text); back++; } continue; }
    const place = DATABASES.find(item => item.kind === kind); if (!place) continue;
    const request = indexedDB.open(place.name, 1); request.onupgradeneeded = () => LAYOUT[place.name](request.result);
    const db = await answer(request);
    try { await answer(db.transaction(place.store, 'readwrite').objectStore(place.store).put(JSON.parse(text))); back++; } finally { db.close(); }
  }
  // Only now: a start that stopped in the middle tries again.
  localStorage.setItem(MARK, new Date().toISOString());
  return back;
}
export function keepWindowState() {
  const run = () => { void navigator.locks?.request('gods-eye-window-state', { ifAvailable: true }, lock => lock ? sendWindowState() : 0).catch(() => undefined); };
  setTimeout(run, FIRST_MS); startVisibilityOwnedInterval(run, EVERY_MS, { appWide: true });
}
