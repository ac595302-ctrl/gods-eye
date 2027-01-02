import assert from 'node:assert/strict';
import { editionOnOrBefore, historicalLayers, occurredBy, replayDayEnd } from '../src/features/world-map/runtime/frontlineReplay';

const dates = ['2022-05-15','2022-05-27','2023-01-01'].map(date => ({date,source:'',url:'',license:'',areas:[]}));
assert.equal(editionOnOrBefore(dates,'2022-05-14'), -1);
assert.equal(editionOnOrBefore(dates,'2022-05-20'), 0);
assert.equal(editionOnOrBefore(dates,'2022-05-27'), 1);
assert.equal(replayDayEnd('2022-05-27').toISOString(), '2022-05-27T23:59:59.999Z');
assert.equal(occurredBy({date:'2022-05-27 00:00:00.000'},'2022-05-27'), true);
for (const date of ['2022-05-28','2022-04-31','2021-09-01','unknown','']) {
  assert.equal(occurredBy({date},'2022-05-27'), false);
}
assert.equal(occurredBy({date:'2022-05-13',dateEnd:'2022-05-28'},'2022-05-27'),false);
const current = Object.freeze({news:true,aviation:true,worldCountryBorders:true,worldConflictEvents:false});
assert.deepEqual(historicalLayers(current),{news:true,aviation:false,worldCountryBorders:true,worldConflictEvents:true});
