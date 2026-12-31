import { Suspense, type ComponentProps } from 'react';
import { lazy } from '../../../../platform/lazyView';

/** Feature hosts load the Memory controls lazily so they never grow a route's first-load budget. */
const MemoryControlModule = lazy(() => import('./MemoryAdapterUI').then((module) => ({ default: module.MemoryControl })));
const MemoryFeaturePanelModule = lazy(() => import('./MemoryAdapterUI').then((module) => ({ default: module.MemoryFeaturePanel })));
const RelatedMemoryDisclosureModule = lazy(() => import('./MemoryAdapterUI').then((module) => ({ default: module.RelatedMemoryDisclosure })));
const RelatedMemoryModule = lazy(() => import('./MemoryAdapterUI').then((module) => ({ default: module.RelatedMemory })));

// The Memory button stands in the header of every feature that loads this file: it is part of the first picture. Its
// neighbours are in the same file. One of them that came a moment later pushed Report Studio's header into a second row.
if (typeof window !== 'undefined') for (const part of [MemoryControlModule, MemoryFeaturePanelModule, RelatedMemoryDisclosureModule, RelatedMemoryModule]) void part.preload();

export function MemoryControl(props: ComponentProps<typeof MemoryControlModule>) {
  return <Suspense fallback={null}><MemoryControlModule {...props} /></Suspense>;
}
/** The same switches without the button, for a host that has its own menu. */
export function MemoryFeaturePanel(props: ComponentProps<typeof MemoryFeaturePanelModule>) {
  return <Suspense fallback={null}><MemoryFeaturePanelModule {...props} /></Suspense>;
}
export function RelatedMemory(props: ComponentProps<typeof RelatedMemoryModule>) {
  return <Suspense fallback={null}><RelatedMemoryModule {...props} /></Suspense>;
}
export function RelatedMemoryDisclosure(props: ComponentProps<typeof RelatedMemoryDisclosureModule>) {
  return <Suspense fallback={null}><RelatedMemoryDisclosureModule {...props} /></Suspense>;
}
