import assert from 'node:assert/strict';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {validateNodeScene} from '../src/components/nodeEngine/nodeScene';
import {mapRecordsScene} from '../src/components/nodeEngine/translators/routeRequest';
import {faceViewer,viewShapeFrame,isMapRecordScene,placeRecordsOnShape,scaleSpecToCount,shapeCapacity,SHAPED_RECORDS_SOURCE} from '../src/components/nodeEngine/translators/recordShape';
import {mapRecordConstruct} from '../src/features/neural-map/ui/mapRecordConstruct';
import {nodeSceneSpecSchema} from '../src/shared/nodeSceneSpec';

// A news map the model cannot read as a layout: 1,500 items (over 200), every third without a Memory id.
const count=1500;
const nodes=Array.from({length:count},(_,index)=>({id:'n'+index,label:'Article '+index,type:index%4?'article':'person',x:40+Math.cos(index)*120,y:-30+Math.sin(index*.7)*80,z:Math.sin(index)*10,...(index%3===2?{}:{metadata:{canonicalObjectId:'wm_obj_'+index}})}));
const records=mapRecordsScene(nodes,[{source:'n0',target:'n1'},{source:'n3',target:'n4'}],true)!;
assert.throws(()=>mapRecordConstruct(records),/1–200/,'precondition: this map cannot be sent to the model as a layout');

// The model's shape (an illustration it wrote from the request alone): a ring with a face.
const spec=nodeSceneSpecSchema.parse({version:1,title:'Signet ring',summary:'x',space:'object',basis:{kind:'illustration',note:'x'},groups:[{id:'gold',label:'Gold'}],
 arrangements:[{id:'built',label:'As built',description:'x',axes:[{label:'u'}],layout:'as-built'}],
 parts:[{id:'band',label:'Band',group:'gold',shape:'torus',size:[10,2,10],at:[0,0,0],count:400,details:[]},{id:'face',label:'Face',group:'gold',shape:'box',size:[8,1.5,8],at:[0,10.5,0],count:100,details:[]}]});

// Rescaling keeps each part's share and reaches the requested total.
const scaled=scaleSpecToCount(spec,count*2+500);
assert.equal(scaled.parts.reduce((sum,part)=>sum+part.count,0),count*2+500);
assert.equal(scaled.parts[0].count,4*scaled.parts[1].count,'parts keep their 4:1 share');
assert.equal(scaleSpecToCount({...spec,parts:[]},5000).parts.length,0,'a shape with only points is left as it is');

const shape=buildSceneFromSpec(scaled,{});
assert.ok(shapeCapacity(shape)>=count,`enough visible positions (${shapeCapacity(shape)})`);
const placed=placeRecordsOnShape(records,shape,'Signet ring');
assert.deepEqual(validateNodeScene(placed),[]);
assert.equal(placed.source,SHAPED_RECORDS_SOURCE);assert.ok(isMapRecordScene(placed)&&isMapRecordScene(records));
// Every record is kept, with its own id, type and links; nothing is sampled away or copied.
assert.equal(placed.nodes.length,count);
assert.deepEqual(placed.nodes.map(node=>node.ref),records.nodes.map(node=>node.ref));
assert.equal(placed.nodes.filter(node=>node.ref.kind==='observation').length,count/3,'items without a Memory id are placed too');
assert.deepEqual(placed.groups,records.groups);assert.deepEqual(Array.from(placed.links!),Array.from(records.links!));
// The shape comes first; "As connected" still holds the map's own layout, so the records can go back.
assert.equal(placed.formations[0].id,'shape');
const network=placed.formations.find(formation=>formation.id==='network')!;
assert.deepEqual(Array.from(network.positions),Array.from(records.formations[0].positions));
// One record per position: no two records share a place.
const shaped=placed.formations[0].positions,places=new Set<string>();
for(let index=0;index<count;index++)places.add(Array.from(shaped.slice(index*3,index*3+3)).join());
assert.equal(places.size,count);
// The shape is fitted over the area the records already occupy (largest half-extent and centre match).
const box=(values:Float32Array)=>{const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];for(let index=0;index<values.length;index++){const axis=index%3;low[axis]=Math.min(low[axis],values[index]);high[axis]=Math.max(high[axis],values[index]);}return {centre:low.map((value,axis)=>(value+high[axis])/2),half:Math.max(...low.map((value,axis)=>(high[axis]-value)/2))};};
const before=box(records.formations[0].positions),after=box(shaped);
assert.ok(Math.abs(after.half-before.half)<before.half*.01,`same extent (${after.half} vs ${before.half})`);
after.centre.forEach((value,axis)=>assert.ok(Math.abs(value-before.centre[axis])<before.half*.01,'same centre'));
// Both parts of the shape carry records, in proportion to their surface.
const faceLow=Math.min(...Array.from({length:count},(_,index)=>shaped[index*3+1]));
assert.ok(faceLow<before.centre[1],'records reach the lower part of the band');
// A ring lying flat (thin along y) is turned to face the map's view axis, so the map shows a circle, not an edge.
{const ringOnly=buildSceneFromSpec(scaleSpecToCount({...spec,parts:[spec.parts[0]]},2000),{}).formations[0].positions;
 const span=(values:Float32Array,axis:number)=>{let low=Infinity,high=-Infinity;for(let index=axis;index<values.length;index+=3){low=Math.min(low,values[index]);high=Math.max(high,values[index]);}return high-low;};
 assert.ok(span(ringOnly,1)<span(ringOnly,2)*.5,'the model built the ring lying flat');
 const turned=faceViewer(ringOnly);
 assert.ok(span(turned,2)<span(turned,1)*.5&&Math.abs(span(turned,0)-span(ringOnly,0))<1e-3,'turned: thin along the view axis, same width');
 const upright=faceViewer(turned);assert.equal(upright,turned,'a shape already facing the view is left as it is');}
// With the camera's frame, the shape faces the camera and fills the visible band, centred there; the camera is not moved.
{const frame=viewShapeFrame([10,20,500],[10,20,0],1.6,{low:-.2,high:1})!;
 const tangent=Math.tan(25*Math.PI/180);
 assert.ok(Math.abs(frame.centre[1]-(20+500*tangent*.4))<1e-6,'centred in the free band above the Build panel');
 assert.ok(Math.abs(frame.half-.8*500*tangent*.6)<1e-6,'fills 80% of the smaller visible half-extent');
 const inView=placeRecordsOnShape(records,shape,'Signet ring',frame),drawn=box(inView.formations[0].positions);
 assert.ok(Math.abs(drawn.half-frame.half)<frame.half*.01,'as large as the frame allows');
 drawn.centre.forEach((value,axis)=>assert.ok(Math.abs(value-frame.centre[axis])<frame.half*.01,'centred in the frame'));
 // A tilted camera: the shape's view axis (z after facing) runs towards the camera.
 const tilted=viewShapeFrame([300,0,300],[0,0,0],1)!;assert.ok(Math.abs(tilted.back[0]-Math.SQRT1_2)<1e-9&&Math.abs(tilted.back[2]-Math.SQRT1_2)<1e-9);
 assert.equal(viewShapeFrame([0,0,0],[0,0,0],1),undefined,'a degenerate camera gives no frame');}
// A shape with too few positions is refused rather than leaving records out.
assert.throws(()=>placeRecordsOnShape(records,buildSceneFromSpec(scaleSpecToCount(spec,300),{}),'Signet ring'),/positions for 1,500 records/);
console.log('nodeRecordShape ok',shapeCapacity(shape),'positions for',count,'records');
