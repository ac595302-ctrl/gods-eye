import type React from 'react';

export type RouteModule = { default: React.ComponentType };
export type RouteLoader = () => Promise<RouteModule>;

/**
 * Explicit closures are intentional: Vite must be able to statically analyze every
 * route import. The feature-manifest validator checks these keys against host bindings.
 */
export const FEATURE_ROUTE_LOADERS = Object.freeze({
  dashboard: () => import('../features/command-center/ui/CommandCenter'),
  'add-entity': () => import('../features/unified-memory/ui/add-entity'),
  alco: () => import('../features/stock-desk/ui/compat'),
  analytics: () => import('../features/analytics/ui'),
  biometric: () => import('../features/lens/ui'),
  lens: () => import('../features/lens/ui'),
  database: () => import('../features/unified-memory/ui/catalog'),
  dossier: () => import('../features/report-studio/compat'),
  'report-studio': () => import('../features/report-studio/ui/ReportStudio'),
  echo: () => import('../features/echo-memos/ui'),
  files: () => import('../features/unified-files/ui'),
  'flash-wire': () => import('../features/external-apps/compat'),
  'global-feed': () => import('../features/global-feed/ui'),
  'intel-search': () => import('../features/intel-search/ui'),
  'neural-map': () => import('../features/neural-map/ui'),
  notepad: () => import('../features/notepad/ui'),
  'recycle-bin': () => import('../features/recycle-bin/ui'),
  'predictions': () => import('../features/predictions/ui'),
  alerts: () => import('../features/alerts/ui'),
  sports: () => import('../features/global-feed/ui/sports/compat'),
  terminal: () => import('../features/terminal/ui'),
  timeline: () => import('../features/global-feed/ui/timeline'),
  tools: () => import('../features/tactical-tools/ui'),
  'world-map': () => import('../features/world-map/ui'),
} satisfies Readonly<Record<string, RouteLoader>>);

export const FEATURE_ROUTE_HOST_IDS = Object.freeze(Object.keys(FEATURE_ROUTE_LOADERS));
