import assert from 'node:assert/strict';
import * as THREE from 'three';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {constructToObject,constructToOpenScad} from '../src/components/nodeEngine/exportConstruct';
import {distanceToOutline,insideOutline,roundedBoxDistance} from '../src/components/nodeEngine/profileShapes';
import {nodeSceneSpecSchema} from '../src/shared/nodeSceneSpec';

// CAD shapes: revolve, extrude and fillet. The nodes lie on the same surface the CAD export writes, face
// outward, and the exported solids are closed, outward-facing and the right volume.
const base={version:1,summary:'x',space:'object',units:'mm',basis:{kind:'illustration',note:'x'},groups:[{id:'g',label:'G'}],points:[],links:[],arrangements:[{id:'a',label:'A',description:'x',axes:[{label:'mm'}],layout:'as-built'}]};
const make=(title:string,parts:unknown[])=>nodeSceneSpecSchema.parse({...base,title,parts});
const nodesOf=(spec:ReturnType<typeof make>)=>{const scene=buildSceneFromSpec(spec,{sourceCoordinates:true}),f=scene.formations[0];return {p:f.positions,n:f.normals!,hidden:f.hidden,part:scene.cloud!.part,parts:scene.cloud!.parts};};
const signedVolume=(object:THREE.Object3D)=>{let v=0;object.traverse(node=>{const mesh=node as THREE.Mesh;if(!mesh.isMesh)return;const g=mesh.geometry.clone().applyMatrix4(mesh.matrixWorld),p=g.getAttribute('position'),i=g.index?g.index.array:null,count=i?i.length:p.count;
 const a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3();for(let t=0;t<count;t+=3){a.fromBufferAttribute(p,i?i[t]:t);b.fromBufferAttribute(p,i?i[t+1]:t+1);c.fromBufferAttribute(p,i?i[t+2]:t+2);v+=a.dot(b.cross(c))/6;}});return v;};

// Revolve: a vase outline, traced clockwise to prove the direction doesn't matter.
{
 const outline:[number,number][]=[[0,8],[2.4,8],[2,6],[3.5,2],[3,0],[0,0]];
 const spec=make('Vase',[{id:'vase',label:'Vase',group:'g',shape:'revolve',outline,size:[1,1,1],at:[1,2,3],count:6000,details:[]}]);
 const {p,n}=nodesOf(spec);let onSurface=0,outward=0;const count=p.length/3;
 for(let i=0;i<count;i++){const x=p[i*3]-1,y=p[i*3+1]-2,z=p[i*3+2]-3,r=Math.hypot(x,z);if(distanceToOutline(outline,r,y)<1e-6)onSurface++;
  const step=.02,out=[x+n[i*3]*step,y+n[i*3+1]*step,z+n[i*3+2]*step],inn=[x-n[i*3]*step,y-n[i*3+1]*step,z-n[i*3+2]*step];
  if(!insideOutline(outline,Math.hypot(out[0],out[2]),out[1])&&insideOutline(outline,Math.hypot(inn[0],inn[2]),inn[1]))outward++;}
 assert.equal(onSurface,count,'every vase node is on the revolved outline');
 assert.ok(outward>count*.97,`vase normals face outward (${outward}/${count})`);
 const {object}=constructToObject(spec);
 // Pappus: volume = 2π × area × centroid radius, summed over the outline's trapezoids.
 let exact=0;for(let i=0;i<outline.length;i++){const [r1,y1]=outline[i],[r2,y2]=outline[(i+1)%outline.length];exact+=Math.PI*(y1-y2)*(r1*r1+r1*r2+r2*r2)/3;}
 const v=signedVolume(object);assert.ok(v>0&&Math.abs(v-Math.abs(exact))/Math.abs(exact)<.01,`exported vase volume ${v.toFixed(2)} vs exact ${Math.abs(exact).toFixed(2)}`);
 const box=new THREE.Box3().setFromObject(object);assert.ok(Math.abs(box.max.y-10)<1e-3&&Math.abs(box.min.y-2)<1e-3&&Math.abs(box.max.x-4.5)<.01,'placed at its `at`');
 assert.match(constructToOpenScad(spec),/rotate\(\[-90,0,0\]\) rotate_extrude\(\$fn=96\) polygon\(\[\[0,8\],\[2\.4,8\]/);
 console.log('revolve ok');
}

// Extrude: an L-shaped bracket 2 mm thick.
{
 const outline:[number,number][]=[[0,0],[10,0],[10,2],[2,2],[2,8],[0,8]];
 const spec=make('Bracket',[{id:'bracket',label:'Bracket',group:'g',shape:'extrude',outline,size:[1,2,1],at:[0,0,0],count:5000,details:[]}]);
 const {p,n}=nodesOf(spec);const count=p.length/3;let ok=0,capsOut=0;
 for(let i=0;i<count;i++){const x=p[i*3],y=p[i*3+1],z=p[i*3+2];const onCap=Math.abs(Math.abs(y)-1)<1e-6,onWall=distanceToOutline(outline,x,z)<1e-6&&Math.abs(y)<=1+1e-6;
  if((onCap&&(insideOutline(outline,x,z)||distanceToOutline(outline,x,z)<1e-6))||onWall)ok++;if(onCap&&Math.abs(n[i*3+1])>.5&&Math.sign(n[i*3+1])!==Math.sign(y))capsOut++;}
 assert.equal(ok,count,'every bracket node is on a wall or a cap');assert.equal(capsOut,0,'caps face away from the middle');
 const {object}=constructToObject(spec),v=signedVolume(object);
 assert.ok(v>0&&Math.abs(v-32*2)<.01,`exported bracket volume ${v.toFixed(3)} = area 32 × thickness 2`);
 const box=new THREE.Box3().setFromObject(object);assert.ok(box.min.z>-1e-6&&Math.abs(box.max.z-8)<1e-6&&Math.abs(box.max.y-1)<1e-6,'outline Z stays Z, thickness is centred on Y');
 assert.match(constructToOpenScad(spec),/linear_extrude\(height=2\) polygon\(\[\[0,0\],\[10,0\],\[10,-2\]/);
 console.log('extrude ok');
}

// Fillets: a rounded box and a rounded cylinder.
{
 const spec=make('Rounded',[{id:'phone',label:'Phone',group:'g',shape:'box',size:[70,8,150],fillet:3,at:[0,0,0],count:8000,details:[]},
  {id:'puck',label:'Puck',group:'g',shape:'cylinder',size:[40,10,40],fillet:2,at:[100,0,0],count:5000,details:[]}]);
 const {p,part,parts}=nodesOf(spec);let onBox=0,boxes=0,sharp=0;const puck=new THREE.Box3();
 for(let i=0;i<p.length/3;i++){const id=parts[part[i]].id,x=p[i*3],y=p[i*3+1],z=p[i*3+2];
  if(id.startsWith('phone#')){boxes++;if(Math.abs(roundedBoxDistance([70,8,150],3,x,y,z))<1e-4)onBox++;if(Math.abs(Math.abs(x)-35)<.3&&Math.abs(Math.abs(y)-4)<.3)sharp++;}
  else puck.expandByPoint(new THREE.Vector3(x-100,y,z));}
 assert.equal(onBox,boxes,'every phone node lies on the rounded box');assert.equal(sharp,0,'no node sits on a sharp edge');
 assert.ok(Math.abs(puck.max.x-20)<.05&&Math.abs(puck.max.y-5)<1e-6,'the rounded cylinder keeps its full size');
 const {object}=constructToObject(spec);const extent=new THREE.Box3().setFromObject(object);
 assert.ok(Math.abs(extent.min.z+75)<1e-3&&Math.abs(extent.max.x-120)<.01,'exported rounded solids keep their size');
 const scad=constructToOpenScad(spec);assert.match(scad,/hull\(\)\{for\(i=\[-1,1\],j=\[-1,1\],k=\[-1,1\]\) translate\(\[i\*32,j\*1,k\*72\]\) sphere\(r=3\);\}/);
 assert.match(scad,/scale\(\[1,1,1\]\) rotate\(\[-90,0,0\]\) rotate_extrude/);
 assert.ok(signedVolume(object)>0,'rounded solids face outward');
 console.log('fillet ok');
}

// Interior culling understands the new shapes: a rod pushed into a revolved knob loses its buried nodes.
{
 const spec=make('Knob',[{id:'knob',label:'Knob',group:'g',shape:'revolve',outline:[[0,0],[3,0],[3,2],[1.5,3],[0,3]],size:[1,1,1],at:[0,0,0],count:4000,details:[]},
  {id:'rod',label:'Rod',group:'g',shape:'cylinder',size:[1,8,1],at:[0,-2,0],count:3000,details:[]}]);
 const {p,hidden,part,parts}=nodesOf(spec);let buried=0,buriedHidden=0;
 for(let i=0;i<p.length/3;i++)if(parts[part[i]].id.startsWith('rod#')&&p[i*3+1]>.2&&p[i*3+1]<1.8){buried++;if(hidden?.[i])buriedHidden++;}
 assert.ok(buried>100&&buriedHidden===buried,`rod nodes inside the knob are hidden (${buriedHidden}/${buried})`);
 console.log('profile culling ok');
}

// Lofts shade smoothly: a round tube's node normals point straight out from its axis. One flat normal per
// sampling cell (the old way) was off by up to half a cell's angle and drew visible facets.
{
 const ring=(z:number,r:number)=>({center:[0,0,z],across:[r,0,0],up:[0,r,0]});
 const spec=make('Tube',[{id:'tube',label:'Tube',group:'g',shape:'loft',sections:[ring(-3,1),ring(0,1),ring(3,1)],size:[1,1,1],at:[0,0,0],count:3000,details:[]}]);
 const {p,n}=nodesOf(spec);let worst=0;
 for(let i=0;i<p.length/3;i++){const x=p[i*3],y=p[i*3+1],r=Math.hypot(x,y);if(Math.abs(p[i*3+2])>2.5||r<.5)continue;worst=Math.max(worst,Math.acos(Math.min(1,(n[i*3]*x+n[i*3+1]*y)/r))*180/Math.PI);}
 assert.ok(worst<1.5,`loft normals follow the surface (worst ${worst.toFixed(2)}°)`);
 console.log('smooth loft normals ok');
}

// Thin wings and fins (airfoil sections) get dots along their leading and trailing edges, one per side, so the edge
// is a straight line seen from the side instead of a staircase of edge-on discs.
{
 const wing=(z:number,c:number)=>({center:[0,0,z],across:[c,0,0],up:[0,c*.12,0],profile:'airfoil' as const});
 const spec=make('Fin',[{id:'fin',label:'Fin',group:'g',shape:'loft',sections:[wing(0,2),wing(4,1)],size:[1,1,1],at:[0,0,0],count:6000,details:[]}]);
 const {p,n}=nodesOf(spec);let onLeading=0,sides=0;
 for(let i=0;i<p.length/3;i++){const z=p[i*3+2],c=2-z/4,lead=-c;if(Math.abs(p[i*3]-lead)<1e-3&&Math.abs(p[i*3+1])<1e-3){onLeading++;if(Math.abs(n[i*3+1])>.5)sides++;}}
 assert.ok(sides>=40,`side-facing dots line the leading edge (${sides} of ${onLeading} there)`);
 console.log('airfoil edges ok');
}

// Validation.
assert.equal(nodeSceneSpecSchema.safeParse({...base,title:'x',parts:[{id:'r',label:'R',group:'g',shape:'revolve',size:[1,1,1],at:[0,0,0],count:10,details:[]}]}).success,false,'a revolve needs an outline');
assert.equal(nodeSceneSpecSchema.safeParse({...base,title:'x',parts:[{id:'r',label:'R',group:'g',shape:'revolve',outline:[[0,0],[-1,1],[0,2]],size:[1,1,1],at:[0,0,0],count:10,details:[]}]}).success,false,'no negative radius');
// Loft edges (F-244): each edge direction's radius is the largest that still encloses every node, so the renderer's trim
// removes only overhang. The owner's ring bars are lofts through their thickness whose sections swell at the middle.
{const inside=(p:ArrayLike<number>,radii:number[])=>{const low=[0,1,2].map(a=>Math.min(...Array.from({length:p.length/3},(_,k)=>p[k*3+a]))),high=[0,1,2].map(a=>Math.max(...Array.from({length:p.length/3},(_,k)=>p[k*3+a])));
  const c=low.map((v,a)=>(v+high[a])/2),h=low.map((v,a)=>(high[a]-v)/2);let outside=0;
  for(let k=0;k<p.length;k+=3)radii.forEach((r,along)=>{if(!r)return;const [i,j]=[0,1,2].filter(a=>a!==along),di=Math.abs(p[k+i]-c[i])-(h[i]-r),dj=Math.abs(p[k+j]-c[j])-(h[j]-r);if(di>0&&dj>0&&Math.hypot(di,dj)>r*1.002+1e-6)outside++;});
  return outside===0;};
 const section=(x:number,power=8,across=2.23)=>({center:[x,0,0],across:[0,0,across],up:[0,1.6,0],profile:'ellipse',power});
 const bar=(extra:Record<string,unknown>={},sections=[section(-12.5),section(12.5)])=>({id:'bar',label:'Bar',group:'g',shape:'loft',size:[1,1,1],at:[0,0,0],count:4000,capped:true,details:[],sections,...extra});
 {const {p,parts}=nodesOf(make('bar',[bar()])),radii=parts[0].roundEdges!;
  assert.ok(radii[0]>.3&&radii[0]<1.6,`its long edges are rounded (${radii[0]})`);assert.ok(radii[1]<.02&&radii[2]<.02,`flat end caps stay sharp (${radii[1]}, ${radii[2]})`);
  assert.ok(inside(p,radii),'every node lies inside the trim');}
 assert.ok(nodesOf(make('turned',[bar({rotate:[0,90,0]})])).parts[0].roundEdges![2]>.3,'a quarter turn about y moves the rounded edges to z');
 // Owner's ring bar shape: sections stacked through z, swelling from 12.05 x 1.8 at the faces to 12.55 x 2.23 at the middle.
 const swell=[-1.6125,-1.5,-1.2,-.6,0,.6,1.2,1.5,1.6125].map(z=>{const f=Math.sqrt(Math.max(0,1-(z/1.6125)**2));return {center:[0,0,z],across:[12.05+.5*f,0,0],up:[0,1.8+.43*f,0],profile:'ellipse',power:6};});
 {const {p,parts}=nodesOf(make('ring bar',[bar({count:6000},swell)])),radii=parts[0].roundEdges!;
  assert.ok(radii[2]>radii[0]&&radii[2]>.5,`its ends round more than its faces (${radii.map(r=>r.toFixed(2))})`);assert.ok(radii[0]>0&&radii[1]>0,'its front and back edges are rounded');
  assert.ok(inside(p,radii),'every node lies inside the trim');}
 for(const [label,part] of [['round tube',bar({},[section(-12.5,2),section(12.5,2)])],['tilted',bar({rotate:[0,30,0]})],['open ends',bar({capped:false})]] as const){
  const {p,parts}=nodesOf(make(label,[part]));assert.ok(!parts[0].roundEdges||inside(p,parts[0].roundEdges),`${label}: the trim encloses every node`);}}
console.log('nodeProfileShapes ok');
