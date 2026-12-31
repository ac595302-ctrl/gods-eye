import assert from 'node:assert/strict';
import fs from 'node:fs';
// The Library view and its catalog hook (e766d789) together own the canonical reads.
const library=['index.tsx','useLibraryCatalog.ts'].map(file=>fs.readFileSync('src/features/unified-files/ui/'+file,'utf8')).join('\n');
assert.match(library,/intelRuntimeClient.listWorldMemoryObjects/);
assert.match(library,/includeTotal:false/);
assert.match(library,/includeRelations:false/);
assert.match(library,/new AbortController/);
assert.match(library,/owner.signal.aborted/);
assert.doesNotMatch(library,/useEntityStore|useNewsStore|useBlackboardStore|useFileSystem/);
assert.doesNotMatch(library,/setInterval|hydrateFromUnifiedMemory/);
assert.match(library,/listWorldMemoryObjectsByIds/);
assert.match(library,/CanonicalRecordDetails/);
console.log('Library search uses bounded canonical reads, cancellation and exact-ID details without cache aggregation or graph hydration.');
