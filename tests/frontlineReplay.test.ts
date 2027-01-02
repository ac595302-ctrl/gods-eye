import assert from 'node:assert/strict';
import { conflictReplay, inReplayArea, editionOnOrBefore, historicalLayers, occurredBy, replayDayEnd } from '../src/features/world-map/runtime/frontlineReplay';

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

// Separate areas never become a bounding rectangle enclosing both watches.
const area = {west:44,east:64,north:39,south:25,additionalPlaces:[{area:{west:34,east:36,north:34,south:29}}]};
const watch = conflictReplay({area,sceneId:'regional',name:'Regional watch'});
assert.equal(watch.editions[0].date, '1989-01-31');
assert.equal(watch.editions[watch.index].date, '2025-12-31');
assert.equal(watch.editions.length, 444);
assert.ok(watch.editions.some(item=>item.date==='2024-02-29'));
assert.ok(inReplayArea({lat:35,lng:51},watch.scope?.area));
assert.ok(inReplayArea({lat:31,lng:35},watch.scope?.area));
assert.ok(!inReplayArea({lat:33,lng:41},watch.scope?.area));
assert.ok(!inReplayArea({lat:50,lng:30},watch.scope?.area));
assert.ok(inReplayArea({lat:0,lng:-178},{west:175,east:-175,north:5,south:-5}));
assert.ok(inReplayArea({lat:-4,lng:18},conflictReplay({name:'Map'}).scope?.area));
