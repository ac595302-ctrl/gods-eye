import assert from 'node:assert/strict';
import * as THREE from 'three';
import { distantSites, flightPointSymbol, measuredPointSymbol, newsPointSymbol, POINT_DETAIL_RANGE, sitePointStyle } from '../src/features/world-map/runtime/mapPointStyles';
import { sameGlyphRows } from '../src/features/world-map/runtime/layerGlyphs';
import { createLayerGlyphScene } from '../src/features/world-map/ui/components/layerGlyphRenderer';
import { createAircraftScene } from '../src/features/world-map/ui/components/aircraftModelRenderer';
import { createSatelliteScene, orbitalPoint } from '../src/features/world-map/ui/components/orbitalModelRenderer';
import type { MapOverlay, OverlayPass } from '../src/features/world-map/ui/components/mapOverlay';

assert.deepEqual([1,2,4,8,16,64].map(newsPointSymbol),[0,1,2,3,4,5]);
assert.deepEqual([-1,-.5,0,.5,1].map(measuredPointSymbol),[6,7,8,9,9]);
assert.equal(flightPointSymbol(null),18);
assert.notEqual(flightPointSymbol(0),18);
assert.equal(flightPointSymbol(450),flightPointSymbol(90));
assert.equal(flightPointSymbol(-45),flightPointSymbol(315));
const row={id:'site',lat:0,lng:0,ground:true,altitude:0,key:'site',...sitePointStyle('power-plants','Hydro',200)};
const airport={...row,id:'airport',lng:1,...sitePointStyle('airports','large_airport',null)};
const plant={...row,id:'generator',lng:2,...sitePointStyle('power-plants','Nuclear',1800)};
assert.equal(sameGlyphRows([row],[{...row,symbol:plant.symbol}]),false);
const edit={...row,id:'added',edit:'added'};
assert.deepEqual(distantSites([row,edit,{...row,id:'other'},airport,plant],1_000_000,1),[row,edit,airport,plant]);

const original=globalThis.document;
Object.assign(globalThis,{document:{createElement:()=>({getContext:()=>({})})}});
try {
  const passes=new Set<OverlayPass>();
  let schedules=0;
  const overlay={ add(pass:OverlayPass){passes.add(pass);return ()=>passes.delete(pass);}, schedule(){schedules++;} } as unknown as MapOverlay;
  const drawn:THREE.Scene[]=[];
  const renderer={ getPixelRatio:()=>1,info:{render:{calls:0}}, render(scene:THREE.Scene){drawn.push(scene);} } as unknown as THREE.WebGLRenderer;
  function draw(range=20_000_000){
    drawn.length=0;
    const before=schedules;
    for(const pass of passes) assert.ok(!pass.draw({renderer,width:1024,height:768,now:1000,view:{range,center:{lat:0,lng:0},tilt:0,heading:0}}));
    assert.equal(schedules,before,'idle symbols do not schedule frames');
    return drawn;
  }
  function batch(length:number){
    assert.equal(drawn.length,1);
    assert.equal(drawn[0].children.length,1,'no depth mesh, lights or duplicate models');
    const points=drawn[0].children[0] as THREE.Points;
    assert.ok(points.isPoints);
    const g=points.geometry;
    assert.equal(g.drawRange.count,length);
    assert.equal(g.attributes.position.array.BYTES_PER_ELEMENT*3+g.attributes.ink.array.BYTES_PER_ELEMENT*4,16);
    return g;
  }
  const glyphs=createLayerGlyphScene(overlay);
  glyphs.update([row,airport,plant,{...row,id:'country',symbol:measuredPointSymbol(.6),color:'rgba(104,214,198,1)'},{...row,id:'news',symbol:newsPointSymbol(13)}]);
  draw();
  const all=batch(5);
  assert.deepEqual(Array.from(all.attributes.ink.array.slice(12,16)),[104,214,198,9]);
  assert.deepEqual([0,1,2,3,4].map(i=>all.attributes.ink.getW(i)),[12,11,13,9,4]);
  const version=(all.attributes.position as THREE.BufferAttribute).version;
  draw(1_100_000);
  assert.equal((batch(5).attributes.position as THREE.BufferAttribute).version,version,'camera-only frames do not write positions');
  glyphs.update([plant]);
  draw();
  assert.equal(batch(1),all,'a smaller replacement reuses the buffers without drawing stale sites');
  glyphs.showDots(false);
  assert.equal(draw().length,0,'no duplicate points on the Construct surface');
  glyphs.dispose();
  const status={dataset:{}} as HTMLElement;
  const owner=new AbortController();
  const aircraft=createAircraftScene(overlay,status,owner.signal);
  aircraft.update([{id:'a',lat:0,lng:0,heading:90,altitude:1000,military:true}]);
  draw(3_500_000);
  assert.equal(batch(1).attributes.ink.getW(0),flightPointSymbol(90));
  assert.ok(draw(POINT_DETAIL_RANGE-1)[0].children.some(node=>(node as THREE.InstancedMesh).isInstancedMesh&&(node as THREE.InstancedMesh).count===1));
  draw();batch(1);
  const civil={id:'civil',lat:1,lng:2,heading:0,altitude:1000,military:false};
  aircraft.update([civil,{...civil,id:'military',military:true}]);
  assert.equal(draw().length,2,'civil aircraft retain their own detail pass alongside military symbols');
  assert.equal(drawn[0].children.filter(node=>node.visible&&(node as THREE.InstancedMesh).isInstancedMesh&&(node as THREE.InstancedMesh).count===1).length,1);
  aircraft.update([civil]);
  assert.equal(draw().length,1,'withdrawing the military feed also removes its entire symbol pass');
  aircraft.dispose();
  const orbits=await createSatelliteScene(overlay,status,owner.signal);
  orbits.update(['satellites','satellitesGps','satellitesWeather','satellitesStarlink'].map((layerId,index)=>({
    layerId,lat:0,lng:index,altitudeKm:400,noradId:index,name:'Synthetic',detail:null,speedKmS:7,epochAgeHours:1,
  })));
  draw(26_000_000);
  const satellites=batch(4);
  assert.deepEqual([0,1,2,3].map(i=>satellites.attributes.ink.getW(i)),[14,15,16,17]);
  assert.equal(satellites.attributes.position.getX(0),orbitalPoint(0,0,400_000).x);
  assert.ok(draw(250_000)[0].children.some(node=>(node as THREE.InstancedMesh).count===3),'close orbit keeps the detailed models');
  draw();batch(4);
  const mission={layerId:'satellitesMilitary',lat:0,lng:0,altitudeKm:400,noradId:10,name:'Documented mission fixture',detail:null,speedKmS:7,epochAgeHours:1,missionColor:'#c4a7ff'};
  const ordinary={...mission,layerId:'satellites',noradId:11,missionColor:undefined};
  orbits.update([mission,ordinary]);
  draw(26_000_000);
  assert.deepEqual(Array.from(batch(2).attributes.ink.array.slice(0,4)),[196,167,255,14],'public mission hue on the compact satellite silhouette');
  const orbitMesh=draw(250_000)[0].children.find(node=>(node as THREE.InstancedMesh).isInstancedMesh&&(node as THREE.InstancedMesh).count===2) as THREE.InstancedMesh;
  assert.ok(orbitMesh);
  const actualTint=new THREE.Color();
  orbitMesh.getColorAt(0,actualTint);assert.equal(actualTint.getHexString(),'c4a7ff');
  orbitMesh.getColorAt(1,actualTint);assert.equal(actualTint.getHexString(),'ffffff');
  orbits.update([ordinary]);
  draw(250_000);orbitMesh.getColorAt(0,actualTint);
  assert.equal(actualTint.getHexString(),'ffffff','withdrawing mission layer clears old tint from retained model instance');
  owner.abort();
  assert.equal(passes.size,0);
  assert.equal(draw().length,0);
} finally { Object.assign(globalThis,{document:original}); }
console.log('World point styles, 16-byte batches, retention, model transitions and cleanup passed.');
