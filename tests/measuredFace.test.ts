import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {FaceLandmarker} from '@mediapipe/tasks-vision';
import {boundaryLoops,bustCrop,depthScale,faceCrop,faceMeasurement,photoHairReach,photoRelief,ASSUMED_PUPIL_DISTANCE_MM,PHOTO_RELIEF_MM,type Landmark} from '../src/components/nodeEngine/measure/faceSurface';
import {MEASURED_MAX_TRIANGLES,MEASURED_MAX_VERTICES} from '../src/shared/measuredSurface';
import {decodeMeasuredSurface,measuredSurfaceSchema} from '../src/shared/measuredSurface';

// Owner, 25 Nov 2026: the Build portrait was a generic face. A face measured in the reference photo (MediaPipe Face
// Landmarker) becomes a measured surface the engine samples. MediaPipe's canonical face (read from the shipped model)
// stands in for a detection: placed in a photo with a known head turn, the measured surface must come back the same
// frontal shape whatever the turn, at the assumed pupil distance, facing the viewer.
const canonical=JSON.parse(readFileSync(new URL('./fixtures/mediapipe-canonical-face.json',import.meta.url),'utf8')) as {positions:number[][];triangles:number[]};
const edges=FaceLandmarker.FACE_LANDMARKS_TESSELATION,tessellation=edges.filter((_,index)=>index%3===0).flatMap((_,triangle)=>[edges[triangle*3].start,edges[triangle*3+1].start,edges[triangle*3+2].start]);
const mean=(indices:number[])=>[0,1,2].map(axis=>indices.reduce((sum,index)=>sum+canonical.positions[index][axis],0)/indices.length);
// 478 points: the 468 mesh points, then each iris (centre and four rim points) at its eye's centre.
const head=[...canonical.positions,...Array(5).fill(mean([33,133,159,145])),...Array(5).fill(mean([263,362,386,374]))];
const W=900,H=1100,PIXELS_PER_CM=22;
function photo({yaw=0,pitch=0,roll=0,mirror=false}:{yaw?:number;pitch?:number;roll?:number;mirror?:boolean}):Landmark[]{
 const [a,b,c]=[yaw,pitch,roll].map(value=>value*Math.PI/180);
 return head.map(([x0,y0,z0])=>{
  // Turn (yaw about Y, pitch about X, roll about Z), then project orthographically into a portrait photo.
  let x=x0*Math.cos(a)+z0*Math.sin(a),z=-x0*Math.sin(a)+z0*Math.cos(a),y=y0;
  [y,z]=[y*Math.cos(b)-z*Math.sin(b),y*Math.sin(b)+z*Math.cos(b)];
  [x,y]=[x*Math.cos(c)-y*Math.sin(c),x*Math.sin(c)+y*Math.cos(c)];
  const px=W/2+(mirror?-x:x)*PIXELS_PER_CM,py=H*.45-y*PIXELS_PER_CM;
  return {x:px/W,y:py/H,z:-z*PIXELS_PER_CM/W};
 });
}
const measure=(landmarks:Landmark[])=>faceMeasurement('face-1',landmarks,W,H,tessellation,faceCrop(landmarks,W,H));

const front=measure(photo({})),turned=measure(photo({yaw:24,pitch:-8,roll:6}));
assert.ok(measuredSurfaceSchema.safeParse(front.surface).success,'a measured face passes the surface contract');
const a=decodeMeasuredSurface(front.surface),b=decodeMeasuredSurface(turned.surface);
assert.equal(a.positions.length,b.positions.length);

// The turn is removed: the same frontal surface, vertex for vertex (within a tenth of a millimetre).
let worst=0;for(let index=0;index<a.positions.length;index++)worst=Math.max(worst,Math.abs(a.positions[index]-b.positions[index]));
assert.ok(worst<.1,`frontal shape independent of the head turn (worst ${worst.toFixed(3)} mm)`);
assert.ok(Math.abs(turned.pose!.yaw)>20&&Math.abs(turned.pose!.yaw)<28,`yaw reported (${turned.pose!.yaw.toFixed(1)}°)`);
assert.ok(Math.abs(front.pose!.yaw)<.5&&Math.abs(front.pose!.roll)<.5,'a frontal photo has no turn');

// Scale: the pupils are the assumed distance apart, with the origin between them; the nose points at the viewer.
const pupils=[front.landmarks['subject left pupil'],front.landmarks['subject right pupil']];
assert.ok(Math.abs(Math.hypot(pupils[0][0]-pupils[1][0],pupils[0][1]-pupils[1][1],pupils[0][2]-pupils[1][2])-ASSUMED_PUPIL_DISTANCE_MM)<1e-3);
assert.ok(Math.abs(pupils[0][0]+pupils[1][0])<1e-3&&pupils[0][0]>0,'origin between the pupils; the subject\'s left is +x');
assert.ok(front.landmarks['nose tip'][2]>15,'the nose tip is in front of the eyes');
assert.ok(front.landmarks['chin'][1]<-80&&front.landmarks['forehead top'][1]>40,'chin below, forehead above');
// A whole adult bust at that pupil distance (owner, 25 Nov 2026: the app, not the model, builds hair, ears, neck and
// shoulders): shoulders 2.9 to 3.1 face widths across, 410-500 mm; crown to the flat bottom at mid-chest 430-540 mm;
// nose tip to the back 180-270 mm; the shoulders' tops 58-115 mm below the chin.
const [ew,eh,ed]=front.surface.extent.map(Number);
assert.ok(ew>410&&ew<500&&eh>430&&eh<540&&ed>180&&ed<270,`plausible bust size ${[ew,eh,ed].map(value=>value.toFixed(0))}`);
const faceWidth=front.landmarks['subject left face edge at ear level'][0]-front.landmarks['subject right face edge at ear level'][0];
const shoulders=front.landmarks['subject left shoulder'][0]-front.landmarks['subject right shoulder'][0];
assert.ok(shoulders/faceWidth>=2.89&&shoulders/faceWidth<=3.11,`shoulders ${ (shoulders/faceWidth).toFixed(2)} face widths`);
assert.ok(front.landmarks['bust bottom'][1]<front.landmarks['chin'][1]-180&&front.landmarks['bust bottom'][1]>front.landmarks['chin'][1]-330,'the bust ends at mid-chest');
// The photo's shoulders and hair shape the estimate, within bounds; a shaved head gets no hair volume.
const guided=faceMeasurement('face-1',photo({}),W,H,tessellation,bustCrop(photo({}),W,H),{bust:{hairColour:'#20140f',hairAboveForehead:90,hairBesideTemple:9,clothingColour:'#223355',shoulderHalfWidth:190,shoulderJointBelowEyes:250}});
const bald=faceMeasurement('face-1',photo({}),W,H,tessellation,bustCrop(photo({}),W,H),{bust:{hairColour:'none'}});
assert.ok(guided.landmarks['subject left shoulder'][1]<front.landmarks['subject left shoulder'][1]-5,'lower shoulders in the photo give lower shoulders');
const topOf=(item:typeof front)=>{const p=decodeMeasuredSurface(item.surface).positions;let top=-Infinity;for(let i=1;i<p.length;i+=3)top=Math.max(top,p[i]);return top;};
assert.ok(topOf(guided)-topOf(bald)>=5&&topOf(guided)-topOf(bald)<=25.5,`hair adds 5 to 25 mm at the crown (${(topOf(guided)-topOf(bald)).toFixed(1)})`);
assert.ok(measuredSurfaceSchema.safeParse(guided.surface).success&&measuredSurfaceSchema.safeParse(bald.surface).success);

// Topology (owner, 25 Nov 2026: no face pasted onto a separate shape): the measured face and the skull grown from
// its outline are one closed surface. Every edge is shared by exactly two triangles, run in opposite directions;
// the whole surface faces outward; the measured triangles face the viewer.
const T=a.triangles,P=a.positions,directed=new Map<string,number>(),measured=front.surface.completedFrom!;
for(let t=0;t<T.length;t+=3)for(let side=0;side<3;side++){const key=`${T[t+side]},${T[t+(side+1)%3]}`;directed.set(key,(directed.get(key)||0)+1);}
assert.ok([...directed.values()].every(count=>count===1),'no edge is run twice in the same direction (consistent winding)');
for(const key of directed.keys()){const [x0,x1]=key.split(',');assert.ok(directed.has(`${x1},${x0}`),'every edge has a partner: the head is closed');}
assert.equal(boundaryLoops(T).length,0,'no open edges: no mask outline');
let volume=0;for(let t=0;t<T.length;t+=3){const p=(k:number)=>[P[T[t+k]*3],P[T[t+k]*3+1],P[T[t+k]*3+2]],[x,y,z]=[p(0),p(1),p(2)];volume+=x[0]*(y[1]*z[2]-y[2]*z[1])-x[1]*(y[0]*z[2]-y[2]*z[0])+x[2]*(y[0]*z[1]-y[1]*z[0]);}
volume/=6;assert.ok(volume>9e6&&volume<2.6e7,`faces outward, bust-sized volume (${(volume/1e6).toFixed(2)} litres)`);
// Every piece (head, each ear, the bust) is itself closed and outward: no piece has a negative volume.
{const parent=Array.from({length:P.length/3},(_,i)=>i),find=(i:number):number=>parent[i]===i?i:(parent[i]=find(parent[i]));for(let t=0;t<T.length;t+=3){parent[find(T[t])]=find(T[t+1]);parent[find(T[t])]=find(T[t+2]);}
 const volumes=new Map<number,number>();for(let t=0;t<T.length;t+=3){const p=(k:number)=>[P[T[t+k]*3],P[T[t+k]*3+1],P[T[t+k]*3+2]],[x,y,z]=[p(0),p(1),p(2)],root=find(T[t]);volumes.set(root,(volumes.get(root)||0)+(x[0]*(y[1]*z[2]-y[2]*z[1])-x[1]*(y[0]*z[2]-y[2]*z[0])+x[2]*(y[0]*z[1]-y[1]*z[0]))/6);}
 assert.equal(volumes.size,4,'head, two ears and the bust');assert.ok([...volumes.values()].every(value=>value>2000),'every piece faces outward');}
let facing=0,measuredTriangles=0;for(let t=0;t<T.length;t+=3){if(T[t]>=measured||T[t+1]>=measured||T[t+2]>=measured)continue;measuredTriangles++;const p=(k:number)=>[P[T[t+k]*3],P[T[t+k]*3+1],P[T[t+k]*3+2]],u=p(1).map((v,i)=>v-p(0)[i]),v=p(2).map((w,i)=>w-p(0)[i]);if(u[0]*v[1]-u[1]*v[0]>0)facing++;}
assert.ok(facing/measuredTriangles>.9,`most measured triangles face the viewer (${(facing/measuredTriangles*100).toFixed(0)}%)`);
assert.ok(measuredTriangles>tessellation.length/3,'the openings were capped with extra triangles');
assert.ok(measured<a.positions.length/3,'the skull, hair, ears, neck and bust are marked as an estimated completion');

// A mirrored photo still yields a face that points at the viewer, with mirrored proportions.
const mirrored=measure(photo({mirror:true})),m=decodeMeasuredSurface(mirrored.surface);
assert.ok(mirrored.landmarks['nose tip'][2]>15,'a mirrored photo keeps the nose toward the viewer');
let mirrorWorst=0;for(let index=0;index<measured;index++)mirrorWorst=Math.max(mirrorWorst,Math.abs(a.positions[index*3]+m.positions[index*3]),Math.abs(a.positions[index*3+1]-m.positions[index*3+1]));
assert.ok(mirrorWorst<.1,'a mirrored photo measures the mirror image');

// Too few landmarks is refused rather than guessed.
assert.throws(()=>faceMeasurement('face-1',photo({}).slice(0,400),W,H,tessellation,{x:0,y:0,width:W,height:H}),/incomplete/);

// Photographed depth (owner, 26 Nov 2026: "Have the node engine understand depth as well"). A synthetic depth map:
// the face's own depth at a known scale (2.5 mm per unit), and below the chin clothing with a 15 mm collar ridge.
{
 const landmarks=photo({}),mmPerPixel=ASSUMED_PUPIL_DISTANCE_MM/Math.hypot((landmarks[473].x-landmarks[468].x)*W,(landmarks[473].y-landmarks[468].y)*H);
 const MM_PER_UNIT=2.5,data=new Float32Array(W*H),category=new Uint8Array(W*H);
 const chinRow=landmarks[152].y*H,eyeRow=(landmarks[468].y+landmarks[473].y)/2*H,ridgeRow=eyeRow+170/mmPerPixel;
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){
  const index=y*W+x;
  if(y>chinRow+10){category[index]=4;data[index]=(Math.abs(y-ridgeRow)<8/mmPerPixel?15:0)/MM_PER_UNIT;}
  else if(y>eyeRow-120/mmPerPixel&&Math.abs(x-W/2)<75/mmPerPixel){category[index]=3;data[index]=-40/MM_PER_UNIT;}
 }
 // The face: each landmark's own depth toward the camera, splatted over its pixel and its neighbours.
 for(const point of landmarks.slice(0,468)){const z=-point.z*W*mmPerPixel,cx=Math.round(point.x*W),cy=Math.round(point.y*H);for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)data[(cy+dy)*W+cx+dx]=z/MM_PER_UNIT;}
 const map={width:W,height:H,data},scale=depthScale(map,landmarks,W,H);
 assert.ok(scale!==null&&Math.abs(scale-MM_PER_UNIT)<MM_PER_UNIT*.15,`the map is calibrated against the face (${scale?.toFixed(2)} mm per unit, expected ${MM_PER_UNIT})`);
 // A map that does not follow the face is refused.
 assert.equal(depthScale({width:W,height:H,data:new Float32Array(W*H).map((_,index)=>Math.sin(index*12.9898)*43758.5453%1)},landmarks,W,H),null,'noise is not depth');
 const relief=photoRelief(map,{width:W,height:H,data:category},W,H,scale!,mmPerPixel);
 assert.equal(relief(W/2,eyeRow,'body'),null,'the face is not clothing');
 const plain=faceMeasurement('face-1',landmarks,W,H,tessellation,bustCrop(landmarks,W,H)),deep=faceMeasurement('face-1',landmarks,W,H,tessellation,bustCrop(landmarks,W,H),{relief});
 const p0=decodeMeasuredSurface(plain.surface),p1=decodeMeasuredSurface(deep.surface);
 assert.equal(p0.positions.length,p1.positions.length,'relief moves vertices; it never adds or removes any');
 assert.equal(boundaryLoops(p1.triangles).length,0,'with relief the bust is still one closed surface');
 assert.ok(p1.positions.length/3<=MEASURED_MAX_VERTICES&&p1.triangles.length/3<=MEASURED_MAX_TRIANGLES,'within the measured-surface limits');
 assert.ok(deep.surface.source.note.length<=600&&/depth/.test(deep.surface.source.note),'the note says where the relief came from');
 let ridge=0,flat=0,worst=0;
 for(let index=deep.surface.completedFrom!;index<p1.positions.length/3;index++){
  const q=[p0.positions[index*3],p0.positions[index*3+1],p0.positions[index*3+2]],move=Math.hypot(p1.positions[index*3]-q[0],p1.positions[index*3+1]-q[1],p1.positions[index*3+2]-q[2]);
  worst=Math.max(worst,move);
  if(Math.abs(q[0])<20&&q[2]>-60){if(Math.abs(q[1]+170)<4)ridge=Math.max(ridge,p1.positions[index*3+2]-q[2]);else if(Math.abs(q[1]+230)<6)flat=Math.max(flat,Math.abs(p1.positions[index*3+2]-q[2]));}
 }
 assert.ok(ridge>6,`the collar ridge stands out of the chest (${ridge.toFixed(1)} mm)`);
 assert.ok(flat<3,`flat clothing stays where it was (${flat.toFixed(1)} mm)`);
 assert.ok(worst<=PHOTO_RELIEF_MM+1e-3,`relief is bounded (${worst.toFixed(1)} mm)`);
}

// Hair follows the photo's own outline: hair rising 110 mm above the forehead on the image's right and 70 mm on its
// left gives a taller top on the subject's left (image right) than on the other side.
{
 const landmarks=photo({}),mmpp=ASSUMED_PUPIL_DISTANCE_MM/Math.hypot((landmarks[473].x-landmarks[468].x)*W,(landmarks[473].y-landmarks[468].y)*H);
 const brow=landmarks[10].y*H,category=new Uint8Array(W*H);
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){const top=brow-(x>W/2?110:70)/mmpp;if(y>top&&y<brow+5/mmpp&&Math.abs(x-W/2)<85/mmpp)category[y*W+x]=1;}
 const bust={hairColour:'#20140f',hairAboveForehead:40,hairBesideTemple:8};
 const outlined=faceMeasurement('face-1',landmarks,W,H,tessellation,bustCrop(landmarks,W,H),{bust,hairReach:photoHairReach({width:W,height:H,data:category},W,H)});
 const typical=faceMeasurement('face-1',landmarks,W,H,tessellation,bustCrop(landmarks,W,H),{bust});
 const top=(item:typeof outlined,low:number,high:number)=>{const p=decodeMeasuredSurface(item.surface).positions;let best=-Infinity;for(let i=0;i<p.length;i+=3)if(p[i]>=low&&p[i]<=high&&p[i+2]>-120)best=Math.max(best,p[i+1]);return best;};
 const left=top(outlined,15,50),right=top(outlined,-50,-15);
 assert.ok(left>right+15,`the photographed outline shapes the hair (${left.toFixed(0)} vs ${right.toFixed(0)} mm)`);
 assert.ok(Math.abs(top(typical,15,50)-top(typical,-50,-15))<3,'without an outline the hair is symmetric');
 assert.equal(boundaryLoops(decodeMeasuredSurface(outlined.surface).triangles).length,0,'shaped hair stays closed');
}
console.log('measured face: turn removed, scale and orientation, capped openings, mirrored photos, photographed depth and hair outline');
