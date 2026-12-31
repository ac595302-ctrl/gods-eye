/** Exact saved-view edition shared by the device receipt and the Memory owner. Object
 * property order is incidental, array order (including decisions and pins) is significant. */
export function worldViewRevisionText(scene: unknown): string {
  return JSON.stringify(scene, (_key, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  });
}

// An outbox may supersede a queued item while a previous delivery is still in flight.
// Keep only a bounded sequence of our own proposed editions alongside the last observed base.
export const WORLD_VIEW_ANCESTORS = 8;
