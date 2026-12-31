import { appDataSourceId, flushAppMemory, writeAppMemoryItem, type AppMemoryWriteDeps } from '../../../platform/memory/adapter/appDataAdapter';
import { findRetainedAppRecord } from '../../../platform/memory/adapter/appDataReceiver';
import { memoryContributionBlock } from '../../../platform/memory/adapter/memoryAdapterGate';
import { retainOriginal } from '../../../platform/workspace/client/originalClient';
import type { RetainedOriginal } from '../../../platform/workspace/shared/originals';
import { canonicalParentPinSchema, type CanonicalParentPin } from '../../../shared/canonicalParentPins';
import { MAP_CAPTURE_FEATURE, mapPngSize } from '../contracts/mapCapture';
import { containsCaptureRect, snapRect, type MapFrameRect, type MapFrameSelection, type MapSnapFrame } from './mapCaptureGeometry';
export { snapRect, SNAP_FRAMES, type MapSnapFrame } from './mapCaptureGeometry';

export { MAP_CAPTURE_FEATURE };
export const MAP_CAPTURE_ATTRIBUTION = 'Base map imagery by Google. The map attribution is part of the picture.';
export type MapCaptureView = {
  camera: { lat: number; lng: number; range?: number; heading?: number; tilt?: number; steady?: boolean } | null;
  layers: string[];
  look: string;
  mapTime?: string;
  frame?: MapSnapFrame;
  /** The operator's chosen re-framing, in CSS points of the original viewport. */
  frameRegion?: MapFrameSelection;
  hidePanels?: boolean;
  titleStrip?: boolean;
  /** The title or the visible feed can disclose the operator’s retained situation. */
  situationParent?: CanonicalParentPin;
};
type CaptureBridge = { capture(rect: { x: number; y: number; width: number; height: number }): Promise<{ png: Uint8Array }> };
type Capture = { id?: string; blob: Blob; width: number; height: number; capturedAt?: number };

const bridge = (host: Window | undefined) => (host as { desktopCapture?: CaptureBridge } | undefined)?.desktopCapture;
export const mapCaptureAvailable = (host: Window | undefined = typeof window === 'undefined' ? undefined : window) => Boolean(bridge(host)?.capture);

/** Copy pixels only from the target's own desktop window. A pop-out without a
 * capture bridge must never fall through to the main window's pixels. */
export async function captureMapArea(element: HTMLElement, frame: MapSnapFrame | MapFrameRect = 'map'): Promise<Capture> {
  const host = element.ownerDocument?.defaultView;
  const desktop = bridge(host);
  if (!host || !desktop?.capture) throw Error('Map pictures need the desktop app. Open World Map in its main window.');
  const bounds = element.getBoundingClientRect();
  const box = typeof frame === 'string' ? snapRect(bounds, frame) : frame;
  if (!element.isConnected || element.ownerDocument.hidden || !containsCaptureRect(bounds, box) || box.width < 16 || box.height < 16 ||
      box.left < -1 || box.top < -1 || box.left + box.width > host.innerWidth + 1 || box.top + box.height > host.innerHeight + 1)
    throw Error('Bring the whole map into view before taking a picture.');
  // The bridge copies the window, including anything above the map. Refuse an
  // obscured area rather than retaining pixels belonging to a different tool.
  for (const x of [.02, .5, .98]) for (const y of [.02, .5, .98]) {
    const top = element.ownerDocument.elementFromPoint(box.left + x * box.width, box.top + y * box.height);
    if (!top || !element.contains(top)) throw Error('Move other windows off the map before taking a picture.');
  }
  const capturedAt = Date.now();
  const result = await desktop.capture({ x: box.left, y: box.top, width: box.width, height: box.height });
  if (!ArrayBuffer.isView(result?.png) || result.png.BYTES_PER_ELEMENT !== 1) throw Error('The map picture could not be made.');
  const bytes = new Uint8Array(result.png);
  const size = mapPngSize(bytes);
  // Allow the native display scale to differ from CSS points, but never a
  // clipped or differently shaped picture. Decode before retaining any bytes.
  if (Math.abs(size.width * box.height - size.height * box.width) > 2 * (size.width + size.height))
    throw Error('The picture frame changed. Bring the whole map into view and try again.');
  const blob = new Blob([bytes], { type: 'image/png' });
  if (host.createImageBitmap) {
    const decoded = await host.createImageBitmap(blob);
    decoded.close();
  }
  return { id: 'map-capture:' + crypto.randomUUID(), blob, ...size, capturedAt };
}

const where = (camera: MapCaptureView['camera']) => camera
  ? `${camera.lat.toFixed(4)}, ${camera.lng.toFixed(4)}${camera.range ? ` at ${(camera.range / 1000).toLocaleString('en-US')} km` : ''}`
  : 'an unknown camera position';

/** Saved work. The picture records the presentation and provides no independent
 * corroboration for a claim in a layer. Keep the crop and replay time explicit. */
function titleSource(view: MapCaptureView) {
  if (!view.titleStrip && view.situationParent === undefined) return;
  const parent = canonicalParentPinSchema.safeParse(view.situationParent);
  if ((!view.titleStrip && view.hidePanels !== false) || !parent.success || !/^wmobj_[a-f0-9]{24}$/.test(parent.data.objectId)
      || parent.data.sources.length !== 1 || !parent.data.sources[0].sourceId.startsWith(appDataSourceId('world-map-views', '')))
    throw Error('Check the saved situation before including its title.');
  return parent.data;
}

function validateFrameRegion(view: MapCaptureView, image: { width: number; height: number }) {
  if (!view.frameRegion) return;
  const { rect, bounds } = view.frameRegion;
  if (!containsCaptureRect({ left: 0, top: 0, ...bounds }, rect) ||
      Math.abs(image.width * rect.height - image.height * rect.width) > 2 * (image.width + image.height))
    throw Error('The saved picture dimensions do not match the selected frame.');
}

export function mapCaptureRecord(id: string, view: MapCaptureView, image: { width: number; height: number; fileName: string },
  original: Pick<RetainedOriginal, 'id' | 'sha256' | 'bytes'>, now = Date.now()) {
  const parent = titleSource(view);
  validateFrameRegion(view, image);
  const at = new Date(now).toISOString(), when = `${at.slice(0, 10)} ${at.slice(11, 16)} UTC`;
  const { camera, layers, look, mapTime, frame = 'map', hidePanels = false } = view;
  const title = `World Map view, ${camera ? `${camera.lat.toFixed(3)}, ${camera.lng.toFixed(3)}` : 'no camera position'} (${when})`;
  const attribution = MAP_CAPTURE_ATTRIBUTION;
  const description = [
    `Picture of the World Map on ${when}, camera at ${where(camera)}, ${look} look, ${image.width}×${image.height} pixels.`,
    layers.length ? `Data layers on: ${layers.join(', ')}.` : 'No data layers were on.',
    `${frame === 'map' ? 'Whole map' : frame === 'selection' ? 'Selected frame' : `${frame} frame`}${hidePanels ? ' without panels' : ''}.`,
    view.titleStrip && 'Includes the operator’s situation title.',
    mapTime && `Map replay time ${mapTime}.`, attribution,
    'This is a record of what the map showed, not evidence about the place. It does not corroborate the layer sources.',
  ].filter(Boolean).join(' ');
  return {
    item: { id, type: 'map_capture', scope: id, timestamp: now, content: {
      title, summary: description, description, derived: true, originalId: original.id, originalSha256: original.sha256,
      originalBytes: original.bytes, fileName: image.fileName, mimeType: 'image/png', width: image.width, height: image.height,
      capturedAt: at, camera, layers, look, frame, ...(view.frameRegion && { frameRegion: view.frameRegion }), hidePanels, titleStrip: !!view.titleStrip, ...(parent && { situationParent: parent }), ...(mapTime ? { mapTime } : {}), attribution,
    } },
    options: { memory: {
      ...(parent && { parentRecordIds: [parent.objectId], parentRecordPins: [parent] }),
      record: 'map_capture' as const, labels: ['World Map', 'Map capture'], titleFields: ['content.title'] } },
  };
}

type SaveDeps = { retain?: typeof retainOriginal; write?: AppMemoryWriteDeps; find?: typeof findRetainedAppRecord; now?: () => number; waitMs?: number };
type Receipt = { originalId: string; sourceId: string; sessionOnly: boolean };
export type MapCaptureSave = Receipt & ({ recordId: string } | { pending: string });

/** Rechecking a pending write reuses the same source and original. A delay in
 * the delivery queue must never mint a second picture or attachment. */
export async function confirmMapCapture(receipt: Receipt, signal: AbortSignal, deps: Pick<SaveDeps, 'find' | 'waitMs'> = {}): Promise<MapCaptureSave> {
  const { sourceId, originalId, sessionOnly } = receipt;
  const until = Date.now() + (deps.waitMs ?? 12_000);
  const find = deps.find || findRetainedAppRecord;
  if (!deps.find) void flushAppMemory().catch(() => undefined);
  for (let delay = 250; ; delay = Math.min(2_000, delay * 2)) {
    signal.throwIfAborted();
    const lookup = AbortSignal.any([signal, AbortSignal.timeout(4_000)]);
    const found = await find(sourceId, lookup).catch(() => null);
    signal.throwIfAborted();
    if (found?.recordId && found.sourceId === sourceId) return { sourceId, originalId, sessionOnly, recordId: found.recordId };
    if (Date.now() >= until) {
      const pending = sessionOnly
        ? 'Memory has not confirmed the picture. Delivery is pending in this session. Keep the app open and check again.'
        : 'The original is stored. Unified Memory has not confirmed the map record yet.';
      return { sourceId, originalId, sessionOnly, pending };
    }
    await new Promise<void>((resolve, reject) => {
      const cancel = () => { clearTimeout(timer); reject(signal.reason); };
      const timer = setTimeout(() => { signal.removeEventListener('abort', cancel); resolve(); }, delay);
      signal.addEventListener('abort', cancel, { once: true });
    });
  }
}

export async function saveMapCapture(capture: Capture, view: MapCaptureView, signal: AbortSignal, deps: SaveDeps = {}): Promise<MapCaptureSave> {
  signal.throwIfAborted();
  const block = memoryContributionBlock(MAP_CAPTURE_FEATURE);
  if (block) throw Error(`Memory did not accept the map picture: ${block}`);
  const now = capture.capturedAt ?? (deps.now || Date.now)(), id = capture.id || `map-capture:${crypto.randomUUID()}`;
  const fileName = `world-map-${new Date(now).toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
  const bytes = await capture.blob.arrayBuffer();
  const size = mapPngSize(new Uint8Array(bytes));
  if (capture.width !== size.width || capture.height !== size.height || capture.blob.type !== 'image/png')
    throw Error('The picture dimensions do not match the map frame.');
  validateFrameRegion(view, size);
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2, '0')).join('');
  signal.throwIfAborted();
  const parent = titleSource(view);
  if (parent) {
    // This path also runs on an interrupted-save retry. Never retain even the
    // original file from an expired, withdrawn or superseded saved situation.
    const { readMapSource } = await import('../../report-studio/runtime/reportMapSource');
    await readMapSource(parent.objectId, 'world-map-views', 'app_snapshot', signal, parent);
    signal.throwIfAborted();
  }
  const original = await (deps.retain || retainOriginal)(new File([capture.blob], fileName, { type: 'image/png' }), signal,
    parent ? { mapParent: parent } : undefined);
  signal.throwIfAborted();
  if (parent && (original.role !== 'map-picture' || JSON.stringify(parent) !== JSON.stringify(original.mapParent)))
    throw Error('The map picture did not retain its saved situation. Update the app and take the picture again.');
  if (original.sha256 !== hash || original.mimeType !== 'image/png' || original.trashedAt || original.bytes !== capture.blob.size || !original.id)
    throw Error('The saved original does not match the map picture. Check Unified Files.');
  const record = mapCaptureRecord(id, view, { width: capture.width, height: capture.height, fileName }, original, now);
  const result = await writeAppMemoryItem(MAP_CAPTURE_FEATURE, record.item, record.options, deps.write, signal) as { status?: string; reason?: string };
  signal.throwIfAborted();
  if (!['stored-pending', 'session-pending', 'queued'].includes(result?.status || ''))
    throw Error(`Memory did not accept the map picture${result?.reason ? `: ${result.reason}` : '.'} ${parent ? 'Save it again to finish linking the file.' : 'The original stays in Unified Files.'}`);
  return confirmMapCapture({ sourceId: appDataSourceId(MAP_CAPTURE_FEATURE, id), originalId: original.id, sessionOnly: result.status === 'session-pending' }, signal, deps);
}
