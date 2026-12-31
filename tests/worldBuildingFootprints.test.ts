import assert from 'node:assert/strict';
import {readBuildingFootprints} from '../src/shared/buildingFootprints';
const square=(x:number,y:number,n:number)=>[[x,y],[x+n,y],[x+n,y+n],[x,y+n],[x,y]];
const shell=square(0,0,.001), hole=square(.0002,.0002,.0005);
const building={type:'Feature',id:1,properties:{building:'yes',height_basis:'measured',height_ft:10},
  geometry:{type:'MultiPolygon',coordinates:[[shell,hole],[square(.002,0,.001)]]}};
const from=(...features:unknown[])=>readBuildingFootprints(new TextEncoder().encode(JSON.stringify({
  type:'FeatureCollection',source:'Survey fixture',license:'Synthetic',features,
})));
const [one]=from(building).features;
assert.equal(one.rings.length,3);
assert.equal(one.plan.split('M').length,4);
assert.equal(one.model?.walls.length,12);
assert.equal(one.height?.metres,3.048);
assert.ok(Math.abs(one.area-111.195**2*1.75)<0.01);
assert.equal(one.license,'Synthetic');
assert.equal(one.source,'Survey fixture');
for(const properties of [{building:true},{building:true,height_m:11,height_basis:'estimated'},
  {...building.properties,height_m:4},{...building.properties,height_ft:-1}]){
  assert.equal(from({...building,properties}).features[0].model,undefined);
}
for(const coordinates of [
  [[shell.slice(1)]], [[[shell[0],shell[2],shell[1],shell[3],shell[0]]]],
  [[shell,square(.002,0,.0001)]], [[shell,square(0,0,.0001)]], [[shell],[shell]],
  [[square(-179,30,.001)],[square(179,30,.001)]], [[square(1,1,.000001)]],
  [[shell.map(p=>[...p,10])]], [[Array(193).fill([1,1])]],
]){
  assert.throws(()=>from({...building,geometry:{...building.geometry,coordinates}}));
}
assert.throws(()=>from(building,building),/unique/);
assert.throws(()=>from(building,{...building,id:2,properties:{'building:part':'yes'}}),/whole/);
assert.throws(()=>from(building,{...building,id:2,geometry:{type:'Point',coordinates:[1,2]}}),/polygons/);
assert.throws(()=>from(...Array.from({length:129},(_,id)=>({...building,id}))),/smaller/);
assert.throws(()=>readBuildingFootprints(new Uint8Array(1_048_577)),/smaller/);
assert.throws(()=>readBuildingFootprints(new TextEncoder().encode('id,lat,lng')),/UTF-8/);
console.log('World Map building footprints passed');
