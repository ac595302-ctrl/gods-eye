import assert from 'node:assert/strict';
import { worldSceneSchema, withSituationWatch } from '../src/features/world-map/ui/worldScenes';
import { positionLayerCard, canPinLayer } from '../src/features/world-map/ui/situationCards';
import { worldViewSummary, worldViewChangedAt } from '../src/features/world-map/ui/worldViewsMemory';
import { MAP_LAYERS } from '../src/features/world-map/ui/layerRegistry';

const savedAt = '2026-12-19T13:20:00.000Z';
const scene = worldSceneSchema.parse({
  version: 2, name: 'Port', camera: null, layers: {}, cameras: [], id: crypto.randomUUID(), savedAt,
  watch: { area: { south: 10, north: 28, west: -90, east: -75 }, words: ['Port'], verified: [], createdAt: savedAt },
});
const first = positionLayerCard(scene.watch!, 'newsWorld', 'add');
assert.equal(positionLayerCard(first, 'newsWorld', 'add'), first);
const next = withSituationWatch(scene, first, new Date(savedAt));
assert.equal(scene.id, next.id);
assert.equal(scene.watch?.cards, undefined);
assert.ok(worldViewChangedAt(next) > worldViewChangedAt(scene));
assert.match(worldViewSummary(next), /Pinned data cards: World/);
const pair = positionLayerCard(first, 'weatherTimeline', 'add');
const swapped = positionLayerCard(pair, 'newsWorld', 'ne');
assert.deepEqual(swapped.cards, [{ layer: 'newsWorld', at: 'ne' }, { layer: 'weatherTimeline', at: 'nw' }]);
const full = positionLayerCard(positionLayerCard(swapped, 'firms', 'add'), 'aviation', 'add');
assert.throws(() => positionLayerCard(full, 'earthquakes', 'add'), /Unpin/);
assert.deepEqual(positionLayerCard(first, 'newsWorld', 'remove'), scene.watch);
const accepts = (cards: unknown) => worldSceneSchema.safeParse({ ...scene, watch: { ...scene.watch, cards } }).success;
assert.ok(accepts(full.cards));
assert.ok(!accepts([...full.cards!, { layer: 'private', at: 'nw' }]));
assert.ok(!accepts([{ layer: 'newsWorld', at: 'nw' }, { layer: 'newsWorld', at: 'sw' }]));
assert.ok(!accepts([{ layer: 'newsWorld', at: 'nw' }, { layer: 'newsBreaking', at: 'nw' }]));
assert.ok(!accepts([{ layer: 'newsWorld', at: 'nw', address: 'not allowed' }]));
for (const layer of MAP_LAYERS) assert.equal(accepts([{ layer: layer.id, at: 'sw' }]), canPinLayer(layer), layer.id);
assert.ok(!accepts([{ layer: 'unknown', at: 'nw' }]));
const radio = 'radio:radio-browser:12345678-aaaa-bbbb-cccc-123456789abc';
const mix = positionLayerCard(first, radio, 'add');
assert.deepEqual(mix.cards?.[1], { at: 'sw', source: radio });
assert.ok(accepts(mix.cards));
assert.deepEqual(positionLayerCard(mix, radio, 'nw').cards,
  [{ layer: 'newsWorld', at: 'sw' }, { source: radio, at: 'nw' }]);
assert.deepEqual(positionLayerCard(mix, radio, 'remove'), first);
for (const source of ['news_article_' + '2'.repeat(24), 'video:youtube:abcdefg', 'social:x:43256',
    'social:bluesky:at://did:plc:g4abv/app.bsky.feed.post/4assnl']) assert.ok(accepts([{ source, at: 'ne' }]));
for (const source of ['https://example.com', 'radio:https://example.org', 'video:x:abc?test', 'social:x:no', radio + '/foo'])
  assert.ok(!accepts([{ source, at: 'ne' }]));
assert.ok(!accepts([{ source: radio, at: 'se', layer: 'newsWorld' }]));
assert.ok(!accepts([{ source: radio, at: 'se', stream: 'https://example.org' }]));
assert.ok(!accepts([{ source: radio, at: 'se' }, { source: radio, at: 'sw' }]));
console.log('Layer cards follow one situation revision. Only public registered data layer IDs and unique positions can be restored.');
