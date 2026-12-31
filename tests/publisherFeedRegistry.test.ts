import assert from 'node:assert/strict';
import registry from '../src/features/global-feed/server/ingestion/sources/publisherFeedRegistry.json';
import { onPublisherSite } from '../src/features/global-feed/server/ingestion/sources/publisherDiscovery';
import { REGIONAL_NORTH_AMERICA_NEWS_SOURCES } from '../src/features/global-feed/server/ingestion/sources/regionalNorthAmericaNewsSources';
import { EXPANDED_GLOBAL_NEWS_SOURCES } from '../src/features/global-feed/server/ingestion/sources/globalExpandedNewsSources';
import { UNIFIED_NEWS_SOURCES } from '../src/features/global-feed/server/ingestion/unifiedNewsService';

// Each address in the registry is the publisher's own, and says how it is known. No request is made here.
type Entry = { url?: string; transport?: string; verification?: string; asleep?: string; checkedAt?: string; paths?: { only?: string[]; not?: string[] }; clock?: { zone: string } };
const entries = Object.entries(registry as Record<string, Entry>), catalogue = new Map([...REGIONAL_NORTH_AMERICA_NEWS_SOURCES, ...EXPANDED_GLOBAL_NEWS_SOURCES].map((source) => [source.id, source.url]));
/** The publisher moved: its old address leads to the new one, or its own site names it. */
const MOVED = new Set(['regional-ca-halifax-chronicle-herald', 'global-europe-italy-corriere-della-sera', 'regional-us-ar-kuar']);
const used = new Map(UNIFIED_NEWS_SOURCES.map((source) => [source.id, source]));
for (const [id, entry] of entries) {
  assert.ok(used.has(id), `${id} is a source of the app`);
  assert.notEqual(entry.verification, 'discovery-needed', `${id} was looked at`);
  if (entry.asleep) assert.ok(Date.parse(entry.checkedAt || ''), `${id} says when it was looked at`);
  for (const start of [...entry.paths?.only || [], ...entry.paths?.not || []]) assert.match(start, /^\/[\w-]/, `${id} ${start}`);
  if (entry.clock) assert.doesNotThrow(() => new Intl.DateTimeFormat('en', { timeZone: entry.clock!.zone }), id);
  if (entry.verification !== 'publisher-named') continue;
  assert.equal(entry.transport, 'rss', id); assert.equal(new URL(entry.url!).protocol, 'https:', id);
  if (catalogue.has(id) && !MOVED.has(id)) assert.ok(onPublisherSite(entry.url!, catalogue.get(id)!), `${id}: ${entry.url} for ${catalogue.get(id)}`);
}
const asleep = entries.filter(([, entry]) => entry.asleep).length, named = entries.filter(([, entry]) => entry.verification === 'publisher-named').length;
assert.ok(named > asleep, 'more sources answer than sleep');
console.log(`Feed registry: ${named} addresses named by their publisher, ${asleep} sources that offer nothing now.`);
