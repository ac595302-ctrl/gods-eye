import { useEffect, useRef, useState } from 'react';
import { startVisibilityOwnedInterval } from '../../../utils/visibilityScheduler';
import { useScreenShown } from '../../../platform/sessions/screenShown';
import type { MapLayerHealth } from './layerRegistry';
import { MapLayerRequestError } from './layerAdapters';
import { KeptAnswers } from './keptAnswers';
import { MAP_LAYER_PERSISTED_MAX_AGE_MS, readPersistedLayerSnapshot, supersededLayerRead, writePersistedLayerSnapshot } from './mapLayerSnapshotStore';

/** The last successful result per layer and scope. Turning a layer back on (or reopening World Map)
 * shows it at once, labelled with its time, while the refresh runs. It is a bounded UI projection of
 * provider responses, never a research record; old entries are dropped and a snapshot is never
 * reported as live. This in-memory copy serves the session; mapLayerSnapshotStore keeps a bounded
 * copy on disk so the first load after a restart is instant too. At most 16 and 12 MB, for as long as World Map is open. */
export const MAP_LAYER_SNAPSHOT_MAX_AGE_MS = 30 * 60_000;
const snapshots = new KeptAnswers<{ value: unknown; count: number; updatedAt: number; requestedAt?: number }>(16, 12 * 1024 * 1024);
export function rememberMapLayerSnapshot(key: string, value: unknown, count: number, updatedAt: number, requestedAt?: number) {
  if (supersededLayerRead(snapshots.get(key), updatedAt, requestedAt)) return;
  snapshots.set(key, { value, count, updatedAt, requestedAt });
}
export function recallMapLayerSnapshot(key: string, now = Date.now(), maxAgeMs = MAP_LAYER_SNAPSHOT_MAX_AGE_MS) {
  const entry = snapshots.get(key);
  if (!entry) return null;
  if (entry.updatedAt > now + 60_000 || now - entry.updatedAt >= maxAgeMs) { snapshots.delete(key); return null; }
  return entry;
}
export const clearMapLayerSnapshots = () => snapshots.clear();
const snapshotTime = (at: number) => new Date(at).toDateString() === new Date().toDateString()
  ? new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  : new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** One cancellable owner per mounted layer. A disabled layer never fetches and
 * obsolete results cannot publish. Keep permitted last-good data on failure. */
export function useMapLayerRequest<T>({ id, enabled, paused = false, scope = '', refreshMs = 240_000, timeoutMs = 30_000, retryBaseMs = 30_000, load, onHealth, onData, onRestore, count, reconcile, incomplete, receiptOf, deferFirstRead = false, deferredStartDelayMs = 0 }: {
  id: string; enabled: boolean; scope?: string; refreshMs?: number; timeoutMs?: number; load(signal: AbortSignal): Promise<T>;
  /** Temporarily revalidate a still-enabled scope without discarding its retry state. */
  paused?: boolean;
  /** Hold the initially enabled scope at opening. Explicit layer or scope changes read as usual. */
  deferFirstRead?: boolean;
  /** Spread the first eligible reads across a short interval after their opening hold ends. */
  deferredStartDelayMs?: number;
  onHealth?(id: string, health: MapLayerHealth): void;
  /** Keep the original receipt time and request state when projecting a retained response. */
  onData?(value: T, receipt: MapLayerHealth & { updatedAt: number }, origin: 'cache' | 'request'): void;
  /** Restore adapter UI state from an already projected receipt, without a second observation. */
  onRestore?(value: T, receipt: MapLayerHealth & { updatedAt: number }): void;
  count(value: T): number;
  /** Proxy-backed layers keep their provider receipt across cache hits and reopens. */
  receiptOf?(value: T): Pick<MapLayerHealth, 'aircraftSample' | 'message'> & {updatedAt: number; state?: 'partial'};
  reconcile?(incoming: T, previous: T | null): T;
  /** An answer that arrived with some sources failed (a provider group, a district): retried sooner, like a failure. */
  incomplete?(value: T): boolean;
  /** First quick retry after a failed or incomplete read; then twice that, then four times, then the usual refresh. */
  retryBaseMs?: number;
}) {
  const [data, setData] = useState<T | null>(null);
  const shown = useScreenShown(), key = `${id}\u0000${scope}`, keptMs = Math.max(MAP_LAYER_SNAPSHOT_MAX_AGE_MS, refreshMs);
  const [ownerKey, setOwnerKey] = useState(key);
  if (ownerKey !== key) {
    setOwnerKey(key);
    if (data !== null) setData(null);
  }
  // The kept copy belongs to the same picture in which the layer goes on, not to the one after it.
  if (enabled && data === null && ownerKey === key) { const kept = recallMapLayerSnapshot(key, Date.now(), keptMs); if (kept?.value != null) setData(kept.value as T); }
  const snapshot = useRef<T | null>(null);
  // Pausing releases the timer but does not reset a provider's retry pace.
  // Scope changes and explicit off/on changes start a new acquisition.
  const retry = useRef<{ key: string; at: number; count: number } | null>(null);
  const lastHealth = useRef<{ key: string; value: MapLayerHealth } | null>(null);
  const restingKey = useRef<string | null>(null);
  const initialKey = useRef(enabled ? key : null);
  if (!enabled || key !== initialKey.current) initialKey.current = null;
  const firstReadHeld = deferFirstRead && initialKey.current === key;
  const pendingStart = useRef<(() => void) | null>(null);
  const options = useRef({ load, onHealth, onData, onRestore, count, reconcile, incomplete, receiptOf, firstReadHeld, deferredStartDelayMs });
  options.current = { load, onHealth, onData, onRestore, count, reconcile, incomplete, receiptOf, firstReadHeld, deferredStartDelayMs };
  useEffect(() => {
    const isHidden = () => document.visibilityState === 'hidden';
    if (!enabled || retry.current?.key !== key) retry.current = null;
    if (!enabled) { restingKey.current = null; lastHealth.current = null; options.current.onHealth?.(id, { state: 'idle' }); return; }
    // The map rests out of sight: its layers keep what they show and ask nothing until it is back.
    if (!shown || paused) { restingKey.current = key; return; }
    const resuming = restingKey.current === key;
    restingKey.current = null;
    let disposed = false;
    let controller: AbortController | null = null;
    let lastCount = 0;
    let updatedAt: number | undefined;
    let resumeNeeded = false;
    let fromSnapshot = false, failedOnce = false;
    const report = (health: MapLayerHealth) => {
      lastHealth.current = { key, value: health };
      options.current.onHealth?.(id, health);
    };
    // A failed or incomplete read (one slow moment, such as the server's first checkpoint after an install, can time
    // out every provider at once) is retried after 30 s, 60 s and 120 s before the usual refresh takes over; never
    // while the view is hidden (read() returns at once then).
    let quickRetries = retry.current?.count ?? 0, retryTimer = 0;
    const retrySoon = () => {
      if (disposed) return;
      if (quickRetries >= 3) {
        retry.current = { key, at: Date.now() + refreshMs, count: quickRetries };
        return;
      }
      const delay = Math.min(refreshMs, retryBaseMs * 2 ** quickRetries);
      quickRetries++;
      retry.current = { key, at: Date.now() + delay, count: quickRetries };
      window.clearTimeout(retryTimer);
      retryTimer = window.setTimeout(() => void read(), delay);
    };
    // A layer that refreshes rarely (orbital elements: every two hours) keeps its snapshot as long.
    const remembered = recallMapLayerSnapshot(key, Date.now(), keptMs);
    const sameSnapshot = resuming && snapshot.current === remembered?.value;
    snapshot.current = null;
    let expiry = 0;
    const expire = () => {
      if (!updatedAt || !options.current.receiptOf) return;
      window.clearTimeout(expiry);
      expiry = window.setTimeout(() => {
        if (disposed) return;
        snapshot.current = null;
        lastCount = 0; updatedAt = undefined;
        setData(null);
        report({ state: 'error', message: 'Snapshot expired. Waiting for an updated position.' });
      }, Math.max(0, updatedAt + keptMs - Date.now()));
    };
    const retaining = (status: MapLayerHealth): MapLayerHealth => {
      const source = updatedAt && snapshot.current ? options.current.receiptOf?.(snapshot.current) : null;
      if (!source) return status;
      return { ...source, ...status, retained: true, message: [source.message, status.message].filter(Boolean).join(' ') };
    };
    let due = 0;
    if (remembered) {
      const value = remembered.value as T;
      lastCount = remembered.count; updatedAt = remembered.updatedAt; fromSnapshot = true;
      snapshot.current = value;
      setData(value);
      // A copy younger than the layer's own pace is what the layer would show anyway: the next read keeps that pace.
      if (!options.current.incomplete?.(value)) due = remembered.updatedAt + refreshMs - Date.now();
      const receipt: MapLayerHealth & { updatedAt: number } = { state: due > 0 ? (lastCount ? 'ready' : 'empty') : 'loading',
        count: lastCount, updatedAt, ...options.current.receiptOf?.(value),
        ...(due <= 0 && options.current.receiptOf && { retained: true }) };
      // The same mounted layer already projected and journaled this exact
      // answer. Resuming does not make a new observation. Restore a fresh
      // receipt on a real reopen, a scope change or a new provider sample.
      const awaitingRetry = retry.current && retry.current.at > Date.now();
      if (sameSnapshot && options.current.receiptOf) {
        // Keep a failed or partial acquisition visible through the scheduled
        // retry. The cached receipt cannot clear that status or become a new observation.
        const previous = lastHealth.current?.key === key ? lastHealth.current.value : undefined;
        const restored = previous && (retry.current || due > 0) ? { ...previous, updatedAt } : receipt;
        report(restored);
        options.current.onRestore?.(value, restored);
      } else if (!sameSnapshot || (due <= 0 && !awaitingRetry)) {
        if (due > 0 || options.current.receiptOf) report(receipt);
        options.current.onData?.(value, receipt, 'cache');
      }
      expire();
    } else {
      // The expiry timer is retired with the screen. An expired same-key answer
      // cannot outlive a pause by remaining in React while a retry fails.
      if (options.current.receiptOf) setData(null);
      // After a restart: the last response kept on disk, unless a live answer has already arrived.
      void readPersistedLayerSnapshot<T>(key, options.current.receiptOf ? keptMs : Math.max(MAP_LAYER_PERSISTED_MAX_AGE_MS, refreshMs)).then(stored => {
        if (!stored || disposed || updatedAt !== undefined) return;
        lastCount = stored.count; updatedAt = stored.updatedAt; fromSnapshot = true;
        snapshot.current = stored.value;
        rememberMapLayerSnapshot(key, stored.value, stored.count, stored.updatedAt, stored.requestedAt);
        setData(stored.value);
        expire();
        const receipt: MapLayerHealth & { updatedAt: number } = failedOnce
          ? { state: 'error', count: lastCount, updatedAt, message: `Refresh failed · showing last successful snapshot from ${snapshotTime(stored.updatedAt)}.` }
          : { state: 'loading', count: lastCount, updatedAt, message: `Showing snapshot from ${snapshotTime(stored.updatedAt)} · ${options.current.firstReadHeld ? 'waiting for the map' : 'refreshing'}` };
        const retained = { ...retaining(receipt), updatedAt };
        report(retained);
        options.current.onData?.(stored.value, retained, 'cache');
      });
    }
    const read = async () => {
      if (disposed || isHidden()) return;
      if (controller) { if (controller.signal.aborted) resumeNeeded = true; return; }
      resumeNeeded = false;
      controller = new AbortController();
      const current = controller;
      const requestedAt = options.current.receiptOf ? performance.timeOrigin + performance.now() : undefined;
      const timeout = window.setTimeout(() => current.abort(new Error('Layer request timed out.')), timeoutMs);
      if (!updatedAt || !options.current.receiptOf) report({ state: 'loading', count: lastCount, updatedAt, ...(fromSnapshot && updatedAt ? { message: `Showing snapshot from ${snapshotTime(updatedAt)} · refreshing` } : {}) });
      try {
        const incoming = await options.current.load(current.signal);
        if (disposed || current.signal.aborted) return;
        const value = options.current.reconcile ? options.current.reconcile(incoming, snapshot.current) : incoming;
        const source = options.current.receiptOf?.(value);
        if (source && updatedAt && snapshot.current && source.updatedAt < updatedAt) {
          report(retaining({ state: 'partial', updatedAt, count: lastCount,
            message: 'An older reply arrived. Kept the more recent snapshot.' }));
          return;
        }
        const received = source?.updatedAt ?? Date.now();
        const count = options.current.count(value);
        if (source) {
          // A corrected aircraft position may have the same provider time.
          // Compare in the durable owner too, in case a different window
          // completed a newer request while this read was in flight.
          const result = await writePersistedLayerSnapshot(key, value, count, received, requestedAt);
          if (disposed || current.signal.aborted) return;
          const sameWindow = recallMapLayerSnapshot(key, Date.now(), keptMs);
          if (result === 'superseded' || supersededLayerRead(sameWindow, received, requestedAt)) {
            const kept = result === 'superseded' ? await readPersistedLayerSnapshot<T>(key, keptMs) : sameWindow;
            if (disposed || current.signal.aborted) return;
            if (!kept || !supersededLayerRead(kept, received, requestedAt)) throw Error('Refresh the layer for the latest snapshot.');
            const latest = kept.value as T;
            lastCount = kept.count; updatedAt = kept.updatedAt; fromSnapshot = true;
            snapshot.current = latest;
            rememberMapLayerSnapshot(key, latest, lastCount, updatedAt, kept.requestedAt);
            expire();
            setData(latest);
            const receipt = { ...retaining({state:'partial', count:lastCount, message:'Showing a more recent snapshot from another view.'}), updatedAt };
            report(receipt);
            options.current.onData?.(latest, receipt, 'cache');
            return;
          }
        } else void writePersistedLayerSnapshot(key, value, count, received);
        lastCount = count;
        updatedAt = received; fromSnapshot = false;
        expire();
        snapshot.current = value;
        rememberMapLayerSnapshot(key, value, lastCount, updatedAt, requestedAt);
        setData(value);
        const receipt: MapLayerHealth & { updatedAt: number } = { state: lastCount ? 'ready' : 'empty', count: lastCount, updatedAt, ...source };
        report(receipt);
        options.current.onData?.(value, receipt, 'request');
        if (options.current.incomplete?.(value)) retrySoon();
        else { retry.current = null; quickRetries = 0; }
      } catch (error) {
        if (!disposed && !(current.signal.aborted && isHidden())) { failedOnce = true; retrySoon(); }
        if (!disposed && !(current.signal.aborted && isHidden())) report(retaining({ state: error instanceof MapLayerRequestError ? error.state : 'error', count: lastCount, updatedAt, message: updatedAt ? `Refresh failed · showing last successful snapshot from ${snapshotTime(updatedAt)}.` : error instanceof Error ? error.message : 'Layer unavailable.' }));
      } finally {
        window.clearTimeout(timeout);
        if (controller === current) controller = null;
        if (resumeNeeded && !disposed) void read();
      }
    };
    // One clock per layer: it starts with the first read, so a copy that is still good is not read twice.
    let scheduler: ReturnType<typeof startVisibilityOwnedInterval> | null = null;
    const begin = () => {
      if (disposed) return;
      if (options.current.firstReadHeld) {
        pendingStart.current = () => {
          if (!disposed) retryTimer = window.setTimeout(begin, options.current.deferredStartDelayMs);
        };
        report(retaining({ state: 'loading', count: lastCount, updatedAt,
          message: updatedAt ? `Showing snapshot from ${snapshotTime(updatedAt)} · waiting for the map` : 'Waiting for the map to open.' }));
        return;
      }
      void read();
      scheduler = startVisibilityOwnedInterval(read, refreshMs);
    };
    // A partial answer must keep its partial status while waiting. Do not
    // derive readiness or a new timestamp from the delay itself.
    if (retry.current) due = retry.current.at - Date.now();
    if (due > 0) retryTimer = window.setTimeout(begin, due); else begin();
    // Do not leave a hidden tab's provider request running. Visibility resume
    // remains scheduler-owned, so returning does not create duplicate reads.
    const onVisibility = () => {
      if (isHidden()) {
        controller?.abort();
        options.current.onHealth?.(id, retaining({ state: 'idle', count: lastCount, updatedAt, message: 'Refresh paused while this tab is hidden.' }));
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      disposed = true;
      pendingStart.current = null;
      scheduler?.stop();
      window.clearTimeout(expiry);
      window.clearTimeout(retryTimer);
      controller?.abort();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [id, enabled, paused, scope, refreshMs, timeoutMs, retryBaseMs, shown]);
  // Release just this request. Its owner also cancels the stagger timer when the scope retires.
  useEffect(() => {
    if (firstReadHeld) return;
    const begin = pendingStart.current;
    pendingStart.current = null;
    begin?.();
  }, [firstReadHeld]);
  // Timer callbacks may be throttled in a hidden window. Fail closed in the
  // very first frame, before effects run, when re-entering the same layer.
  const clock = data && receiptOf ? receiptOf(data).updatedAt : undefined;
  if (!enabled || paused || ownerKey !== key || (clock !== undefined && (!Number.isFinite(clock) || Date.now() - clock >= keptMs))) return null;
  return data;
}
