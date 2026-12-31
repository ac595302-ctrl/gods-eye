import assert from 'node:assert/strict';
import { MAP_LAYERS } from '../src/features/world-map/ui/layerRegistry';
import { pickSituationLayers, automaticSituationLayers } from '../src/features/world-map/ui/situationLayerPicks';

const now = Date.parse('2026-12-27T12:00:00Z');
const story = { id: '1', canonicalArticleId: 'a', title: 'Reabren el aeropuerto', summary: '', timestamp: now - 2000, sourceType: 'unified-news' as const };
const choices = pickSituationLayers({ words: [] }, [story, { ...story, id: '2' }], now);
assert.deepEqual(choices.map(p => [p.id, p.reports]), [['aviation', 1], ['worldAirports', 1]]);
assert.deepEqual(pickSituationLayers({ words: [] }, [
  { ...story, recordDate: null }, { ...story, timestamp: now - 86_400_001 }, { ...story, timestamp: now + 5_000 },
  { ...story, modelGenerated: true }, { ...story, sourceType: 'custom-layer' },
], now), []);
assert.equal(pickSituationLayers({ words: ['Cuba'], question: 'Are there aftershocks?' }, [story], now)[0].id, 'earthquakes');
for (const query of ['military aircraft', 'air traffic', 'floods', 'earthquake', 'incendio forestal', 'internet outage', 'power grid', 'undersea cables']) {
  const picks = pickSituationLayers({ words: [query] }, [], now);
  assert(picks.length && picks.every(p => p.requested && !p.reports && MAP_LAYERS.some(layer => layer.id === p.id)), query);
}
assert.deepEqual(pickSituationLayers({ words: ['Lagos'] }, [], now), []);

const one = { ...story, title: 'Two military aircraft and cargo aircraft reported' };
const two = { ...one, id: '2', canonicalArticleId: 'b' };
const focused = { words: ['air traffic'] };
assert.deepEqual(automaticSituationLayers(focused, [one, { ...one, id: '3' }], now), []);
assert.deepEqual(automaticSituationLayers(focused, [one, two], now), ['aviation', 'milAviation']);
assert.deepEqual(automaticSituationLayers(focused, [one, { ...two, modelGenerated: true }], now), []);
assert.deepEqual(automaticSituationLayers({ words: [] }, [one, two].map(row => ({ ...row, title: 'Wildfire alert' })), now), []);
