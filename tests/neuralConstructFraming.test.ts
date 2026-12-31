import assert from 'node:assert/strict';
import {PerspectiveCamera,Vector3} from 'three';
import {cameraReachFor,constructFitFrame,constructViewDirection,neuralPresentationFrame} from '../src/features/neural-map/ui/neuralPresentationFrame';

const cloth={min:{x:-120,y:-82,z:-120},max:{x:120,y:75,z:120}};
const pitch={min:{x:-155,y:0,z:-100},max:{x:155,y:0,z:100}};
const chart={min:{x:-155,y:-100,z:0},max:{x:155,y:100,z:0}};
for(const [bounds,space,isCloth] of [[cloth,'object',true],[pitch,'pitch',false],[chart,'pitch',false]] as const){
 const view=constructViewDirection(bounds,space,isCloth);
 if(bounds===chart)assert.equal(view.y,0,'a vertical ranking is not rotated onto a pitch');
 else assert.ok(view.y>view.z,'a ground-plane scene needs a raised view');
 for(const [width,height] of [[1440,880],[390,700]]){
  for(const band of [undefined,{low:-.18,high:.88}]){
   const fit=constructFitFrame(bounds,width,height,view,band);
   assert.ok(fit);
   const camera=new PerspectiveCamera(50,width/height,.1,100000);
   camera.position.set(fit.position.x,fit.position.y,fit.position.z);
   camera.lookAt(fit.target.x,fit.target.y,fit.target.z);camera.updateMatrixWorld(true);
   for(const x of [bounds.min.x,bounds.max.x])for(const y of [bounds.min.y,bounds.max.y])for(const z of [bounds.min.z,bounds.max.z]){
    const ndc=new Vector3(x,y,z).project(camera);
    assert.ok(Math.abs(ndc.x)<=.74&&ndc.y>=(band?.low??-.74)&&ndc.y<=(band?.high??.74)&&Math.abs(ndc.z)<1,'corners stay above the composer and fit at both viewport ratios');
   }
  }
 }
}
assert.equal(constructFitFrame(cloth,0,900),undefined);
assert.equal(constructFitFrame({min:cloth.max,max:cloth.min},800,600),undefined);
const scene={children:[{name:'neural-build-presentation',userData:{buildBounds:pitch,buildViewDirection:constructViewDirection(pitch,'pitch',false)}}]};
const engine={cameraPosition(){},scene:()=>scene,disposeSceneObjects(){}};
assert.ok(neuralPresentationFrame(engine,[],800,600)!.position.y>0);
const combined=neuralPresentationFrame(engine,[{x:900,y:0,z:0}],800,600)!;
assert.ok(combined.target.x>300,'Fit still includes distant loaded Memory records');
assert.equal(combined.position.y,combined.target.y,'canonical map keeps its normal framing');
// Camera reach (portrait, 19 Nov): a full-size figure drawn at 100x (about 170,000 units tall) must be framable and
// drawn within the far plane; the library default (50,000 max distance, 125,000 far) could do neither.
{const libraryDefault={maxDistance:50000,far:125000};
 const figure={min:{x:-30000,y:-85000,z:-15000},max:{x:30000,y:85000,z:15000}};
 const fit=constructFitFrame(figure,1400,840)!;
 const distance=Math.hypot(fit.position.x-fit.target.x,fit.position.y-fit.target.y,fit.position.z-fit.target.z);
 assert.ok(distance>libraryDefault.maxDistance,`the default reach cannot frame it (${Math.round(distance)})`);
 const reach=cameraReachFor(figure,libraryDefault),radius=Math.hypot(60000,170000,30000)/2;
 assert.ok(distance<=reach.maxDistance,'the fitted camera is within the extended reach');
 assert.ok(distance+radius<=reach.far,'the far side of the figure is inside the far plane from the fitted camera');
 const ring={min:{x:-1300,y:-1300,z:-200},max:{x:1300,y:1300,z:200}};
 assert.deepEqual(cameraReachFor(ring,libraryDefault),libraryDefault,'a small construct leaves the map limits unchanged');
 assert.deepEqual(cameraReachFor({min:{x:0,y:0,z:0},max:{x:NaN,y:0,z:0}} as any,libraryDefault),libraryDefault,'invalid bounds change nothing');
 // The large-scene Overview renderer's orbit controls have no distance limit (Infinity). That stays, and the far
 // plane is always finite: an infinite far plane breaks the projection and nothing draws (native nov19b, 20 Nov).
 const overview=cameraReachFor(figure,{maxDistance:Infinity,far:100000});
 assert.equal(overview.maxDistance,Infinity);assert.ok(Number.isFinite(overview.far)&&overview.far>=distance+radius,`finite far plane (${overview.far})`);
 const projection=new PerspectiveCamera(50,1.6,.1,overview.far);projection.updateProjectionMatrix();
 assert.ok(projection.projectionMatrix.elements.every(Number.isFinite),'the projection matrix stays finite');}
console.log('Construct camera: all corners fit at both ratios, flat pitch opens visibly and combined Fit still includes the Memory map.');
