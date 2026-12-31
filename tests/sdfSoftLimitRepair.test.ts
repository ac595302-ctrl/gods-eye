import assert from 'node:assert/strict';
import {checkSdfTree,repairSdfSoftLimits} from '../src/shared/sdfTree';
import {compileSdf} from '../src/components/nodeEngine/sdfSurface';
import {seededRandom} from '../src/components/nodeEngine/nodeScene';
import {readNodeSceneReply} from '../src/features/neural-map/server/nodeSceneReply';
import {NodeSceneIncremental} from '../src/features/neural-map/server/nodeSceneIncremental';
import {rubberDuckSpec} from '../src/components/nodeEngine/translators/goldenObjects';

// 27 Nov 2026: a real GPT-6.2-Sol gas-mask build (75 s) was discarded whole because one noise amount was above its
// scale. Values just outside a shape's limits are corrected and named; real errors are still refused.

// 1. Each soft limit is corrected to its bound, the corrected tree passes the checker, and the input is unchanged.
const hood={op:'noise',amount:0.03,scale:0.02,of:[{op:'union',blend:0.01,chamfer:0.004,of:[
 {op:'ellipsoid',size:[0.2,0.26,0.22]},
 {op:'ribs',depth:0.012,pitch:0.008,of:[{op:'cylinder',r:0.04,h:0.05}]},
 {op:'tube',path:[[0,0,0],[0,-0.1,0.05]],r:0.01,ribs:{depth:0.02,pitch:0.015}},
]}]};
const before=JSON.stringify(hood);
assert.equal(checkSdfTree(hood).ok,false,'the tree as the model wrote it is refused');
const {tree,notes}=repairSdfSoftLimits(hood,'hood');
assert.equal(JSON.stringify(hood),before,'the input is not mutated');
const fixed=tree as any;
assert.equal(fixed.amount,0.02,'noise amount lowered to its scale');
assert.equal(fixed.of[0].blend,0.01,'blend kept');assert.equal('chamfer' in fixed.of[0],false,'chamfer dropped when both are set');
assert.equal(fixed.of[0].of[1].depth,0.008,'rib depth lowered to its pitch');
assert.equal(fixed.of[0].of[2].ribs.depth,0.01,'tube rib depth lowered to the smaller of pitch (0.015) and radius (0.01)');
assert.equal(notes.length,4,'every correction is named');
assert.ok(notes.every(note=>note.startsWith('hood sdf')),'each note names the part and the node path');
assert.deepEqual(checkSdfTree(tree).problems,[],'the corrected tree passes the checker');

// 2. Hard errors are not repaired: a negative amount, a missing child list.
assert.equal(checkSdfTree(repairSdfSoftLimits({op:'noise',amount:-1,scale:0.02,of:[{op:'sphere',r:1}]},'x').tree).ok,false);
assert.equal(checkSdfTree(repairSdfSoftLimits({op:'noise',amount:0.01,scale:0.02},'x').tree).ok,false);
// A valid tree comes back unchanged and with no notes.
const valid={op:'noise',amount:0.01,scale:0.02,of:[{op:'sphere',r:1}]};
assert.deepEqual(repairSdfSoftLimits(valid,'x'),{tree:valid,notes:[]});

// 3. A whole reply shaped like the refused one now yields a scene, with the correction reported.
const duck=rubberDuckSpec();
const reply={...duck,parts:[{id:'hood',label:'Rubber hood',group:duck.groups[0].id,shape:'sdf',size:[0.2,0.26,0.22],at:[0,0,0],count:4000,details:[],sdf:hood},...duck.parts.slice(1)]};
const read=readNodeSceneReply(JSON.stringify(reply));
assert.ok('spec' in read,`the reply is accepted: ${'problem' in read?read.problem:''}`);
if('spec' in read){
 assert.equal(read.adjustments.length,4);
 assert.equal((read.spec.parts[0].sdf as any).amount,0.02);
}
// The reply as written, without the correction, is what the old reader refused.
assert.ok(!checkSdfTree(reply.parts[0].sdf).ok);

// 4. The streaming reader previews the same part instead of stopping the run on it.
const events:any[]=[];
const stream=new NodeSceneIncremental(250000,[],event=>events.push(event));
for(const char of JSON.stringify(reply))stream.feed(char);
const streamed=events.find(event=>event.type==='preview-part'&&event.part.id==='hood');
assert.ok(streamed,'the corrected part is previewed');
assert.equal(streamed.part.sdf.amount,0.02);

// Single-value refusals found in the 27 Nov real-model runs (robot-nasa, turbofan), repaired only where the result is
// exactly defined.
{
 // A rounding larger than the shape allows becomes the largest it allows.
 const box=repairSdfSoftLimits({op:'box',size:[1,2,3],round:.8},'panel');
 assert.equal((box.tree as {round:number}).round,.5);assert.ok(checkSdfTree(box.tree).ok);
 assert.match(box.notes[0],/panel sdf box round 0\.8 lowered to half its smallest side \(0\.5\)/);
 const cylinder=repairSdfSoftLimits({op:'cylinder',r:1,h:3,round:2},'boss');
 assert.equal((cylinder.tree as {round:number}).round,1);assert.ok(checkSdfTree(cylinder.tree).ok);
 // A frame scale given as one value or three equal values is that uniform scale; one that differs per axis is not
 // repaired (no exact uniform equivalent) and is still refused.
 const even=repairSdfSoftLimits({op:'union',of:[{op:'torus',R:2,r:.5,scale:[1.5,1.5,1.5]},{op:'sphere',r:1,scale:[2]}]},'lip');
 assert.deepEqual((even.tree as {of:Array<{scale:number}>}).of.map(child=>child.scale),[1.5,2]);assert.ok(checkSdfTree(even.tree).ok);
 assert.equal(even.notes.length,2);
 const uneven={op:'torus',R:2,r:.5,scale:[1,1,.5]},kept=repairSdfSoftLimits(uneven,'lip');
 assert.equal(kept.notes.length,0);assert.equal(kept.tree,uneven);assert.match(checkSdfTree(kept.tree).problems.join(),/scale must be a positive number/);
 // repeat, polar and mirror given several children copy them together. Independent check: the repaired repeat of two
 // small balls equals the hard union of every copy written out, at random points.
 const a={op:'sphere',r:.3,at:[0,0,0]},b={op:'sphere',r:.2,at:[.5,.4,0]};
 const repeated=repairSdfSoftLimits({op:'repeat',count:[3,1,1],step:[2,0,0],of:[a,b]},'sole');
 assert.ok(checkSdfTree(repeated.tree).ok);assert.match(repeated.notes[0],/sole sdf repeat had 2 children; they are copied together as one union/);
 const copies={op:'union',of:[-2,0,2].flatMap(x=>[{...a,at:[x,0,0]},{...b,at:[.5+x,.4,0]}])};
 const f=compileSdf(repeated.tree).distance,g=compileSdf(copies).distance,random=seededRandom(3);let worst=0;
 for(let i=0;i<4000;i++){const p=[random()*6-3,random()*2-1,random()*2-1];worst=Math.max(worst,Math.abs(f(p[0],p[1],p[2])-g(p[0],p[1],p[2])));}
 assert.ok(worst<1e-9,`repaired repeat differs from the written-out copies by ${worst}`);
 for(const op of [{op:'polar',count:4},{op:'mirror',axis:'x'}]){const fixed=repairSdfSoftLimits({...op,of:[a,b]},'ring');assert.ok(checkSdfTree(fixed.tree).ok,`${op.op} with two children is repaired`);}
 // shell of several children is not the union of their shells (inner walls differ): not repaired.
 const shell={op:'shell',t:.1,of:[a,b]};assert.equal(repairSdfSoftLimits(shell,'x').notes.length,0);assert.match(checkSdfTree(shell).problems.join(),/exactly one child/);
}

console.log('sdfSoftLimitRepair: ok');
