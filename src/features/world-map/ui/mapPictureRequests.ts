/** World Map's side of the picture requests outside agents send through the God's Eye connector (5 Dec 2026). A
 * request reaches this queue only after the operator approved it in External Apps; World Map shows it, and the picture
 * is taken only when the operator chooses Take picture. The queue is read once when the map opens: no polling. */
export type WaitingPictureRequest = { id: string; lat: number; lng: number; rangeKm: number; label: string; reason: string; requestedAt: string };
type Camera = { lat: number; lng: number; range?: number; heading?: number; tilt?: number; steady?: boolean } | null;

const BASE = '/api/world-map/picture-requests';

export async function readWaitingPictureRequests(signal: AbortSignal): Promise<WaitingPictureRequest[]> {
  const response = await fetch(BASE, { signal, cache: 'no-store', headers: { Accept: 'application/json' } });
  if (!response.ok) return [];
  const body = await response.json() as { requests?: unknown };
  return (Array.isArray(body.requests) ? body.requests : []).flatMap(row => {
    const item = row as Partial<WaitingPictureRequest>;
    return typeof item.id === 'string' && Number.isFinite(item.lat) && Number.isFinite(item.lng) && Number.isFinite(item.rangeKm) && typeof item.label === 'string'
      ? [{ id: item.id, lat: Number(item.lat), lng: Number(item.lng), rangeKm: Number(item.rangeKm), label: item.label, reason: String(item.reason || ''), requestedAt: String(item.requestedAt || '') }] : [];
  });
}

export async function settlePictureRequest(id: string, outcome: { outcome: 'taken'; recordId: string } | { outcome: 'declined' }, signal: AbortSignal) {
  const response = await fetch(`${BASE}/${encodeURIComponent(id)}`, { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(outcome) });
  if (!response.ok) throw Error(((await response.json().catch(() => null)) as { error?: string } | null)?.error || 'The request could not be updated.');
}

export function cameraMatchesRequest(camera: Camera, target: { lat: number; lng: number; rangeKm: number }) {
  return !!camera && camera.steady !== false && !!camera.range && target.rangeKm > 0 &&
    Math.abs(camera.range / 1000 - target.rangeKm) <= target.rangeKm * 0.02 &&
    distanceKm(camera, target) <= Math.max(2, target.rangeKm * 0.02);
}

/** Waits until the camera is over the place and has stopped moving: within about 2 km of it (or 2% of the range) and
 * unchanged for `steadyMs`. False when it does not get there in time, so a picture of the wrong place is never saved. */
export async function waitForCamera(read: () => Camera, target: { lat: number; lng: number; rangeKm: number }, options: { signal: AbortSignal; timeoutMs?: number; steadyMs?: number; pollMs?: number;
  now?: () => number; sleep?: (ms: number, signal: AbortSignal) => Promise<void> }): Promise<boolean> {
  const now = options.now || Date.now, sleep = options.sleep || pause, until = now() + (options.timeoutMs ?? 12_000), steadyMs = options.steadyMs ?? 1_500;
  let last = '', steadySince = 0;
  while (now() < until) {
    options.signal.throwIfAborted();
    const camera = read();
    if (camera && cameraMatchesRequest(camera, target)) {
      const key = `${camera.lat.toFixed(5)},${camera.lng.toFixed(5)},${Math.round(camera.range || 0)},${camera.heading?.toFixed(2)},${camera.tilt?.toFixed(2)}`;
      if (key !== last) { last = key; steadySince = now(); }
      else if (now() - steadySince >= steadyMs) return true;
    } else last = '';
    await sleep(options.pollMs ?? 250, options.signal);
  }
  return false;
}

export function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const cancel = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', cancel); resolve(); }, ms);
    signal.addEventListener('abort', cancel, { once: true });
  });
}

function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12_742 * Math.asin(Math.min(1, Math.sqrt(h)));
}
