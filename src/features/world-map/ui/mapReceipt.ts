import { invalidatedSources, isSeenMedia } from '../../unified-memory/runtime/worldMemoryInvalidation';
import { isRegionalSweepReceipt } from './regionalNewsSweeps';

// Neither observing a public feed item nor recording a fixed regional sweep
// can change a saved layer or check. Unknown batches and grants always retire.
export function isBackgroundMapReceipt(event: Event) {
  if (isSeenMedia(event)) return true;
  const ids = invalidatedSources(event);
  return !!ids && (event as CustomEvent).detail.kind !== 'policy' && ids.every(isRegionalSweepReceipt);
}
