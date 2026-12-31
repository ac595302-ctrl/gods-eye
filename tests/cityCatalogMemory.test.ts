import assert from 'node:assert/strict';
import cities from '../src/features/world-map/runtime/geographic-data/gazetteer/cityCatalog';
import { newsCityGazetteerReady, releaseNewsCityGazetteer, resolveNewsLocationDetailed, warmNewsCityGazetteer } from '../src/features/world-map/runtime/geographic-data/newsGeoExtraction';

// The list of towns is held while places are looked up, and goes with its release, in the server and in the window.
const find = () => resolveNewsLocationDetailed({ title: 'Flooding in Toulouse, France', summary: '' } as Parameters<typeof resolveNewsLocationDetailed>[0])?.label;
const count = cities.length; assert.ok(count > 20_000);
// World Map closed and opened again while the very first load was on its way: the second load finds the whole list too.
void warmNewsCityGazetteer(); releaseNewsCityGazetteer();
await warmNewsCityGazetteer(); assert.ok(newsCityGazetteerReady()); const place = find(); assert.match(String(place), /Toulouse/);
assert.equal(cities.length, 0, 'the module, which is never let go, keeps no parsed rows');
releaseNewsCityGazetteer(); assert.equal(newsCityGazetteerReady(), false);
// The next use makes the list again from its text, and finds the same.
await warmNewsCityGazetteer(); assert.equal(find(), place);
// Released before it was there: it stays released, and the next use loads it whole.
releaseNewsCityGazetteer(); const late = warmNewsCityGazetteer(); releaseNewsCityGazetteer(); await late; assert.equal(newsCityGazetteerReady(), false);
await warmNewsCityGazetteer(); assert.equal(find(), place); releaseNewsCityGazetteer();
console.log(`City list: ${count.toLocaleString('en-US')} towns, let go and read again with the same answer.`);
