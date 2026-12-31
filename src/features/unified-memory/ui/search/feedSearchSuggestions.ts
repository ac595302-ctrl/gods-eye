import { newsActorNames } from '../../../../shared/newsActorNames';
import type { MemorySearchHit } from './useUnifiedMemorySearch';

const normalize = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase();
// Reuse only explicit multi-word public aliases in the Feed. A surname alone
// cannot choose among relatives or namesakes. Never rewrite a Memory object.
const publicAliases = new Map(Object.values(newsActorNames).flatMap(person => person.aliases
  .filter(alias => alias.includes(' ')).map(alias => [normalize(alias), normalize(person.label)] as const)));

/** Group search phrases for display only. Equal names do not establish identity: callers must retain each record. */
export function groupFeedMemorySuggestions(hits: readonly MemorySearchHit[]): MemorySearchHit[][] {
  const groups = new Map<string, MemorySearchHit[]>();
  for (const hit of hits.slice(0, 10)) {
    const label = normalize(hit.object.displayLabel);
    const key = hit.object.subtype === 'person' ? publicAliases.get(label) ?? label : label;
    const group = groups.get(key) || [];
    if (group.length && key === label && normalize(group[0].object.displayLabel) !== key) group.unshift(hit);
    else group.push(hit);
    groups.set(key, group);
  }
  return [...groups.values()];
}
