import assert from 'node:assert/strict';
import {checkSdfTree,compileSdf,polygonizeSdf,sampleSdf} from '../src/components/nodeEngine/sdfSurface';
import {seededRandom} from '../src/components/nodeEngine/nodeScene';
import {MAX_SDF_COST,MAX_SDF_STROKES,repairSdfSoftLimits} from '../src/shared/sdfTree';

// Sculpt strokes. Expected positions come from each brush's definition solved by fixed-point iteration here (the
// falloffs: draw/grab/smooth/flatten (1 − t²)³, inflate (1 − t⁴)², crease (1 − t)², t = distance / radius).
type Dot={p:number[];n:number[]};
function sample(tree:unknown,count:number,seed=11):Dot[]{const out:Dot[]=[];sampleSdf({sdf:tree,count},count,seededRandom(seed),(x,y,z,nx,ny,nz)=>out.push({p:[x,y,z],n:[nx,ny,nz]}));return out;}
const solve=(step:(u:number)=>number)=>{let u=0;for(let i=0;i<200;i++)u=.5*u+.5*step(u);return u;};
const sphere={op:'sphere',r:1};
const radial=(p:number[])=>Math.hypot(p[0],p[1],p[2]);

// 1. draw raises a rounded bump of the stroke's strength at its centre; outside its radius nothing moves.
{
 const tree={op:'sculpt',strokes:[{brush:'draw',at:[0,1,0],r:.4,strength:.1}],of:[sphere]};
 assert.ok(checkSdfTree(tree).ok,checkSdfTree(tree).problems.join());
 const dots=sample(tree,20000),top=Math.max(...dots.map(d=>d.p[1]));
 // On the axis the surface is at y = 1 + u with u = 0.1·(1 − (u/0.4)²)³.
 const u=solve(u=>.1*(1-(u/.4)**2)**3);
 assert.ok(Math.abs(top-(1+u))<2e-3,`draw: top at ${top}, expected ${1+u}`);
 for(const {p} of dots)if(Math.hypot(p[0],p[1]-1,p[2])>.45)assert.ok(Math.abs(radial(p)-1)<2e-3,`outside the brush the sphere is unchanged (${radial(p)})`);
 // Negative strength pushes in by the same amount.
 const dent=sample({op:'sculpt',strokes:[{brush:'draw',at:[0,1,0],r:.4,strength:-.1}],of:[sphere]},20000);
 const low=Math.max(...dent.filter(d=>Math.hypot(d.p[0],d.p[2])<.02).map(d=>d.p[1])),v=solve(v=>.1*(1-(v/.4)**2)**3);
 assert.ok(Math.abs(low-(1-v))<3e-3,`draw −: top at ${low}, expected ${1-v}`);
}

// 2. grab moves the material near it along dir: on +x the surface ends at x = 1 + u with u = 0.25·(1 − (u/0.6)²)³.
{
 const tree={op:'sculpt',strokes:[{brush:'grab',at:[1,0,0],r:.6,strength:.25,dir:[1,0,0]}],of:[sphere]};
 const dots=sample(tree,20000),far=Math.max(...dots.map(d=>d.p[0])),u=solve(u=>.25*(1-(u/.6)**2)**3);
 assert.ok(Math.abs(far-(1+u))<3e-3,`grab: reaches x = ${far}, expected ${1+u}`);
 assert.ok(Math.min(...dots.map(d=>d.p[0]))>-1-2e-3,'the far side does not move');
}

// 3. crease along a line cuts a sharp groove: 0.5 − y = u with u = 0.05·(1 − u/0.2)² under the line.
{
 const tree={op:'sculpt',strokes:[{brush:'crease',at:[-1,.5,0],to:[1,.5,0],r:.2,strength:.05}],of:[{op:'box',size:[3,1,3]}]};
 const dots=sample(tree,60000),under=dots.filter(d=>Math.abs(d.p[0])<.5&&Math.abs(d.p[2])<.01&&d.p[1]>.3);
 const u=solve(u=>.05*(1-u/.2)**2),deepest=Math.min(...under.map(d=>d.p[1]));
 assert.ok(under.length>3,`${under.length} dots under the crease`);
 assert.ok(Math.abs(deepest-(.5-u))<3e-3,`crease: bottom at ${deepest}, expected ${.5-u}`);
 // The groove's two walls face away from each other: a sharp V, not a flat trough.
 const walls=dots.filter(d=>Math.abs(d.p[0])<.5&&Math.abs(d.p[2])>.01&&Math.abs(d.p[2])<.06&&d.p[1]>.4);
 assert.ok(walls.length>20&&walls.every(d=>Math.sign(d.n[2])===-Math.sign(d.p[2])),'crease walls face into the groove');
}

// 4. inflate swells broadly (flat-topped): on the axis u = 0.1·(1 − (u/0.5)⁴)², higher than draw of the same strength.
{
 const tree={op:'sculpt',strokes:[{brush:'inflate',at:[0,1,0],r:.5,strength:.1}],of:[sphere]};
 const top=Math.max(...sample(tree,20000).map(d=>d.p[1])),u=solve(u=>.1*(1-(u/.5)**4)**2);
 assert.ok(Math.abs(top-(1+u))<2e-3,`inflate: top at ${top}, expected ${1+u}`);
}

// 5. flatten pulls the cap onto the plane y = 0.8 (strength 1): on the axis y = 1 − 0.2·(1 − t²)³, t = (y − 0.8)/0.8.
{
 const tree={op:'sculpt',strokes:[{brush:'flatten',at:[0,.8,0],r:.8,strength:1,dir:[0,1,0]}],of:[sphere]};
 const dots=sample(tree,30000),axis=dots.filter(d=>Math.hypot(d.p[0],d.p[2])<.03),top=Math.max(...axis.map(d=>d.p[1]));
 const y=.8+solve(u=>.2-.2*(1-(u/.8)**2)**3);
 assert.ok(Math.abs(top-y)<3e-3,`flatten: cap at ${top}, expected ${y}`);
}

// 6. smooth relaxes lumpy clay: the spread of the surface's distance from the centre shrinks.
{
 const rand=seededRandom(5),lumpy={op:'blobs',blend:.05,blobs:Array.from({length:90},(_,i)=>{const y=1-(i+.5)/90*2,c=Math.sqrt(1-y*y),a=i*2.399963,r=.22+.12*rand();return [Math.cos(a)*c*(1-r),y*(1-r),Math.sin(a)*c*(1-r),r];})};
 const spread=(tree:unknown)=>{const r=sample(tree,12000).map(d=>radial(d.p)),mean=r.reduce((a,b)=>a+b,0)/r.length;return Math.sqrt(r.reduce((a,b)=>a+(b-mean)**2,0)/r.length);};
 const before=spread(lumpy),after=spread({op:'sculpt',strokes:[{brush:'smooth',at:[0,0,0],r:1.6,strength:1}],of:[lumpy]});
 assert.ok(after<before*.8,`smooth: radial spread ${before} → ${after}`);
}

// 7. Any strokes at their strongest keep the field well behaved: samples converge onto it, normals are its gradient
// and face outward, its slope stays within the Lipschitz bound, every dot lies within the strokes' reach of the
// original surface, and the export mesh is closed.
{
 const random=seededRandom(77),brushes=['grab','draw','inflate','smooth','crease','flatten'],strokes:unknown[]=[];
 for(let i=0;i<40;i++){
  const brush=brushes[i%6],z=random()*2-1,a=random()*Math.PI*2,c=Math.sqrt(1-z*z),at=[Math.cos(a)*c,z,Math.sin(a)*c],r=.15+random()*.35;
  const fraction=brush==='smooth'||brush==='flatten';
  strokes.push({brush,at,r,strength:fraction?1:(random()<.5?-1:1)*r/2,...(brush==='grab'||brush==='flatten'?{dir:[random()-.5,random()-.5,random()-.5]}:{}),...(i%5===0?{to:at.map(v=>v*.9+.1*(random()-.5))}:{})});
 }
 const tree={op:'sculpt',strokes,of:[sphere]},check=checkSdfTree(tree);
 assert.ok(check.ok,check.problems.join('; '));
 const {distance:f,lipschitz:L}=compileSdf(tree);
 let steep=0;for(let i=0;i<20000;i++){const a=[random()*3-1.5,random()*3-1.5,random()*3-1.5],d=[random()-.5,random()-.5,random()-.5].map(v=>v*.05),b=[a[0]+d[0],a[1]+d[1],a[2]+d[2]];steep=Math.max(steep,Math.abs(f(a[0],a[1],a[2])-f(b[0],b[1],b[2]))/Math.hypot(...d));}
 assert.ok(steep<=L*1.001,`field slope ${steep} within its Lipschitz bound ${L}`);
 const dots=sample(tree,30000);
 assert.ok(dots.length>=28500,`${dots.length} of 30000 candidates converge onto the sculpted surface`);
 let off=0,inward=0;const turns:number[]=[];
 const reach=Math.max(...(strokes as {r:number}[]).map(s=>s.r/2))*3;
 for(const {p,n} of dots){
  off=Math.max(off,Math.abs(f(p[0],p[1],p[2])));
  const h=1e-5,g=[f(p[0]+h,p[1],p[2])-f(p[0]-h,p[1],p[2]),f(p[0],p[1]+h,p[2])-f(p[0],p[1]-h,p[2]),f(p[0],p[1],p[2]+h)-f(p[0],p[1],p[2]-h)],l=Math.hypot(...g);
  turns.push(Math.acos(Math.min(1,(g[0]*n[0]+g[1]*n[1]+g[2]*n[2])/l))*180/Math.PI);
  if(n[0]*p[0]+n[1]*p[1]+n[2]*p[2]<0)inward++;
  assert.ok(Math.abs(radial(p)-1)<=reach,`a dot ${radial(p)} from the centre is beyond the strokes' reach`);
 }
 assert.ok(off<1e-3,`samples are ${off} from the sculpted surface`);
 // Crease strokes are sharp on purpose: the few dots on a groove's very bottom sit on a kink, where any normal is an
 // average of its two walls. Everywhere else the normal is the field's gradient.
 turns.sort((a,b)=>a-b);const share=(p:number)=>turns[Math.floor(turns.length*p)];
 assert.ok(share(.5)<.3&&share(.99)<5&&share(.999)<10,`normals vs the fine gradient: median ${share(.5)}°, 99% ${share(.99)}°, 99.9% ${share(.999)}°`);
 assert.ok(inward/dots.length<.01,`${inward} of ${dots.length} normals face inward`);
 const mesh=polygonizeSdf(tree,15000),edges=new Map<string,number>();
 for(let t=0;t<mesh.triangles.length;t+=3)for(let e=0;e<3;e++){const a=mesh.triangles[t+e],b=mesh.triangles[t+(e+1)%3],key=a<b?`${a},${b}`:`${b},${a}`;edges.set(key,(edges.get(key)||0)+1);}
 assert.ok([...edges.values()].every(n=>n===2),'sculpted export mesh is closed');
}

// 8. Limits and soft repair: a stroke stronger than half its radius is refused by the check and lowered by the repair.
{
 const strong={op:'sculpt',strokes:[{brush:'draw',at:[0,1,0],r:.2,strength:.3},{brush:'smooth',at:[0,0,0],r:1,strength:2}],of:[sphere]};
 const problems=checkSdfTree(strong).problems.join(' | ');
 assert.match(problems,/sdf\.strokes\[0\] \(draw\): strength must be at most half the radius \(0\.1\)/);
 assert.match(problems,/sdf\.strokes\[1\] \(smooth\): strength must be from 0 to 1/);
 const repaired=repairSdfSoftLimits(strong,'mask');
 assert.equal(repaired.notes.length,2);assert.ok(checkSdfTree(repaired.tree).ok,'repaired strokes pass');
 assert.deepEqual((repaired.tree as {strokes:{strength:number}[]}).strokes.map(s=>s.strength),[.1,1]);
 assert.equal((strong.strokes[0] as {strength:number}).strength,.3,'repair never mutates');
 assert.match(checkSdfTree({op:'sculpt',strokes:[{brush:'grab',at:[0,0,0],r:1,strength:.1}],of:[sphere]}).problems.join(),/grab needs dir/);
 assert.match(checkSdfTree({op:'sculpt',strokes:[{brush:'pinch',at:[0,0,0],r:1,strength:.1}],of:[sphere]}).problems.join(),/brush must be one of/);
 assert.match(checkSdfTree({op:'sculpt',strokes:[{brush:'draw',at:[0,0,0],r:1,strength:.1,size:2}],of:[sphere]}).problems.join(),/unknown field "size"/);
 assert.match(checkSdfTree({op:'sculpt',strokes:Array.from({length:MAX_SDF_STROKES+1},()=>({brush:'draw',at:[0,1,0],r:.1,strength:.01})),of:[sphere]}).problems.join(),/1 to 128 strokes/);
 // Cost: overlapping smooth strokes each read the child four more times, so heavy clay under many of them is refused.
 const clay={op:'blobs',blend:.06,blobs:Array.from({length:1000},(_,i)=>{const y=1-(i+.5)/1000*2,c=Math.sqrt(1-y*y),a=i*2.399963;return [Math.cos(a)*c,y,Math.sin(a)*c,.15];})};
 const one=checkSdfTree({op:'sculpt',strokes:[{brush:'smooth',at:[0,0,0],r:1.5,strength:.5}],of:[clay]});
 assert.equal(one.cost,checkSdfTree(clay).cost*5+1,'one smooth stroke: five reads of the clay');
 const many=checkSdfTree({op:'sculpt',strokes:Array.from({length:4},()=>({brush:'smooth',at:[0,0,0],r:1.5,strength:.5})),of:[clay]});
 assert.ok(!many.ok&&many.cost>MAX_SDF_COST&&/costs \d+ primitive evaluations/.test(many.problems.join()),'four stacked smooth strokes over 1000 blobs exceed the cost limit');
}
console.log('sdf sculpt ok');
