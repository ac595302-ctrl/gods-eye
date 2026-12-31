import type { ComponentType } from 'react';
import { lazy } from '../../platform/lazyView';
import type { LoadingSkeletonProps } from './LoadingSkeleton';

// The app shell's decoration, loaded on demand. Every feature route and the Reader load the shell's chunk first, so code in
// it costs every opening (scripts/routeClosureBudget.mjs). The loading shapes appear 120 ms after they mount (their CSS
// waits), and the code arrives from the disk in less, so nothing shows later than before. A failed load draws nothing:
// decoration must never take a screen down with it. Wrap each in <Suspense fallback={null}>: a load slower than
// PLACEHOLDER_AFTER_MS suspends there.
const nothing = { default: (() => null) as ComponentType<any> };

/** LoadingSkeleton for the shell (route loading, Reader opening). Features import LoadingSkeleton directly. */
export const ShellLoadingSkeleton = lazy<LoadingSkeletonProps>(() => import('./LoadingSkeleton').then(module => {
  module.preloadLoadingShapes(); // A route's shape follows at once, not after a second wait.
  return module;
}, () => nothing));

/** The liquid glass lens filter (LiquidGlassFilters.tsx), once per document. Until it arrives, glass is blurred only. */
export const ShellLiquidGlassFilters = lazy(() => import('./LiquidGlassFilters').catch(() => nothing));
