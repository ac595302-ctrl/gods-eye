import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mapLocalSearchMatches } from '../src/features/world-map/ui/searchRelevance';

const result = (title: string, summary = '', source = 'Fixture News', type = 'news') => ({ title, summary, source, type });
assert.equal(mapLocalSearchMatches(result('Faustin-Archange Touadéra'), 'Austin'), false);
assert.equal(mapLocalSearchMatches(result('Unrelated', 'Talks with Faustin'), 'Austin'), false);
assert.equal(mapLocalSearchMatches(result('Austin Engineering'), 'Austin'), true);
assert.equal(mapLocalSearchMatches(result('City briefing', 'Austin residents meet'), 'Austin'), true);
assert.equal(mapLocalSearchMatches(result('City briefing', '', 'Austin Chronicle'), 'Austin'), true);
assert.equal(mapLocalSearchMatches(result('Saved investigation', '', 'Intel Search'), 'intel sea'), true);
assert.equal(mapLocalSearchMatches(result('Sydney weather'), 'Syd'), true);
assert.equal(mapLocalSearchMatches(result('Paris and Sydney weather'), 'Syd Pari'), true);
assert.equal(mapLocalSearchMatches(result('Austin weather'), 'Austin traffic'), false);
assert.equal(mapLocalSearchMatches(result('San José transport'), 'san jose'), true);
assert.equal(mapLocalSearchMatches(result('O’Connor briefing'), "O'Connor"), true);
assert.equal(mapLocalSearchMatches(result('NVDA market news'), '$nvda'), true);
assert.equal(mapLocalSearchMatches(result('前往北京市旅行'), '北京'), true);
assert.equal(mapLocalSearchMatches(result('Austin'), ''), false);
assert.equal(mapLocalSearchMatches(result('Austin'), '[]'), false);

const source = fs.readFileSync('src/features/world-map/ui/index.tsx', 'utf8');
assert.match(source, /worldMapCatalogCandidates\(\{exactMatches:\(catalog\.exactMatches\|\|\[\]\)\.filter\(wordMatch\),objects:catalog\.objects\.filter\(wordMatch\)\},WORLD_MAP_MEMORY_OBJECT_LIMIT\)/,
  'canonical keyword matches pass word eligibility before placement and display');
console.log('Map local relevance preserves visible prefixes/provenance without embedded-name lookalikes.');
