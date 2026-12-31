import assert from 'node:assert/strict';
import {capturedSelectionLabel,pointInCapturedArea,selectCapturedRecords} from '../src/features/world-map/runtime/capturedMapSelection';

// x=(lng+180)*2, y=(90-lat)*2. This area covers lng -30..30, lat -30..30.
const area={left:300,top:120,width:120,height:120};
const day=(date:string)=>Date.parse(date);
const points=[
 {id:'in-early',lat:0,lng:0,date:'2026-10-01'},
 {id:'in-late',lat:10,lng:10,date:'2026-10-05T12:00:00Z'},
 {id:'in-undated',lat:-10,lng:-10},
 {id:'out-early',lat:60,lng:0,date:'2026-10-01'},
 {id:'out-side',lat:0,lng:90,date:'2026-10-05'},
];
const ids=(selection:Parameters<typeof selectCapturedRecords>[1])=>selectCapturedRecords(points,selection).selected.map(point=>point.id);

assert.equal(ids({area:null,from:null,through:null}).length,5,'nothing selected keeps every record');
assert.deepEqual(ids({area,from:null,through:null}),['in-early','in-late','in-undated']);
assert.deepEqual(ids({area:null,from:day('2026-10-02'),through:null}),['in-late','in-undated','out-side']);
// Both together: inside the area and inside the dates.
assert.deepEqual(ids({area,from:day('2026-10-01'),through:day('2026-10-01')}),['in-early','in-undated']);
assert.deepEqual(ids({area,from:day('2026-10-02'),through:day('2026-10-09')}),['in-late','in-undated']);
assert.equal(selectCapturedRecords(points,{area,from:day('2026-10-02'),through:null}).undated,1,'an undated record is counted, not hidden');

// An area over the date line holds points on both sides of it.
const dateLine={left:680,top:100,width:80,height:160};
assert.equal(pointInCapturedArea({lat:0,lng:170},dateLine),true);
assert.equal(pointInCapturedArea({lat:0,lng:-170},dateLine),true,'past the line, on the repeated map');
assert.equal(pointInCapturedArea({lat:0,lng:0},dateLine),false);
assert.equal(pointInCapturedArea({lat:80,lng:170},dateLine),false,'latitude does not wrap');
// Edges count as inside.
assert.equal(pointInCapturedArea({lat:30,lng:-30},area),true);

assert.equal(capturedSelectionLabel({count:3,undated:1,hasArea:true,hasDates:true}),'3 records in this area and date range, 1 with no date');
assert.equal(capturedSelectionLabel({count:1,undated:0,hasArea:true,hasDates:false}),'1 record in this area');
assert.equal(capturedSelectionLabel({count:4,undated:2,hasArea:false,hasDates:false}),'4 records in this view','no date range, so no remark about dates');
console.log('A map selection applies area and dates together and counts undated records.');
