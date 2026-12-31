/**
 * One explicit lifecycle for every capture headed to Unified Memory (owner, 20 Nov 2026).
 *
 *   staged ──► committed            (the server acknowledged the canonical write)
 *     │  ├──► held(reason)          (needs action: refused, too large, switched off…)
 *     │  ├──► superseded            (a newer version or a withdrawal replaced it)
 *     │  └──► cancelled             (the operator cancelled it)
 *     └──► staged(retrying)         (a transient failure; it stays staged)
 *
 * "Saved" may only be shown for `committed`. The delivery bridge is the only writer.
 */
export type MemoryDeliveryPhase = 'staged' | 'committed' | 'held' | 'superseded' | 'cancelled';
export interface MemoryDeliveryState { phase: MemoryDeliveryPhase; reason?: string; at: number }
export const MEMORY_DELIVERY_STATE_EVENT = 'world-memory:delivery-state';
const TERMINAL = new Set<MemoryDeliveryPhase>(['committed', 'held', 'superseded', 'cancelled']);
const LIMIT = 2000;
const states = new Map<string, MemoryDeliveryState>();

export function setMemoryDeliveryPhase(sourceId: string | undefined, phase: MemoryDeliveryPhase, reason?: string) {
  if (!sourceId) return;
  const state: MemoryDeliveryState = { phase, ...(reason ? { reason: reason.slice(0, 600) } : {}), at: Date.now() };
  states.delete(sourceId);
  states.set(sourceId, state);
  while (states.size > LIMIT) states.delete(states.keys().next().value!);
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(MEMORY_DELIVERY_STATE_EVENT, { detail: { sourceId, ...state } }));
}

export function memoryDeliveryState(sourceId: string): MemoryDeliveryState | undefined {
  return states.get(sourceId);
}

/** Resolves when this source reaches a terminal phase (committed, held, superseded, cancelled). */
export function waitForMemoryDelivery(sourceId: string, signal?: AbortSignal): Promise<MemoryDeliveryState> {
  const current = states.get(sourceId);
  if (current && TERMINAL.has(current.phase)) return Promise.resolve(current);
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') return reject(Error('Memory delivery is only observable in the app.'));
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<{ sourceId: string } & MemoryDeliveryState>).detail;
      if (detail?.sourceId !== sourceId || !TERMINAL.has(detail.phase)) return;
      cleanup(); resolve({ phase: detail.phase, ...(detail.reason ? { reason: detail.reason } : {}), at: detail.at });
    };
    const abort = () => { cleanup(); reject(signal?.reason ?? Error('Stopped waiting for Memory.')); };
    const cleanup = () => { window.removeEventListener(MEMORY_DELIVERY_STATE_EVENT, listener); signal?.removeEventListener('abort', abort); };
    window.addEventListener(MEMORY_DELIVERY_STATE_EVENT, listener);
    signal?.addEventListener('abort', abort, { once: true });
  });
}
