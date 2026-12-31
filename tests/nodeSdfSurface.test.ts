import assert from 'node:assert/strict';
import {checkSdfTree,compileSdf,insideSdf,sampleSdf} from '../src/components/nodeEngine/sdfSurface';
import {thinEvenly} from '../src/components/nodeEngine/sampling';
import {seededRandom} from '../src/components/nodeEngine/nodeScene';

// Signed-distance parts: every expectation below is computed by hand from the geometry, not from the sampler.
type Sample={p:number[];n:number[];S:number[]};
function sample(tree:unknown,candidates:number,seed=7):Sample[]{
 const out:Sample[]=[],raw:number[][]=[];
 const {shapeOf}=sampleSdf({sdf:tree,count:candidates},candidates,seededRandom(seed),(x,y,z,nx,ny,nz)=>raw.push([x,y,z,nx,ny,nz]));
 raw.forEach((item,index)=>{const S=[0,0,0,0,0,0];shapeOf(index,S,0);out.push({p:item.slice(0,3),n:item.slice(3),S});});
 return out;
}
const near=(actual:number,expected:number,tolerance:number,label:string)=>assert.ok(Math.abs(actual-expected)<=tolerance,`${label}: ${actual} is not within ${tolerance} of ${expected}`);
const angle=(a:number[],b:number[])=>Math.acos(Math.max(-1,Math.min(1,a[0]*b[0]+a[1]*b[1]+a[2]*b[2])))*180/Math.PI;

// 1. A sphere of radius 2: every dot on it, normals outward, curvature 1/r in both directions.
{
 const dots=sample({op:'sphere',r:2,at:[1,-1,.5]},4000);
 assert.ok(dots.length>=3900,`sphere: ${dots.length} of 4000 candidates`);
 let worstRadius=0,worstNormal=0,worstTrace=0,worstNormalBend=0;
 for(const {p,n,S} of dots){
  const d=[p[0]-1,p[1]+1,p[2]-.5],r=Math.hypot(d[0],d[1],d[2]);
  worstRadius=Math.max(worstRadius,Math.abs(r-2));
  worstNormal=Math.max(worstNormal,angle(n,d.map(v=>v/r)));
  // S = P/r: trace 2/r, and S·n = 0 (no bend along the normal).
  worstTrace=Math.max(worstTrace,Math.abs(S[0]+S[1]+S[2]-1));
  const Sn=[S[0]*n[0]+S[3]*n[1]+S[4]*n[2],S[3]*n[0]+S[1]*n[1]+S[5]*n[2],S[4]*n[0]+S[5]*n[1]+S[2]*n[2]];
  worstNormalBend=Math.max(worstNormalBend,Math.hypot(Sn[0],Sn[1],Sn[2]));
 }
 assert.ok(worstRadius<2e-3,`sphere radius error ${worstRadius}`);
 assert.ok(worstNormal<.5,`sphere normal error ${worstNormal}°`);
 assert.ok(worstTrace<.02,`sphere curvature trace error ${worstTrace} (expected 2/r = 1)`);
 assert.ok(worstNormalBend<.02,`sphere S·n = ${worstNormalBend}`);
 // Even spacing once thinned like every other part: nearest-neighbour distances stay close to their mean.
 const flat=dots.flatMap(dot=>dot.p),kept=thinEvenly(flat,2000);
 const nn:number[]=[];for(const i of kept){let best=Infinity;for(const j of kept)if(i!==j)best=Math.min(best,Math.hypot(flat[i*3]-flat[j*3],flat[i*3+1]-flat[j*3+1],flat[i*3+2]-flat[j*3+2]));nn.push(best);}
 const mean=nn.reduce((a,b)=>a+b,0)/nn.length,spread=Math.sqrt(nn.reduce((a,b)=>a+(b-mean)**2,0)/nn.length)/mean;
 assert.ok(spread<.25,`sphere spacing varies by ${spread}`);
 assert.ok(Math.min(...nn)>.35*mean,`sphere dots clump: closest ${Math.min(...nn)} vs mean ${mean}`);
 // Candidates are spread by area: bands of equal height on a sphere have equal area (Archimedes), so each of
 // ten bands holds about a tenth of the dots.
 const bands=new Array(10).fill(0);for(const {p} of dots)bands[Math.min(9,Math.floor((p[1]+1+2)/.4))]++;
 for(const band of bands)near(band/dots.length,.1,.02,'sphere band share');
}

// 2. A 4 × 1 × 4 plate with a cylinder of radius 0.75 subtracted through it: a hole of diameter 1.5.
{
 const plate={op:'subtract',of:[{op:'box',size:[4,1,4]},{op:'cylinder',r:.75,h:2}]};
 const dots=sample(plate,12000);
 const wall=dots.filter(({p})=>Math.hypot(p[0],p[2])<1.2&&Math.abs(p[1])<.45);
 assert.ok(wall.length>100,`hole wall has ${wall.length} dots`);
 const radii=wall.map(({p})=>Math.hypot(p[0],p[2]));
 near(2*Math.min(...radii),1.5,.004,'hole diameter (smallest)');
 near(2*Math.max(...radii),1.5,.004,'hole diameter (largest)');
 // Hole-wall normals point into the hole, toward the axis.
 for(const {p,n} of wall)assert.ok((n[0]*p[0]+n[2]*p[2])/Math.hypot(p[0],p[2])<-.99,'hole wall normal points at the axis');
 // No dot of the top face lies over the hole; the plate's outer faces are where the box says.
 assert.ok(dots.every(({p})=>Math.hypot(p[0],p[2])>=.75-2e-3),'no surface inside the hole');
 assert.ok(dots.every(({p})=>Math.abs(p[0])<=2+2e-3&&Math.abs(p[1])<=.5+2e-3&&Math.abs(p[2])<=2+2e-3),'dots stay on the plate');
 assert.equal(insideSdf(plate,0,0,0,0),false,'the hole is empty');
 assert.equal(insideSdf(plate,1.5,0,1.5,.1),true,'the plate is solid beside the hole');
 assert.equal(insideSdf(plate,1.5,.45,1.5,.1),false,'margin: 0.05 from the top face is not 0.1 inside');
}

// 3. Smooth union: two unit spheres at x = ±0.9 blended with k = 0.5. At x = 0 the polynomial smooth minimum is
// a − k/4 with a = √(0.81 + ρ²) − 1, so the neck radius is ρ = √(1.125² − 0.81) = 0.675 (0.436 without blending).
{
 const blended={op:'union',blend:.5,of:[{op:'sphere',r:1,at:[-.9,0,0]},{op:'sphere',r:1,at:[.9,0,0]}]};
 const hard={op:'union',of:[{op:'sphere',r:1,at:[-.9,0,0]},{op:'sphere',r:1,at:[.9,0,0]}]};
 const neckOf=(dots:Sample[])=>dots.filter(({p})=>Math.abs(p[0])<.01).map(({p})=>Math.hypot(p[1],p[2]));
 const smooth=sample(blended,20000),sharp=sample(hard,20000);
 const smoothNeck=neckOf(smooth),sharpNeck=neckOf(sharp);
 assert.ok(smoothNeck.length>10&&sharpNeck.length>5,'dots at the neck');
 near(smoothNeck.reduce((a,b)=>a+b,0)/smoothNeck.length,.675,.006,'blended neck radius');
 // The hard union's neck is a crease: its radius changes fast with x, so its narrowest dots sit on the crease circle.
 near(Math.min(...sharpNeck),Math.sqrt(1-.81),.004,'hard neck radius');
 // Continuity: across the blend neighbouring normals turn gradually; the hard union has a crease there.
 const creaseOf=(dots:Sample[])=>{
  const neck=dots.filter(({p})=>Math.abs(p[0])<.15);let worst=0;
  for(const a of neck)for(const b of neck){const gap=Math.hypot(a.p[0]-b.p[0],a.p[1]-b.p[1],a.p[2]-b.p[2]);if(gap>0&&gap<.04)worst=Math.max(worst,angle(a.n,b.n)/gap);}
  return worst;// degrees per unit
 };
 const smoothTurn=creaseOf(smooth),sharpTurn=creaseOf(sharp);
 assert.ok(smoothTurn<400,`blended normals turn ${smoothTurn}°/unit at most`);
 assert.ok(sharpTurn>1500,`hard union crease turns ${sharpTurn}°/unit`);
 // The field itself is continuous and 1-Lipschitz along a line through the blend.
 const {distance}=compileSdf(blended);
 for(let t=-2;t<2;t+=.001){const a=distance(t,.6,0),b=distance(t+.001,.6,0);assert.ok(Math.abs(a-b)<=.001+1e-9,`blend jumps at x=${t}`);}
}

// 3b. Skipping far children is exact: fields equal the same formulas written out by hand, at random points.
{
 const random=seededRandom(11),balls=Array.from({length:20},()=>({c:[random()*6-3,random()*6-3,random()*6-3],r:.2+random()*.6}));
 const ballDistance=(p:number[],b:{c:number[];r:number})=>Math.hypot(p[0]-b.c[0],p[1]-b.c[1],p[2]-b.c[2])-b.r;
 const smin=(a:number,b:number,k:number)=>{const h=Math.max(k-Math.abs(a-b),0)/k;return Math.min(a,b)-h*h*k/4;};
 const hard=compileSdf({op:'union',of:balls.map(b=>({op:'sphere',r:b.r,at:b.c}))}).distance;
 const soft=compileSdf({op:'union',blend:.4,of:balls.map(b=>({op:'sphere',r:b.r,at:b.c}))}).distance;
 const cut=compileSdf({op:'subtract',of:[{op:'box',size:[4,1,4]},...balls.slice(0,8).map(b=>({op:'sphere',r:b.r,at:b.c}))]}).distance;
 const boxDistance=(p:number[])=>{const q=[Math.abs(p[0])-2,Math.abs(p[1])-.5,Math.abs(p[2])-2];return Math.hypot(...q.map(v=>Math.max(v,0)))+Math.min(Math.max(...q),0);};
 for(let k=0;k<3000;k++){
  const p=[random()*8-4,random()*8-4,random()*8-4];
  near(hard(p[0],p[1],p[2]),Math.min(...balls.map(b=>ballDistance(p,b))),1e-12,'hard union');
  near(soft(p[0],p[1],p[2]),balls.slice(1).reduce((d,b)=>smin(d,ballDistance(p,b),.4),ballDistance(p,balls[0])),1e-12,'blended union');
  near(cut(p[0],p[1],p[2]),balls.slice(0,8).reduce((d,b)=>Math.max(d,-ballDistance(p,b)),boxDistance(p)),1e-12,'subtract');
 }
}

// 4. Repeats: a 5 × 3 grid of balls (15 copies) and 8 bolts around a ring (every 45°).
{
 const grid={op:'repeat',count:[5,1,3],step:[1,0,1],of:[{op:'sphere',r:.3}]};
 const dots=sample(grid,9000),centres=new Map<string,number[][]>();
 for(const {p} of dots){const key=`${Math.round(p[0]+2)},${Math.round(p[2]+1)}`;const list=centres.get(key)||[];list.push(p);centres.set(key,list);}
 assert.equal(centres.size,15,'15 copies');
 for(const [key,list] of centres){
  const [i,k]=key.split(',').map(Number),cx=i-2,cz=k-1;
  assert.ok(cx>=-2&&cx<=2&&cz>=-1&&cz<=1,`copy ${key} inside the 5 × 3 grid`);
  assert.ok(list.every(p=>Math.abs(Math.hypot(p[0]-cx,p[1],p[2]-cz)-.3)<2e-3),`copy ${key} is a ball of radius 0.3`);
  assert.ok(list.length>9000/15*.6,`copy ${key} has its share of dots (${list.length})`);
 }
 const ring={op:'polar',count:8,of:[{op:'cylinder',r:.2,h:.4,at:[2,0,0]}]};
 const bolts=sample(ring,8000),angles=new Set<number>();
 for(const {p} of bolts){const a=Math.atan2(p[2],p[0])*180/Math.PI;const step=Math.round(a/45);near(Math.hypot(p[0],p[2]),2,.21*1.01+.01,'bolt sits on the ring');angles.add(((step%8)+8)%8);
  const cx=2*Math.cos(step*Math.PI/4),cz=2*Math.sin(step*Math.PI/4);assert.ok(Math.hypot(p[0]-cx,p[2]-cz)<=.2+2e-3,'bolt dot within its bolt');}
 assert.equal(angles.size,8,'8 bolts at 45° steps');
}

// 5. Shell and mirror: a hollow ball (wall 0.2 inward) has surfaces at r = 2 and r = 1.8 only; a mirrored ball
// at x = 1.5 appears at x = −1.5 too.
{
 const dots=sample({op:'shell',t:.2,of:[{op:'sphere',r:2}]},8000);
 const outer=dots.filter(({p})=>Math.abs(Math.hypot(p[0],p[1],p[2])-2)<2e-3).length,inner=dots.filter(({p})=>Math.abs(Math.hypot(p[0],p[1],p[2])-1.8)<2e-3).length;
 assert.equal(outer+inner,dots.length,'shell dots are on its two walls');
 near(inner/outer,(1.8/2)**2,.08,'inner wall holds its share of the area');
 for(const {p,n} of dots){const r=Math.hypot(p[0],p[1],p[2]),out=(n[0]*p[0]+n[1]*p[1]+n[2]*p[2])/r;assert.ok(r>1.9?out>.99:out<-.99,'outer wall faces out, inner wall faces in');}
 const twins=sample({op:'mirror',axis:'x',of:[{op:'sphere',r:.5,at:[1.5,0,0]}]},4000);
 const left=twins.filter(({p})=>p[0]<0).length;near(left/twins.length,.5,.06,'both mirrored balls');
}

// 6. A ribbed tube (corrugated hose). Straight (two points, so no path smoothing): every dot lies between the
// tube radius 0.2 (troughs) and its crests at 0.25. Curved (smoothed through four points): dots on the zero set.
{
 const straight=sample({op:'tube',path:[[0,0,0],[0,2,0]],r:.2,ribs:{depth:.05,pitch:.15}},8000).filter(({p})=>p[1]>.1&&p[1]<1.9).map(({p})=>Math.hypot(p[0],p[2]));
 assert.ok(Math.min(...straight)>.2-2e-3&&Math.max(...straight)<.25+2e-3,'ribs stay within their depth');
 assert.ok(Math.min(...straight)<.205&&Math.max(...straight)>.245,'both troughs and crests are drawn');
 const hose={op:'tube',path:[[0,0,0],[0,2,0],[1,3,0],[2,3,0]],r:.2,ribs:{depth:.05,pitch:.15}};
 const dots=sample(hose,12000),{distance}=compileSdf(hose);
 assert.ok(dots.length>11000,`hose: ${dots.length} dots`);
 assert.ok(dots.every(({p})=>Math.abs(distance(p[0],p[1],p[2]))<1e-3),'hose dots on the surface');
 // The smoothed path passes through its points: the hose reaches its far end at (2, 3, 0).
 assert.ok(dots.some(({p})=>p[0]>2.15),'hose reaches its last point');
}

// 7. Invalid trees are refused with readable problems that name the node.
{
 const problems=(tree:unknown)=>checkSdfTree(tree).problems.join(' | ');
 assert.match(problems({op:'blob'}),/^sdf: op must be one of/);
 assert.match(problems({op:'sphere',r:-1}),/sdf \(sphere\): r must be a positive number/);
 assert.match(problems({op:'union',of:[{op:'box',size:[1,1,1]},{op:'cylinder',r:1}]}),/sdf\.of\[1\] \(cylinder\): h must be a positive number/);
 assert.match(problems({op:'box',size:[1,1,1],radius:.1}),/unknown field "radius"/);
 assert.match(problems({op:'repeat',count:[1000,1,1],step:[1,0,0],of:[{op:'sphere',r:.1}]}),/count must be three whole numbers from 1 to 64/);
 assert.match(problems({op:'round',r:.1,of:[{op:'sphere',r:1},{op:'sphere',r:1}]}),/exactly one child/);
 let deep:unknown={op:'sphere',r:1};for(let k=0;k<20;k++)deep={op:'round',r:.01,of:[deep]};
 assert.match(problems(deep),/nest at most 16 deep/);
 assert.match(problems({op:'union',of:Array.from({length:48},()=>({op:'union',of:Array.from({length:6},()=>({op:'sphere',r:1}))}))}),/limited to 240 nodes/);
 // Cost: 4 × 4 × 4 repeats of a 40-sphere union looks at 8 copies × 40 = 320 per point; nested twice it is too much.
 const heavy={op:'repeat',count:[4,4,4],step:[1,1,1],of:[{op:'repeat',count:[2,2,1],step:[.3,.3,0],of:[{op:'union',of:Array.from({length:40},(_,k)=>({op:'sphere',r:.01,at:[k*.001,0,0]}))}]}]};
 assert.match(problems(heavy),/costs 1280 primitive evaluations per point; the limit is 480/);
 assert.match(problems({op:'intersect',of:[{op:'box',size:[1,1,1]},{op:'box',size:[1,1,1],at:[5,0,0]}]}),/do not overlap/);
 assert.match(problems({op:'union',blend:.1,chamfer:.1,of:[{op:'sphere',r:1}]}),/blend or chamfer, not both/);
 assert.throws(()=>compileSdf({op:'sphere',r:0}),/The sdf shape is invalid: sdf \(sphere\): r must be a positive number/);
 assert.equal(checkSdfTree({op:'union',of:[{op:'sphere',r:1},{op:'box',size:[1,2,3],round:.2,rotate:[0,45,0]}]}).ok,true,'a valid tree passes');
}

// 8. Rotation follows the part convention (X, then Y, then Z): a box 4 long in X turned 90° about Z lies along Y.
{
 const {distance}=compileSdf({op:'box',size:[4,.5,.5],rotate:[0,0,90]});
 near(distance(0,2,0),0,1e-9,'end of the turned box on +Y');
 assert.ok(distance(2,0,0)>1,'nothing left on +X');
 const bounds=checkSdfTree({op:'box',size:[4,.5,.5],rotate:[0,0,90]}).bounds!;
 near(bounds.high[1],2,1e-9,'bounds follow the turn');
}
console.log('nodeSdfSurface: ok');
