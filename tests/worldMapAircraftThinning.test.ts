import assert from 'node:assert/strict';
import {thinByMapCell} from '../src/features/world-map/ui/detailFocus';
// Dense airspace no longer piles markers into one spot (23 Nov 2026). SYNTHETIC positions.
const at=(row:any)=>({lat:row.lat,lng:row.lng}),key=(row:any)=>row.id;
const dense=Array.from({length:400},(_,i)=>({id:'a'+i,lat:51.47+(i%20)*0.001,lng:-0.45+Math.floor(i/20)*0.001}));
const spread=Array.from({length:40},(_,i)=>({id:'s'+i,lat:40+i,lng:-100+i*2}));
const regional=thinByMapCell([...dense,...spread],2_000_000,at,key);
assert.ok(regional.filter(row=>row.id.startsWith('a')).length<=2,'a 2 km cluster draws as one or two markers in a 2,000 km view');
assert.equal(regional.filter(row=>row.id.startsWith('s')).length,40,'well separated aircraft all stay');
assert.equal(regional[0].id,'a0','priority order is kept');
const close=thinByMapCell(dense,20_000,at,key);
assert.ok(close.length>regional.filter(row=>row.id.startsWith('a')).length,'zooming in shows more of the cluster');
assert.equal(thinByMapCell([{id:'x',lat:1,lng:1},{id:'x',lat:30,lng:30}],1_000_000,at,key).length,1,'one marker per aircraft');
console.log('worldMapAircraftThinning: one marker per cell and per aircraft, priority kept, more detail when zoomed in');
