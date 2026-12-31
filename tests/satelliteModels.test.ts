import assert from 'node:assert/strict';
import * as THREE from 'three';
import {genericSatelliteGeometry,orbitalBasis,orbitalPoint,satelliteMatrix,starlinkGeometry} from '../src/features/world-map/ui/components/orbitalModelRenderer';
import {groundHeading} from '../src/features/world-map/runtime/orbits';

// World Map satellite models are built in code (no asset fetch): one painted geometry per kind, one
// instanced draw each. Frame: +Y away from the Earth, +Z along travel, wingspan 1 along X.
const starlink=starlinkGeometry(),generic=genericSatelliteGeometry();
const size=(geometry:THREE.BufferGeometry)=>geometry.boundingBox!.getSize(new THREE.Vector3());
assert.ok(starlink.spanMetres>28&&starlink.spanMetres<32,'Starlink V2 Mini spans about 30 m');
assert.ok(Math.abs(size(starlink.geometry).x-1)<1e-6,'normalised to a unit wingspan');
assert.ok(size(starlink.geometry).y<.2&&size(starlink.geometry).z<.2,'a long, flat silhouette');
const box=starlink.geometry.boundingBox!;assert.ok(Math.abs(box.max.x+box.min.x)<1e-6,'two symmetric wings');
assert.ok(Math.abs(generic.geometry.boundingBox!.max.x+generic.geometry.boundingBox!.min.x)<1e-6,'the generic satellite has two symmetric wings');
const triangles=(geometry:THREE.BufferGeometry)=>geometry.attributes.position.count/3;
assert.ok(triangles(starlink.geometry)<1500&&triangles(generic.geometry)<1500,`bounded geometry (${triangles(starlink.geometry)} and ${triangles(generic.geometry)} triangles)`);
// Painted detail: solar cells (deep blue), a light bus top, dark Earth-facing antenna tiles.
const colours=new Set<string>();const c=starlink.geometry.attributes.color as THREE.BufferAttribute;
for(let i=0;i<c.count;i++)colours.add(new THREE.Color(c.getX(i),c.getY(i),c.getZ(i)).getHexString());
assert.ok([...colours].some(hex=>{const col=new THREE.Color('#'+hex);return col.b>col.r*1.8&&col.b<.6;}),'blue solar cells');
assert.ok(colours.has('e7ebef')&&colours.has('39434e'),'bus top and antenna tiles');

// Orientation: flat side faces the ground, wings across the direction of travel.
const row={lat:10,lng:20,altitudeKm:550,noradId:1,headingDeg:90};
const matrix=satelliteMatrix(row,1000),x=new THREE.Vector3(),y=new THREE.Vector3(),z=new THREE.Vector3();matrix.extractBasis(x,y,z);
const basis=orbitalBasis(10,20);
assert.ok(y.normalize().dot(basis.up)>.999,'model up is local up');
assert.ok(z.normalize().dot(basis.east)>.999,'travelling east at heading 90');
assert.ok(Math.abs(x.length()-1000)<1e-6&&matrix.determinant()>0,'scaled, not mirrored');
assert.ok(new THREE.Vector3().setFromMatrixPosition(matrix).distanceTo(orbitalPoint(10,20,550_000))<1e-3,'at its orbital position');

// Ground heading from an inertial state: a prograde equatorial orbit travels east; a polar one north.
const r=6928;
assert.ok(Math.abs(groundHeading({x:r,y:0,z:0},{x:0,y:7.6,z:0},0,0,0)-90)<.01,'equatorial prograde: east');
// A polar orbit heads north, a few degrees west over the ground once the Earth's rotation (0.5 km/s at
// this radius, against 7.6 km/s) is removed: atan(0.505/7.6) is about 3.8 degrees.
const polar=groundHeading({x:r,y:0,z:0},{x:0,y:0,z:7.6},0,0,0);
assert.ok(polar>355.8&&polar<356.6,`polar ascending: north, drifting west (${polar.toFixed(2)})`);
console.log('satelliteModels ok');

assert.ok(orbitalPoint(0,0,0).distanceTo(new THREE.Vector3(6378137,0,0))<.001,'WGS84 equator');
assert.ok(orbitalPoint(90,0,0).distanceTo(new THREE.Vector3(0,0,6356752.314245))<.001,'WGS84 pole');
assert.ok(Math.abs(orbitalPoint(0,90,400000).y-6778137)<.001,'orbital altitude is in metres');
const b=orbitalBasis(37,-122);assert.ok(Math.abs(b.east.dot(b.up))<1e-12);assert.ok(Math.abs(b.north.dot(b.up))<1e-12);
assert.ok(b.east.clone().cross(b.north).distanceTo(b.up)<1e-12,'orientation preserves right-handed geographic coordinates');

// Picking: the clickable area is the drawn model; nothing behind the Earth is picked.
{
 const {pickSatellite,hiddenByEarth,satelliteDisplaySpan}=await import('../src/features/world-map/ui/components/orbitalModelRenderer');
 const camera=new THREE.PerspectiveCamera(35,1.5,10,150_000_000);
 camera.position.copy(orbitalPoint(0,0,20_000_000));camera.up.set(0,0,1);camera.lookAt(0,0,0);camera.updateMatrixWorld();camera.updateProjectionMatrix();
 const below={lat:0,lng:0,altitudeKm:550,layerId:'satellitesStarlink',name:'below'},far={lat:0,lng:180,altitudeKm:550,layerId:'satellitesStarlink',name:'far side'};
 const spans={starlink:30,generic:13};
 assert.equal(pickSatellite([below,far],camera,1200,800,600,400,spans)?.name,'below','a click on the model picks it');
 assert.equal(pickSatellite([below],camera,1200,800,600+10,400,spans)?.name,'below','a click on its wing still picks it');
 assert.equal(pickSatellite([below],camera,1200,800,600+20,400,spans),null,'a click beside the smaller marker does not select it');
 assert.equal(pickSatellite([below],camera,1200,800,600+90,400,spans),null,'a click well clear of the model does not');
 assert.ok(hiddenByEarth(camera.position,orbitalPoint(0,180,550_000)),'the far side is hidden by the Earth');
 assert.ok(!hiddenByEarth(camera.position,orbitalPoint(0,0,550_000)),'the near side is not');
 assert.equal(pickSatellite([far],camera,1200,800,600,400,spans),null,'never picks through the Earth');
 const projection = (kind: keyof typeof spans, distance: number, height: number) =>
   satelliteDisplaySpan(kind,spans[kind],distance,.63,height) / (distance*.63) * height;
 assert.ok(projection('starlink',20_000_000,800) >= 20 && projection('starlink',20_000_000,800) <= 24);
 assert.ok(projection('generic',20_000_000,800) >= 17 && projection('generic',20_000_000,800) <= 20);
 assert.ok(projection('starlink',20_000_000,1600) <= 28.01);
 assert.ok(projection('starlink',600_000,800) > 40 && projection('starlink',30_000,800) <= 61);
 console.log('satellite picking ok');
}
