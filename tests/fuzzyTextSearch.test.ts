import assert from 'node:assert/strict';
import { fuzzyTextMatches, fuzzyTextScore } from '../src/utils/fuzzyTextSearch';

assert.equal(fuzzyTextMatches('geopolitcal risck', ['Geopolitical risk assessment']), true);
assert.equal(fuzzyTextMatches('hormuz blockade', ['Strategic impact at the Strait of Hormuz', 'Maritime blockade']), true);
assert.equal(fuzzyTextMatches('basketball', ['European monetary policy']), false);
assert.equal(fuzzyTextMatches('iran blokade', ['Cost of being a Coloradan is weighing on local businesses']), false,
  'single-letter words must not make every longer query token look like a fuzzy match');
assert.equal(fuzzyTextMatches('iran blokade', ['US resumes Iran blockade']), true);
assert.ok(fuzzyTextScore('nvida earning', ['NVDA earnings outlook']) > fuzzyTextScore('nvida earning', ['Weather in Lisbon']));
assert.equal(fuzzyTextMatches('', []), true);
assert.equal(fuzzyTextMatches('华为', ['Huawei 华为 Shenzhen']), true);
assert.equal(fuzzyTextMatches('Москва', ['Moscow Москва']), true);
assert.equal(fuzzyTextMatches('华为', ['European monetary policy']), false);

console.log('Fuzzy text search tests passed.');

