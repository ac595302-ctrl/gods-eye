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

// A suggestion points to a public notice source. No ship positions, air
// intercepts or coverage of a particular location are inferred from prose.
const automaticFor = (title:string) => automaticSituationLayers({words:[]}, [one,two].map(row=>({...row,title})),now);
assert.deepEqual(automaticFor('Tankers crossing the Strait of Hormuz'), ['seaRestrictions']);
assert.deepEqual(automaticFor('כיפת ברזל'), ['airRestrictions']);
assert.deepEqual(automaticFor('Internet disruptions'), []);
assert.deepEqual(automaticFor('Marine biology research'), []);
const tanker = { ...one, title: 'Oil tankers', url:'https://example.org/story' };
for (const extra of [
  { ...tanker, canonicalArticleId:'other', url:tanker.url+'?utm_campaign=reread' },
  { ...two, title:tanker.title, synthetic:true },
  { ...two, title:tanker.title, clusterCount:3 },
  { ...two, title:tanker.title, url:'http://localhost/news' },
  { ...two, title:'Oil', summary:'tankers' },
]) assert.deepEqual(automaticSituationLayers({words:[]},[tanker,extra],now),[]);
assert.deepEqual(automaticSituationLayers({words:[]},[tanker,{...two,title:tanker.title},{...tanker,title:'Revised',timestamp:now}],now),[]);

assert.ok(pickSituationLayers({words:[]},[{...story,title:'Oil shipments through the Strait of Hormuz'}],now).some(p=>p.id==='oilPassages'&&p.reports===1));
