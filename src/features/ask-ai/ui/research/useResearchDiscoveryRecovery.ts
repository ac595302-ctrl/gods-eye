import { useEffect } from 'react';
import type { ResearchEngineId } from '../../../../shared/externalResearch';
import type { ResearchClient } from './researchClient';

interface RecoveryEnvironment {
  onlineEvents: EventTarget;
  visibilityEvents: EventTarget;
  isVisible(): boolean;
  random?: () => number;
  delayMs?: number;
}
const owners = new WeakMap<ResearchClient, Map<ResearchEngineId, { refs: number; dispose(): void }>>();

/** Visible consumers share one staggered endpoint probe, never a forced catalog refresh. */
export function attachResearchDiscoveryRecovery(client: ResearchClient, engine: ResearchEngineId, env: RecoveryEnvironment): () => void {
  let engines = owners.get(client);
  if (!engines) { engines = new Map(); owners.set(client, engines); }
  let owner = engines.get(engine);
  if (!owner) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    const recover = () => {
      if (!env.isVisible() || !client.needsEngineRecovery?.(engine) || timer || controller) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (!env.isVisible() || !client.needsEngineRecovery?.(engine)) return;
        const current = new AbortController(); controller = current;
        // online is only a hint. Actual GET success updates the shared snapshot.
        void (client.recoverEngines?.(current.signal, engine) ?? client.getEngines(current.signal, false, engine))
          .catch(() => undefined).finally(() => { if (controller === current) controller = undefined; });
      }, env.delayMs ?? 150 + (env.random || Math.random)() * 350);
    };
    env.onlineEvents.addEventListener('online', recover);
    env.visibilityEvents.addEventListener('visibilitychange', recover);
    owner = { refs: 0, dispose: () => {
      env.onlineEvents.removeEventListener('online', recover);
      env.visibilityEvents.removeEventListener('visibilitychange', recover);
      if (timer) clearTimeout(timer);
      controller?.abort();
    } };
    engines.set(engine, owner);
    recover();
  }
  owner.refs++;
  const current = owner;
  let disposed = false;
  return () => {
    if (disposed) return; disposed = true;
    if (--current.refs === 0) { current.dispose(); engines!.delete(engine); }
  };
}

/** Attach only for the selected, active pane. No navigator.onLine gating. */
export function useResearchDiscoveryRecovery(client: ResearchClient, engine: ResearchEngineId, active: boolean): void {
  useEffect(() => {
    if (!active || typeof window === 'undefined') return;
    return attachResearchDiscoveryRecovery(client, engine, {
      onlineEvents: window, visibilityEvents: document, isVisible: () => document.visibilityState !== 'hidden',
    });
  }, [client, engine, active]);
}
