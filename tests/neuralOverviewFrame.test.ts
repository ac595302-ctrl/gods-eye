import assert from 'node:assert/strict';
import {neuralOverviewFrame} from '../src/features/neural-map/ui/neuralOverviewFrame';
import {neuralArrangementFrame,neuralSearchFrame} from '../src/features/neural-map/ui/neuralSearchFrame';
const nodes=Array.from({length:100},(_,i)=>({id:'n'+i,x:Math.cos(i)*80,y:Math.sin(i)*60,z:(i%7)*5}));
const links=nodes.slice(1).map((node,i)=>({source:nodes[i].id,target:{id:node.id}}));
const outliers=Array.from({length:5},(_,i)=>({id:'far'+i,x:100000+i*10000,y:-100000,z:50000}));
const input=[...nodes,...outliers],original=structuredClone(input);
const fit=neuralSearchFrame(input,1200,800)!,reset=neuralOverviewFrame(input,links,1200,800)!;
assert.ok(fit.position.z-fit.target.z>100000);
assert.ok(reset.position.z-reset.target.z<700,'A distant disconnected record cannot make Recenter unreadable');
assert.ok(Math.abs(reset.target.x)<100&&Math.abs(reset.target.y)<100);
const longBranch=neuralOverviewFrame(input,[...links,...outliers.map(node=>({source:'n0',target:node.id}))],1200,800)!;
assert.ok(longBranch.position.z-longBranch.target.z<700,'A few distant connected branches cannot flatten the main component');
assert.deepEqual(input,original,'Framing cannot change coordinates or exclude retained graph records');
assert.equal(neuralOverviewFrame([],[],1200,800),undefined);
assert.equal(neuralOverviewFrame(nodes,links,0,800),undefined);
assert.deepEqual(neuralOverviewFrame(nodes.slice(0,2),[],1200,800),neuralSearchFrame(nodes.slice(0,2),1200,800));
console.log('Recenter uses a readable main component without changing data; explicit Fit retains exact whole-graph bounds.');

// An arrangement the operator presses (19 Dec 2026: "By type" beside an open side panel put half of its records outside
// the stage). A front-on camera at distance d sees ±d·tan25° up and down, and that times the stage's shape across.
const front=(x:number,y:number,d:number)=>({position:{x,y,z:d},matrixWorldInverse:{elements:[1,0,0,0, 0,1,0,0, 0,0,1,0, -x,-y,-d,1]}});
const spread=[{x:-400,y:0,z:0},{x:400,y:120,z:0},{x:0,y:-120,z:0}];
const wanted=neuralSearchFrame(spread,700,600,72,40)!;
const reach=(d:number)=>d*Math.tan(25*Math.PI/180)*700/600;
assert.ok(reach(300)<400&&reach(1200)>400,'the two cameras below see less, and more, than the arrangement');
assert.deepEqual(neuralArrangementFrame(front(0,0,300),spread,700,600,72,40),wanted,'records outside the stage: the camera goes to the fitted view');
const near=wanted.position.z*1.05;
assert.equal(neuralArrangementFrame(front(0,0,near),spread,700,600,72,40),undefined,'every record in view at a readable size: the camera stays');
assert.deepEqual(neuralArrangementFrame(front(0,0,wanted.position.z*1.4),spread,700,600,72,40),wanted,'a far camera that makes the map small goes to the fitted view');
// 1,227 units away the view reaches 572 up and down. From y = -400 the top record is 520 up: inside the stage, but under the rows.
assert.deepEqual(neuralArrangementFrame(front(0,-400,near),spread,700,600,72,40),wanted,'a record under the top rows counts as out of view');
assert.equal(neuralArrangementFrame(front(0,-400,near),spread,700,600,72,0),undefined,'without rows over the top, the same record is in view');
assert.equal(neuralArrangementFrame(front(0,0,300),[],700,600),undefined,'nothing placed, nothing framed');
console.log('arrangement framing ok');

// Measured floating inspector at the right. Project the actual 3D points to
// screen coordinates independently, including a point in front of its peers.
for(const [width,height,right] of [[1180,650,474],[938,710,438],[702,472,466]]){
  const points=[{x:282,y:15,z:293},{x:-174,y:-20,z:-188},{x:15,y:168,z:101}];
  const {position:eye}=neuralSearchFrame(points,width,height,112,48,right)!;
  for(const point of points){
    const screenX=width/2+(point.x-eye.x)*height/(2*Math.tan(25*Math.PI/180)*(eye.z-point.z));
    assert.ok(screenX>=30&&screenX<width-right-30,'Fit keeps every node clear of the floating inspector');
  }
}
