import {encodeFloats,encodeIndices,toBase64,type BuildMeasurement} from '../../../shared/measuredSurface';

/** Turns one face's landmarks from MediaPipe Face Landmarker into a measured surface (pure, so it is tested without a
 * browser). The surface faces +Z, Y up, in millimetres, with its origin between the pupils.
 *
 * Honest limits, carried in the surface's note: depth is the landmark model's estimate from a single photo, and the
 * scale assumes a 63 mm distance between the pupils (an adult average), so sizes are proportions, not measurements. */

export type Landmark={x:number;y:number;z:number};
/** Pupil distance the scale assumes, in mm (adult average). */
export const ASSUMED_PUPIL_DISTANCE_MM=63;
const MESH_POINTS=468,RIGHT_PUPIL=468,LEFT_PUPIL=473,NOSE_TIP=1,FOREHEAD=10,CHIN=152;

/** Landmarks the model is told about (MediaPipe indices). Pairs are named by the side they measure on, so the names
 * stay right for a mirrored photo. */
const NAMED:Array<[string,number]>=[['forehead top',10],['nose bridge',6],['nose tip',1],['nose base',2],['upper lip',0],['lower lip',17],['chin',152]];
const PAIRED:Array<[string,number,number]>=[['pupil',468,473],['eye outer corner',33,263],['eye inner corner',133,362],['brow peak',105,334],['nostril',98,327],['mouth corner',61,291],['cheekbone',116,345],['face edge at ear level',234,454],['temple',127,356],['jaw angle',172,397],['jaw below ear',58,288]];

type Vec=[number,number,number];
const sub=(a:Vec,b:Vec):Vec=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const dot=(a:Vec,b:Vec)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const scale=(a:Vec,k:number):Vec=>[a[0]*k,a[1]*k,a[2]*k];
const cross=(a:Vec,b:Vec):Vec=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=(a:Vec):Vec=>{const length=Math.hypot(a[0],a[1],a[2])||1;return [a[0]/length,a[1]/length,a[2]/length];};

/** Gives every triangle the same winding as its neighbours (across shared edges), then turns the whole surface to
 * face +Z. MediaPipe's tessellation lists triangles without a guaranteed winding. */
export function orientTriangles(triangles:Uint32Array,positions:Float32Array){
 const out=Uint32Array.from(triangles),count=out.length/3,edges=new Map<string,number[]>();
 for(let t=0;t<count;t++)for(let side=0;side<3;side++){const a=out[t*3+side],b=out[t*3+(side+1)%3],key=a<b?`${a},${b}`:`${b},${a}`;const list=edges.get(key);if(list)list.push(t);else edges.set(key,[t]);}
 const done=new Uint8Array(count),directed=(t:number,a:number,b:number)=>{for(let side=0;side<3;side++)if(out[t*3+side]===a&&out[t*3+(side+1)%3]===b)return true;return false;};
 for(let seed=0;seed<count;seed++){
  if(done[seed])continue;done[seed]=1;const queue=[seed];
  while(queue.length){
   const t=queue.pop()!;
   for(let side=0;side<3;side++){
    const a=out[t*3+side],b=out[t*3+(side+1)%3];
    for(const other of edges.get(a<b?`${a},${b}`:`${b},${a}`)||[]){
     if(other===t||done[other])continue;
     // Consistent neighbours run a shared edge in opposite directions.
     if(directed(other,a,b)){const swap=out[other*3+1];out[other*3+1]=out[other*3+2];out[other*3+2]=swap;}
     done[other]=1;queue.push(other);
    }
   }
  }
 }
 let facing=0;
 for(let t=0;t<count;t++){const a=out[t*3]*3,b=out[t*3+1]*3,c=out[t*3+2]*3,p=(i:number):Vec=>[positions[i],positions[i+1],positions[i+2]];facing+=cross(sub(p(b),p(a)),sub(p(c),p(a)))[2];}
 if(facing<0)for(let t=0;t<count;t++){const swap=out[t*3+1];out[t*3+1]=out[t*3+2];out[t*3+2]=swap;}
 return out;
}

/** Closed loops of open edges, longest first (the face's outline, then the eye and mouth openings). */
export function boundaryLoops(triangles:Uint32Array):number[][]{
 const uses=new Map<string,number>(),next=new Map<number,number>();
 for(let t=0;t<triangles.length;t+=3)for(let side=0;side<3;side++){const a=triangles[t+side],b=triangles[t+(side+1)%3],key=a<b?`${a},${b}`:`${b},${a}`;uses.set(key,(uses.get(key)||0)+1);}
 for(let t=0;t<triangles.length;t+=3)for(let side=0;side<3;side++){const a=triangles[t+side],b=triangles[t+(side+1)%3];if(uses.get(a<b?`${a},${b}`:`${b},${a}`)===1)next.set(a,b);}
 const loops:number[][]=[],seen=new Set<number>();
 for(const start of next.keys()){
  if(seen.has(start))continue;const loop:number[]=[];let at:number|undefined=start;
  while(at!==undefined&&!seen.has(at)){seen.add(at);loop.push(at);at=next.get(at);}
  if(at===start&&loop.length>=3)loops.push(loop);
 }
 return loops.sort((a,b)=>b.length-a.length);
}

export type FaceCrop={x:number;y:number;width:number;height:number};
/** The image region a face texture is cut from: the landmarks' extent and a 6% margin, inside the image. */
export function faceCrop(landmarks:readonly Landmark[],imageWidth:number,imageHeight:number):FaceCrop{
 let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
 for(let index=0;index<Math.min(MESH_POINTS,landmarks.length);index++){const point=landmarks[index];x0=Math.min(x0,point.x*imageWidth);x1=Math.max(x1,point.x*imageWidth);y0=Math.min(y0,point.y*imageHeight);y1=Math.max(y1,point.y*imageHeight);}
 const margin=Math.max(x1-x0,y1-y0)*.06,x=Math.max(0,Math.floor(x0-margin)),y=Math.max(0,Math.floor(y0-margin));
 return {x,y,width:Math.max(1,Math.min(imageWidth,Math.ceil(x1+margin))-x),height:Math.max(1,Math.min(imageHeight,Math.ceil(y1+margin))-y)};
}

/** The image region a bust's texture is cut from: the head with its hair, the neck, the shoulders and the upper
 * chest (0.9 face heights above the forehead top, 2.2 below the chin, 1.6 face widths either side), inside the image. */
export function bustCrop(landmarks:readonly Landmark[],imageWidth:number,imageHeight:number):FaceCrop{
 const face=faceCrop(landmarks,imageWidth,imageHeight),top=landmarks[FOREHEAD].y*imageHeight,chin=landmarks[CHIN].y*imageHeight,tall=Math.max(1,Math.abs(chin-top)),wide=Math.max(1,face.width/1.12);
 const x=Math.max(0,Math.floor(face.x+face.width/2-wide*2.1)),y=Math.max(0,Math.floor(Math.min(top,chin)-tall*.9));
 return {x,y,width:Math.max(1,Math.min(imageWidth,Math.ceil(face.x+face.width/2+wide*2.1))-x),height:Math.max(1,Math.min(imageHeight,Math.ceil(Math.max(top,chin)+tall*2.2))-y)};
}
/** What the photo shows around a face, for the bust the app builds (all optional; millimetres at the face's scale).
 * hairColour 'none' means the photo shows no hair (a shaved or bald head). */
export type BustGuide={hairColour?:string;hairAboveForehead?:number;hairBesideTemple?:number;clothingColour?:string;shoulderHalfWidth?:number;shoulderJointBelowEyes?:number;shoulderCentreOffset?:number};
const clamp=(value:number,low:number,high:number)=>Math.min(high,Math.max(low,value)),smoothstep=(low:number,high:number,value:number)=>{const t=clamp((value-low)/(high-low),0,1);return t*t*(3-2*t);};
const rgb=(hex:string|undefined,fallback:Vec):Vec=>hex&&/^#[0-9a-fA-F]{6}$/.test(hex)?[parseInt(hex.slice(1,3),16),parseInt(hex.slice(3,5),16),parseInt(hex.slice(5,7),16)]:fallback;

/** A depth map over the whole photo (photoDepth.ts): larger is nearer the camera; no units and no fixed offset. */
export type DepthMap={width:number;height:number;data:Float32Array};
/** Photo categories per pixel (selfie multiclass segmenter): 0 background, 1 hair, 2 body skin, 3 face skin, 4 clothes. */
export type CategoryMask={width:number;height:number;data:Uint8Array};
/** Photographed relief at an image pixel, in millimetres toward the camera, or null where the photo shows no such surface. */
export type PhotoRelief=(x:number,y:number,kind:'body'|'hair')=>number|null;
/** Relief is limited to what clothing and a collar can plausibly stand out or sink in. */
export const PHOTO_RELIEF_MM=24;

const sampleMap=(map:DepthMap,u:number,v:number)=>{
 const x=clamp(u*map.width-.5,0,map.width-1),y=clamp(v*map.height-.5,0,map.height-1),x0=Math.floor(x),y0=Math.floor(y),x1=Math.min(map.width-1,x0+1),y1=Math.min(map.height-1,y0+1),fx=x-x0,fy=y-y0;
 const at=(column:number,row:number)=>map.data[row*map.width+column];
 return (at(x0,y0)*(1-fx)+at(x1,y0)*fx)*(1-fy)+(at(x0,y1)*(1-fx)+at(x1,y1)*fx)*fy;
};

/** Millimetres of depth per unit of the map around one face. The landmarks' depth toward the camera (MediaPipe's z,
 * at the face's own millimetre scale) against the map at the same pixels: a least-squares line, outliers beyond 2.5
 * median deviations dropped, then the geometric-mean slope (the map is the noisier of the two at a small face).
 * null when the map does not follow the face closely enough to trust: correlation under 0.5, or a wrong-way slope. */
export function depthScale(map:DepthMap,points:readonly Landmark[],imageWidth:number,imageHeight:number):number|null{
 if(points.length<478)return null;
 const pupils=Math.hypot((points[LEFT_PUPIL].x-points[RIGHT_PUPIL].x)*imageWidth,(points[LEFT_PUPIL].y-points[RIGHT_PUPIL].y)*imageHeight),mm=ASSUMED_PUPIL_DISTANCE_MM/Math.max(pupils,1e-9);
 let samples=points.slice(0,MESH_POINTS).map(point=>({z:-point.z*imageWidth*mm,d:sampleMap(map,point.x,point.y)}));
 const fit=(list:typeof samples)=>{const n=list.length,md=list.reduce((s,p)=>s+p.d,0)/n,mz=list.reduce((s,p)=>s+p.z,0)/n;let sdd=0,szz=0,sdz=0;for(const p of list){sdd+=(p.d-md)**2;szz+=(p.z-mz)**2;sdz+=(p.d-md)*(p.z-mz);}return {md,mz,slope:sdz/Math.max(sdd,1e-12),r:sdz/Math.sqrt(Math.max(sdd*szz,1e-24)),gm:Math.sign(sdz)*Math.sqrt(szz/Math.max(sdd,1e-12))};};
 let line=fit(samples);
 const residual=(p:{z:number;d:number})=>Math.abs(p.z-(line.mz+line.slope*(p.d-line.md)));
 const deviations=samples.map(residual).sort((a,b)=>a-b),mad=deviations[deviations.length>>1]||0;
 if(mad>0){const kept=samples.filter(p=>residual(p)<=2.5*1.4826*mad);if(kept.length>=MESH_POINTS*.5){samples=kept;line=fit(samples);}}
 return line.r>=.5&&line.gm>0&&Number.isFinite(line.gm)?line.gm:null;
}

/** Separable box blur, three passes (close to a Gaussian of about the radius), over a mask-weighted field. */
function blurred(values:Float32Array,width:number,height:number,radius:number){
 let from=Float32Array.from(values),to=new Float32Array(values.length);const r=Math.max(1,Math.round(radius));
 for(let pass=0;pass<3;pass++){
  for(let y=0;y<height;y++){let sum=0;for(let x=-r;x<=r;x++)sum+=from[y*width+clamp(x,0,width-1)];for(let x=0;x<width;x++){to[y*width+x]=sum/(2*r+1);sum+=from[y*width+clamp(x+r+1,0,width-1)]-from[y*width+clamp(x-r,0,width-1)];}}
  [from,to]=[to,from];
  for(let x=0;x<width;x++){let sum=0;for(let y=-r;y<=r;y++)sum+=from[clamp(y,0,height-1)*width+x];for(let y=0;y<height;y++){to[y*width+x]=sum/(2*r+1);sum+=from[clamp(y+r+1,0,height-1)*width+x]-from[clamp(y-r,0,height-1)*width+x];}}
  [from,to]=[to,from];
 }
 return from;
}

/** How far the photo's hair reaches from an image pixel along a direction, in pixels: 0 where the pixel is not hair
 * and nothing of it lies just beyond, null outside the photo. Gaps of a pixel or two inside the hair are crossed. */
export type HairReach=(x:number,y:number,dx:number,dy:number)=>number|null;
export function photoHairReach(mask:CategoryMask,imageWidth:number,imageHeight:number):HairReach{
 const hairAt=(x:number,y:number)=>mask.data[clamp(Math.floor(y*mask.height/imageHeight),0,mask.height-1)*mask.width+clamp(Math.floor(x*mask.width/imageWidth),0,mask.width-1)]===1;
 const cell=Math.max(imageWidth/mask.width,imageHeight/mask.height,1),step=cell*.5,gap=cell*2.5;
 return (x,y,dx,dy)=>{
  if(!(x>=0&&y>=0&&x<imageWidth&&y<imageHeight))return null;
  // Start slightly inside the estimated skull: an estimate a little larger than the real head must not hide its hair.
  let reach=0,missing=0;
  for(let t=-cell;t<imageWidth;t+=step){
   const px=x+dx*t,py=y+dy*t;if(px<0||py<0||px>=imageWidth||py>=imageHeight)break;
   if(hairAt(px,py)){reach=Math.max(0,t);missing=0;}else if(t>0&&(missing+=step)>gap)break;
  }
  return reach;
 };
}

/** The photographed relief of one person's clothing, neck and hair: the depth map minus its own local average over
 * the same kind of surface (normalised convolution, so the background and the face never pull it), lightly smoothed to
 * the bust's vertex spacing, in millimetres. A collar, lapels, an open jacket with the shirt behind it and folds stand
 * out or sink in; the broad shape stays the bust's estimate. Pixels of another kind return null. */
export function photoRelief(map:DepthMap,mask:CategoryMask,imageWidth:number,imageHeight:number,mmPerUnit:number,mmPerPixel:number):PhotoRelief{
 const mapPerImage=map.width/imageWidth,mmPerCell=mmPerPixel/mapPerImage,cells=map.width*map.height;
 const category=new Uint8Array(cells);
 for(let y=0;y<map.height;y++)for(let x=0;x<map.width;x++)category[y*map.width+x]=mask.data[Math.min(mask.height-1,Math.floor((y+.5)*mask.height/map.height))*mask.width+Math.min(mask.width-1,Math.floor((x+.5)*mask.width/map.width))];
 const kinds={body:(value:number)=>value===2||value===4,hair:(value:number)=>value===1};
 const fields=Object.fromEntries((Object.keys(kinds) as Array<keyof typeof kinds>).map(kind=>{
  const inside=new Float32Array(cells),weighted=new Float32Array(cells);
  for(let index=0;index<cells;index++)if(kinds[kind](category[index])){inside[index]=1;weighted[index]=map.data[index];}
  // Broad shape over about 45 mm (body) or 18 mm (hair); detail kept down to about 5 mm.
  const wide=kind==='body'?45:18,fine=5,avg=(radius:number)=>{const a=blurred(weighted,map.width,map.height,radius/mmPerCell/1.7),b=blurred(inside,map.width,map.height,radius/mmPerCell/1.7);return a.map((value,index)=>b[index]>1e-3?value/b[index]:0);};
  return [kind,{inside,broad:avg(wide),detail:avg(fine)}];
 })) as Record<'body'|'hair',{inside:Float32Array;broad:Float32Array;detail:Float32Array}>;
 return (x,y,kind)=>{
  const column=clamp(Math.floor(x*mapPerImage),0,map.width-1),row=clamp(Math.floor(y*mapPerImage),0,map.height-1),field=fields[kind];
  if(x<0||y<0||x>=imageWidth||y>=imageHeight||!field.inside[row*map.width+column])return null;
  const u=x/imageWidth,v=y/imageHeight,broad=sampleMap({...map,data:field.broad},u,v),detail=sampleMap({...map,data:field.detail},u,v);
  return clamp((detail-broad)*mmPerUnit,-PHOTO_RELIEF_MM,PHOTO_RELIEF_MM);
 };
}

/** One face's measured surface: frontal (the photo's head turn removed and reported as pose), the eye and mouth
 * openings closed with gently domed or recessed caps, texture coordinates into the crop, and named landmarks. */
export function faceMeasurement(id:string,landmarks:readonly Landmark[],imageWidth:number,imageHeight:number,tessellation:ArrayLike<number>,crop:FaceCrop,{imageHash,texture,tone,bust={},relief,hairReach}:{imageHash?:string;texture?:{mime:'image/jpeg'|'image/png'|'image/webp';width:number;height:number;data:string};tone?:string;bust?:BustGuide;relief?:PhotoRelief;hairReach?:HairReach}={}):BuildMeasurement{
 if(landmarks.length<478)throw Error('The face landmarks are incomplete.');
 // Camera space in pixels: x right, y up, z toward the viewer (MediaPipe's z is smaller toward the camera).
 const camera=landmarks.map(point=>[point.x*imageWidth,-point.y*imageHeight,-point.z*imageWidth] as Vec);
 const origin=scale([camera[RIGHT_PUPIL][0]+camera[LEFT_PUPIL][0],camera[RIGHT_PUPIL][1]+camera[LEFT_PUPIL][1],camera[RIGHT_PUPIL][2]+camera[LEFT_PUPIL][2]],.5);
 let x=unit(sub(camera[LEFT_PUPIL],camera[RIGHT_PUPIL]));
 const upward=sub(camera[FOREHEAD],camera[CHIN]),y=unit(sub(upward,scale(x,dot(upward,x))));
 let z=cross(x,y);
 // The nose points toward the viewer; if it does not, the photo is mirrored: turn x so the frame stays right-handed.
 if(dot(sub(camera[NOSE_TIP],origin),z)<0){x=scale(x,-1);z=cross(x,y);}
 const pupils=Math.hypot(...sub(camera[LEFT_PUPIL],camera[RIGHT_PUPIL])),mm=ASSUMED_PUPIL_DISTANCE_MM/Math.max(pupils,1e-9);
 const toFace=(point:Vec):Vec=>{const d=sub(point,origin);return [dot(d,x)*mm,dot(d,y)*mm,dot(d,z)*mm];};
 const face=camera.map(toFace);
 const positions:number[]=[],uv:number[]=[];
 for(let index=0;index<MESH_POINTS;index++){positions.push(...face[index]);uv.push((landmarks[index].x*imageWidth-crop.x)/crop.width,(landmarks[index].y*imageHeight-crop.y)/crop.height);}
 const listed=Uint32Array.from(tessellation);
 let triangles=orientTriangles(listed,Float32Array.from(positions));
 // Eye and mouth openings: a fan from a centre that domes 1 mm forward (an eye under its lids) or sits 2 mm back
 // (a mouth), textured from the photo, so the surface is closed and its outline is the face's own outline.
 const loops=boundaryLoops(triangles),capped:number[]=[];
 for(const loop of loops.slice(1)){
  const centre:Vec=[0,0,0],middle=[0,0];
  for(const vertex of loop){for(let axis=0;axis<3;axis++)centre[axis]+=positions[vertex*3+axis]/loop.length;middle[0]+=uv[vertex*2]/loop.length;middle[1]+=uv[vertex*2+1]/loop.length;}
  centre[2]+=centre[1]>-20?1:-2;
  const at=positions.length/3;positions.push(...centre);uv.push(middle[0],middle[1]);
  // The loop runs along its open edges in their triangles' winding; the cap runs it the other way.
  for(let k=0;k<loop.length;k++)capped.push(at,loop[(k+1)%loop.length],loop[k]);
 }
 if(capped.length){const joined=new Uint32Array(triangles.length+capped.length);joined.set(triangles);joined.set(capped,triangles.length);triangles=joined;}
 // The head grows out of the face's own outline (completeHead): one closed skin, so the face is never a mask on a
 // separate shape. Everything from here on is an estimate, not a measurement: the skull, the hair volume on it (as
 // far out as the photo shows hair), the ears, the neck and the bust.
 const completedFrom=positions.length/3,faceWidth=Math.abs(face[234][0]-face[454][0]);
 const hairless=bust.hairColour==='none'||!bust.hairColour,skull0=completeHead(positions,triangles,loops[0]).skull;
 const crownRise=skull0.centre[1]+skull0.radii[1]-face[FOREHEAD][1];
 // Where the photo shows the head in outline (the skull's direction lies across the camera's view), the hair's own
 // reach outward from the estimated skull there, in mm; facing the camera or away from it, the typical profile.
 const reach=hairReach?(d:Vec,skullAt:(direction:Vec)=>Vec)=>{
  // Measured from the skull's own outline as the camera saw it: the direction turned into the picture plane, the
  // estimated skull's edge there, then outward in the photo. Starting from a point inside the head's outline (a
  // direction toward or away from the camera) would count the head itself as hair (a bun on the back of the head).
  const camera=(v:Vec):Vec=>[v[0]*x[0]+v[1]*y[0]+v[2]*z[0],v[0]*x[1]+v[1]*y[1]+v[2]*z[1],v[0]*x[2]+v[1]*y[2]+v[2]*z[2]];
  const view:Vec=[x[2],y[2],z[2]],toward=dot(d,view),inPlane=Math.sqrt(Math.max(0,1-toward*toward));
  const weight=smoothstep(.5,.95,inPlane);if(weight<=0)return null;
  const side=unit(sub(d,scale(view,toward))),edge=camera(skullAt(side)),out=camera(side),length=Math.hypot(out[0],out[1])||1;
  const found=hairReach(origin[0]+edge[0]/mm,-(origin[1]+edge[1]/mm),out[0]/length,-out[1]/length);
  return found===null?null:{thickness:clamp(found*mm,2,60),weight};
 }:undefined;
 const hair=hairless?undefined:{crown:clamp((bust.hairAboveForehead??crownRise+8)-crownRise,5,25),side:clamp(bust.hairBesideTemple??6,3,16),...(reach?{reach}:{})};
 // Two columns per outline edge and 36 rings: about 8 mm around the head and 9 mm from front to back.
 const head=completeHead(positions,triangles,loops[0],36,hair,2);
 // Per vertex: 0 face, 1 skull and hair, 2 ear, 3 neck and bust; and how much of it is hair or clothing.
 const region:number[]=Array(completedFrom).fill(0),cover:number[]=Array(completedFrom).fill(0);
 const add=(piece:{positions:number[];triangles:ArrayLike<number>},kind:number,covers:(index:number)=>number,offset=0)=>{
  const local=Uint32Array.from(piece.triangles,value=>value+offset);
  positions.push(...piece.positions);for(let index=0;index<piece.positions.length/3;index++){region.push(kind);cover.push(covers(index));}
  const joined=new Uint32Array(triangles.length+local.length);joined.set(triangles);joined.set(local,triangles.length);triangles=joined;
 };
 add(head,1,index=>head.hair[index]);
 const earMiddle=(Math.max(face[105][1],face[334][1])+face[2][1])/2,earHalf=clamp((Math.max(face[105][1],face[334][1])-face[2][1])/2,26,34);
 for(const index of [234,454]){const edge=face[index],side=edge[0]<0?-1:1;add(earShell([edge[0]+side*5,earMiddle,edge[2]-15],side,earHalf),2,()=>0,positions.length/3);}
 // Fine enough (about 9 mm around the chest) to carry the photographed relief of a collar, lapels and folds.
 const shape=bustShape(face[CHIN],faceWidth,head.skull,bust),torso=bustShell(shape,120,12);
 // The collar stands higher at the back of the neck than at the throat.
 add(torso,3,index=>{const behind=smoothstep(shape.neckDepth+10,shape.neckDepth-25,torso.positions[index*3+2])*22;return smoothstep(shape.shoulderTop+38+behind,shape.shoulderTop+18+behind,torso.positions[index*3+1]);},positions.length/3);
 while(uv.length<positions.length/3*2)uv.push(0);
 const view:Vec=[x[2],y[2],z[2]],side=x[0]<0?-1:1,eyes=[origin[0],-origin[1]];
 // Where an estimated vertex lies in the photo as the camera saw it: the head by its own turn, the bust upright under it.
 const uprightOf=(index:number,q:Vec)=>region[index]===3?smoothstep(face[CHIN][1]-5,shape.shoulderTop+10,q[1]):0;
 const pixelOf=(q:Vec,upright:number):[number,number]=>{
  const turned=[origin[0]+(q[0]*x[0]+q[1]*y[0]+q[2]*z[0])/mm,-(origin[1]+(q[0]*x[1]+q[1]*y[1]+q[2]*z[1])/mm)];
  const level=[eyes[0]+((bust.shoulderCentreOffset??0)*upright+side*q[0])/mm,eyes[1]-q[1]/mm];
  return [turned[0]*(1-upright)+level[0]*upright,turned[1]*(1-upright)+level[1]*upright];
 };
 const facingOf=(n:Vec,upright:number)=>dot(n,view)*(1-upright)+n[2]*upright;
 // Photographed relief (photoRelief): where the neck and clothing face the camera, the surface moves toward or away
 // from it by the photo's own depth around its local average, so the collar, lapels, an open jacket with the shirt
 // set back and the folds are the photo's, not a smooth made-up shell. The outline and everything facing away keep
 // the estimated shape, so the bust stays one closed surface.
 let relieved=0;
 if(relief){
  const before=vertexNormals(positions,triangles);
  for(let index=completedFrom;index<positions.length/3;index++){
   if(region[index]!==3)continue;
   const q:Vec=[positions[index*3],positions[index*3+1],positions[index*3+2]],upright=uprightOf(index,q);
   const weight=smoothstep(.25,.7,facingOf([before[index*3],before[index*3+1],before[index*3+2]],upright));if(weight<=0)continue;
   const [px,py]=pixelOf(q,upright),lift=relief(px,py,'body');if(lift===null)continue;
   const toward=unit([view[0]*(1-upright),view[1]*(1-upright),view[2]*(1-upright)+upright]),move=weight*clamp(lift,-PHOTO_RELIEF_MM,PHOTO_RELIEF_MM);
   for(let axis=0;axis<3;axis++)positions[index*3+axis]+=toward[axis]*move;
   relieved++;
  }
 }
 // Colour: every estimated vertex is projected into the photo. Where the surface faces the camera it takes the photo's
 // colour there (the real hairline, collar and jacket); where it faces away it takes the average hair, skin or
 // clothing colour.
 const count=positions.length/3,normals=vertexNormals(positions,triangles);
 const skin=rgb(tone,[200,160,140]),hairTone=rgb(hairless?tone:bust.hairColour,skin),cloth=rgb(bust.clothingColour,[74,79,87]);
 const tint=new Uint8Array(count*4);
 for(let index=completedFrom;index<count;index++){
  const q:Vec=[positions[index*3],positions[index*3+1],positions[index*3+2]],n:Vec=[normals[index*3],normals[index*3+1],normals[index*3+2]];
  const upright=uprightOf(index,q),[px,py]=pixelOf(q,upright);
  const u=(px-crop.x)/crop.width,v=(py-crop.y)/crop.height;
  uv[index*2]=u;uv[index*2+1]=v;
  const facing=facingOf(n,upright),inside=Math.min(u,v,1-u,1-v);
  const weight=region[index]===2?0:smoothstep(.1,.45,facing)*smoothstep(0,.02,inside);
  const base=region[index]===3?cloth:region[index]===1?hairTone:skin,share=region[index]===2?0:cover[index];
  for(let channel=0;channel<3;channel++)tint[index*4+channel]=Math.round(skin[channel]+(base[channel]-skin[channel])*share);
  tint[index*4+3]=Math.round(255*weight);
 }
 for(let index=0;index<completedFrom;index++){tint[index*4]=skin[0];tint[index*4+1]=skin[1];tint[index*4+2]=skin[2];tint[index*4+3]=255;}
 const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
 for(let at=0;at<positions.length;at++){const axis=at%3;low[axis]=Math.min(low[axis],positions[at]);high[axis]=Math.max(high[axis],positions[at]);}
 const named:Record<string,[number,number,number]>={};
 for(const [name,index] of NAMED)named[name]=face[index];
 for(const [name,a,b] of PAIRED){const [right,left]=face[a][0]<=face[b][0]?[face[a],face[b]]:[face[b],face[a]];named[`subject left ${name}`]=left;named[`subject right ${name}`]=right;}
 // The estimated skull (completeHead): where hair sits and where the neck leaves the head.
 const {centre:[,sy,sz],radii:[sa,sb,sc]}=head.skull,r=(value:number)=>Math.round(value*10)/10;
 named['crown top']=[0,r(sy+sb),r(sz)];named['back of head']=[0,r(sy),r(sz-sc)];named['subject left skull side']=[r(sa),r(sy),r(sz)];named['subject right skull side']=[r(-sa),r(sy),r(sz)];named['under the skull']=[0,r(sy-sb),r(sz)];
 named['subject left shoulder']=[r(shape.half),r(shape.shoulderTop-35),r(shape.depth)];named['subject right shoulder']=[r(-shape.half),r(shape.shoulderTop-35),r(shape.depth)];named['bust bottom']=[0,r(shape.bottom),r(shape.depth)];
 const degrees=(value:number)=>value*180/Math.PI;
 const pose={yaw:degrees(Math.atan2(z[0],z[2])),pitch:degrees(Math.asin(Math.max(-1,Math.min(1,z[1])))),roll:degrees(Math.atan2(x[1],x[0]))};
 return {id,pose,landmarks:named,surface:{
  kind:'face',label:'Bust with the face measured in the reference photo',completedFrom,
  source:{method:'MediaPipe Face Landmarker (478 landmarks, on this computer)',...(imageHash?{image:imageHash}:{}),
   note:`Measured from one photo: the outline and proportions follow the photo; depth is the landmark model's estimate, and sizes assume a ${ASSUMED_PUPIL_DISTANCE_MM} mm pupil distance. Eye and mouth openings are closed with photo-coloured caps. The skull, hair volume, ears, neck and bust are estimates built by the app with typical adult proportions${bust.shoulderHalfWidth?' and the shoulders found in the photo':''}, not measured; their colours come from the photo where it shows them${relieved?', and the neck and clothing facing the camera follow the photo\'s depth (Depth Anything V2 Small, on this computer)':''}.`},
  extent:[0,1,2].map(axis=>Math.max(1e-3,high[axis]-low[axis])) as [number,number,number],
  vertices:encodeFloats(positions),triangles:encodeIndices(triangles),
  ...(texture?{uv:encodeFloats(uv.map(value=>Math.min(1,Math.max(0,value)))),texture}:{}),
  ...(texture?{vertexTint:toBase64(tint)}:{}),
  ...(tone?{tone}:{}),
 }};
}

/** The rest of the head, grown from the face's outline so face and skull are one closed surface. Each outline vertex
 * starts a line of vertices that curves around a typical adult skull (an ellipsoid sized from the face: eyes at half
 * the head's height, length about 1.27 times its breadth, a little narrower toward the jaw) to one point at the back.
 * Near the face the skull is bent to pass exactly through the outline, so there is no step or gap. The outline runs in
 * the face triangles' winding, so every new triangle faces outward like the face. */
export function completeHead(face:readonly number[],triangles:Uint32Array,outline:readonly number[],rings=24,hair?:{crown:number;side:number;reach?:(direction:Vec,skullAt:(direction:Vec)=>Vec)=>{thickness:number;weight:number}|null},split=1){
 const at=(index:number):Vec=>[face[index*3],face[index*3+1],face[index*3+2]];
 let chin=Infinity,top=-Infinity,half=0,forehead=outline[0];
 for(let index=0;index<face.length/3;index++)chin=Math.min(chin,face[index*3+1]);
 for(const vertex of outline){const p=at(vertex);half=Math.max(half,Math.abs(p[0]));if(p[1]>top){top=p[1];forehead=vertex;}}
 const a=half*1.05,crown=Math.abs(chin)*.95,bottom=chin*.9,yc=(crown+bottom)/2,b=(crown-bottom)/2,c=a*1.27;
 const F=at(forehead),zc=F[2]-c*Math.sqrt(Math.max(.05,1-(F[0]/a)**2-((F[1]-yc)/b)**2)),centre:Vec=[0,yc,zc];
 // Narrower toward the jaw and neck than an ellipsoid would be.
 const radius=(d:Vec)=>1/Math.sqrt((d[0]/a)**2+(d[1]/b)**2+(d[2]/c)**2)*(d[1]<0?1-.16*Math.pow(-d[1],1.5):1);
 const back=unit([0,.15,-1]),count=face.length/3,positions:number[]=[],out:number[]=[],covered:number[]=[],size=Math.abs(chin);
 // Hair lies on the skull above the ears and down to the nape at the back; it starts at the face's outline.
 const hairAt=(d:Vec,p:Vec,t:number)=>{const behind=smoothstep(-.1,-.7,d[2]),line=size*(.2-.68*behind);return smoothstep(line-8,line+12,p[1]);};
 const slerp=(from:Vec,to:Vec,t:number):Vec=>{const angle=Math.acos(Math.max(-1,Math.min(1,dot(from,to))));if(angle<1e-6)return from;const k=Math.sin(angle);return unit(sub(scale(from,Math.sin((1-t)*angle)/k),scale(to,-Math.sin(t*angle)/k)));};
 // Beyond the face's own outline every ring has `split` columns per outline edge (points along the edge), so the
 // skull and hair are as fine around the head as they are from front to back.
 const n=outline.length,columns=n*split,from:Vec[]=[];
 for(let i=0;i<n;i++)for(let j=0;j<split;j++){const a=at(outline[i]),b=at(outline[(i+1)%n]),k=j/split;from.push([a[0]+(b[0]-a[0])*k,a[1]+(b[1]-a[1])*k,a[2]+(b[2]-a[2])*k]);}
 const ringOf:number[][]=[outline.slice()];
 for(let ring=1;ring<=rings;ring++){
  const t=ring/(rings+1),bend=1-(t<.45?t/.45*(t/.45)*(3-2*t/.45):1),row:number[]=[];
  for(const p of from){
   const start=unit(sub(p,centre)),fit=Math.hypot(...sub(p,centre))/radius(start);
   const d=slerp(start,back,t),bare=sub(centre,scale(d,-radius(d)*(1+(fit-1)*bend))),share=hairAt(d,bare,t);
   // Hair thickness: a typical profile from the crown and side heights, replaced where the photo shows this part
   // of the head in outline by the hair's own reach there (the photographed silhouette: a tousled top, a side part).
   const profile=hair?hair.side+(hair.crown-hair.side)*smoothstep(.15,.85,d[1]):0,seen=hair?.reach?.(d,direction=>sub(centre,scale(direction,-radius(direction))));
   const thick=hair?share*smoothstep(0,.1,t)*(seen?profile+(seen.thickness-profile)*seen.weight:profile):0,point=sub(bare,scale(d,-thick));
   covered.push(share);row.push(count+positions.length/3);positions.push(...point);
  }
  ringOf.push(row);
 }
 const pole=count+positions.length/3;positions.push(...sub(centre,scale(back,-radius(back)-(hair?hair.side+(hair.crown-hair.side)*smoothstep(.15,.85,back[1]):0))));covered.push(1);
 // The outline to the first ring: a fan from each outline edge to its `split` columns.
 for(let i=0;i<n;i++){
  const a0=ringOf[0][i],a1=ringOf[0][(i+1)%n],b=(j:number)=>ringOf[1][(i*split+j)%columns];
  out.push(a1,a0,b(0));for(let j=0;j<split;j++)out.push(a1,b(j),b(j+1));
 }
 for(let ring=1;ring<rings;ring++)for(let i=0;i<columns;i++){
  const a0=ringOf[ring][i],a1=ringOf[ring][(i+1)%columns],b0=ringOf[ring+1][i],b1=ringOf[ring+1][(i+1)%columns];
  out.push(a1,a0,b0,a1,b0,b1);
 }
 for(let i=0;i<columns;i++)out.push(ringOf[rings][(i+1)%columns],ringOf[rings][i],pole);
  return {positions,triangles:Uint32Array.from(out),skull:{centre,radii:[a,b,c] as Vec},hair:covered};
}

/** Area-weighted vertex normals. */
function vertexNormals(positions:readonly number[],triangles:ArrayLike<number>){
 const normals=new Float32Array(positions.length),p=(i:number):Vec=>[positions[i*3],positions[i*3+1],positions[i*3+2]];
 for(let t=0;t<triangles.length;t+=3){const a=p(triangles[t]),n=cross(sub(p(triangles[t+1]),a),sub(p(triangles[t+2]),a));for(let k=0;k<3;k++)for(let axis=0;axis<3;axis++)normals[triangles[t+k]*3+axis]+=n[axis];}
 for(let at=0;at<normals.length;at+=3){const length=Math.hypot(normals[at],normals[at+1],normals[at+2])||1;normals[at]/=length;normals[at+1]/=length;normals[at+2]/=length;}
 return normals;
}
/** A closed surface through a stack of rings (each the same number of points), with flat caps, facing outward. */
function ringShell(rings:Vec[][]){
 const positions:number[]=[],triangles:number[]=[],n=rings[0].length;
 for(const ring of rings)for(const point of ring)positions.push(...point);
 for(let r=0;r+1<rings.length;r++)for(let i=0;i<n;i++){const a=r*n+i,b=r*n+(i+1)%n,c=a+n,d=b+n;triangles.push(a,c,b,b,c,d);}
 for(const [ring,flip] of [[0,false],[rings.length-1,true]] as const){
  const centre:Vec=[0,0,0];for(const point of rings[ring])for(let axis=0;axis<3;axis++)centre[axis]+=point[axis]/n;
  const at=positions.length/3;positions.push(...centre);
  for(let i=0;i<n;i++){const a=ring*n+i,b=ring*n+(i+1)%n;if(flip)triangles.push(at,b,a);else triangles.push(at,a,b);}
 }
 let volume=0;for(let t=0;t<triangles.length;t+=3){const p=(k:number)=>triangles[t+k]*3,[a,b,c]=[p(0),p(1),p(2)];
  volume+=positions[a]*(positions[b+1]*positions[c+2]-positions[b+2]*positions[c+1])-positions[a+1]*(positions[b]*positions[c+2]-positions[b+2]*positions[c])+positions[a+2]*(positions[b]*positions[c+1]-positions[b+1]*positions[c]);}
 if(volume<0)for(let t=0;t<triangles.length;t+=3){const swap=triangles[t+1];triangles[t+1]=triangles[t+2];triangles[t+2]=swap;}
 return {positions,triangles};
}
/** An ear: a shallow shell with a raised helix rim and a hollow concha, wider at the top, standing out from the head
 * toward the back. `at` is its middle, `side` +1 for the subject's left ear. Typical proportions, not measured. */
export function earShell(at:Vec,side:number,half=30,around=20,across=11){
 const rings:Vec[][]=[],flare=Math.PI*24/180;
 for(let j=1;j<across;j++){
  const phi=Math.PI*j/across,ring:Vec[]=[];
  for(let i=0;i<around;i++){
   const theta=Math.PI*2*i/around,a=Math.sin(phi)*Math.cos(theta),b=Math.cos(phi),c=Math.sin(phi)*Math.sin(theta),r=Math.hypot(b,c);
   const out=4.5*a+(a>0?Math.sqrt(a)*(2.6*Math.exp(-(((r-.8)/.16)**2))-3.6*Math.exp(-r*r/.2)):0),backward=half*.52*c*(1+.28*b)-(b<0?half*.1*b*b:0);
   ring.push([at[0]+side*(out*Math.cos(flare)+(backward+half*.3)*Math.sin(flare)),at[1]+half*b,at[2]-(backward*Math.cos(flare)-out*Math.sin(flare))]);
  }
  rings.push(ring);
 }
 return ringShell(rings);
}
/** Where the neck and bust sit under a head: typical adult proportions from the face width, with the shoulders'
 * width and height from the photo when it shows them. */
export function bustShape(chin:Vec,faceWidth:number,skull:{centre:Vec;radii:Vec},guide:BustGuide={}){
 const neck=faceWidth*.33,half=clamp(guide.shoulderHalfWidth?guide.shoulderHalfWidth+38:faceWidth*1.5,faceWidth*1.45,faceWidth*1.55);
 const shoulderTop=clamp(guide.shoulderJointBelowEyes!==undefined?-guide.shoulderJointBelowEyes+35:chin[1]-72,chin[1]-115,chin[1]-58);
 const thick=half*.43,depth=chin[2]-30-thick,neckTop=skull.centre[1]-skull.radii[1]*.84+24,neckDepth=chin[2]-42-neck*1.16;
 return {neck,half,shoulderTop,thick,depth,neckTop,neckDepth,bottom:shoulderTop-half*.82};
}
/** The neck and bust as one closed surface: a neck that leans forward into the head, the trapezius slope, the
 * shoulders, and the chest down to a flat bottom at mid-chest. */
export function bustShell(shape:ReturnType<typeof bustShape>,around=56,steps=6){
 const {neck,half,shoulderTop:s,thick,depth,neckTop,neckDepth,bottom}=shape;
 // y, half width, half depth, centre depth, squareness of the section.
 const keys:number[][]=[
  [neckTop,neck*.97,neck*1.16,neckDepth,2],[(neckTop+s+46)/2,neck*.96,neck*1.12,neckDepth-4,2],[s+46,neck*1.1,neck*1.12,neckDepth-8,2],
  [s+32,half*.4,neck*1.2,(neckDepth-8+depth)/2,2.05],[s+16,half*.66,thick*.62,depth-4,2.15],[s-4,half*.87,thick*.8,depth-2,2.3],[s-34,half,thick*.95,depth,2.5],
  [(s-34+bottom)/2,half*.97,thick*1.03,depth+3,2.6],[bottom,half*.9,thick*1.0,depth+4,2.6]];
 const rings:Vec[][]=[];
 for(let k=0;k+1<keys.length;k++)for(let step=k?1:0;step<=steps;step++){
  const t=step/steps,p0=keys[Math.max(0,k-1)],p1=keys[k],p2=keys[k+1],p3=keys[Math.min(keys.length-1,k+2)];
  // Catmull-Rom through the key sections; the height runs straight so rings never cross.
  const value=p1.map((_,i)=>i===0?p1[0]+(p2[0]-p1[0])*t:.5*(2*p1[i]+(p2[i]-p0[i])*t+(2*p0[i]-5*p1[i]+4*p2[i]-p3[i])*t*t+(3*p1[i]-p0[i]-3*p2[i]+p3[i])*t*t*t));
  const [yy,rx,rz,zc,power]=value,ring:Vec[]=[];
  for(let i=0;i<around;i++){const angle=Math.PI*2*i/around,c=Math.cos(angle),sn=Math.sin(angle),e=2/Math.max(2,power);
   // The back is a little flatter than the chest.
   ring.push([Math.sign(c)*Math.abs(c)**e*Math.max(1,rx),yy,zc+Math.sign(sn)*Math.abs(sn)**e*Math.max(1,rz)*(sn<0?.92:1)]);}
  rings.push(ring);
 }
 return ringShell(rings);
}
