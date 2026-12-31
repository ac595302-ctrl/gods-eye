import type { WorldMapSearchSuggestion } from '../ui/components/OverlayPanels';

const keyFor = (item: WorldMapSearchSuggestion) => item.kind === 'connection' ? item.id
  : item.objectId ? `object:${item.objectId}` : item.record ? `record:${item.record.id}`
    : `place:${item.label.toLowerCase()}|${item.lat?.toFixed(3) ?? ''}|${item.lng?.toFixed(3) ?? ''}`;

/** Independent source lanes get bounded representation, rather than allowing
 * a connection preview to silently hide every successful place/recall hit.
 * This is display selection only; it never infers identity or location. */
export function selectWorldSearchSuggestions(buckets: readonly (readonly WorldMapSearchSuggestion[])[], limit = 24) {
  const seen = new Set<string>();
  const queues = buckets.map(bucket => bucket.filter(item => {
    const key = keyFor(item);
    if (seen.has(key)) return false;
    seen.add(key); return true;
  }));
  const total = queues.reduce((sum, queue) => sum + queue.length, 0);
  const cap = Number.isFinite(limit) ? Math.max(1, Math.min(24, Math.floor(limit))) : 24;
  const suggestions: WorldMapSearchSuggestion[] = [];
  for (let index = 0; suggestions.length < cap; index++) {
    let added = false;
    for (const queue of queues) {
      if (queue[index]) { suggestions.push(queue[index]); added = true; }
      if (suggestions.length === cap) break;
    }
    if (!added) break;
  }
  return { suggestions, omitted: total - suggestions.length, total };
}
