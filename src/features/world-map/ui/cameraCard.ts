import { isAllowedPublicTrafficCameraMediaUrl } from '../contracts/publicCameraMedia';
import { publicViewReference } from '../contracts/situationFilter';
import { researchOutputUrl } from '../../../shared/researchOutputUrl';

/** The camera made from a map selection: its identity, its pictures and where they come from. No React, no loading. */
export type PinnedCamera = { id: string; name: string; lat: number; lng: number; provider: string; providerId?: string; image?: string; video?: string; sourceUrl?: string; observedAt?: string; status?: string; licenseUrl?: string;
  /** Texas publishes its pictures as JSON, by camera and district. */
  txdot?: { icdId: string; districtCode: string };
  /** Earlier pictures the provider still publishes, newest first. */
  history?: Array<{ url: string; minutesAgo: number }> };
const CAMERA_MEDIA_ROUTE = '/api/public-traffic-camera-media';
const TXDOT_SNAPSHOT_ROUTE = '/api/txdot/DistrictIts/GetCctvSnapshotByIcdId';

export function safeCameraPublisherUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value)) return undefined;
  const href = researchOutputUrl(value);
  return href && publicViewReference(new URL(href)) ? href : undefined;
}

/** The saved camera keeps a supported transport reference, never an arbitrary
 * direct photo or a credential-bearing nested URL. */
export function safePersistentCameraImage(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 4000) return undefined;
  const raw = safeCameraPublisherUrl(value);
  if (raw && isAllowedPublicTrafficCameraMediaUrl(raw)) return cameraImagePath(raw);
  if (!value.startsWith(CAMERA_MEDIA_ROUTE + '?')) return undefined;
  try {
    const url = new URL(value, 'https://local.invalid'), params = url.searchParams;
    if (url.pathname !== CAMERA_MEDIA_ROUTE || url.hash || !publicViewReference(url)) return undefined;
    if (params.size === 2 && params.get('provider') === 'singapore-lta' && /^\d+$/.test(params.get('cameraId') || '')) {
      return CAMERA_MEDIA_ROUTE + '?provider=singapore-lta&cameraId=' + encodeURIComponent(params.get('cameraId')!);
    }
    if (params.size !== 1) return undefined;
    const source = safeCameraPublisherUrl(params.get('url'));
    return source && isAllowedPublicTrafficCameraMediaUrl(source) ? cameraImagePath(source) : undefined;
  } catch { return undefined; }
}

const providerIdPattern = /^[a-z0-9][a-z0-9-]{0,79}$/;
const legacyProviderPrefix = /^(nyc-(?:manhattan|brooklyn|queens|bronx|staten-island)|seattle-(?:north|central|south|west|east)|ca-d(?:1[012]|[1-9])|hk-(?:island|kowloon|new-territories)|finland-digitraffic|singapore-lta|austin-mobility|austin|fl511|(?:ny|ga|wi|ak|az|id|nv|ut|la|on)511)-/;
/** Rehydrate the stable provider when an older pin kept only the camera ID. */
export function cameraProviderId(id: string, explicit?: unknown): string | undefined {
  if (typeof explicit === 'string' && providerIdPattern.test(explicit)) return explicit;
  if (id.startsWith('txdot:')) return 'txdot';
  if (id.startsWith('cctv:')) return 'tfl';
  return legacyProviderPrefix.exec(id)?.[1];
}

function safeTexasDescriptor(value: unknown): PinnedCamera['txdot'] {
  if (!value || typeof value !== 'object') return undefined;
  const { icdId, districtCode } = value as Record<string, unknown>;
  const id = typeof icdId === 'number' ? String(icdId) : icdId;
  return typeof id === 'string' && id.trim().length > 0 && id.length <= 256 && !/[\u0000-\u001f\u007f]/.test(id)
    && typeof districtCode === 'string' && /^[A-Z]{3}$/.test(districtCode)
    ? { icdId: id, districtCode } : undefined;
}
function legacyTexasDescriptor(value: unknown): PinnedCamera['txdot'] {
  if (typeof value !== 'string' || !value.startsWith(TXDOT_SNAPSHOT_ROUTE + '?')) return undefined;
  try {
    const url = new URL(value, 'https://local.invalid');
    if (url.pathname !== TXDOT_SNAPSHOT_ROUTE || url.hash || url.searchParams.size !== 2 || !publicViewReference(url)) return undefined;
    return safeTexasDescriptor({ icdId: url.searchParams.get('icdId'), districtCode: url.searchParams.get('districtCode') });
  } catch { return undefined; }
}

const savedText = (value: unknown, max: number) => typeof value === 'string' && value.trim() && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value) ? value : undefined;

/** Camera-only projection used for durable UI pins and saved views. Older
 * records are rehydrated without changing their ID or inventing a provider. */
export function normalizePinnedCamera(value: unknown): PinnedCamera | null {
  if (!value || typeof value !== 'object') return null;
  const camera = value as PinnedCamera;
  if (!savedText(camera.id, 256) || !savedText(camera.name, 200) || !savedText(camera.provider, 120) ||
    !Number.isFinite(camera.lat) || Math.abs(camera.lat) > 90 || !Number.isFinite(camera.lng) || Math.abs(camera.lng) > 180) return null;
  const txdot = safeTexasDescriptor(camera.txdot) || legacyTexasDescriptor(camera.image);
  const providerId = txdot ? 'txdot' : cameraProviderId(camera.id, camera.providerId);
  const image = txdot ? undefined : safePersistentCameraImage(camera.image);
  const validVideo = safeCameraPublisherUrl(camera.video);
  const video = validVideo && isAllowedPublicTrafficCameraMediaUrl(validVideo) ? validVideo : undefined;
  const sourceUrl = safeCameraPublisherUrl(camera.sourceUrl), licenseUrl = safeCameraPublisherUrl(camera.licenseUrl);
  const status = savedText(camera.status, 120), observedAt = savedText(camera.observedAt, 128);
  const history = Array.isArray(camera.history) ? camera.history.flatMap(item => {
    const url = safePersistentCameraImage(item?.url);
    return url && Number.isFinite(item?.minutesAgo) && item.minutesAgo >= 0 && item.minutesAgo <= 7 * 24 * 60
      ? [{ url, minutesAgo: item.minutesAgo }] : [];
  }).slice(0, 24) : [];
  return {
    id: camera.id, name: camera.name, lat: camera.lat, lng: camera.lng, provider: camera.provider,
    ...(providerId ? { providerId } : {}), ...(image ? { image } : {}), ...(video ? { video } : {}),
    ...(sourceUrl ? { sourceUrl } : {}), ...(licenseUrl ? { licenseUrl } : {}),
    ...(status ? { status } : {}), ...(observedAt ? { observedAt } : {}), ...(txdot ? { txdot } : {}),
    ...(history.length ? { history } : {}),
  };
}

export function cameraCardFromSelection(info: any): PinnedCamera | null {
  const camera = info?.publicTrafficCamera || info?.txdotCamera;
  if (!camera && !info?.video && !info?.spots?.includes('CCTV')) return null;
  if (!Number.isFinite(info.lat) || !Number.isFinite(info.lng)) return null;
  const history = Array.isArray(camera?.history) ? camera.history.filter((item: any) => typeof item?.url === 'string' && Number.isFinite(item?.minutesAgo)).slice(0, 24) : [];
  const id = String(info.cameraId || (info.txdotCamera ? `txdot:${camera.icd_Id}` : camera?.id) || `${info.lat}:${info.lng}:${info.name}`);
  const providerId = info.txdotCamera ? 'txdot' : cameraProviderId(id, camera?.provider);
  return { id, ...(providerId ? { providerId } : {}), name: String(info.name || camera?.name || 'Camera'), lat: info.lat, lng: info.lng,
    provider: String(camera?.providerLabel || camera?.provider || (info.txdotCamera ? 'TxDOT' : 'Transport for London')),
    image: camera?.imageUrl || info.image, video: camera?.videoUrl || info.video,
    sourceUrl: camera?.pageUrl || info.url || info.wikiUrl, observedAt: camera?.updatedAt || camera?.lastUpdated, status: camera?.status || camera?.statusDescription, ...(camera?.licenseUrl ? { licenseUrl: camera.licenseUrl } : {}),
    ...(info.txdotCamera ? { txdot: { icdId: String(camera.icd_Id), districtCode: String(camera.districtCode) } } : {}),
    ...(history.length ? { history } : {}) };
}
/** Pictures are read through the app (one allow-list, one size limit), which also says when the publisher changed them. */
export function cameraImagePath(url: string) { return /^https:\/\//i.test(url) ? `/api/public-traffic-camera-media?url=${encodeURIComponent(url)}` : url; }
export async function readCameraPicture(camera: PinnedCamera, signal: AbortSignal): Promise<{ blob: Blob; at: number; timeBasis: 'retrieved' | 'provider-modified'; providerTimeLabel?: string } | null> {
  if (camera.txdot) {
    const response = await fetch(`/api/txdot/DistrictIts/GetCctvSnapshotByIcdId?icdId=${encodeURIComponent(camera.txdot.icdId)}&districtCode=${encodeURIComponent(camera.txdot.districtCode)}`, { signal, credentials: 'same-origin' });
    const body = response.ok ? await response.json().catch(() => null) : null;
    if (typeof body?.snippet !== 'string' || !body.snippet) return null;
    const bytes = Uint8Array.from(atob(body.snippet), char => char.charCodeAt(0));
    return { blob: new Blob([bytes], { type: 'image/jpeg' }), at: Date.now(), timeBasis: 'retrieved', ...(typeof body.timestampFormatted === 'string' && body.timestampFormatted.trim() ? { providerTimeLabel: body.timestampFormatted.trim() } : {}) };
  }
  if (!camera.image) return null;
  const response = await fetch(cameraImagePath(camera.image), { signal, credentials: 'same-origin', cache: 'no-cache' });
  if (!response.ok) return null;
  const modified = Date.parse(response.headers.get('last-modified') || '');
  return { blob: await response.blob(), at: Number.isFinite(modified) ? modified : Date.now(), timeBasis: Number.isFinite(modified) ? 'provider-modified' : 'retrieved' };
}
const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const r = Math.PI / 180, h = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
};
export type CameraChoice = { id: string; layerId: string; layer: string; info: any; name: string; lat: number; lng: number; km: number };
/** Every loaded camera, nearest to the anchor first: what the arrows step through and the search lists. */
export function cameraChoices(layers: ReadonlyArray<{ layerId: string; provider: string; rows: ReadonlyArray<{ name: string; lat: number; lng: number; info: any }> }>, anchor: { lat: number; lng: number }): CameraChoice[] {
  const seen = new Set<string>(), out: CameraChoice[] = [];
  for (const layer of layers) for (const row of layer.rows) {
    const id = cameraCardFromSelection(row.info)?.id;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, layerId: layer.layerId, layer: layer.provider, info: row.info, name: row.name, lat: row.lat, lng: row.lng, km: km(anchor, row) });
  }
  return out.sort((a, b) => a.km - b.km || a.id.localeCompare(b.id));
}
export function searchCameras(choices: readonly CameraChoice[], query: string, layerId: string | null, limit = 60) {
  // A word that starts a name comes before one found inside another word ("road" before "Broad St"); each list keeps
  // the nearest first.
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean), starts: CameraChoice[] = [], inside: CameraChoice[] = [];
  let total = 0;
  for (const choice of choices) {
    if (layerId && choice.layerId !== layerId) continue;
    if (words.length) {
      const text = `${choice.name} ${choice.layer}`.toLocaleLowerCase();
      if (!words.every(word => text.includes(word))) continue;
      const pieces = text.split(/[^\p{L}\p{N}]+/u);
      if (!words.every(word => pieces.some(piece => piece.startsWith(word)))) { total += 1; if (inside.length < limit) inside.push(choice); continue; }
    }
    total += 1; if (starts.length < limit) starts.push(choice);
  }
  return { found: [...starts, ...inside].slice(0, limit), total };
}

/** A map selection made from a camera, for opening its card again (a pinned camera, a saved view). */
export function selectionFromCamera(camera: PinnedCamera) {
  const saved = normalizePinnedCamera(camera);
  if (!saved) throw new Error('Invalid saved camera reference.');
  return { name: saved.name, lat: saved.lat, lng: saved.lng, summary: saved.provider, spots: ['CCTV'], image: saved.image, video: saved.video, cameraId: saved.id,
    ...(saved.txdot ? { txdotCamera: { icd_Id: saved.txdot.icdId, districtCode: saved.txdot.districtCode, name: saved.name, provider: saved.providerId, providerLabel: saved.provider, pageUrl: saved.sourceUrl, lastUpdated: saved.observedAt, statusDescription: saved.status, licenseUrl: saved.licenseUrl } }
      : { publicTrafficCamera: { id: saved.id, name: saved.name, provider: saved.providerId, providerLabel: saved.provider, imageUrl: saved.image, videoUrl: saved.video, pageUrl: saved.sourceUrl, history: saved.history, lastUpdated: saved.observedAt, status: saved.status, licenseUrl: saved.licenseUrl } }) };
}
const PIN_KEY = 'world-map-pinned-cameras-v1', MAX_PINS = 12;
/** Pinned cameras outlive the app session: public camera details only, on this device. */
export function readPinnedCameras(storage: Pick<Storage, 'getItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): PinnedCamera[] {
  try {
    const value = JSON.parse(storage?.getItem(PIN_KEY) || '[]');
    return (Array.isArray(value) ? value : []).flatMap(item => {
      const camera = normalizePinnedCamera(item);
      return camera ? [camera] : [];
    }).slice(0, MAX_PINS);
  } catch { return []; }
}
export function writePinnedCameras(cameras: readonly PinnedCamera[]) {
  try { localStorage.setItem(PIN_KEY, JSON.stringify(cameras.flatMap(value => {
    const camera = normalizePinnedCamera(value);
    return camera ? [camera] : [];
  }).slice(0, MAX_PINS))); } catch { /* pins still work for this session */ }
}
