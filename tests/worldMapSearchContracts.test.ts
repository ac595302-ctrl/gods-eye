import assert from 'node:assert/strict';
import fs from 'node:fs';

const overlay = fs.readFileSync('src/features/world-map/ui/components/OverlayPanels.tsx', 'utf8');
const worldMap = fs.readFileSync('src/features/world-map/ui/index.tsx', 'utf8');
const primaryNews = fs.readFileSync('src/features/world-map/ui/usePrimaryMapNews.ts', 'utf8');

// The shared Unified Memory search owns the request lifecycle; World Map only supplies its streamed groups.
const unified = fs.readFileSync('src/features/unified-memory/ui/search/UnifiedSearch.tsx', 'utf8');
assert.match(overlay, /asyncGroups=\{worldAsyncGroups\}/);
assert.match(overlay, /onSearchSuggestions\(query, \{ signal: context\.signal, onPartial: /);
const suggestionEffect = unified.slice(unified.indexOf('// Streamed host results:'), unified.indexOf('const tabMatch ='));
assert.ok(suggestionEffect.length > 0, 'the shared streamed-results effect must exist');

// The debounce must depend on the query, never on the callback's identity. World Map rewrites several news stores while
// it hydrates; depending on the callback restarted the timer faster than its own 180 ms delay, so no request ever left.
assert.match(suggestionEffect, /\}, \[trimmed, Boolean\(asyncGroups\), lanesOpen, shown\]\);/);
assert.match(suggestionEffect, /\}, 180\);/);
// Cleanup cancels the producer, and an answer that arrives late is never shown for the next query.
assert.match(suggestionEffect, /return \(\) => \{ clearTimeout\(timer\); owner\.abort\(\);/);
assert.match(suggestionEffect, /if \(owner\.signal\.aborted\) return;/);
assert.match(suggestionEffect, /current\.query === trimmed \? current\.groups : \[\]/, "a new query never shows the old one's results");
// A degraded suggestion source is reported instead of silently dropped.
assert.match(overlay, /export type WorldMapSearchSuggestionResult/);
assert.match(unified, /asyncState\.notice && <p className="unified-search-note" role="status">/);

// The parent callback must be identity-stable and must not eagerly rebuild the
// app-wide index on every news write.
assert.match(worldMap, /const getSearchSuggestions = useCallback\([\s\S]*?\}, \[\]\);/);
assert.doesNotMatch(worldMap, /const worldSearchIndex = useMemo\(/);
// Search reads canonical Unified Memory only; client-store copies are no longer a map source.
assert.doesNotMatch(worldMap, /buildAppWideSearchIndex/);

// The Unified Memory recall must be abortable rather than raced against a
// silent null that abandons an in-flight request.
assert.match(worldMap, /WORLD_MAP_MEMORY_RECALL_TIMEOUT_MS = 4_000/);
const suggestionLoader = worldMap.slice(worldMap.indexOf('  const getSearchSuggestions ='), worldMap.indexOf('  useEffect(() => () => worldMapLiveLayerLoader.cancelAll()'));
assert.match(suggestionLoader, /runMapSearchRequest\(options.signal, timeoutMs, operation\)/);
assert.match(suggestionLoader, /searchUnifiedMemory\([\s\S]*?mode: 'meaning'[\s\S]*?signal,/);
assert.doesNotMatch(suggestionLoader, /recallWorldMemory\(/, 'the mismatched 384-d recall lane is not a map source');
assert.match(suggestionLoader, /WORLD_MAP_GEOCODER_TIMEOUT_MS/);
assert.match(suggestionLoader, /await Promise\.all\(\[memoryTask, geoTask, catalogTask\]\)/);
assert.doesNotMatch(worldMap, /Promise\.race<WorldMemoryRecallResult \| null>/);

// Stage 2D keeps a persisted/cached primary snapshot useful before the map
// starts noncritical provider work. Primary, regional, and sports requests are
// layer-gated and go through one owner keyed by layer and scope.
assert.match(primaryNews, /Showing cached primary map news while live updates refresh\./);
assert.match(primaryNews, /retained cached snapshot remains visible/);
assert.match(worldMap, /primarySnapshotReady \|\| explicitLiveLayerEnablements\.newsBreaking/);
assert.match(worldMap, /enabledSweeps = WORLD_MAP_REGIONAL_SWEEPS\.filter/);
assert.match(worldMap, /primarySnapshotReady \|\| explicitLiveLayerEnablements\.newsSports/);
assert.match(worldMap, /WORLD_MAP_REGIONAL_CONCURRENCY = 2/);
assert.match(worldMap, /WORLD_MAP_SPORTS_CONCURRENCY = 2/);
assert.match(worldMap, /worldMapLiveLayerLoader\.run\(/);
for (const queue of ['topicsToLoad, 2', 'enabledSweeps, WORLD_MAP_REGIONAL_CONCURRENCY', 'WORLD_MAP_SPORTS_LEAGUES, WORLD_MAP_SPORTS_CONCURRENCY']) {
  const source = queue.startsWith('topicsToLoad') ? primaryNews : worldMap;
  const start = source.indexOf(`void runPool(${queue}`);
  assert.ok(start >= 0);
  const worker = source.slice(start, source.indexOf('const request =', start));
  assert.match(worker, /if \(!effectActive(?: \|\| !needsRead\(topic\))?\) return;/, 'effect cleanup prevents queued providers starting after disable/unmount');
}

const client = fs.readFileSync('src/application/clients/intelRuntimeClient.ts', 'utf8');
assert.match(client, /async searchUnifiedMemory\(/);
assert.match(worldMap, /intelRuntimeClient\.searchUnifiedMemory\(\s*\{ query: cleanQuery, limit: 12/, 'Enter search locates canonical records');
assert.doesNotMatch(client, /recallWorldMemory|world-memory\/recall/, 'the retired 384-d recall wrapper is gone (F-002)');
assert.match(client, /async function post<T>\(url: string, body: unknown = \{\}, signal\?: AbortSignal\)/);

// The submitted search says it is running before its first await, and only the newest one may move the map.
const submitted = worldMap.slice(worldMap.indexOf('  const handleSearch = async'), worldMap.indexOf('<main className='));
assert.ok(submitted.indexOf('setSearchingQuery(cleanQuery)') >= 0 && submitted.indexOf('setSearchingQuery(cleanQuery)') < submitted.indexOf('await '));
assert.equal(submitted.match(/if \(superseded\(\)\) return;/g)?.length, 3);
assert.match(submitted, /finally \{\s*if \(!superseded\(\)\) setSearchingQuery\(''\);/);
assert.match(overlay, /role="status">Finding \{searchingQuery\}/);

console.log('World Map search contracts passed.');
