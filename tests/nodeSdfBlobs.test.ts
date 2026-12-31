import assert from 'node:assert/strict';
import {checkSdfTree,compileSdf,polygonizeSdf,sampleSdf,surfaceCells} from '../src/components/nodeEngine/sdfSurface';
import {seededRandom} from '../src/components/nodeEngine/nodeScene';
import {MAX_SDF_BLOBS,MAX_SDF_COST} from '../src/shared/sdfTree';

// Clay (blobs). Expectations are computed independently: by hand for one sphere, and by brute force over every blob
// (no grid) for many, which the gridded field must match wherever it is not clamped.
const random=seededRandom(4242);
const smin=(a:number,b:number,k:number)=>{const h=Math.max(k-Math.abs(a-b),0)/k;return Math.min(a,b)-h*h*k*.25;};
function bruteForce(blobs:number[][],k:number){
 return (x:number,y:number,z:number)=>{let d=Infinity;for(const b of blobs){const [a,bb,c]=b.length===6?[b[3],b[4],b[5]]:[b[3],b[3],b[3]],dx=x-b[0],dy=y-b[1],dz=z-b[2];
  const v=a===bb&&bb===c?Math.hypot(dx,dy,dz)-a:(()=>{const k0=Math.hypot(dx/a,dy/bb,dz/c),k1=Math.hypot(dx/(a*a),dy/(bb*bb),dz/(c*c));return k0*(k0-1)/k1;})();
  d=k>0?smin(d,v,k):Math.min(d,v);}return d;};
}
/** Hundreds of clay balls on a lumpy shell: a typical block-in. */
function clayShell(count:number,seed=9){
 const rand=seededRandom(seed),blobs:number[][]=[];
 for(let i=0;i<count;i++){const y=1-(i+.5)/count*2,r=Math.sqrt(1-y*y),a=i*2.399963,s=1+.15*(rand()-.5);blobs.push([Math.cos(a)*r*s,y*1.3*s,Math.sin(a)*r*s,.12+.06*rand()]);}
 return blobs;
}

// 1. One blob is exactly a sphere: distance, normals and curvature as for the sphere primitive.
{
 const tree={op:'blobs',blobs:[[.5,-.25,1,.8]]},f=compileSdf(tree).distance;
 for(let i=0;i<500;i++){const p=[.5+(random()*2-1)*1.2,-.25+(random()*2-1)*1.2,1+(random()*2-1)*1.2],exact=Math.hypot(p[0]-.5,p[1]+.25,p[2]-1)-.8,value=f(p[0],p[1],p[2]);
  // Exact where it is not clamped; clamped values sit below the true distance and keep its sign.
  if(Math.abs(value-exact)>1e-12)assert.ok(value<exact&&value>0,`one blob at ${p}: ${value} vs ${exact}`);}
 const raw:number[][]=[],{shapeOf}=sampleSdf({sdf:tree,count:3000},3000,seededRandom(3),(x,y,z,nx,ny,nz)=>raw.push([x,y,z,nx,ny,nz]));
 assert.ok(raw.length>=2900,`one blob samples ${raw.length} of 3000`);
 let radius=0,normal=0,trace=0;
 raw.forEach((item,index)=>{const d=[item[0]-.5,item[1]+.25,item[2]-1],r=Math.hypot(...d);radius=Math.max(radius,Math.abs(r-.8));
  normal=Math.max(normal,Math.acos(Math.min(1,(d[0]*item[3]+d[1]*item[4]+d[2]*item[5])/r))*180/Math.PI);
  const S=[0,0,0,0,0,0];shapeOf(index,S,0);trace=Math.max(trace,Math.abs(S[0]+S[1]+S[2]-2/.8));});
 assert.ok(radius<2e-3,`one blob radius error ${radius}`);
 assert.ok(normal<.5,`one blob normal error ${normal}°`);
 assert.ok(trace<.05,`one blob curvature trace error ${trace} (expected 2/r = 2.5)`);
}

// 2. Many blobs, blended: the gridded field equals the brute-force smooth union near the surface, and anywhere it
// is clamped it stays below the true value with the same sign. Cost counts the longest cell list, not all blobs.
{
 const blobs=clayShell(1000),k=.06,tree={op:'blobs',blend:k,blobs},check=checkSdfTree(tree);
 assert.ok(check.ok,check.problems.join('; '));
 assert.ok(check.cost<200&&check.cost<=MAX_SDF_COST,`1000 blobs cost ${check.cost} per point (the longest list), not 1000`);
 const f=compileSdf(tree).distance,truth=bruteForce(blobs,k),{low,high}=check.bounds!;
 let compared=0,worst=0;
 for(let i=0;i<4000;i++){
  const p=[0,1,2].map(axis=>low[axis]-.3+random()*(high[axis]-low[axis]+.6)),exact=truth(p[0],p[1],p[2]),value=f(p[0],p[1],p[2]);
  assert.equal(Math.sign(value),Math.sign(exact),`sign at ${p}`);
  // Near the surface (within about two node spacings of a 100k-node part) it is the smooth union itself; further
  // out it may only be lower (clamped, or the safety margin), never higher, or the sampler could skip surface.
  if(Math.abs(exact)<.02){compared++;worst=Math.max(worst,Math.abs(value-exact));}
  else assert.ok(value<=exact+2e-5,`value ${value} above the true ${exact} at ${p}`);
 }
 assert.ok(compared>100,`compared ${compared} points near the surface`);
 assert.ok(worst<2e-4,`gridded clay differs from brute force by ${worst} near the surface`);
 // The bounds hold the whole shape: every surface sample lies inside them.
 const raw:number[][]=[];sampleSdf({sdf:tree,count:20000},20000,seededRandom(5),(x,y,z,nx,ny,nz)=>raw.push([x,y,z,nx,ny,nz]));
 assert.ok(raw.length>=19000,`clay samples ${raw.length} of 20000`);
 // Normals: the sampler takes every sdf part's normal from the field's gradient over a small tetrahedron (step
 // half/20 of its finest cell). The same stencil over the brute-force field must give the same direction, so the grid
 // adds no error of its own; the stencil's own error against a fine central difference stays at its usual level.
 const half=surfaceCells(compileSdf(tree),20000/2.5).half,e=half*.05;
 const stencil=(x:number,y:number,z:number)=>{const a=truth(x+e,y-e,z-e),b=truth(x-e,y-e,z+e),c=truth(x-e,y+e,z-e),d=truth(x+e,y+e,z+e);return [a-b-c+d,-a-b+c+d,-a+b-c+d];};
 const turn=(g:number[],n:number[])=>Math.acos(Math.min(1,(g[0]*n[0]+g[1]*n[1]+g[2]*n[2])/Math.hypot(...g)/Math.hypot(...n)))*180/Math.PI;
 let off=0,grid=0;const fine:number[]=[];
 for(const [x,y,z,nx,ny,nz] of raw){
  assert.ok(x>=low[0]&&x<=high[0]&&y>=low[1]&&y<=high[1]&&z>=low[2]&&z<=high[2],'sample inside the bounds');
  off=Math.max(off,Math.abs(truth(x,y,z)));
  const g=stencil(x,y,z);grid=Math.max(grid,turn(g,[nx,ny,nz]));
  const h=1e-5;fine.push(turn(g,[truth(x+h,y,z)-truth(x-h,y,z),truth(x,y+h,z)-truth(x,y-h,z),truth(x,y,z+h)-truth(x,y,z-h)]));
 }
 fine.sort((a,b)=>a-b);
 assert.ok(off<2e-3,`clay samples are ${off} from the brute-force surface`);
 assert.ok(grid<.1,`clay normals differ from the brute-force field's gradient by up to ${grid}°`);
 assert.ok(fine[Math.floor(fine.length*.5)]<.6&&fine[Math.floor(fine.length*.99)]<3,`stencil normals vs fine gradient: median ${fine[fine.length>>1]}°, 99% ${fine[Math.floor(fine.length*.99)]}°`);
 // Exports polygonise it as a closed surface: every edge is shared by exactly two triangles.
 const mesh=polygonizeSdf(tree,20000),edges=new Map<string,number>();
 for(let t=0;t<mesh.triangles.length;t+=3)for(let e=0;e<3;e++){const a=mesh.triangles[t+e],b=mesh.triangles[t+(e+1)%3],key=a<b?`${a},${b}`:`${b},${a}`;edges.set(key,(edges.get(key)||0)+1);}
 assert.ok(mesh.triangles.length>3000,`clay mesh has ${mesh.triangles.length/3} triangles`);
 assert.ok([...edges.values()].every(n=>n===2),'clay mesh is closed');
}

// 3. Without a blend the clay is the hard union: the field is the smallest blob distance.
{
 const blobs=[[0,0,0,.5],[1.2,0,0,.4],[0,1,0,.3,.6,.3]],f=compileSdf({op:'blobs',blobs}).distance,truth=bruteForce(blobs,0);
 for(let i=0;i<1000;i++){const p=[random()*3-1,random()*3-1,random()*2-1],exact=truth(p[0],p[1],p[2]),value=f(p[0],p[1],p[2]);
  if(Math.abs(exact)<.3)assert.ok(Math.abs(value-exact)<1e-12,`hard union at ${p}: ${value} vs ${exact}`);else assert.ok(value<=exact+1e-12&&Math.sign(value)===Math.sign(exact),'clamped below the truth');}
}

// 4. Limits, with readable problems naming the node.
{
 const many=Array.from({length:MAX_SDF_BLOBS+1},(_,i)=>[i*.01,0,0,.02]);
 assert.match(checkSdfTree({op:'blobs',blobs:many}).problems.join(),/1 to 2048 blobs/);
 assert.match(checkSdfTree({op:'blobs',blobs:[[0,0,0,1],[0,0,0,-1]]}).problems.join(),/blobs\[1\]/);
 assert.match(checkSdfTree({op:'blobs',blobs:[[0,0,0,1,5,1]]}).problems.join(),/more than 4 times longer/);
 assert.match(checkSdfTree({op:'union',of:[{op:'blobs',blobs:[[0,0,0]]}]}).problems.join(),/sdf\.of\[0\] \(blobs\)/);
 assert.match(checkSdfTree({op:'blobs',blobs:[[0,0,0,1]],blend:-1}).problems.join(),/blend/);
 // Clay combines with every operator: a blob mass with a bore subtracted from it.
 const bored={op:'subtract',of:[{op:'blobs',blend:.1,blobs:clayShell(200)},{op:'cylinder',r:.2,h:4}]};
 assert.ok(checkSdfTree(bored).ok);
 const f=compileSdf(bored).distance;assert.ok(f(0,0,0)>0&&f(0,1.3,0)>0,'the bore runs through the clay');
}
console.log('sdf blobs ok');
