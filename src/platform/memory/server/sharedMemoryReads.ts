import { getIntelRuntimeStore, type IntelRuntimeStore } from './intelRuntimeStore';
import { WorldMemoryReadService } from './worldMemoryReadService';

/** One Memory read service per store, for every owner in the server (22 Dec 2026). Memory's routes, Ask Feed, the
 * background reader, citation checks and alerts each had their own: up to four sets of readers, each with its own page
 * cache, and each started from cold pages. Its readers start on first use, stop when idle, and close with the store;
 * no owner closes it. */
const services = new WeakMap<IntelRuntimeStore, WorldMemoryReadService>();
export function memoryReadsFor(store: IntelRuntimeStore): WorldMemoryReadService {
  const open = services.get(store);
  if (open) return open;
  const service = new WorldMemoryReadService(store);
  store.registerReadDisposer(() => { service.close(); if (services.get(store) === service) services.delete(store); });
  services.set(store, service);
  return service;
}
export const sharedMemoryReads = (): WorldMemoryReadService => memoryReadsFor(getIntelRuntimeStore());
