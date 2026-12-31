import assert from 'node:assert/strict';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {OcclusionSpread} from '../src/components/nodeEngine/occlusionSampling';
import {spreadOrder} from '../src/components/nodeEngine/sampling';
import {composeBuiltConstructScenes} from '../src/shared/neuralSceneComposition';
import {nodeSceneSpecSchema} from '../src/shared/nodeSceneSpec';

// Fixes from the 14 November review. Each expected value is worked out by hand.

// spreadOrder: every index once, and any prefix spread evenly over the range.
{const order=spreadOrder(1000);assert.deepEqual([...order].sort((a,b)=>a-b),[...Array(1000).keys()],'a permutation');
 for(const share of [.05,.1,.3]){const tenths=new Array(10).fill(0);for(const index of order.slice(0,1000*share))tenths[Math.floor(index/100)]++;
  assert.ok(tenths.every(count=>Math.abs(count-100*share)<=Math.max(2,100*share*.25)),`a ${share*100}% prefix is even over ten equal stretches: ${tenths.join(', ')}`);}
 assert.equal(spreadOrder(0).length,0);assert.deepEqual([...spreadOrder(1)],[0]);}

const spec=nodeSceneSpecSchema.parse({version:1,title:'Ball',summary:'x',space:'object',basis:{kind:'illustration',note:'x'},groups:[{id:'g',label:'G'}],points:[],links:[],
 arrangements:[{id:'a',label:'A',description:'x',axes:[{label:'u'}],layout:'as-built'}],
 parts:[{id:'ball',label:'Ball',group:'g',shape:'sphere',size:[4,4,4],at:[7,0,0],count:400,details:[]}]});
// A view records its fit: shown = (built − centre) × scale. The same seed gives the same nodes in source coordinates.
{const shown=buildSceneFromSpec(spec).formations[0],raw=buildSceneFromSpec(spec,{sourceCoordinates:true}).formations[0],fit=shown.fit!;
 assert.ok(Math.abs(fit.centre[0]-7)<.05&&Math.abs(fit.scale-2.6/4)<.01,`a 4-wide ball at x = 7 is fitted at about 0.65 around (7, 0, 0): ${fit.scale.toFixed(4)}, ${fit.centre.map(v=>v.toFixed(3)).join(', ')}`);
 for(let i=0;i<raw.positions.length;i++)assert.ok(Math.abs(shown.positions[i]-(raw.positions[i]-fit.centre[i%3])*fit.scale)<1e-5);
 assert.deepEqual(raw.fit,{scale:1,centre:[0,0,0]},'source coordinates are not fitted');}

// A composed scene that mixes a construct with exact curvature and one without says which nodes have none, so the
// renderer estimates curvature for those only (before, the whole scene counted as exact and the second lost its smoothing).
{const exact=buildSceneFromSpec(spec),count=exact.formations[0].positions.length/3;
 const plain={...exact,formations:exact.formations.map(({shape:_shape,shapeScale:_shapeScale,...view})=>view)};
 const placed=(constructId:string,offset:[number,number,number])=>({constructId,label:constructId,visible:true,offset,scale:1}) as any;
 const mixed=composeBuiltConstructScenes([{construct:placed('a',[0,0,0]),scene:exact},{construct:placed('b',[5,0,0]),scene:plain}],'Mixed')!.formations[0];
 assert.deepEqual(mixed.shapeInexact,[[count,2*count]]);assert.ok(mixed.shape!.subarray(count*6).every(value=>value===0)&&mixed.shape!.subarray(0,count*6).some(value=>value!==0));
 const both=composeBuiltConstructScenes([{construct:placed('a',[0,0,0]),scene:exact},{construct:placed('b',[5,0,0]),scene:exact}],'Exact')!.formations[0];
 assert.equal(both.shapeInexact,undefined,'all exact: nothing to estimate');
 const neither=composeBuiltConstructScenes([{construct:placed('a',[0,0,0]),scene:plain},{construct:placed('b',[5,0,0]),scene:plain}],'Plain')!.formations[0];
 assert.equal(neither.shape,undefined);assert.equal(neither.shapeInexact,undefined);}

// A spread that is running when the renderer's buffers grow continues in the new buffers.
{const positions=Float32Array.from([0,0,0, .1,0,0, .2,0,0, .3,0,0]),out=new Float32Array(4),subset=Int32Array.from([0,3]),values=Float32Array.from([.5,.9]);
 const spread=new OcclusionSpread(positions,0,4,()=>0,subset,values,.1,out);
 const larger=new Float32Array(24);larger.set(positions);const grown=new Float32Array(8);grown.set(out);spread.retarget(larger,grown);
 while(!spread.step(50)){}
 assert.deepEqual([...grown.subarray(0,4)].map(value=>Number(value.toFixed(2))),[.5,.5,.9,.9],'each node takes its nearest sample, written to the new buffer');}
console.log('nodeEngineReviewFixes ok');
