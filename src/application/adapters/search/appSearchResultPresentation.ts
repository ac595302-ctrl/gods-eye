import {memoryRecordType,MEMORY_RECORD_TYPES} from '../../../shared/memoryRecordPresentation';
import type {UnifiedMemorySearchHit} from '../../../platform/memory/server/search/unifiedMemorySearch';
import type {AppSearchResult} from './appWideSearch';

function compactText(value: unknown, limit = 240) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit);
}

/** One canonical hit as an app search result that opens the exact record in Unified Files. */
export function canonicalHitToAppSearchResult(hit: Pick<UnifiedMemorySearchHit, 'object' | 'score' | 'lanes'>): AppSearchResult {
  const object = hit.object;
  return {
    id: object.id,
    type: MEMORY_RECORD_TYPES[memoryRecordType(object)].label,
    title: compactText(object.displayLabel, 180) || object.id,
    source: compactText(object.metadata?.sourceApp || object.metadata?.originalSourceApp || 'Unified Memory', 140),
    summary: compactText(object.description, 420),
    data: { objectId: object.id, kind: object.kind, subtype: object.subtype, lanes: hit.lanes },
    targetApp: 'files',
    score: hit.score,
  };
}
