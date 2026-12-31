import { changedPublication, newSituationMarks, needsPublication } from '../contracts/situationChecks';
import { currentMapArticles } from '../../report-studio/runtime/reportArticles';
import { useCallback, useSyncExternalStore } from 'react';
import { useScreenShown } from '../../../platform/sessions/screenShown';
import { MEMORY_ADAPTER_CHANGED } from '../../../platform/memory/adapter/memoryAdapterClient';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import type { MapSituationPin } from '../../../shared/mapResearch';
import { commitWorldScenes, readWorldScenes, subscribeWorldScenes, withSituationWatch, worldSceneChangedAt, type WorldScene } from './worldScenes';
import { assertWorldViewEditable, confirmWorldView, removedWorldViewIds, retainWorldView, worldViewPending, worldViewSourceId } from './worldViewsMemory';
import { invalidatedSources, isSeenMedia, listenForMemoryChanges } from '../../unified-memory/runtime/worldMemoryInvalidation';
import { MEMORY_DELIVERY_STATE_EVENT, type MemoryDeliveryState } from '../../unified-memory/runtime/memoryDeliveryState';
import { MAX_VERIFIED_ITEMS, situationWatchSchema, type SituationWatch } from './situation';

/** A device preference only. The actual watch always comes from the current saved view. */
export const ACTIVE_SITUATION_KEY = 'world-map-active-situation-v1';
type SceneStorage = Pick<Storage, 'getItem' | 'setItem'>;
type Snapshot = { scene: WorldScene | null; focus: boolean; issue?: string; checking?: boolean; pending?: boolean; confirmed?: boolean; pin?: MapSituationPin };
const empty: Snapshot = { scene: null, focus: true };
let snapshot: Snapshot | undefined;
// Only a successful read during this selection can unlock a newly mounted secondary surface.
let checkedSelection: { scene: WorldScene; pin?: MapSituationPin } | undefined;
// A result that began before an invalidation cannot confirm the current selection.
let confirmationGeneration = 0;
const listeners = new Set<() => void>();
const hosts = new Map<Document, number>();
let visible = false;
let stopReceiving: (() => void) | undefined;

function selection(storage: SceneStorage) {
  const value = JSON.parse(storage.getItem(ACTIVE_SITUATION_KEY) ?? 'null');
  return { id: typeof value?.id === 'string' ? value.id : '', focus: value?.focus !== false };
}

function read(): Snapshot {
  try {
    const { id, focus } = selection(localStorage);
    if (!id || removedWorldViewIds(localStorage).has(id)) return empty;
    const scene = readWorldScenes(localStorage).find(item => item.id === id && item.watch);
    if (!scene) return empty;
    try {
      assertWorldViewEditable(scene, localStorage);
      const pending = worldViewPending(localStorage, scene);
      const confirmed = !pending && checkedSelection?.scene.id === id && JSON.stringify(checkedSelection.scene) === JSON.stringify(scene);
      return { scene, focus, pending, confirmed, pin: confirmed ? checkedSelection?.pin : undefined };
    } catch (error) {
      return { scene, focus, issue: error instanceof Error ? error.message : 'Check Situations before continuing.' };
    }
  } catch {
    return empty;
  }
}

function publish(next: Snapshot) {
  if (snapshot && JSON.stringify(snapshot) === JSON.stringify(next)) return;
  snapshot = next;
  listeners.forEach(listener => listener());
}

let checking: AbortController | undefined;
let scheduled: number | undefined;
let background: number | undefined;
let lastCheck = 0;
let checkAgain = false;
let unscopedBurstStarted = 0;
let unscopedImmediateChecks = 0;
const confirmationWaits = [500, 1_500, 3_000] as const;
let confirmationAttempts = 0;

function cancelCheck() {
  checking?.abort();
  checking = undefined;
  if (scheduled !== undefined) window.clearTimeout(scheduled);
  if (background !== undefined) window.clearTimeout(background);
  background = undefined;
  lastCheck = 0;
  unscopedBurstStarted = 0;
  unscopedImmediateChecks = 0;
  confirmationAttempts = 0;
  scheduled = undefined;
  checkAgain = false;
}

function refresh() {
  const next = read(), switched = snapshot?.scene?.id !== next.scene?.id;
  const changed = next.scene && snapshot?.scene && (worldSceneChangedAt(next.scene) !== worldSceneChangedAt(snapshot.scene)
    || (snapshot.pending && !next.pending) || (snapshot.issue && !next.issue));
  if (switched) cancelCheck();
  if (changed || !next.pending) confirmationAttempts = 0;
  if (switched || !next.confirmed) checkedSelection = undefined;
  publish(checking && next.scene ? { ...next, checking: true } : next);
  if ((switched || changed) && next.scene && listeners.size && (!checking || next.pending)) scheduleCheck();
}

/** On mount, selection, visibility and Memory invalidation, check the selected source alone.
 * Coalesce notification bursts. A late response for A cannot publish its result over B. */
function scheduleCheck(delay = 180) {
  if (scheduled !== undefined || !snapshot?.scene || !visible) return;
  if (checking) { checkAgain = true; return; }
  if (background !== undefined) window.clearTimeout(background);
  background = undefined;
  scheduled = window.setTimeout(() => {
    scheduled = undefined;
    const selected = read(), id = selected.scene?.id;
    if (!id || !listeners.size) return;
    const controller = new AbortController();
    lastCheck = Date.now();
    checking = controller;
    publish({ ...selected, checking: true });
    void revalidateActiveSituation(id, controller.signal, delay === 0).catch(() => {
      // Unavailable and conflicting revisions are recorded against the affected view only.
    }).finally(() => {
      if (checking !== controller) return;
      checking = undefined;
      refresh();
      if (checkAgain) { checkAgain = false; scheduleCheck(); }
      // A just-staged local save can miss the invalidation while the catalog read is
      // in flight. Retry only this selection, with a small fixed budget per local edit.
      else if (snapshot?.pending && listeners.size && confirmationAttempts < confirmationWaits.length) {
        if (background !== undefined) window.clearTimeout(background);
        background = window.setTimeout(() => {
          background = undefined;
          if (snapshot?.pending) scheduleCheck();
        }, confirmationWaits[confirmationAttempts++]);
      }
    });
  }, delay);
}

// Bulk ingestion invalidates unrelated records. Keep at most one trailing check per
// 15 seconds. A selection, foreground change or explicit Refresh always gets priority.
function scheduleBackgroundCheck() {
  if (background !== undefined || scheduled !== undefined || !snapshot?.scene || !visible) return;
  const observed = lastCheck;
  background = window.setTimeout(() => {
    background = undefined;
    if (lastCheck === observed) scheduleCheck();
  }, Math.max(0, 15_000 - (Date.now() - lastCheck)));
}

function invalidateSituation(event: Event) {
  if (isSeenMedia(event)) return;
  const sources = invalidatedSources(event), id = snapshot?.scene?.id;
  if (sources && id && !sources.includes(worldViewSourceId(id))) return;
  confirmationGeneration++;
  checkedSelection = undefined;
  refresh();
  if (sources) scheduleCheck();
  else {
    const now = Date.now();
    if (now - unscopedBurstStarted >= 15_000) { unscopedBurstStarted = now; unscopedImmediateChecks = 0; }
    // An unknown change during an exact read invalidates that read. Permit a
    // small immediate follow-up budget, then coalesce a sustained event stream.
    if (unscopedImmediateChecks++ < 3) scheduleCheck();
    else scheduleBackgroundCheck();
  }
}

function visibilityChanged() {
  const anyShown = [...hosts.keys()].some(doc => doc.visibilityState !== 'hidden');
  if (visible === anyShown) return;
  visible = anyShown;
  if (!visible) cancelCheck();
  confirmationGeneration++;
  checkedSelection = undefined;
  refresh();
  // A restored selection needs its first exact read ahead of unattended map
  // acquisition. Later change notifications still coalesce in scheduleCheck.
  if (visible) scheduleCheck(0);
}

// A batch can contain another slow source after this one. Wake a pending watch as
// soon as its own write commits instead of waiting for the whole batch or a timer.
function deliveryChanged(event: Event) {
  const detail = (event as CustomEvent<{ sourceId?: string } & MemoryDeliveryState>).detail;
  if (snapshot?.pending && snapshot.scene && detail?.phase === 'committed' && detail.sourceId === worldViewSourceId(snapshot.scene.id)) {
    scheduleCheck();
  }
}

/** Shared refresh entry for the map and the Command Center widget. */
export function requestSituationCheck() {
  if (listeners.size) scheduleCheck();
}

const onStorage = (event: StorageEvent) => { if (event.key === ACTIVE_SITUATION_KEY) refresh(); };
let unsubscribeScenes: (() => void) | undefined;

function subscribe(listener: () => void, host?: Document) {
  if (!listeners.size) {
    window.addEventListener('storage', onStorage);
    window.addEventListener('world-memory:invalidated', invalidateSituation);
    window.addEventListener(MEMORY_ADAPTER_CHANGED, invalidateSituation);
    window.addEventListener(MEMORY_DELIVERY_STATE_EVENT, deliveryChanged);
    stopReceiving = listenForMemoryChanges();
    unsubscribeScenes = subscribeWorldScenes(refresh);
    // Changes between React's first read and subscription must be visible on its consistency check.
    snapshot = read();
  }
  listeners.add(listener);
  if (host) {
    hosts.set(host, (hosts.get(host) ?? 0) + 1);
    host.addEventListener('visibilitychange', visibilityChanged);
    visibilityChanged();
  }
  return () => {
    listeners.delete(listener);
    if (host) {
      const remaining = (hosts.get(host) ?? 1) - 1;
      if (remaining) hosts.set(host, remaining);
      else {
        host.removeEventListener('visibilitychange', visibilityChanged);
        hosts.delete(host);
        visibilityChanged();
      }
    }
    if (!listeners.size) {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('world-memory:invalidated', invalidateSituation);
      window.removeEventListener(MEMORY_ADAPTER_CHANGED, invalidateSituation);
      window.removeEventListener(MEMORY_DELIVERY_STATE_EVENT, deliveryChanged);
      stopReceiving?.(); stopReceiving = undefined;
      cancelCheck();
      checkedSelection = undefined;
      unsubscribeScenes?.();
      unsubscribeScenes = undefined;
      snapshot = undefined;
    }
  };
}

const current = () => snapshot ??= read();
export function useActiveSituation(): Snapshot {
  const owner = useOwnerWindow(), shown = useScreenShown();
  const subscribeHere = useCallback((listener: () => void) => subscribe(listener, shown ? owner.document : undefined), [owner, shown]);
  return useSyncExternalStore(subscribeHere, current, () => empty);
}
export function activeSituation(): Snapshot { return read(); }

export async function revalidateActiveSituation(expectedId: string, signal?: AbortSignal, opening = false): Promise<WorldScene> {
  const before = read().scene;
  if (!before?.watch || before.id !== expectedId) throw Error('The watched situation changed. Open Situations to review it.');
  const generation = confirmationGeneration;
  const { scene: checked, pin } = await confirmWorldView(before, signal, undefined, opening);
  signal?.throwIfAborted();
  const latest = read();
  if (latest.issue) throw Error(latest.issue);
  if (generation !== confirmationGeneration || latest.scene?.id !== expectedId || JSON.stringify(latest.scene) !== JSON.stringify(checked)) {
    throw Error('The watched situation changed. Review its latest version before continuing.');
  }
  if (latest.pending) throw Error('This situation is waiting for Unified Memory. Open Situations to review or retry its saved changes.');
  if (listeners.size) {
    checkedSelection = {scene:latest.scene, pin};
    if (!checking) refresh();
  }
  return latest.scene;
}

/** A delayed focus or stop action belongs to the situation the operator was looking at. Do not reinstate an
 * obsolete snapshot, or claim that a blocked storage write changed the selection in every window. */
function select(id: string | null, focus: boolean, expectedId?: string): boolean {
  try {
    if (expectedId !== undefined && selection(localStorage).id !== expectedId) {
      refresh();
      return false;
    }
    const scene = id ? readWorldScenes(localStorage).find(item => item.id === id && item.watch) : null;
    if (id && !scene) {
      refresh();
      return false;
    }
    if (scene) assertWorldViewEditable(scene, localStorage);
    localStorage.setItem(ACTIVE_SITUATION_KEY, JSON.stringify(scene ? { id: scene.id, focus } : null));
    refresh();
    return true;
  } catch {
    refresh();
    return false;
  }
}

export function watchSituation(scene: WorldScene | null, expectedId?: string) {
  if (scene && !scene.watch) return false;
  return select(scene?.id ?? null, true, expectedId);
}

export function focusSituation(focus: boolean, expectedId = current().scene?.id) {
  return !!expectedId && select(expectedId, focus, expectedId);
}

type Edit = (watch: SituationWatch) => SituationWatch;

/** Compute the edit under the same lock as save, removal and undo. A waiting edit must not reactivate a stopped
 * situation or erase a second window's newer answer. */
export async function commitSituationChange(
  storage: SceneStorage, locks: Pick<LockManager, 'request'> | undefined, id: string, change: Edit,
  expected?: { scene: WorldScene; isCurrent(): boolean },
): Promise<WorldScene> {
  const saved = await commitWorldScenes(storage, list => {
    if (selection(storage).id !== id) throw Error('The watched situation changed. Check the current situation and try again.');
    const index = list.findIndex(item => item.id === id);
    const scene = list[index];
    if (!scene?.watch) throw Error('This situation is no longer saved.');
    assertWorldViewEditable(scene, storage);
    if (expected && (!expected.isCurrent() || worldViewPending(storage, scene) || JSON.stringify(scene) !== JSON.stringify(expected.scene))) {
      throw Error('The situation changed or is waiting for Unified Memory. Review it before editing.');
    }
    const next = change(situationWatchSchema.parse(scene.watch));
    const previous = scene.watch.verified;
    if (previous.length === MAX_VERIFIED_ITEMS && next.verified.some(mark => !previous.some(old => old.id === mark.id))) {
      throw Error(`This situation holds ${MAX_VERIFIED_ITEMS} verified items. Clear a mark before adding another.`);
    }
    list[index] = withSituationWatch(scene, next);
    return list;
  }, locks);
  return saved.find(item => item.id === id)!;
}

/** A successful local edit is distinct from staging its source revision for Unified Memory. */
export async function changeSituation(change: Edit, expectedId = current().scene?.id, signal?: AbortSignal): Promise<{ memory: 'queued' | 'not-taken' }> {
  if (!expectedId) throw Error('No situation is being watched.');
  const selected = read();
  if (!selected.confirmed || selected.pending || selected.issue || selected.scene?.id !== expectedId) {
    throw Error('Check the saved situation in Unified Memory before editing.');
  }
  const checked = await revalidateActiveSituation(expectedId, signal);
  if (JSON.stringify(checked) !== JSON.stringify(selected.scene)) {
    throw Error('The situation changed. Review its latest version before editing.');
  }
  const generation = confirmationGeneration;
  const proposal = change(situationWatchSchema.parse(checked.watch));
  const added = newSituationMarks(checked.watch!.verified, proposal.verified).filter(needsPublication);
  let sourceChanged = false;
  const invalidate = (event: Event) => {
    const sources = invalidatedSources(event);
    if (!isSeenMedia(event) && (!sources || sources.some(id => id.startsWith('wm_news_')) ||
        (event as CustomEvent).detail?.kind === 'policy')) sourceChanged = true;
  };
  let next: WorldScene;
  if (added.length) window.addEventListener('world-memory:invalidated', invalidate);
  try {
    if (added.length) {
      const timeout = AbortSignal.timeout(12_000);
      const resolve = await currentMapArticles(added, signal ? AbortSignal.any([signal, timeout]) : timeout);
      if (sourceChanged || added.some(mark => !resolve(mark, mark.title))) throw Error(changedPublication);
    }
    next = await commitSituationChange(localStorage, navigator.locks, expectedId, () => proposal, {
      scene: checked,
      isCurrent: () => !signal?.aborted && !sourceChanged && generation === confirmationGeneration &&
        JSON.stringify(checkedSelection?.scene) === JSON.stringify(checked) &&
        checkedSelection?.pin?.version === selected.pin?.version,
    });
  } finally {
    if (added.length) window.removeEventListener('world-memory:invalidated', invalidate);
  }
  if (!listeners.size) snapshot = undefined;
  try {
    await retainWorldView(next);
    return { memory: 'queued' };
  } catch {
    return { memory: 'not-taken' };
  }
}
