import { cardKey, sourceKind, widgetLabels } from '../contracts/situationCards';
import { appDataSourceId, writeAppMemoryItem, writeAppMemory, type AdapterItem, type AdapterPlan } from '../../../platform/memory/adapter/appDataAdapter';
import { findRetainedAppRecord, listRetainedAppRecords, receiveAppRecord, type ReceivedAppRecord, type RetainedAppRecordRef } from '../../../platform/memory/adapter/appDataReceiver';
import { MAP_LAYERS } from './layerRegistry';
import {
  mutateWorldScenes, notifyWorldScenesChanged, readWorldScenes, validWorldScene, withSituationWatch, worldSceneChangedAt, REMOVED_WORLD_SCENES_KEY,
  WORLD_SCENE_BUDGET, WORLD_SCENE_KEY, WORLD_SCENE_LIMIT, WORLD_SCENE_SYNC_KEY, type WorldScene,
} from './worldScenes';
import { MAX_VERIFIED_ITEMS, situationSummary } from './situation';
import type { MapSituationPin } from '../../../shared/mapResearch';
import { WORLD_VIEW_ANCESTORS, worldViewRevisionText } from '../../../shared/worldViewRevision';

/** World Map saved views in Unified Memory (18 Dec 2026: views were sent to Memory but read back only from this device's
 * list). Each view is one canonical record written and read back through the shared app adapter, with a stable ID per
 * view. This device's list is a cache: opening Situations adds the views Memory keeps that the list lacks (saved in
 * another window, or before the device list was cleared) and sends the views Memory does not hold yet. Removing a view
 * withdraws its record; undo restores it. Views saved before this change through the capture bridge
 * (`wm_map_view_<id>`) move over: once the new record is in Memory, the older one is withdrawn, so a view is listed once.
 * Bounds: 20 views, up to 40 payload reads and one batched lookup for previously confirmed cache misses. */
export const WORLD_VIEWS_FEATURE = 'world-map-views';
export const WORLD_VIEW_SCHEMA = 'gods-eye.world-map-view.v1';
const VIEW_TYPE = 'world-map-view';
const READ_LIMIT = 40;
export const worldViewSourceId = (id: string) => appDataSourceId(WORLD_VIEWS_FEATURE, id);
export const legacyWorldViewSourceId = (id: string) => `wm_map_view_${id}`;
/** Views sent through the capture bridge before 18 Dec (the panel's own record of what it sent). */
export const LEGACY_SENT_KEY = 'world-map-scenes-memory-v1';
/** Existing ID list, extended with the last observed or staged revision per ID. This is a duplicate-send guard,
 * never proof of a canonical commit. Only the adapter's durable outbox holds pending research. */
export const SENT_KEY = WORLD_SCENE_SYNC_KEY;
export const REMOVED_KEY = REMOVED_WORLD_SCENES_KEY;

const asRecord = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** The readable sentence research and the record view show for a view. */
export function worldViewSummary(scene: WorldScene) {
  const layers = Object.entries(scene.layers).filter(([, on]) => on).map(([id]) => MAP_LAYERS.find(layer => layer.id === id)?.label || id);
  const camera = scene.camera ? `camera at ${scene.camera.lat.toFixed(3)}, ${scene.camera.lng.toFixed(3)}${scene.camera.range ? `, ${Math.round(scene.camera.range / 1000).toLocaleString('en-US')} km up` : ''}` : 'no camera position';
  const view = `Saved World Map view "${scene.name}" (${new Date(scene.savedAt).toUTCString()}): ${camera}; ${layers.length} public layers on: ${layers.join(', ') || 'none'}; ${scene.cameras.length} pinned camera references.`;
  if (!scene.watch) return view;
  const cards = scene.watch.cards?.map(pin => pin.source ? widgetLabels[sourceKind(pin.source)] : MAP_LAYERS.find(layer => layer.id === pin.layer)?.label).filter(Boolean);
  return `${situationSummary(scene.name, scene.watch)} ${view}${cards?.length ? ' Pinned data cards: ' + cards.join(', ') + '.' : ''}`;
}

export const worldViewChangedAt = worldSceneChangedAt;

export function worldViewItem(value: WorldScene): AdapterItem {
  const scene = validWorldScene(value);
  if (!scene) throw Error('Check the saved view and its source links before saving to Unified Memory.');
  return { id: scene.id, type: VIEW_TYPE, scope: VIEW_TYPE, timestamp: worldViewChangedAt(scene),
    content: { title: `${scene.watch ? 'Situation' : 'Map view'} · ${scene.name}`, data: { schema: WORLD_VIEW_SCHEMA, scene, summary: worldViewSummary(scene) } },
    memoryContract: { record: 'app_snapshot', labels: scene.watch ? ['World Map', 'Saved view', 'Situation'] : ['World Map', 'Saved view'] } };
}

/** The exact view a record keeps, or null for any other shape. The same checks as this device's list apply. */
export function decodeWorldView(payload: unknown, expectedSourceId?: string): WorldScene | null {
  const root = asRecord(payload), inner = asRecord(root.data);
  const data = [asRecord(asRecord(root.content).data), asRecord(asRecord(inner.content).data), inner]
    .find(item => item.schema === WORLD_VIEW_SCHEMA);
  const scene = data && validWorldScene(data.scene);
  if (!scene || (expectedSourceId && worldViewSourceId(scene.id) !== expectedSourceId)) return null;
  for (const envelope of [root, inner]) {
    if (envelope.feature !== undefined && envelope.feature !== WORLD_VIEWS_FEATURE) return null;
    if (envelope.id !== undefined && envelope.id !== scene.id) return null;
    if (envelope.type !== undefined && envelope.type !== VIEW_TYPE) return null;
  }
  return scene;
}

const validId = (id: string) => /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id);
const validSource = (value: unknown): value is string => typeof value === 'string' && value.startsWith(worldViewSourceId(''))
  && validId(value.slice(worldViewSourceId('').length));
const validRecordId = (value: unknown): value is string => typeof value === 'string' && /^[-a-zA-Z0-9_:.]{1,128}$/.test(value);
const validNamespace = (value: unknown): value is string => typeof value === 'string' && /^[-a-z0-9]{1,80}$/.test(value);

/** A record of a saved view, from its canonical object's metadata (Unified Files' Open in World Map). */
export function worldViewRecordRef(object: { id: string; displayLabel: string; metadata: Record<string, unknown> }): RetainedAppRecordRef | null {
  const sourceId = object.metadata.originSourceId, namespace = object.metadata.payloadNamespace;
  return validRecordId(object.id) && validSource(sourceId) && validNamespace(namespace)
    ? { recordId: object.id, sourceId, namespace, title: object.displayLabel } : null;
}

export interface WorldViewDeps {
  write(plan: AdapterPlan): Promise<unknown>;
  list(input: { limit: number; topic: string; signal?: AbortSignal }): Promise<RetainedAppRecordRef[]>;
  find(sourceId: string, signal?: AbortSignal): Promise<RetainedAppRecordRef | null>;
  readCurrent?(recordId: string, sourceId: string, signal?: AbortSignal): Promise<{ref: RetainedAppRecordRef; value: WorldScene} | null>;
  byIds?(recordIds: string[], signal?: AbortSignal): Promise<RetainedAppRecordRef[]>;
  receive<T>(ref: RetainedAppRecordRef, decode: (payload: unknown) => T | null, signal?: AbortSignal): Promise<ReceivedAppRecord<T>>;
  withdraw(sourceId: string, reason: string): Promise<unknown>;
  restore(sourceId: string): Promise<unknown>;
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  locks?: Pick<LockManager, 'request'>;
}
async function bridge() { return import('../../unified-memory/runtime/worldMemoryIngestBridge'); }
export const worldViewDeps = (): WorldViewDeps => ({
  // Delivered from the bridge's journal now rather than at its next quiet moment.
  write: async plan => {
    const result = await writeAppMemory(plan);
    const sourceId = plan.mode === 'retained' ? plan.packet.id : undefined;
    void bridge().then(module => module.flushQueuedWorldMemoryNow(sourceId)).catch(() => undefined);
    return result;
  },
  list: input => listRetainedAppRecords(WORLD_VIEWS_FEATURE, input),
  find: findRetainedAppRecord,
  readCurrent: readCurrentWorldView,
  byIds: async (ids, signal) => {
    const { intelRuntimeClient } = await import('../../../application/clients/intelRuntimeClient');
    const { objects } = await intelRuntimeClient.listWorldMemoryObjectsByIds(ids, signal);
    return objects.map(object => {
      const ref = worldViewRecordRef(object);
      if (!ref || !ids.includes(ref.recordId)) throw Error('A saved view record could not be identified.');
      return ref;
    });
  },
  receive: receiveAppRecord,
  withdraw: async (sourceId, reason) => (await bridge()).deleteWorldMemorySourceFromBridge(sourceId, reason),
  restore: async sourceId => (await bridge()).restoreWorldMemorySourceFromBridge(sourceId),
  storage: window.localStorage,
  locks: window.navigator.locks,
});

type ViewStorage = WorldViewDeps['storage'];

const SYNC_LIMIT = 200;
const blocked = 'This view has a pending removal or restore. Check Situations before continuing.';
const conflictMessage = 'Two versions of this view need review. Choose which changes to keep in Situations.';
const unavailable = 'Unified Memory could not confirm access to this view. Reopen Situations before continuing.';
const changed = 'This saved view changed. Check the latest version and try again.';

function readIds(storage: ViewStorage, key: string) {
  const raw = storage.getItem(key);
  if (raw === null) return new Set<string>();
  try {
    const ids = raw.length <= WORLD_SCENE_BUDGET && JSON.parse(raw);
    if (Array.isArray(ids) && ids.every(id => typeof id === 'string')) return new Set<string>(ids);
  } catch { /* Keep the malformed marker data untouched. */ }
  throw Error('Saved view sync information could not be read. Existing views were preserved.');
}

function writeIds(storage: ViewStorage, key: string, ids: Set<string>) {
  // Prune whole sets of metadata, never one half of a receipt or a pending lifecycle operation.
  const owners = new Set([...ids].map(value => value.slice(0, 36)));
  if (owners.size > SYNC_LIMIT) {
    const cached = new Set(readWorldScenes(storage).map(view => view.id));
    for (const id of owners) {
      if (owners.size <= SYNC_LIMIT) break;
      if (cached.has(id) || (key === REMOVED_KEY && intent(ids, id)?.phase !== 'removed')) continue;
      owners.delete(id);
    }
    if (owners.size > SYNC_LIMIT) throw Error('Finish pending changes in Situations before removing another view.');
  }
  const value = JSON.stringify([...ids].filter(entry => owners.has(entry.slice(0, 36))));
  if (value.length > WORLD_SCENE_BUDGET) throw Error('Saved view sync information is full. Existing views were preserved.');
  if (storage.getItem(key) === value) return;
  storage.setItem(key, value);
  if (key === REMOVED_KEY || key === SENT_KEY) notifyWorldScenesChanged();
}

type Phase = 'removing' | 'removed' | 'restoring';
type Intent = { id: string; phase: Phase; key: string };

function intent(removed: Set<string>, id: string): Intent | undefined {
  if (!removed.has(id)) return;
  const key = [...removed].find(value => value.startsWith(id + '/'));
  // Older builds left a plain ID. Its outcome is unknown. Never infer a restore or send a new DELETE.
  if (!key) return { id, phase: 'removed', key: id };
  const [, phase, nonce] = key.split('/');
  if ((phase !== 'removing' && phase !== 'removed' && phase !== 'restoring') || !validId(nonce)) throw Error(blocked);
  return { id, phase, key };
}

function markIntent(storage: ViewStorage, id: string, phase?: Phase) {
  const removed = readIds(storage, REMOVED_KEY);
  removed.delete(id);
  for (const entry of removed) if (entry.startsWith(id + '/')) removed.delete(entry);
  if (phase) {
    removed.add(id);
    removed.add(id + '/' + phase + '/' + crypto.randomUUID());
  }
  writeIds(storage, REMOVED_KEY, removed);
  return intent(removed, id);
}

export function removedWorldViewIds(storage: ViewStorage): ReadonlySet<string> {
  return new Set([...readIds(storage, REMOVED_KEY)].filter(validId));
}

function currentIntent(storage: ViewStorage, action: Intent) {
  return intent(readIds(storage, REMOVED_KEY), action.id)?.key === action.key;
}

/** Preserve the last confirmed base (# plus a content fingerprint) separately from the latest durable
 * queue receipt (@). The bridge cancels the latter on withdrawal. Neither contains a second view body. */
function receipt(sent: Set<string>, id: string) {
  const keys = [...sent].filter(value => value.startsWith(id));
  const confirmed = keys.find(key => key.startsWith(id + '#'));
  const staged = keys.find(key => key.startsWith(id + '@'));
  const digest = keys.find(key => key.startsWith(id + '~'))?.slice(id.length + 1);
  const proposed = keys.filter(key => key.startsWith(id + '+')).map(key => key.slice(id.length + 1));
  const revision = confirmed ? Number(confirmed.slice(id.length + 1, confirmed.indexOf(':'))) : undefined;
  const recordId = confirmed?.slice(confirmed.indexOf(':') + 1);
  const pending = staged ? Number(staged.slice(id.length + 1)) : undefined;
  if ((confirmed && (!Number.isSafeInteger(revision) || !validRecordId(recordId)))
    || (staged && !Number.isSafeInteger(pending)) || (digest && !/^[0-9a-f]{64}$/.test(digest))
    || proposed.length > WORLD_VIEW_ANCESTORS || proposed.some(value => !/^[0-9a-f]{64}$/.test(value))) {
    throw Error('Invalid saved view revision. The original data was preserved.');
  }
  return { revision, recordId, pending, digest, proposed, sent: sent.has(id) };
}

function setQueued(storage: ViewStorage, id: string, queued?: { revision: number; digest: string }) {
  const sent = readIds(storage, SENT_KEY);
  for (const key of sent) if (key.startsWith(id + '@')) sent.delete(key);
  if (queued) {
    const { proposed } = receipt(sent, id);
    for (const value of proposed) sent.delete(id + '+' + value);
    sent.add(id);
    sent.add(id + '@' + queued.revision);
    for (const value of [...proposed.filter(entry => entry !== queued.digest), queued.digest].slice(-WORLD_VIEW_ANCESTORS)) {
      sent.add(id + '+' + value);
    }
  }
  writeIds(storage, SENT_KEY, sent);
}

export function assertWorldViewEditable(scene: WorldScene, storage: ViewStorage) {
  if (removedWorldViewIds(storage).has(scene.id)) throw Error(blocked);
  const sent = readIds(storage, SENT_KEY);
  if (sent.has(scene.id + '!conflict')) throw Error(conflictMessage);
  if (sent.has(scene.id + '!unavailable')) throw Error(unavailable);
  if ((receipt(sent, scene.id).revision ?? -1) > worldViewChangedAt(scene)) throw Error(changed);
}

function markIssue(storage: ViewStorage, id: string, reason?: 'conflict' | 'unavailable') {
  const sent = readIds(storage, SENT_KEY);
  sent.delete(id + '!conflict');
  sent.delete(id + '!unavailable');
  if (reason) sent.add(id + '!' + reason);
  writeIds(storage, SENT_KEY, sent);
}

export function worldViewPending(storage: ViewStorage, scene: WorldScene) {
  const known = receipt(readIds(storage, SENT_KEY), scene.id);
  return known.pending !== undefined || known.revision !== worldViewChangedAt(scene);
}

function stableView(scene: WorldScene) {
  const normalized = validWorldScene(scene);
  if (!normalized) throw Error('Check the saved view and its source links.');
  return worldViewRevisionText(normalized);
}

const same = (a: WorldScene, b: WorldScene) => a.id === b.id && worldViewChangedAt(a) === worldViewChangedAt(b)
  && stableView(a) === stableView(b);

type Canonical = { scene: WorldScene; record: RetainedAppRecordRef; digest: string };
async function fingerprint(text: string) {
  const bytes = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}
async function canonical(scene: WorldScene, record: RetainedAppRecordRef): Promise<Canonical> {
  return { scene, record, digest: await fingerprint(stableView(scene)) };
}

function noteConfirmed(storage: ViewStorage, accepted: Canonical[], resetBranch = false) {
  if (!accepted.length) return;
  const sent = readIds(storage, SENT_KEY);
  let dirty = false;
  for (const { scene, record, digest } of accepted) {
    const { id } = scene, revision = worldViewChangedAt(scene), known = receipt(sent, id);
    if ((known.revision ?? -1) > revision) continue;
    if (known.recordId === record.recordId && known.digest === digest && known.pending === undefined
      && !sent.has(id + '!conflict') && !sent.has(id + '!unavailable')) continue;
    for (const key of sent) {
      const later = !resetBranch && known.pending! > revision && (key.startsWith(id + '@') || key.startsWith(id + '+'));
      if (key.startsWith(id) && !later) sent.delete(key);
    }
    sent.add(id);
    sent.add(id + '#' + revision + ':' + record.recordId);
    sent.add(id + '~' + digest);
    dirty = true;
  }
  if (dirty) writeIds(storage, SENT_KEY, sent);
}

/** Lock ordering is delivery → short scene mutation. Never hold the scene lock while awaiting a request. */
function inDeliveryOrder<T>(deps: WorldViewDeps, action: () => Promise<T>): Promise<T> {
  return deps.locks ? deps.locks.request(SENT_KEY, action) : action();
}

async function underSceneLock<T>(deps: WorldViewDeps, action: () => T): Promise<T> {
  if (deps.locks) return deps.locks.request(WORLD_SCENE_KEY, action);
  if (typeof window !== 'undefined' && deps.storage === window.localStorage) throw Error('This browser cannot safely change saved views across windows.');
  return action();
}

async function stageView(scene: WorldScene, deps: WorldViewDeps, signal?: AbortSignal) {
  const known = receipt(readIds(deps.storage, SENT_KEY), scene.id);
  const digest = await fingerprint(stableView(scene));
  const worldViewBases = [...new Set([...(known.digest ? [known.digest] : []), ...known.proposed])];
  const result = asRecord(await writeAppMemoryItem(WORLD_VIEWS_FEATURE, worldViewItem(scene), {}, {
    write: plan => deps.write(plan.mode !== 'retained' ? plan : { ...plan, packet: {
      ...plan.packet, metadata: { ...plan.packet.metadata, worldViewBases, worldViewCreate: !known.digest },
    } }),
    retainOriginal: async () => { throw Error('This view exceeds the inline size limit.'); },
  }, signal));
  if ((result.status !== 'stored-pending' && result.status !== 'queued')
    || (result.sourceId !== undefined && result.sourceId !== worldViewSourceId(scene.id))) {
    throw Error(typeof result.reason === 'string' ? result.reason : 'Unified Memory did not queue this view.');
  }
  setQueued(deps.storage, scene.id, { revision: worldViewChangedAt(scene), digest });
}

export async function retainWorldView(scene: WorldScene, deps: WorldViewDeps = worldViewDeps(), signal?: AbortSignal) {
  return inDeliveryOrder(deps, async () => {
    signal?.throwIfAborted();
    const { storage } = deps;
    assertWorldViewEditable(scene, storage);
    if (deps.locks || storage.getItem(WORLD_SCENE_KEY) !== null) {
      const current = readWorldScenes(storage).find(view => view.id === scene.id);
      if (!current || !same(current, scene)) throw Error(changed);
    }
    const known = receipt(readIds(storage, SENT_KEY), scene.id);
    if (Math.max(known.revision ?? -1, known.pending ?? -1) > worldViewChangedAt(scene)) throw Error(changed);
    await stageView(scene, deps, signal);
  });
}

async function withdrawSource(deps: WorldViewDeps, source: string, reason: string) {
  const outcome = await deps.withdraw(source, reason);
  if (outcome !== 'withdrawn') throw Error('Unified Memory has not confirmed the removal.');
}

/** Unified Files and the saved-view list both bind the decoded scene to the source requested. */
export async function readWorldViewRecord(ref: unknown, signal?: AbortSignal, deps: Pick<WorldViewDeps, 'receive'> = { receive: receiveAppRecord }) {
  const { recordId, sourceId, namespace, title } = asRecord(ref);
  const unsupported = { status: 'unsupported' as const, message: 'This record is not a saved World Map view.' };
  if (!validRecordId(recordId) || !validSource(sourceId) || !validNamespace(namespace)) return unsupported;
  signal?.throwIfAborted();
  const result = await deps.receive({ recordId, sourceId, namespace, title: typeof title === 'string' ? title : '' },
    value => decodeWorldView(value, sourceId), signal);
  signal?.throwIfAborted();
  if (result.status === 'received' && (worldViewSourceId(result.value.id) !== sourceId || result.ref.sourceId !== sourceId
    || result.ref.recordId !== recordId || result.ref.namespace !== namespace)) return unsupported;
  return result;
}

/** Used immediately after an exact revalidation for the report's canonical parent. A different
 * device revision, a queued receipt or an unresolved permission check cannot stand in for this read. */
export function confirmedWorldViewRecord(scene: WorldScene, storage: ViewStorage = localStorage) {
  try {
    assertWorldViewEditable(scene, storage);
    const known = receipt(readIds(storage, SENT_KEY), scene.id);
    const current = readWorldScenes(storage).find(item => item.id === scene.id);
    if (current && same(current, scene) && known.digest && known.pending === undefined && known.revision === worldViewChangedAt(scene)) {
      return known.recordId;
    }
  } catch { /* A blocked or unavailable source cannot be used as a confirmed report parent. */ }
  return undefined;
}

/** Opening a previously confirmed watch has a retained record locator, not a
 * trusted revision. The server finds its current namespace through the same
 * catalog and rechecks the exact source body before returning the pair. */
export async function readCurrentWorldView(recordId: string, sourceId: string, signal?: AbortSignal,
  fetcher: typeof fetch = fetch): Promise<{ref: RetainedAppRecordRef; value: WorldScene} | null> {
  signal?.throwIfAborted();
  if (!validRecordId(recordId) || !validSource(sourceId)) throw Error(unavailable);
  const query = new URLSearchParams({sourceId, currentView: '1'});
  const url = `/api/world-memory/records/${encodeURIComponent(recordId)}/source-data?${query}`;
  // Catalog reads already allow two bounded retries. Keep that recovery for a
  // busy backend, but do not retry a denied, missing or changed saved source.
  let response: Response | undefined;
  for (const delay of [0, 180, 650]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    signal?.throwIfAborted();
    try { response = await fetcher(url, {signal, credentials: 'same-origin', cache: 'no-store', redirect: 'error'}); }
    catch { response = undefined; }
    signal?.throwIfAborted();
    if (response && ![408, 425, 429, 500, 502, 503, 504].includes(response.status)) break;
    if (response?.body) void response.body.cancel().catch(() => undefined);
  }
  if (!response?.ok) throw Error(unavailable);
  const reply = asRecord(await response.json());
  signal?.throwIfAborted();
  if (reply.record === null) return null;
  const ref = asRecord(reply.record);
  if (ref.recordId !== recordId || ref.sourceId !== sourceId || !validNamespace(ref.namespace)) throw Error(unavailable);
  const value = decodeWorldView(reply.body, sourceId);
  if (!value) throw Error(unavailable);
  return {ref: {recordId, sourceId, namespace: ref.namespace, title: typeof ref.title === 'string' ? ref.title : ''}, value};
}

async function exactView(id: string, deps: WorldViewDeps, signal?: AbortSignal): Promise<Canonical | null> {
  signal?.throwIfAborted();
  const ref = await deps.find(worldViewSourceId(id), signal);
  signal?.throwIfAborted();
  if (!ref) return null;
  if (ref.sourceId !== worldViewSourceId(id)) throw Error(unavailable);
  const result = await readWorldViewRecord(ref, signal, deps);
  if (result.status !== 'received') throw Error(unavailable);
  return canonical(result.value, result.ref);
}

/** Only on Send after Add situation. Bind to the version the operator saw, even if another
 * device made a same-time edit. No scene payload, camera references or local drafts cross over. */
export async function readSituationPin(scene: WorldScene, signal: AbortSignal, deps: WorldViewDeps = worldViewDeps()): Promise<MapSituationPin> {
  const stale = 'The situation changed or is unavailable. Check Situations and add it again.';
  const objectId = scene.watch && confirmedWorldViewRecord(scene, deps.storage);
  if (!objectId) throw Error(stale);
  const remote = await exactView(scene.id, deps, AbortSignal.any([signal, AbortSignal.timeout(12_000)]));
  signal.throwIfAborted();
  const version = remote?.record.namespace.match(/^saved-file-([a-f0-9]{16}|[a-f0-9]{64})$/)?.[1];
  if (!remote || !version || remote.record.recordId !== objectId || !same(remote.scene, scene)
    || confirmedWorldViewRecord(scene, deps.storage) !== objectId) throw Error(stale);
  return { objectId, sourceId: remote.record.sourceId, version };
}

export type WorldViewConflict = { local: WorldScene; memory: WorldScene; record: RetainedAppRecordRef };

function losesDecision(local: WorldScene, remote: WorldScene) {
  const here = local.watch, there = remote.watch;
  if (!here) return false;
  if (!there) return true;
  if (here.cards?.some(pin => !there.cards?.some(next => cardKey(next) === cardKey(pin) && next.at === pin.at))) return true;
  if (here.answer && (here.answer !== there.answer || here.question !== there.question)) return true;
  return here.verified.some(mark => !there.verified.some(other => JSON.stringify(mark) === JSON.stringify(other)));
}

/** A clock orders edits on one device. Across devices compare the confirmed base and preserve an
 * independent decision, even when the other device's clock makes its snapshot appear newer. */
async function direction(local: WorldScene, remote: Canonical, known: ReturnType<typeof receipt>) {
  const here = worldViewChangedAt(local), there = worldViewChangedAt(remote.scene);
  if (known.recordId && known.recordId !== remote.record.recordId) return 'stale';
  if (known.revision !== undefined && there < known.revision) return 'stale';
  if (same(local, remote.scene)) return 'matching';
  if (here === there) return 'conflict';
  if (known.revision === there && known.digest && known.digest !== remote.digest) return 'conflict';
  if (here > there) {
    if (there === known.revision && known.digest === remote.digest) return 'local';
    if (known.proposed.includes(remote.digest)) return 'local';
    // First upgrade of a v1 camera-only view. No watch decisions exist on that base.
    if (!remote.scene.watch && local.watch && same({ ...local, version: 1, watch: undefined }, remote.scene)) return 'local';
    return 'conflict';
  }
  if (known.pending !== undefined || (known.revision !== undefined && here > known.revision)) return 'conflict';
  // A passive cache follows a newer confirmed edit, including an explicit correction or removal.
  if (known.digest && here === known.revision) return await fingerprint(stableView(local)) === known.digest ? 'memory' : 'conflict';
  if (losesDecision(local, remote.scene)) return 'conflict';
  return 'memory';
}

function fits(scenes: WorldScene[]) {
  return scenes.length <= WORLD_SCENE_LIMIT && JSON.stringify(scenes).length <= WORLD_SCENE_BUDGET;
}

function replaceScene(storage: ViewStorage, scene: WorldScene) {
  mutateWorldScenes(storage, current => {
    const index = current.findIndex(value => value.id === scene.id);
    if (index < 0) current.unshift(scene);
    else current[index] = scene;
    if (!fits(current)) throw Error('This view is in Unified Memory. Free device space in Situations to use it here.');
    return current;
  });
}

/** The panel and direct navigation apply the same rules. A validated payload is bound to the exact source.
 * Direct opens must never reactivate a recently removed view from a delayed response. */
async function applyCanonical(remote: Canonical, signal: AbortSignal | undefined, deps: WorldViewDeps, expected?: WorldScene) {
  const { storage } = deps, { scene } = remote;
  return inDeliveryOrder(deps, () => underSceneLock(deps, async () => {
    signal?.throwIfAborted();
    if (removedWorldViewIds(storage).has(scene.id)) throw Error(blocked);
    const current = readWorldScenes(storage).find(item => item.id === scene.id);
    if (expected && (!current || !same(current, expected))) throw Error(changed);
    const known = receipt(readIds(storage, SENT_KEY), scene.id);
    const action = current ? await direction(current, remote, known) : 'memory';
    signal?.throwIfAborted();
    if (!current && ((known.revision ?? -1) > worldViewChangedAt(scene)
      || (known.recordId && known.recordId !== remote.record.recordId))) throw Error(unavailable);
    if (action === 'conflict' || action === 'stale' || (!current && (known.pending ?? 0) > worldViewChangedAt(scene))) {
      markIssue(storage, scene.id, action === 'stale' ? 'unavailable' : 'conflict');
      throw Error(action === 'stale' ? unavailable : conflictMessage);
    }
    if (action === 'memory') {
      try { replaceScene(storage, scene); }
      catch (error) {
        if (current) markIssue(storage, scene.id, 'unavailable');
        throw error;
      }
    }
    noteConfirmed(storage, [remote]);
    return action === 'memory' ? scene : current!;
  }));
}

export async function acceptWorldViewRecord(scene: WorldScene, record: unknown, signal: AbortSignal, deps: WorldViewDeps = worldViewDeps()) {
  signal.throwIfAborted();
  const { recordId, sourceId, namespace, title } = asRecord(record);
  const safe = validWorldScene(scene);
  if (!safe || !validSource(sourceId) || worldViewSourceId(safe.id) !== sourceId || !validRecordId(recordId) || !validNamespace(namespace)) {
    throw Error('This record could not be matched to the saved view.');
  }
  const remote = await canonical(safe, { recordId, sourceId, namespace, title: typeof title === 'string' ? title : '' });
  return applyCanonical(remote, signal, deps);
}

export async function refreshActiveWorldView(scene: WorldScene, signal?: AbortSignal, deps: WorldViewDeps = worldViewDeps()) {
  return (await confirmWorldView(scene, signal, deps)).scene;
}

/** Return the version used in this exact, policy-checked read. The coverage worker
 * reauthorizes it on every request. No pin is derived from a local draft or kept
 * across a selection, visibility or permission change. */
export async function confirmWorldView(scene: WorldScene, signal?: AbortSignal, deps: WorldViewDeps = worldViewDeps(), opening = false):
  Promise<{scene: WorldScene; pin?: MapSituationPin}> {
  const { storage } = deps;
  signal?.throwIfAborted();
  if (removedWorldViewIds(storage).has(scene.id)) throw Error(blocked);
  const known = receipt(readIds(storage, SENT_KEY), scene.id);
  if (!known.sent && !known.recordId && known.pending === undefined) return { scene };
  let remote: Canonical | null;
  try {
    const request = AbortSignal.any([AbortSignal.timeout(12_000), ...(signal ? [signal] : [])]);
    if (opening && known.recordId && deps.readCurrent) {
      const current = await deps.readCurrent(known.recordId, worldViewSourceId(scene.id), request);
      if (current && (current.ref.recordId !== known.recordId || current.ref.sourceId !== worldViewSourceId(scene.id) ||
        !validNamespace(current.ref.namespace) || worldViewSourceId(current.value.id) !== current.ref.sourceId)) throw Error(unavailable);
      remote = current ? await canonical(current.value, current.ref) : null;
    } else remote = await exactView(scene.id, deps, request);
    request.throwIfAborted();
    if (!remote && !known.recordId && known.pending !== undefined) return { scene };
    if (!remote) throw Error(unavailable);
  } catch {
    signal?.throwIfAborted();
    await inDeliveryOrder(deps, async () => {
      signal?.throwIfAborted();
      const current = readWorldScenes(storage).find(item => item.id === scene.id);
      if (current && same(current, scene) && !removedWorldViewIds(storage).has(scene.id)) markIssue(storage, scene.id, 'unavailable');
    });
    throw Error(unavailable);
  }
  const checked = await applyCanonical(remote, signal, deps, scene);
  const version = remote.record.namespace.match(/^saved-file-([a-f0-9]{16}|[a-f0-9]{64})$/)?.[1];
  const pin = version && checked.watch && same(checked,remote.scene) &&
    confirmedWorldViewRecord(checked,storage) === remote.record.recordId
    ? {objectId:remote.record.recordId,sourceId:remote.record.sourceId,version} : undefined;
  return {scene:checked, pin};
}

/** Free device capacity only after proving that the exact current revision is retained, with no
 * outstanding edit. No deletion is journaled. A later refresh may cache the view again. */
export async function unlistWorldView(scene: WorldScene, deps: WorldViewDeps = worldViewDeps()) {
  const remote = await exactView(scene.id, deps);
  if (!remote || !same(scene, remote.scene)) throw Error('Only a confirmed, unchanged view can be kept in Memory alone.');
  await underSceneLock(deps, () => {
    assertWorldViewEditable(scene, deps.storage);
    if (worldViewPending(deps.storage, scene)) throw Error('Wait for the latest changes to reach Unified Memory.');
    mutateWorldScenes(deps.storage, current => {
      if (!current.some(other => same(other, scene))) throw Error(changed);
      return current.filter(other => other.id !== scene.id);
    });
  });
}

export function combinedMarks(conflict: WorldViewConflict) {
  const a = conflict.local.watch, b = conflict.memory.watch;
  if (!a || !b || a.question !== b.question || JSON.stringify(a.area) !== JSON.stringify(b.area)
    || JSON.stringify(a.words) !== JSON.stringify(b.words)) return;
  const marks = new Map(a.verified.map(mark => [mark.id, mark]));
  for (const mark of b.verified) {
    const prior = marks.get(mark.id);
    if (prior && JSON.stringify(prior) !== JSON.stringify(mark)) return;
    marks.set(mark.id, mark);
  }
  if (marks.size > MAX_VERIFIED_ITEMS || (!a.verified.length && !b.verified.length)) return;
  return [...marks.values()].sort((x, y) => Date.parse(y.at) - Date.parse(x.at));
}

/** Only an explicit choice can replace a divergent branch. Re-read both versions before applying
 * the decision, and issue a new revision above both clocks so an old queued write cannot win. */
export async function resolveWorldViewConflict(conflict: WorldViewConflict, choice: 'local' | 'memory', combine: boolean, deps: WorldViewDeps = worldViewDeps()) {
  const { storage } = deps, id = conflict.local.id;
  return inDeliveryOrder(deps, async () => {
    const live = await exactView(id, deps);
    if (!live || !same(live.scene, conflict.memory) || live.record.recordId !== conflict.record.recordId) throw Error(changed);
    const next = await underSceneLock(deps, () => {
      const current = readWorldScenes(storage).find(item => item.id === id);
      if (!current || !same(current, conflict.local)) throw Error(changed);
      const lifecycle = intent(readIds(storage, REMOVED_KEY), id);
      if (lifecycle && lifecycle.phase !== 'restoring') throw Error(blocked);
      if (!readIds(storage, SENT_KEY).has(id + '!conflict')) throw Error(changed);
      const selected = conflict[choice], marks = combine ? combinedMarks(conflict) : undefined;
      if (combine && (!marks || !selected.watch)) throw Error('These sets of verified items cannot be combined safely.');
      const watch = marks && selected.watch ? { ...selected.watch, verified: marks } : selected.watch;
      const when = new Date(Math.max(Date.now(), worldViewChangedAt(current) + 1, worldViewChangedAt(live.scene) + 1));
      const result = withSituationWatch(selected, watch, when);
      replaceScene(storage, result);
      noteConfirmed(storage, [live], true);
      if (lifecycle) markIntent(storage, id);
      return result;
    });
    try {
      await stageView(next, deps);
      return { scene: next, queued: true };
    } catch { return { scene: next, queued: false }; }
  });
}

/** Write the intent before touching the row. A crash at either write is recoverable. Mutating the
 * intent and list under one lock prevents stale catalog merges and lost simultaneous removals. */
function beginLifecycle(deps: WorldViewDeps, id: string, phase: 'removing' | 'restoring', expected?: WorldScene) {
  if (!validId(id)) throw Error('Invalid saved view ID.');
  return underSceneLock(deps, () => {
    const { storage } = deps;
    const previous = readIds(storage, REMOVED_KEY);
    const existing = readWorldScenes(storage).find(view => view.id === id);
    if (phase === 'removing') {
      if (expected && (!existing || !same(existing, expected))) throw Error(changed);
      if (previous.has(id)) throw Error(blocked);
    } else if (!previous.has(id) || (expected && existing && !same(existing, expected))) throw Error(changed);
    const action = markIntent(storage, id, phase)!;
    try {
      if (phase === 'removing' && existing) mutateWorldScenes(storage, list => list.filter(item => item.id !== id));
      if (phase === 'restoring' && expected && !existing) replaceScene(storage, expected);
    } catch (error) {
      // In particular, an undo that cannot fit must leave the original withdrawal in force.
      writeIds(storage, REMOVED_KEY, previous);
      throw error;
    }
    return { action, scene: existing ?? expected };
  });
}

async function finishRemoval(deps: WorldViewDeps, action: Intent) {
  const { storage } = deps, { id } = action;
  return inDeliveryOrder(deps, async () => {
    await underSceneLock(deps, () => {
      if (!currentIntent(storage, action)) throw Error(changed);
      // The previous renderer may have stopped immediately after writing the intent.
      if (readWorldScenes(storage).some(view => view.id === id)) mutateWorldScenes(storage, list => list.filter(view => view.id !== id));
    });
    setQueued(storage, id);
    await withdrawSource(deps, worldViewSourceId(id), 'operator_removed_saved_view');
    if (readIds(storage, LEGACY_SENT_KEY).has(id)) await withdrawSource(deps, legacyWorldViewSourceId(id), 'operator_removed_saved_view');
    await underSceneLock(deps, () => {
      if (currentIntent(storage, action)) markIntent(storage, id, 'removed');
    });
  });
}

export async function withdrawWorldView(id: string, deps: WorldViewDeps = worldViewDeps(), expected?: WorldScene) {
  const { action, scene } = await beginLifecycle(deps, id, 'removing', expected);
  try {
    await finishRemoval(deps, action);
    return { scene, confirmed: true };
  } catch { return { scene, confirmed: false }; }
}

async function restoreSource(deps: WorldViewDeps, sourceId: string) {
  const result = asRecord(await deps.restore(sourceId));
  if (result.sourceId !== sourceId || (result.status !== 'restored' && result.status !== 'already_live')) throw Error(blocked);
}

async function finishRestore(deps: WorldViewDeps, action: Intent, local?: WorldScene) {
  const { storage } = deps, { id } = action;
  return inDeliveryOrder(deps, async () => {
    if (!currentIntent(storage, action)) throw Error(changed);
    const known = receipt(readIds(storage, SENT_KEY), id);
    // A withdrawal cancels durable delivery even when its HTTP result was ambiguous. Never use
    // the former @ receipt as evidence that a newer local decision will still reach Memory.
    setQueued(storage, id);
    let cancelledInitialSave = false;
    try {
      await restoreSource(deps, worldViewSourceId(id));
    } catch (error) {
      if (asRecord(error).status !== 404 || !local || known.recordId) throw error;
      cancelledInitialSave = true;
    }
    if (readIds(storage, LEGACY_SENT_KEY).has(id)) await restoreSource(deps, legacyWorldViewSourceId(id));
    const remote = cancelledInitialSave ? null : await exactView(id, deps);
    if (!remote && !cancelledInitialSave) throw Error(unavailable);
    const route = local && remote ? await direction(local, remote, known) : local ? 'local' : 'memory';
    if (route === 'conflict' || route === 'stale') {
      markIssue(storage, id, route === 'conflict' ? 'conflict' : 'unavailable');
      throw Error(route === 'conflict' ? conflictMessage : unavailable);
    }
    if (!currentIntent(storage, action)) throw Error(changed);
    if (remote) noteConfirmed(storage, [remote]);
    if (route === 'local') await stageView(local!, deps);
    await underSceneLock(deps, () => {
      if (!currentIntent(storage, action)) throw Error(changed);
      const current = readWorldScenes(storage).find(item => item.id === id);
      if (local && (!current || !same(current, local))) throw Error(changed);
      if (route === 'memory') replaceScene(storage, remote!.scene);
      markIssue(storage, id);
      markIntent(storage, id);
    });
    return { queued: route === 'local' };
  });
}

export async function restoreWorldView(value: WorldScene | string, deps: WorldViewDeps = worldViewDeps()) {
  const id = typeof value === 'string' ? value : value.id;
  const { action, scene } = await beginLifecycle(deps, id, 'restoring', typeof value === 'string' ? undefined : value);
  return finishRestore(deps, action, scene);
}

/** Retry at most four interrupted removals per opening. An interrupted or refused restore
 * always waits for an explicit retry, even if the renderer stopped before caching its row. */
async function resumeInterrupted(deps: WorldViewDeps, signal?: AbortSignal) {
  const removed = readIds(deps.storage, REMOVED_KEY);
  const pending = [...removed].filter(validId).map(id => intent(removed, id)!)
    .filter(action => action.phase === 'removing');
  let failed = Math.max(0, pending.length - 4);
  for (const action of pending.slice(0, 4)) {
    signal?.throwIfAborted();
    try { await finishRemoval(deps, action); } catch { failed++; }
  }
  return failed;
}

/** Prioritize device entries even when they fall outside the first page. The by-ID call supplies
 * references only. All payloads pass through the policy-bound adapter and the same identity checks. */
async function retainedViews(deps: WorldViewDeps, local: WorldScene[], signal?: AbortSignal) {
  signal?.throwIfAborted();
  const page = (await deps.list({ limit: READ_LIMIT, topic: VIEW_TYPE, signal })).slice(0, READ_LIMIT);
  signal?.throwIfAborted();
  const sent = readIds(deps.storage, SENT_KEY);
  const localSources = new Set(local.map(view => worldViewSourceId(view.id)));
  const references = new Map(page.map(ref => [ref.sourceId, ref]));
  const missing = new Map<string, string>();
  const unconfirmed = new Set<string>();
  const absent = new Set<string>(), failed = new Set<string>();
  for (const scene of local) {
    const source = worldViewSourceId(scene.id);
    if (references.has(source)) continue;
    const known = receipt(sent, scene.id);
    if (known.recordId) missing.set(known.recordId, source);
    else if (known.sent && deps.byIds) {
      // First projection is deterministic (projectLibrarySource). Include initial saves and
      // old ID-only receipts in the existing exact batch, never infer withdrawal from a miss.
      missing.set('wmobj_' + (await fingerprint('source-record:' + source)).slice(0, 24), source);
      unconfirmed.add(source);
    }
  }
  if (missing.size) {
    try {
      if (!deps.byIds) throw Error(unavailable);
      const refs = await deps.byIds([...missing.keys()], signal);
      for (const [recordId, source] of missing) {
        const ref = refs.find(item => item.recordId === recordId);
        if (!ref) { if (!unconfirmed.has(source)) absent.add(source); }
        else if (ref.sourceId !== source) failed.add(source);
        else references.set(source, ref);
      }
    } catch {
      for (const source of missing.values()) failed.add(source);
    }
  }
  const refs = [...references.values()].sort((a, b) => Number(localSources.has(b.sourceId)) - Number(localSources.has(a.sourceId))).slice(0, READ_LIMIT);
  const views = new Map<string, Canonical>();
  for (let at = 0; at < refs.length; at += 4) {
    signal?.throwIfAborted();
    const group = refs.slice(at, at + 4);
    const received = await Promise.allSettled(group.map(async ref => {
      const result = await readWorldViewRecord(ref, signal, deps);
      if (result.status !== 'received') throw Error(unavailable);
      return canonical(result.value, result.ref);
    }));
    signal?.throwIfAborted();
    received.forEach((result, index) => {
      if (result.status === 'rejected') failed.add(group[index].sourceId);
      else views.set(result.value.scene.id, result.value);
    });
  }
  return { views, absent, failed, deferred: references.size - refs.length };
}

export async function readRetainedWorldViews(deps: WorldViewDeps = worldViewDeps(), signal?: AbortSignal) {
  const { views } = await retainedViews(deps, [], signal);
  return [...views.values()].map(item => item.scene);
}

type UnavailableView = { id: string; revision: number };
type ViewChanges = { added: WorldScene[]; updated: WorldScene[]; unavailable?: UnavailableView[]; bases?: Map<string, WorldScene> };

/** Recheck the exact local base, intent and total byte budget under the scene lock. A single
 * oversized addition or replacement must not cancel unrelated changes that fit. */
export function mergeReconciledWorldViews(current: WorldScene[], changes: ViewChanges, storage: ViewStorage) {
  const removed = removedWorldViewIds(storage);
  const untouched = (item: WorldScene) => {
    const original = changes.bases?.get(item.id);
    return !removed.has(item.id) && (!original || same(item, original));
  };
  const lost = new Map(changes.unavailable?.map(item => [item.id, item.revision]));
  const next = current.filter(view => lost.get(view.id) !== worldViewChangedAt(view) || !untouched(view));
  for (const remote of changes.updated) {
    const index = next.findIndex(view => view.id === remote.id);
    const old = next[index];
    if (!old || !untouched(old) || worldViewChangedAt(remote) <= worldViewChangedAt(old)) continue;
    next[index] = remote;
    if (!fits(next)) next[index] = old;
  }
  for (const view of changes.added) {
    if (next.length >= WORLD_SCENE_LIMIT) break;
    if (removed.has(view.id) || next.some(item => item.id === view.id)) continue;
    next.push(view);
    if (!fits(next)) next.pop();
  }
  return next;
}

async function retireLegacy(deps: WorldViewDeps, id: string, signal?: AbortSignal) {
  return inDeliveryOrder(deps, async () => {
    signal?.throwIfAborted();
    const remaining = readIds(deps.storage, LEGACY_SENT_KEY);
    if (!remaining.has(id) || removedWorldViewIds(deps.storage).has(id)) return false;
    await withdrawSource(deps, legacyWorldViewSourceId(id), 'moved_to_saved_view_record');
    remaining.delete(id);
    writeIds(deps.storage, LEGACY_SENT_KEY, remaining);
    return true;
  });
}

/** A fresh, policy-checked canonical payload read *after* a confirmed withdrawal means another
 * surface restored the source. A list result begun before the withdrawal can never release it. */
async function recognizeRestores(deps: WorldViewDeps, before: Set<string>, views: Map<string, Canonical>, signal?: AbortSignal) {
  const restored = [...views.keys()].filter(id => {
    const prior = intent(before, id);
    return prior?.phase === 'removed' && prior.key !== id;
  });
  if (!restored.length) return;
  await underSceneLock(deps, () => {
    signal?.throwIfAborted();
    const sent = readIds(deps.storage, SENT_KEY);
    for (const id of restored) {
      if (!currentIntent(deps.storage, intent(before, id)!)) continue;
      const remote = views.get(id)!, base = receipt(sent, id);
      if (base.recordId && base.recordId !== remote.record.recordId) continue;
      if ((base.revision ?? -1) > worldViewChangedAt(remote.scene)) continue;
      markIntent(deps.storage, id);
    }
  });
}

export async function reconcileWorldViews(input: WorldScene[], deps: WorldViewDeps = worldViewDeps(), signal?: AbortSignal) {
  const { storage } = deps;
  const before = readIds(storage, REMOVED_KEY);
  let failed = await resumeInterrupted(deps, signal);
  const local = input.slice(0, WORLD_SCENE_LIMIT);
  const catalog = await retainedViews(deps, local, signal);
  signal?.throwIfAborted();
  await recognizeRestores(deps, before, catalog.views, signal);
  failed += catalog.failed.size;
  const bases = new Map(local.map(view => [view.id, view]));
  const conflicts: WorldViewConflict[] = [], confirmed: WorldScene[] = [];
  const unavailableViews: UnavailableView[] = [];
  const retry: WorldScene[] = [], migrate: string[] = [], updated: WorldScene[] = [], added: WorldScene[] = [], overflow: WorldScene[] = [];
  await inDeliveryOrder(deps, async () => {
    signal?.throwIfAborted();
    const sent = readIds(storage, SENT_KEY);
    // Hash the opening's exact rows before taking the short scene lock. The delivery
    // lock protects the receipts, but another renderer can still edit a row here.
    const routes = await Promise.all(local.map(view => {
      const remote = catalog.views.get(view.id);
      return remote && direction(view, remote, receipt(sent, view.id));
    }));
    await underSceneLock(deps, () => {
      signal?.throwIfAborted();
      const legacy = readIds(storage, LEGACY_SENT_KEY), removed = readIds(storage, REMOVED_KEY);
      const live = readWorldScenes(storage), current = new Map(live.map(view => [view.id, view]));
      const accepted: Canonical[] = [], incoming: WorldScene[] = [], missing: WorldScene[] = [];
      for (const [index, view] of local.entries()) {
        const { id } = view, revision = worldViewChangedAt(view), source = worldViewSourceId(id);
        const lifecycle = intent(removed, id);
        if (lifecycle && lifecycle.phase !== 'restoring') continue;
        const latest = current.get(id);
        // Never give an intervening edit the digest of a version it did not see.
        if (!latest || !same(latest, view)) continue;
        const known = receipt(sent, id), remote = catalog.views.get(id);
        if (!remote) {
          if (lifecycle) continue;
          if (catalog.failed.has(source) || catalog.absent.has(source)) {
            markIssue(storage, id, 'unavailable');
            if (catalog.absent.has(source)) {
              if (known.revision === revision && known.pending === undefined) unavailableViews.push({ id, revision });
              else failed++;
            }
          } else if (!known.sent || (!known.recordId && known.pending !== undefined && known.pending < revision)) retry.push(view);
          continue;
        }
        const route = routes[index];
        if (route === 'conflict') {
          conflicts.push({ local: view, memory: remote.scene, record: remote.record });
          markIssue(storage, id, 'conflict');
        } else if (route === 'stale') {
          markIssue(storage, id, 'unavailable');
          failed++;
        } else if (!lifecycle) {
          if (route === 'memory') incoming.push(remote.scene);
          else {
            accepted.push(remote);
            if (route === 'local' && (known.pending ?? -1) < revision) retry.push(view);
            if (route === 'matching' && legacy.has(id)) migrate.push(id);
          }
        }
      }
      for (const { scene, record, digest } of catalog.views.values()) {
        if (removed.has(scene.id) || bases.has(scene.id) || current.has(scene.id)) continue;
        const known = receipt(sent, scene.id), revision = worldViewChangedAt(scene);
        if ((known.recordId && known.recordId !== record.recordId) || (known.revision ?? -1) > revision
          || (known.pending ?? -1) > revision || (known.revision === revision && known.digest && known.digest !== digest)) {
          failed++;
          continue;
        }
        missing.push(scene);
      }
      const merged = mergeReconciledWorldViews(live, { added: missing, updated: incoming, unavailable: unavailableViews, bases }, storage);
      for (const scene of [...incoming, ...missing]) {
        if (!merged.includes(scene)) {
          overflow.push(scene);
          if (bases.has(scene.id)) markIssue(storage, scene.id, 'unavailable');
          continue;
        }
        const existing = bases.has(scene.id);
        (existing ? updated : added).push(scene);
        accepted.push(catalog.views.get(scene.id)!);
        if (legacy.has(scene.id)) migrate.push(scene.id);
      }
      // Persist the exact cache first. A failed write must leave its previous receipt
      // intact. Both locks remain held until the confirmation is durable too.
      if (merged.length !== live.length || merged.some((scene, index) => scene !== live[index])) {
        mutateWorldScenes(storage, latest => {
          if (JSON.stringify(latest) !== JSON.stringify(live)) throw Error(changed);
          return merged;
        });
      }
      noteConfirmed(storage, accepted);
      for (const item of accepted) {
        const current = merged.find(view => view.id === item.scene.id);
        if (current && same(current, item.scene) && !worldViewPending(storage, current)) confirmed.push(current);
      }
    });
  });
  let sent = 0, moved = 0;
  for (const id of migrate) {
    signal?.throwIfAborted();
    try { if (await retireLegacy(deps, id, signal)) moved++; } catch { failed++; }
  }
  for (const scene of retry) {
    signal?.throwIfAborted();
    try { await retainWorldView(scene, deps, signal); sent++; } catch { failed++; }
  }
  signal?.throwIfAborted();
  const operations = readIds(storage, REMOVED_KEY);
  const interruptedRestores = [...operations].filter(id => validId(id) && !bases.has(id) && intent(operations, id)?.phase === 'restoring');
  const olderRemovals = [...operations].filter(id => validId(id) && !bases.has(id) && intent(operations, id)?.key === id)
    .map(id => ({ id, name: catalog.views.get(id)?.scene.name }));
  return {
    added, updated, unavailable: unavailableViews, bases, conflicts, confirmed, overflow, interruptedRestores, olderRemovals,
    notListed: overflow.length + catalog.deferred, sent, moved, failed,
  };
}
