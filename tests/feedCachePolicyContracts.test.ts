import assert from 'node:assert/strict';
import fs from 'node:fs';

const unified = fs.readFileSync('src/features/global-feed/server/ingestion/unifiedNewsService.ts', 'utf8');
const sports = fs.readFileSync('src/features/global-feed/server/sports/service.ts', 'utf8');
const reader = fs.readFileSync('src/features/article-reader/server/fetchCache.ts', 'utf8');
const client = fs.readFileSync('src/utils/newsFeedClient.ts', 'utf8');

for (const [label, source] of [['Unified News', unified], ['Sports', sports]] as const) {
  assert.match(source, /BoundedJsonTtlCache/, `${label} server cache must use the shared byte-aware TTL authority`);
  assert.match(source, /CACHE_MAX_ENTRIES/, `${label} server cache must declare a count policy`);
  assert.match(source, /CACHE_MAX_BYTES/, `${label} server cache must declare a retained-byte policy`);
}

assert.match(reader, /MAX_READER_FETCHED_HTML_ENTRIES/);
assert.match(reader, /MAX_READER_FETCHED_HTML_BYTES/);
assert.match(reader, /expires:/);
assert.match(client, /RESPONSE_CACHE_TTL_MS/);
assert.match(client, /MAX_RESPONSE_CACHE_ENTRIES/);
assert.match(client, /MAX_RESPONSE_CACHE_BYTES/);

console.log('Feed cache policy inventory contracts passed.');
