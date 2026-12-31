import { type ComponentType } from 'react';
import { lazy } from './lazyView';
import type { RouteLoader } from './featureRuntimeRegistry';

type ResolvedLoader = RouteLoader & { peek?: () => { default: ComponentType<any> } | undefined };
const components = new WeakMap<RouteLoader, ComponentType<any>>();

/** One component identity per loader; cache code, never mounted feature state.
 * A completed intent preload can render directly without an artificial suspend.
 * Explicit retries replace only the failed owner's component identity. */
export function getSharedRouteComponent(load: ResolvedLoader, retry = false): ComponentType<any> {
  const existing = components.get(load);
  if (existing && !retry) return existing;
  const resolved = retry ? undefined : load.peek?.();
  const component = resolved?.default || lazy(load);
  components.set(load, component);
  return component;
}
