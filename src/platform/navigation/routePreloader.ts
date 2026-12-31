import type React from 'react';
import { FEATURE_ROUTE_LOADERS } from '../featureRuntimeRegistry';
import { firstPictureParts } from '../lazyView';
import { currentMemoryRequestId, MEMORY_PERF_MARKS, markMemory } from '../../utils/memoryPerfMarks';

type RouteModule = { default: React.ComponentType };
type RouteLoader = () => Promise<RouteModule>;

const routeLoaders: Readonly<Record<string, RouteLoader>> = FEATURE_ROUTE_LOADERS;

const preloadedRoutes = new Map<string, Promise<RouteModule>>();
const readyRoutes = new Set<string>();
const resolvedRoutes = new Map<string, RouteModule>();
const ownedLoaders = new Map<string, RouteLoader & { peek: () => RouteModule | undefined }>();

export function getRouteModuleLoader(type: string) {
  if (!routeLoaders[type]) return undefined;
  let owned = ownedLoaders.get(type);
  if (!owned) {
    owned = Object.assign(() => preloadRouteModule(type), { peek: () => resolvedRoutes.get(type) });
    ownedLoaders.set(type, owned);
  }
  return owned;
}

export const appRouteEntries = Object.keys(routeLoaders)
  .filter((routePath) => routePath !== 'dashboard')
  .map((routePath) => ({ routePath }));

/** True for a registered feature page (the part of its address after /dashboard/). */
export function isAppRoute(routePath: string) {
  return routePath !== 'dashboard' && Object.prototype.hasOwnProperty.call(routeLoaders, routePath);
}

export function isRouteModuleReady(type: string) {
  return readyRoutes.has(type);
}

export function preloadRouteModule(type: string, attempt = 0) {
  const loader = routeLoaders[type];
  if (!loader) return Promise.reject(new Error(`Unknown app route module: ${type}`));

  const cached = preloadedRoutes.get(type);
  if (cached) return cached;

  markMemory(MEMORY_PERF_MARKS.chunkStart, { route: type, requestId: currentMemoryRequestId() });
  const promise = loader()
    // The feature's code has asked for the parts of its first picture by now.
    .then(async (module) => { await firstPictureParts(); return module; })
    .then((module) => {
      readyRoutes.add(type);
      resolvedRoutes.set(type, module);
      markMemory(MEMORY_PERF_MARKS.chunkReady, { route: type, requestId: currentMemoryRequestId() });
      return module;
    })
    .catch((error) => {
      preloadedRoutes.delete(type);
      readyRoutes.delete(type);
      resolvedRoutes.delete(type);
      if (attempt < 1) {
        return preloadRouteModule(type, attempt + 1);
      }
      throw error;
    });

  preloadedRoutes.set(type, promise);
  return promise;
}

/**
 * Warms one route on navigation intent. A first click otherwise pays for the
 * chunk download, module evaluation and the feature's first fetch together.
 * Deliberately one route on intent, not a warm-up list: preloading every heavy
 * feature would trade the first click for a slower shell.
 */
export function prefetchRouteModuleOnIntent(type: string) {
  if (type === 'world-map') void import('../../features/world-map/runtime/warmMapLibrary').then(library => library.warmMapLibrary()).catch(() => undefined);
  if (!type || isRouteModuleReady(type)) return;
  void preloadRouteModule(type).catch(() => undefined);
}

import {MAP_USED} from './mapUsage';
export {noteMapUsed} from './mapUsage';
const MAP_USED_DAYS = 14;
/** The one exception to "on intent": a person who used World Map in the last two weeks gets its code and Google's library
 * once the shell is at rest (about 0.3 s of waiting on a fast connection). Nothing is drawn and no map is made. */
export function warmUsedMap(now = Date.now()) {
  let used = 0;
  try { used = Number(localStorage.getItem(MAP_USED)) || 0; } catch { return false; }
  if (!used || now - used > MAP_USED_DAYS * 86_400_000) return false;
  prefetchRouteModuleOnIntent('world-map');
  return true;
}
