import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createStore } from 'zustand/vanilla';
import { Sprite } from 'three';
import { neuralRendererMode } from '../src/features/neural-map/ui/neuralCanvasTypes';
import { ownNeuralResource } from '../src/features/neural-map/ui/neuralOwnedResources';
import { selectNeuralAppDataStorage, selectNeuralInbox } from '../src/features/neural-map/ui/neuralStorageSelectors';
import { buildNeuralSearchIndex, neuralSearchRecord, neuralSearchWindow, searchNeuralIndex } from '../src/features/neural-map/ui/neuralSearch';
import { fuzzyTextScore } from '../src/utils/fuzzyTextSearch';

for (const count of [0, 100, 1200, 2000, 2001, 100000]) {
  assert.equal(neuralRendererMode(count), count > 2000 ? 'overview' : 'force');
}
let disposals = 0;
const resource = { dispose() { disposals += 1; } };
assert.equal(ownNeuralResource(resource), resource);
ownNeuralResource(resource);
resource.dispose(); resource.dispose();
assert.equal(disposals, 1, 'owned cache/vendor retirement is idempotent');
const label = new Sprite(), otherLabel = new Sprite();
assert.equal(label.geometry, otherLabel.geometry, 'Three sprites start with shared geometry');
label.geometry = label.geometry.clone();
let labelDisposals = 0, sharedDisposals = 0;
label.geometry.addEventListener('dispose', () => labelDisposals += 1);
otherLabel.geometry.addEventListener('dispose', () => sharedDisposals += 1);
ownNeuralResource(label.geometry).dispose();
label.geometry.dispose();
assert.equal(labelDisposals, 1);
assert.equal(sharedDisposals, 0, 'retiring an owned label must not retire another sprite geometry');

const inbox = [] as any[];
const store = createStore(() => ({ storage: { 'neural-map': inbox } as Record<string, any[]> }));
let notifications = 0;
let previous = selectNeuralAppDataStorage(store.getState(), false);
let previousInbox = selectNeuralInbox(store.getState());
store.subscribe((state) => {
  const next = selectNeuralAppDataStorage(state, false), nextInbox = selectNeuralInbox(state);
  if (previous !== next || previousInbox !== nextInbox) notifications += 1;
  previous = next; previousInbox = nextInbox;
});
for (let i = 0; i < 100; i++) store.setState((state) => ({ storage: { ...state.storage, unrelated: [{ id: i }] } }));
assert.equal(notifications, 0, 'unrelated writes leave closed app-data selectors stable');
assert.equal(selectNeuralAppDataStorage(store.getState(), true), store.getState().storage, 'opening hydrates current complete storage');
store.setState((state) => ({ storage: { ...state.storage, 'neural-map': [{ id: 'packet' }] } }));
assert.equal(notifications, 1, 'inbox remains live with app-data closed');
assert.equal(selectNeuralInbox({ storage: {} }), selectNeuralInbox({ storage: {} }), 'missing inbox is stable');

const records = Array.from({ length: 801 }, (_, i) => neuralSearchRecord({
  id: `n${i}`, name: i === 0 ? 'Hurricane' : `Event ${i}`,
  entity: { description: i % 2 ? 'Hurricane coverage' : 'Storm Texas', source: i % 3 ? 'Hurricane desk' : 'Polo',
    aliases: ['Cyclone', { legacy: 'Windrunner' }], metadata: { tags: ['weather', 'Hurricane'], jurisdiction: 'Austin', location: 'Texas' } },
}));
function reference(query: string) {
  const needle = query.toLowerCase().trim();
  if (!needle) return { ids: records.map((r) => r.id), suggestions: [] };
  const matches = records.map((r) => {
    const fuzzy = fuzzyTextScore(query, r.values);
    const name = r.name.toLowerCase();
    const exact = name === needle ? 3000 : name.includes(needle) ? 2000 : r.description.toLowerCase().includes(needle) ? 600
      : r.source.toLowerCase().includes(needle) ? 250 : r.tags.toLowerCase().includes(needle) ? 150 : 0;
    return { ...r, fuzzy, score: exact + fuzzy };
  }).filter((r) => r.fuzzy > 0);
  return { ids: matches.map((r) => r.id), suggestions: matches.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, 7).map((r) => r.id) };
}
for (let cycle = 0; cycle < 10; cycle++) {
  const index = await buildNeuralSearchIndex(records);
  assert.ok(index.every((r) => !('values' in r)), 'index does not retain raw alias/value trees');
  for (const query of ['', 'Hurricane', 'hurricnae', 'Cyclone', 'Windrunner', 'storm texas', 'Austin', 'Polo', 'zzzzzzzzz']) {
    assert.deepEqual(await searchNeuralIndex(index, query), reference(query), `cycle ${cycle}: exact recall/ranking ${query}`);
  }
}
assert.deepEqual(await buildNeuralSearchIndex(records, () => true), []);
const nodes = records.map(({ id }) => ({ id }));
const links = Array.from({ length: 2600 }, (_, i) => ({ source: 'n0', target: nodes[1 + i % 800], evidence: `parallel ${i}` }));
assert.equal(neuralSearchWindow({ nodes, links }, ['n0'], 801).links.length, 2600, 'all incident/parallel edges survive');

const read = (name: string) => readFileSync(`src/features/neural-map/ui/${name}`, 'utf8');
const wrapper = read('NeuralGraphCanvas.tsx');
assert.doesNotMatch(wrapper, /from ['"](?:three|react-force-graph-3d|three-spritetext|\.\/NeuralOverviewCanvas)['"]/);
assert.match(wrapper, /import\('\.\/NeuralForceCanvas'\)/);
assert.match(wrapper, /import\('\.\/NeuralOverviewCanvas'\)/);
assert.doesNotMatch(wrapper, /\.traverse\(|\.dispose\(/, 'wrapper never disposes child/shared GPU owners');
assert.match(read('NeuralForceCanvas.tsx'), /<NeuralFocusLabels/);
assert.match(read('NeuralOverviewCanvas.tsx'), /<NeuralFocusLabels/);
assert.doesNotMatch(read('NeuralForceCanvas.tsx'), /three-spritetext|new SpriteText|label\.geometry/);
assert.match(read('NeuralOverviewCanvas.tsx'), /useLayoutEffect\(\(\) =>/);
assert.doesNotMatch(read('index.tsx'), /graphData\.nodes\.find\(\(candidate\)/);
assert.match(read('index.tsx'), /const visualAffinityLinkCount = useMemo/);
console.log('Neural ownership, storage, ten-cycle search and dense-edge parity passed.');
