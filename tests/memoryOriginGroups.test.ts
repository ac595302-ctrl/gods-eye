import assert from 'node:assert/strict';
import { groupMemoryOrigins } from '../src/shared/memoryOriginGroups';
import { memoryContributionDecision, memoryAdapterSourceKey, normalizeMemoryAdapterConfig, defaultMemoryAdapterConfig } from '../src/shared/memoryAdapterContracts';
import { memoryContributionBlock, setMemoryContributionBlocks } from '../src/platform/memory/adapter/memoryAdapterGate';

// F-175 (7 Dec 2026). Origin facets show one row per feature: an older store name of the same feature and its
// subsections are parts of that row, so the filter no longer lists "Stock Desk" three times.
const groups = groupMemoryOrigins(['alco', 'stock-desk', 'alco-asset-packets', 'global-feed:WORLD', 'global-feed:SPORTS', 'secure-reader', 'analytics', 'strategy-experiments', 'unknown-tool'],
  { alco: 4, 'stock-desk': 6, 'alco-asset-packets': 2, 'global-feed:WORLD': 10, 'global-feed:SPORTS': 1, analytics: 3 });
const byLabel = new Map(groups.map((group) => [group.label, group]));
const stock = byLabel.get('Stock Desk')!;
assert.deepEqual(stock.ids.sort(), ['alco', 'alco-asset-packets', 'stock-desk']);
assert.equal(stock.count, 12, 'counts add up across the feature');
assert.deepEqual(stock.parts.map((part) => [part.label, part.ids.sort(), part.count]), [['Stock Desk', ['alco', 'stock-desk'], 10], ['Stock Desk asset snapshots', ['alco-asset-packets'], 2]]);
const feed = byLabel.get('Global Feed & Reader')!;
assert.deepEqual(feed.ids.sort(), ['global-feed:SPORTS', 'global-feed:WORLD', 'secure-reader']);
assert.equal(feed.count, 11, 'a part with no count is not counted as zero');
assert.deepEqual(feed.parts.map((part) => part.label), ['Article Reader', 'Global Feed · Sports', 'Global Feed · World']);
assert.equal(byLabel.get('Analytics')!.parts.length, 1);
assert.ok(byLabel.has('Stock Desk strategy runs') && byLabel.has('Unknown tool'), 'an origin without a feature keeps its own readable row');
assert.equal(new Set(groups.map((group) => group.label)).size, groups.length, 'no two rows share a name');

// The configurable part ("port") switch narrows one part of a feature. The longest declared key decides, so a part
// under a shorter prefix keeps its own setting.
assert.equal(memoryAdapterSourceKey('alco-asset-packets'), 'alco-asset-packets');
assert.equal(memoryAdapterSourceKey('alco-asset-packets-7'), 'alco-asset-packets');
assert.equal(memoryAdapterSourceKey('alco-other'), 'alco');
// Timeline declares one part ('timeline'); Analytics declares two since live datasets (8 Dec 2026: 'analytics' and
// 'live-datasets'), so its parts can be paused one at a time.
const config = normalizeMemoryAdapterConfig({ features: { 'market-terminal': { contribute: true, receive: true, pausedSources: ['alco-asset-packets', 'not-a-part', 'alco-asset-packets'] },
  timeline: { contribute: true, receive: true, pausedSources: ['timeline'] },
  analytics: { contribute: true, receive: true, pausedSources: ['live-datasets'] } } });
assert.deepEqual(config.features['market-terminal'].pausedSources, ['alco-asset-packets'], 'unknown and repeated parts are dropped');
assert.equal(config.features.timeline.pausedSources, undefined, 'a feature with one part has no part switch');
assert.deepEqual(config.features.analytics.pausedSources, ['live-datasets'], 'a part of a two-part feature can be paused alone');
assert.deepEqual(memoryContributionDecision(config, 'alco-asset-packets-7'), { allowed: false, featureId: 'market-terminal',
  reason: 'Saving to Memory is off for Stock Desk asset snapshots in Stock Desk. Turn it on in Settings › Memory.' });
assert.deepEqual(memoryContributionDecision(config, 'alco'), { allowed: true });
assert.deepEqual(memoryContributionDecision(config, 'stock-desk'), { allowed: true });
assert.deepEqual(memoryContributionDecision(defaultMemoryAdapterConfig(), 'alco-asset-packets'), { allowed: true });
assert.equal(normalizeMemoryAdapterConfig({ features: {} }).features['market-terminal'].pausedSources, undefined, 'older settings read unchanged');

// The browser gate uses the same longest-key rule.
setMemoryContributionBlocks(new Map([['alco', ''], ['alco-asset-packets', 'paused part'], ['world-map', 'feature off']]));
assert.equal(memoryContributionBlock('alco-asset-packets-7'), 'paused part');
assert.equal(memoryContributionBlock('alco-7'), null);
assert.equal(memoryContributionBlock('alco'), null);
assert.equal(memoryContributionBlock('world-map-scene'), 'feature off');
assert.equal(memoryContributionBlock('unmapped'), null);
console.log('memoryOriginGroups: one row per feature, part switches narrow one part, longest key decides');
