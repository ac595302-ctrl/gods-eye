import { z } from 'zod';
import { canPinLayer } from './situationCards';
import { MAP_LAYERS } from './layerRegistry';
import { safeWorldMediaUrl } from '../../../shared/worldView';
import { researchOutputUrl } from '../../../shared/researchOutputUrl';
import { normalizePinnedCamera, safeCameraPublisherUrl, safePersistentCameraImage, type PinnedCamera } from './cameraCard';
import { settledMapDetailFocus } from './detailFocus';
import { publicViewReference, situationWatchSchema, type SituationWatch } from './situation';

const cardLayers = new Set(MAP_LAYERS.filter(canPinLayer).map(layer => layer.id));
const publicLayers = new Set(MAP_LAYERS.filter(layer => layer.kind !== 'private-evidence').map(layer => layer.id));
const latitude = z.number().finite().min(-90).max(90);
const longitude = z.number().finite().min(-180).max(180);
const coordinate = z.object({
  lat: latitude, lng: longitude, range: z.number().finite().min(0).max(100000000).optional(),
}).strict();

/** Never persist credential-bearing media URLs, private grants or image bytes. */
function publicMedia(value: unknown) {
  const safe = safeWorldMediaUrl(value);
  if (!safe || safe.length > 4000 || (!safe.startsWith('/api/') && !researchOutputUrl(safe))) return undefined;
  return publicViewReference(new URL(safe, 'https://local.invalid')) ? safe : undefined;
}

const reference = z.string().max(4000).refine(value => publicMedia(value) === value, 'Invalid camera reference.').optional();
const publisherReference = z.string().max(4000).refine(value => safeCameraPublisherUrl(value) === value, 'Invalid camera publisher reference.').optional();
const cameraHistoryReference = z.string().max(4000).refine(value => safePersistentCameraImage(value) === value, 'Invalid camera history reference.');
const cameraText = (max: number) => z.string().min(1).max(max).refine(value => value.trim().length > 0 && !/[\u0000-\u001f\u007f]/.test(value));

const camera = z.object({
  id: z.string().min(1).max(256), name: z.string().min(1).max(200),
  lat: latitude, lng: longitude, provider: z.string().max(120),
  image: reference, video: reference, sourceUrl: reference,
  providerId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/).optional(),
  licenseUrl: publisherReference, status: cameraText(120).optional(), observedAt: cameraText(128).optional(),
  txdot: z.object({ icdId: cameraText(256), districtCode: z.string().regex(/^[A-Z]{3}$/) }).strict().optional(),
  history: z.array(z.object({ url: cameraHistoryReference, minutesAgo: z.number().finite().min(0).max(7 * 24 * 60) }).strict()).max(24).optional(),
}).strict().refine(value => !value.providerId || !value.image || !!safePersistentCameraImage(value.image), 'Invalid camera image reference.');

export const worldSceneSchema = z.object({
  version: z.union([z.literal(1), z.literal(2)]),
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(80),
  savedAt: z.string().datetime(),
  camera: coordinate.nullable(),
  layers: z.record(z.string(), z.boolean()).refine(value => Object.keys(value).every(id => publicLayers.has(id)), 'Only registered public layer settings can be saved'),
  cameras: z.array(camera).max(30),
  watch: situationWatchSchema.optional(),
}).strict().refine(scene => !scene.watch || scene.version === 2, 'A watched view is a version 2 view.')
  .refine(scene => !scene.watch?.cards?.some(card => !!card.layer && !cardLayers.has(card.layer)), 'Only registered public data layers can be pinned.');
export type WorldScene = z.infer<typeof worldSceneSchema>;
export const WORLD_SCENE_KEY = 'world-map-scenes-v1';
export const REMOVED_WORLD_SCENES_KEY = 'world-map-views-removed-v1';
export const WORLD_SCENE_SYNC_KEY = 'world-map-views-memory-v2';
export const WORLD_SCENE_LIMIT = 20;
export const WORLD_SCENE_BUDGET = 128000;
const sceneList = z.array(worldSceneSchema).max(WORLD_SCENE_LIMIT)
  .refine(scenes => new Set(scenes.map(scene => scene.id)).size === scenes.length, 'Saved views must have distinct IDs.');

export function captureWorldScene(name: string, view: {
  camera: WorldScene['camera'];
  layers: Record<string, boolean>;
  cameras: PinnedCamera[];
}, watch?: SituationWatch): WorldScene {
  const cameras = view.cameras.map(value => {
    const camera = normalizePinnedCamera(value);
    if (!camera) throw Error('Invalid saved camera reference.');
    return camera;
  });
  return worldSceneSchema.parse({
    version: watch ? 2 : 1, ...(watch ? { watch } : {}), id: crypto.randomUUID(), name,
    savedAt: new Date().toISOString(), camera: view.camera,
    layers: Object.fromEntries(Object.entries(view.layers).filter(([id]) => publicLayers.has(id))), cameras,
  });
}

/** Isolate unsupported older entries without normalizing them, persisting their URLs or overwriting
 * the original list. The panel can still open compatible siblings in read-only mode. */
function inspectScenes(raw: string | null) {
  if (raw === null) return { scenes: [] as WorldScene[], unsupported: 0 };
  if (raw.length > WORLD_SCENE_BUDGET) throw Error('Saved view data exceeds its budget. It was not changed.');
  try {
    const entries: unknown = JSON.parse(raw);
    if (!Array.isArray(entries) || entries.length > WORLD_SCENE_LIMIT) throw Error();
    const ids = entries.map(entry => entry?.id);
    const scenes: WorldScene[] = [];
    for (const entry of entries) {
      const scene = validWorldScene(entry);
      if (scene && ids.indexOf(scene.id) === ids.lastIndexOf(scene.id)) scenes.push(scene);
    }
    return { scenes, unsupported: entries.length - scenes.length };
  } catch {
    throw Error('Saved views could not be read. The original data was preserved.');
  }
}

export function inspectWorldScenes(storage: Pick<Storage, 'getItem'>) {
  return inspectScenes(storage.getItem(WORLD_SCENE_KEY));
}

function parseScenes(raw: string | null) {
  const { scenes, unsupported } = inspectScenes(raw);
  if (unsupported) throw Error('An older saved view could not be read. The original data was preserved.');
  return scenes;
}

export function readWorldScenes(storage: Pick<Storage, 'getItem'>): WorldScene[] {
  return parseScenes(storage.getItem(WORLD_SCENE_KEY));
}

/** Local, restored and Memory-bound views use the same camera and source checks. */
export function validWorldScene(value: unknown): WorldScene | null {
  const parsed = worldSceneSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Native storage events only reach other windows. Notify panels and the active situation in the writer, too. */
const sceneListeners = new Set<() => void>();

export function notifyWorldScenesChanged() {
  sceneListeners.forEach(listener => listener());
}

export function subscribeWorldScenes(listener: () => void) {
  const changed = (event: StorageEvent) => {
    if (event.key === WORLD_SCENE_KEY || event.key === REMOVED_WORLD_SCENES_KEY || event.key === WORLD_SCENE_SYNC_KEY || event.key === null) listener();
  };
  sceneListeners.add(listener);
  window.addEventListener('storage', changed);
  return () => {
    sceneListeners.delete(listener);
    window.removeEventListener('storage', changed);
  };
}

function storeScenes(storage: Pick<Storage, 'setItem'>, scenes: WorldScene[]) {
  const value = JSON.stringify(scenes);
  if (value.length > WORLD_SCENE_BUDGET) throw Error('These views exceed the device storage limit. Free space in Situations and try again.');
  storage.setItem(WORLD_SCENE_KEY, value);
  notifyWorldScenesChanged();
}

export function writeWorldScenes(storage: Pick<Storage, 'setItem'>, scenes: WorldScene[]) {
  storeScenes(storage, sceneList.parse(scenes));
}

export function restoreWorldSceneLayers(scene: WorldScene, current: Record<string, boolean>) {
  const safe = worldSceneSchema.parse(scene);
  return { ...current, ...safe.layers };
}

/** Always merge against durable current storage. A stale panel cannot replace another writer. */
export function mutateWorldScenes(storage: Pick<Storage, 'getItem' | 'setItem'>, change: (current: WorldScene[]) => WorldScene[]) {
  const before = storage.getItem(WORLD_SCENE_KEY);
  const next = sceneList.parse(change(parseScenes(before)));
  if (storage.getItem(WORLD_SCENE_KEY) !== before) throw Error('Saved views changed in another window. Try again.');
  storeScenes(storage, next);
  return next;
}
export function worldSceneRestoreState(scene: WorldScene, current: Record<string, boolean>) {
  const safe = worldSceneSchema.parse(scene);
  const focus = settledMapDetailFocus(safe.camera, safe.camera?.range);
  return {
    layers: { ...current, ...safe.layers }, cameras: safe.cameras.flatMap(value => {
      const camera = normalizePinnedCamera(value);
      return camera ? [camera] : [];
    }), camera: safe.camera,
    conditionLocation: focus ? { lat: focus.lat, lng: focus.lng } : null,
  };
}

export async function commitWorldScenes(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  change: (current: WorldScene[]) => WorldScene[],
  locks: Pick<LockManager, 'request'> | undefined,
) {
  if (!locks) throw Error('This browser cannot safely save views across windows. Existing views were preserved.');
  return locks.request(WORLD_SCENE_KEY, () => mutateWorldScenes(storage, change));
}

export function compareWorldScenes(a: WorldScene, b: WorldScene) {
  return {
    layers: [...publicLayers].filter(id => Boolean(a.layers[id]) !== Boolean(b.layers[id])),
    cameraChanged: JSON.stringify(a.camera) !== JSON.stringify(b.camera),
    cameraCardsChanged: JSON.stringify(a.cameras.map(camera => camera.id)) !== JSON.stringify(b.cameras.map(camera => camera.id)),
  };
}

/** The adapter uses the timestamp as sourceRevisionNumber. Recover the newest event from older watch records,
 * including those whose verified entries arrive out of order. */
export function worldSceneChangedAt(scene: WorldScene) {
  const { watch } = scene;
  const times = [scene.savedAt, watch?.createdAt, watch?.revisedAt, watch?.checkedAt, ...(watch?.verified.map(mark => mark.at) || [])];
  return Math.max(...times.flatMap(value => value ? [Date.parse(value)] : []));
}

/** A watch edit keeps its view ID and original capture time. Even deletion and same-clock edits must advance
 * the revision. Conversion back to the legacy plain-view format has only its one save timestamp. */
export function withSituationWatch(scene: WorldScene, watch: SituationWatch | undefined, now = new Date()): WorldScene {
  const { watch: _old, ...rest } = scene;
  const revisedAt = new Date(Math.max(now.getTime(), worldSceneChangedAt(scene) + 1)).toISOString();
  return worldSceneSchema.parse(watch
    ? { ...rest, version: 2, watch: { ...watch, revisedAt } }
    : { ...rest, version: 1, savedAt: revisedAt });
}

/** An edit is not a recapture. A changed question cannot inherit an earlier answer, even when its evidence is unchanged. */
export function editWatchedScene(scene: WorldScene, name: string, words: string[], question: string, now = new Date()) {
  if (!scene.watch) throw Error('Choose a saved situation to edit.');
  const { answer, checkedAt, question: previous, ...watch } = scene.watch;
  const next = question.trim();
  return withSituationWatch({ ...scene, name: name.trim() }, {
    ...watch, words, ...(next ? { question: next } : {}),
    ...(next === previous && answer && checkedAt ? { answer, checkedAt } : {}),
  }, now);
}
