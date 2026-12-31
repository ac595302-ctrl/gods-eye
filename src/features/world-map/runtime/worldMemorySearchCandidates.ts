import type {WorldMemoryObject,WorldMemoryCatalogResult} from '../../../types/worldMemory';
/** Map's one-shot suggestions, not a reordered shared cursor page. */
export function worldMapCatalogCandidates(catalog:Pick<WorldMemoryCatalogResult,'objects'|'exactMatches'>,limit=8):WorldMemoryObject[]{
  const result:WorldMemoryObject[]=[],seen=new Set<string>();
  for(const object of [...(catalog.exactMatches||[]),...catalog.objects]){
    if(seen.has(object.id))continue;
    seen.add(object.id);result.push(object);
    if(result.length>=Math.max(1,Math.min(8,limit)))break;
  }
  return result;
}
