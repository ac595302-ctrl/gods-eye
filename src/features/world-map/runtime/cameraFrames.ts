/**
 * Pictures of public traffic cameras recorded on this device, so a camera can be looked back at when its provider
 * publishes only the latest picture (owner, 30 Nov 2026).
 *
 * Declaration (working agreement: new persistence states its owner and contract first):
 * - Owner: World Map's camera card and pinned cameras. Public provider pictures, never canonical records: nothing here is
 *   read by Memory, search or models. Saving one as evidence is a separate, explicit action.
 * - Identity: camera id + the time the provider last changed the picture (or when it was read, where it does not say).
 * - Bounds: recorded only while a camera is open or pinned, at most one a minute; 480 frames and 24 hours per camera,
 *   60 MB in all, oldest first out; one frame is at most 1.5 MB.
 * - Invalidation: older frames are dropped when a newer one is stored. Removing the database only loses the look-back.
 * - Migration: new database (version 1). Recovery: any read, quota or parse failure is ignored; the live picture is unaffected.
 */
const DB_NAME = 'gods-eye-camera-frames', STORE = 'frames';
export const FRAMES_PER_CAMERA = 480, FRAME_AGE_MS = 24 * 3600_000, FRAME_BYTES = 1_500_000, TOTAL_BYTES = 60 * 1024 * 1024, FRAME_GAP_MS = 45_000;
export type CameraFrame = { camera: string; at: number; bytes: number; timeBasis?: 'retrieved' | 'provider-modified'; blob: Blob };

let opening: Promise<IDBDatabase | null> | null = null;
function database(): Promise<IDBDatabase | null> {
  return opening ??= new Promise(resolve => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => { const store = request.result.createObjectStore(STORE, { keyPath: ['camera', 'at'] }); store.createIndex('at', 'at'); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = request.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
}
function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | null> {
  return database().then(db => new Promise<T | null>(resolve => {
    if (!db) return resolve(null);
    try {
      const transaction = db.transaction(STORE, mode), request = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request ? request.result : null);
      transaction.onerror = transaction.onabort = () => resolve(null);
    } catch { resolve(null); }
  }));
}
const ofCamera = (camera: string) => IDBKeyRange.bound([camera, 0], [camera, Number.MAX_SAFE_INTEGER]);
/** This camera's recorded pictures, oldest first. */
export async function readCameraFrames(camera: string): Promise<CameraFrame[]> {
  return (await run<CameraFrame[]>('readonly', store => store.getAll(ofCamera(camera)) as IDBRequest<CameraFrame[]>)) || [];
}
/** Which frames must go so this camera and the whole store stay within their bounds. `all` is oldest first. */
export function framesToDrop(all: ReadonlyArray<{ camera: string; at: number; bytes: number }>, now: number): Array<[string, number]> {
  const drop: Array<[string, number]> = [], kept: typeof all[number][] = [], perCamera = new Map<string, number>();
  for (const frame of [...all].sort((a, b) => b.at - a.at)) {
    const count = perCamera.get(frame.camera) || 0;
    if (now - frame.at > FRAME_AGE_MS || count >= FRAMES_PER_CAMERA) { drop.push([frame.camera, frame.at]); continue; }
    perCamera.set(frame.camera, count + 1); kept.push(frame);
  }
  let total = kept.reduce((sum, frame) => sum + frame.bytes, 0);
  for (let index = kept.length - 1; index >= 0 && total > TOTAL_BYTES; index--) { total -= kept[index].bytes; drop.push([kept[index].camera, kept[index].at]); }
  return drop;
}
let trimming = false, writes = 0;
async function trim(now: number) {
  if (trimming) return; trimming = true;
  try {
    const all: Array<{ camera: string; at: number; bytes: number }> = [];
    await run('readonly', store => { const cursor = store.openCursor(); cursor.onsuccess = () => { const at = cursor.result; if (!at) return; const value = at.value as CameraFrame; all.push({ camera: value.camera, at: value.at, bytes: value.bytes }); at.continue(); }; });
    const drop = framesToDrop(all, now);
    if (drop.length) await run('readwrite', store => { for (const key of drop) store.delete(key); });
  } finally { trimming = false; }
}
/** Reads the camera's picture and keeps it when it is a new one. Resolves to the frame kept, or null. */
export async function recordCameraFrame(camera: string, read: (signal: AbortSignal) => Promise<{ blob: Blob; at: number; timeBasis?: CameraFrame['timeBasis'] } | null>, signal: AbortSignal, now = Date.now()): Promise<CameraFrame | null> {
  const picture = await read(signal).catch(() => null);
  if (!picture || signal.aborted || !picture.blob.size || picture.blob.size > FRAME_BYTES || !picture.blob.type.startsWith('image/')) return null;
  if (picture.timeBasis === 'provider-modified' && (picture.at <= now - FRAME_AGE_MS || picture.at > now + 60_000)) return null;
  const at = Number.isFinite(picture.at) && picture.at > now - FRAME_AGE_MS && picture.at <= now + 60_000 ? picture.at : now;
  const latest = await run<IDBCursorWithValue | null>('readonly', store => store.openCursor(ofCamera(camera), 'prev') as IDBRequest<IDBCursorWithValue | null>);
  const last = (latest as IDBCursorWithValue | null)?.value as CameraFrame | undefined;
  if (last && at - last.at < FRAME_GAP_MS) return null;
  const frame: CameraFrame = { camera, at, timeBasis: picture.timeBasis, bytes: picture.blob.size, blob: picture.blob };
  await run('readwrite', store => { store.put(frame); });
  if (++writes % 12 === 1) void trim(now);
  return frame;
}
/** The recorded picture nearest to a time, if one is within half an hour of it. */
export function frameNear(frames: readonly { at: number }[], time: number, withinMs = 30 * 60_000) {
  let best = -1;
  for (let index = 0; index < frames.length; index++) if (best < 0 || Math.abs(frames[index].at - time) < Math.abs(frames[best].at - time)) best = index;
  return best >= 0 && Math.abs(frames[best].at - time) <= withinMs ? best : -1;
}
