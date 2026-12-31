import {cameraFrameRotation,projectPoints,type FitCamera} from './fitCamera';
import {closeMask,distanceTo,iou,maskArea,openMask,regions,splatSilhouette,type Silhouette} from './silhouette';

/** Fit to a reference picture (backlog Part K.2): estimate the camera the picture was taken from, compare the
 * construct's silhouette from there with the picture's subject, and plan clay where they disagree. Pure functions over
 * the construct's surface nodes (scene coordinates, as built) and the segmented picture; the host rebuilds the scene
 * with the planned parts and measures again, for a bounded number of passes.
 *
 * Nothing here knows what the object is: every construct and every picture go through the same steps. */
export type ReferenceMask={width:number;height:number;mask:Uint8Array;depth?:Float32Array|null};
export type ConstructNodes={points:Float32Array;count:number;skip?:Uint8Array;group?:Int32Array;spacing:number};

const subsample=(nodes:ConstructNodes,limit:number)=>{
 const stride=Math.max(1,Math.ceil(nodes.count/limit)),kept:number[]=[];
 for(let i=0;i<nodes.count;i+=stride)if(!nodes.skip?.[i])kept.push(nodes.points[i*3],nodes.points[i*3+1],nodes.points[i*3+2]);
 return {points:Float32Array.from(kept),count:kept.length/3,stride};
};
/** The construct seen from a camera at a picture size: covered pixels (pinholes between nodes closed), depths. */
export function renderConstruct(nodes:{points:ArrayLike<number>;count:number;skip?:ArrayLike<number>},camera:FitCamera,width:number,height:number,spacing:number,stride=1):Silhouette{
 const projected=projectPoints(camera,nodes.points,nodes.count);
 const radius=Math.max(.75,.75*spacing*Math.sqrt(stride)*camera.scale);
 const picture=splatSilhouette(projected,nodes.count,width,height,radius,nodes.skip);
 picture.mask=closeMask(picture.mask,width,height,1);
 return picture;
}

function downsample(reference:ReferenceMask,side:number):ReferenceMask&{factor:number}{
 const factor=Math.max(1,Math.max(reference.width,reference.height)/side),width=Math.max(1,Math.round(reference.width/factor)),height=Math.max(1,Math.round(reference.height/factor));
 const mask=new Uint8Array(width*height),depth=reference.depth?new Float32Array(width*height):null;
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){const sx=Math.min(reference.width-1,Math.floor((x+.5)*factor)),sy=Math.min(reference.height-1,Math.floor((y+.5)*factor));
  mask[y*width+x]=reference.mask[sy*reference.width+sx];if(depth)depth[y*width+x]=reference.depth![sy*reference.width+sx];}
 return {width,height,mask,depth,factor};
}
function centroid(mask:ArrayLike<number>,width:number){let n=0,u=0,v=0;for(let i=0;i<mask.length;i++)if(mask[i]){n++;u+=i%width+.5;v+=Math.floor(i/width)+.5;}return n?{n,u:u/n,v:v/n}:{n:0,u:0,v:0};}

/** Pearson correlation of the picture's depth (larger is nearer) with the construct's nearest surface, over the
 * pixels both cover: near 1 when the picture's near parts are the construct's near parts from this camera. */
export function depthAgreement(reference:ReferenceMask,picture:Silhouette){
 if(!reference.depth)return null;
 let n=0,sa=0,sb=0,saa=0,sbb=0,sab=0;
 for(let i=0;i<reference.mask.length;i++){if(!reference.mask[i]||!picture.mask[i]||!Number.isFinite(picture.near[i]))continue;const a=reference.depth[i],b=picture.near[i];n++;sa+=a;sb+=b;saa+=a*a;sbb+=b*b;sab+=a*b;}
 if(n<20)return null;
 const cov=sab/n-sa/n*sb/n,va=saa/n-(sa/n)**2,vb=sbb/n-(sb/n)**2;
 return va>1e-12&&vb>1e-12?cov/Math.sqrt(va*vb):null;
}

/** Fits a camera at one orientation: scale from the areas, position from the centroids (two renders). */
function placeCamera(nodes:{points:Float32Array;count:number},orientation:{yaw:number;pitch:number;roll:number},reference:ReferenceMask,referenceArea:number,referenceCentre:{u:number;v:number},spacing:number,stride:number){
 const {width,height}=reference;
 // First look: fitted roughly inside the picture, to measure the silhouette's area and centre at a known scale.
 const probe=projectPoints({...orientation,scale:1,u0:0,v0:0},nodes.points,nodes.count);let lowU=Infinity,highU=-Infinity,lowV=Infinity,highV=-Infinity;
 for(let i=0;i<nodes.count;i++){lowU=Math.min(lowU,probe[i*3]);highU=Math.max(highU,probe[i*3]);lowV=Math.min(lowV,probe[i*3+1]);highV=Math.max(highV,probe[i*3+1]);}
 const s0=.6*Math.min(width,height)/Math.max(highU-lowU,highV-lowV,1e-9);
 const first:FitCamera={...orientation,scale:s0,u0:width/2-s0*(lowU+highU)/2,v0:height/2-s0*(lowV+highV)/2};
 const seen=renderConstruct(nodes,first,width,height,spacing,stride),at=centroid(seen.mask,width);
 if(!at.n)return null;
 const scale=s0*Math.sqrt(referenceArea/at.n),k=scale/s0;
 // The centre scales about the camera's origin: u = u0 + s·x.
 const camera:FitCamera={...orientation,scale,u0:referenceCentre.u-k*(at.u-first.u0),v0:referenceCentre.v-k*(at.v-first.v0)};
 const picture=renderConstruct(nodes,camera,width,height,spacing,stride);
 return {camera,picture,iou:iou(picture.mask,reference.mask)};
}

export type CameraFit={camera:FitCamera;iou:number;depthAgreement:number|null;tried:number};
/** Searches the reference camera: a coarse sweep of orientations (yaw every 15°, pitch ±30°, roll ±15°) at low
 * resolution, then a local refinement of the best few at the picture's own size. Silhouette IoU decides; where the
 * picture has depth, agreement with it breaks the mirror ambiguity (from behind, a symmetric object has the same
 * outline), and otherwise the front half (+Z, where Build puts an object's front) is preferred on ties. */
export function searchCamera(construct:ConstructNodes,reference:ReferenceMask):CameraFit{
 const coarse=downsample(reference,96),coarseNodes=subsample(construct,8000),coarseArea=maskArea(coarse.mask),coarseCentre=centroid(coarse.mask,coarse.width);
 if(!coarseArea)throw Error('The reference has no subject to fit to.');
 const score=(fit:{iou:number;picture:Silhouette},ref:ReferenceMask,yaw:number)=>{const agree=depthAgreement(ref,fit.picture);return fit.iou+(agree===null?0:.1*agree)+(Math.cos(yaw*Math.PI/180)>1e-6?.004:0);};
 const found:Array<{orientation:{yaw:number;pitch:number;roll:number};score:number}>=[];let tried=0;
 for(let yaw=0;yaw<360;yaw+=15)for(const pitch of [-30,-15,0,15,30])for(const roll of [-15,0,15]){
  const fit=placeCamera(coarseNodes,{yaw,pitch,roll},coarse,coarseArea,coarseCentre,construct.spacing,coarseNodes.stride);tried++;
  if(fit)found.push({orientation:{yaw,pitch,roll},score:score(fit,coarse,yaw)});
 }
 found.sort((a,b)=>b.score-a.score);
 const fine=downsample(reference,192),fineNodes=subsample(construct,40000),fineArea=maskArea(fine.mask),fineCentre=centroid(fine.mask,fine.width);
 let best:{camera:FitCamera;score:number;iou:number}|null=null;
 for(const start of found.slice(0,3)){
  let orientation={...start.orientation},current=placeCamera(fineNodes,orientation,fine,fineArea,fineCentre,construct.spacing,fineNodes.stride);tried++;
  if(!current)continue;let currentScore=score(current,fine,orientation.yaw);
  // Coordinate descent over the three angles, step halving from 6°.
  for(let step=6;step>=1.5;step/=2)for(let improved=true,round=0;improved&&round<6;round++){improved=false;
   for(const key of ['yaw','pitch','roll'] as const)for(const sign of [-1,1]){
    const next={...orientation,[key]:orientation[key]+sign*step};if(Math.abs(next.pitch)>60||Math.abs(next.roll)>45)continue;
    const fit=placeCamera(fineNodes,next,fine,fineArea,fineCentre,construct.spacing,fineNodes.stride);tried++;
    if(fit){const value=score(fit,fine,next.yaw);if(value>currentScore+1e-4){orientation=next;current=fit;currentScore=value;improved=true;}}
   }}
  if(!best||currentScore>best.score)best={camera:current.camera,score:currentScore,iou:current.iou};
 }
 if(!best)throw Error('The construct has no visible surface to fit.');
 // Back to the reference's own pixel size, then a last nudge of scale and position there.
 const f=fine.factor;let camera:FitCamera={...best.camera,scale:best.camera.scale*f,u0:best.camera.u0*f,v0:best.camera.v0*f};
 const fullNodes=subsample(construct,120000),measure=(c:FitCamera)=>iou(renderConstruct(fullNodes,c,reference.width,reference.height,construct.spacing,fullNodes.stride).mask,reference.mask);
 let value=measure(camera);
 for(const [key,steps] of [['scale',[.97,1.03]],['u0',[-1,1]],['v0',[-1,1]]] as const)for(let round=0;round<4;round++){let moved=false;
  for(const step of steps){const next={...camera,[key]:key==='scale'?camera.scale*step:camera[key]+step};const nextValue=measure(next);tried++;if(nextValue>value+1e-4){camera=next;value=nextValue;moved=true;}}
  if(!moved)break;}
 const picture=renderConstruct(fullNodes,camera,reference.width,reference.height,construct.spacing,fullNodes.stride);
 return {camera,iou:value,depthAgreement:depthAgreement(reference,picture),tried};
}

export type PlannedClay={group:number;blobs:number[][]};
export type PassPlan={iou:number;missingPixels:number;extraPixels:number;add:PlannedClay[];carve:number[][];rotate:[number,number,number];
 /** The largest disagreements, for the report and a model review: where (picture fraction), how large, which kind. */
 regions:Array<{kind:'missing'|'extra';pixels:number;u:number;v:number}>};

/** Covers a region with discs, largest first (each at the region's widest remaining place), at most `limit`. A disc
 * counts its pixels covered only within `covers` of its radius, so neighbours overlap (blobs taper toward their rim). */
function coverWithDiscs(region:Uint8Array,width:number,height:number,limit:number,minRadius=1.5,covers=1):Array<{x:number;y:number;r:number}>{
 const inverse=new Uint8Array(region.length);for(let i=0;i<region.length;i++)inverse[i]=region[i]?0:1;
 const {squared}=distanceTo(inverse,width,height),order:number[]=[];
 for(let i=0;i<region.length;i++)if(region[i]&&squared[i]>=minRadius*minRadius)order.push(i);
 order.sort((a,b)=>squared[b]-squared[a]||a-b);
 const covered=new Uint8Array(region.length),discs:Array<{x:number;y:number;r:number}>=[];
 for(const at of order){
  if(covered[at])continue;if(discs.length>=limit)break;
  const x=at%width,y=(at-x)/width,r=Math.sqrt(squared[at])*1.05,inner=r*covers,reach=Math.ceil(r);discs.push({x:x+.5,y:y+.5,r});
  for(let dy=-reach;dy<=reach;dy++)for(let dx=-reach;dx<=reach;dx++){const px=x+dx,py=y+dy;if(px>=0&&py>=0&&px<width&&py<height&&dx*dx+dy*dy<=inner*inner)covered[py*width+px]=1;}
 }
 return discs;
}

/** One fit pass: where the construct's silhouette misses the picture's subject, clay is added (blobs as deep as the
 * construct next to them, in that neighbour's group); where it covers background, it is carved through its whole
 * depth there. Blobs are written in the camera's own frame (x right, y up, z toward it) with `rotate` placing it. */
export function planPass(construct:ConstructNodes,reference:ReferenceMask,camera:FitCamera,{maxAdd=400,maxCarve=240}:{maxAdd?:number;maxCarve?:number}={}):PassPlan{
 const {width,height}=reference,nodes={points:construct.points,count:construct.count,skip:construct.skip};
 const picture=renderConstruct(nodes,camera,width,height,construct.spacing),score=iou(picture.mask,reference.mask);
 const referenceArea=maskArea(reference.mask),smallest=Math.max(8,Math.round(.002*referenceArea)),s=camera.scale;
 const keepLarge=(mask:Uint8Array)=>{const opened=openMask(mask,width,height,1),{label,sizes}=regions(opened,width,height);for(let i=0;i<opened.length;i++)if(opened[i]&&sizes[label[i]]<smallest)opened[i]=0;return {mask:opened,label,sizes};};
 const missingRaw=new Uint8Array(width*height),extraRaw=new Uint8Array(width*height);
 for(let i=0;i<missingRaw.length;i++){missingRaw[i]=reference.mask[i]&&!picture.mask[i]?1:0;extraRaw[i]=picture.mask[i]&&!reference.mask[i]?1:0;}
 const missing=keepLarge(missingRaw),extra=keepLarge(extraRaw);
 const describe=(kind:'missing'|'extra',part:ReturnType<typeof keepLarge>)=>{const sums=new Map<number,{n:number;u:number;v:number}>();
  for(let i=0;i<part.mask.length;i++)if(part.mask[i]){const id=part.label[i],sum=sums.get(id)||{n:0,u:0,v:0};sum.n++;sum.u+=i%width;sum.v+=Math.floor(i/width);sums.set(id,sum);}
  return [...sums.values()].map(sum=>({kind,pixels:sum.n,u:Math.round(sum.u/sum.n/width*1000)/1000,v:Math.round(sum.v/sum.n/height*1000)/1000}));};
 const found=[...describe('missing',missing),...describe('extra',extra)].sort((a,b)=>b.pixels-a.pixels).slice(0,8);
 // Where the construct is nearest to each pixel: depth and group for the clay that extends it. Only pixels a node
 // actually covers have a depth (closing the silhouette's pinholes adds coverage, not depth).
 const measured=new Uint8Array(picture.mask.length);for(let i=0;i<measured.length;i++)measured[i]=picture.mask[i]&&Number.isFinite(picture.near[i])&&Number.isFinite(picture.far[i])?1:0;
 const {nearest}=distanceTo(measured,width,height);
 const groups=new Map<number,number[][]>();
 // Clay fills regions at least 5 pixels across: a thinner sliver (beside a rim, along an edge) would become a few
 // loose beads of clay rather than a surface, so it is left to the construct as it is.
 for(const disc of coverWithDiscs(missing.mask,width,height,maxAdd,2.5)){
  const at=Math.floor(disc.y)*width+Math.floor(disc.x),host=nearest[at];if(host<0)continue;
  const near=picture.near[host],far=picture.far[host],r=disc.r/s,half=Math.max(0,(near-far)/2);
  if(!Number.isFinite(near)||!Number.isFinite(far)||!(r>0))continue;
  const depth=Math.min(3.5*r,Math.max(r,half)),vx=(disc.x-camera.u0)/s,vy=(camera.v0-disc.y)/s,vz=(near+far)/2;
  const owner=construct.group&&picture.front[host]>=0?construct.group[picture.front[host]]:0;
  const list=groups.get(owner)||[];list.push([vx,vy,vz,r,r,depth].map(value=>Math.round(value*1e5)/1e5));groups.set(owner,list);
 }
 const carve:number[][]=[];
 for(const disc of coverWithDiscs(extra.mask,width,height,maxCarve,1.5,.7)){
  // Through the construct's whole depth anywhere under the disc (a little beyond both surfaces).
  let near=-Infinity,far=Infinity;const reach=Math.ceil(disc.r),cx=Math.floor(disc.x),cy=Math.floor(disc.y);
  for(let dy=-reach;dy<=reach;dy++)for(let dx=-reach;dx<=reach;dx++){const px=cx+dx,py=cy+dy;if(px<0||py<0||px>=width||py>=height||dx*dx+dy*dy>disc.r*disc.r)continue;const at=py*width+px;
   if(picture.mask[at]&&Number.isFinite(picture.near[at])){near=Math.max(near,picture.near[at]);far=Math.min(far,picture.far[at]);}}
  if(!Number.isFinite(near))continue;
  const r=disc.r/s,vx=(disc.x-camera.u0)/s,vy=(camera.v0-disc.y)/s;
  // An ellipsoid is still 0.7 of its depth at 0.7 of its radius (where neighbouring discs take over), so each blob is
  // made that much deeper; a long cut is several blobs, each at most 3.5 times longer than wide.
  const from=far-.6*r,length=near-far+1.2*r,pieces=Math.max(1,Math.ceil(length/2/.71/(3.5*r)));
  for(let k=0;k<pieces;k++){const centre=from+(2*k+1)*length/(2*pieces),half=Math.min(3.5*r,Math.max(r,length/(2*pieces)/.71));carve.push([vx,vy,centre,r,r,half].map(value=>Math.round(value*1e5)/1e5));}
 }
 return {iou:score,missingPixels:maskArea(missing.mask),extraPixels:maskArea(extra.mask),add:[...groups.entries()].map(([group,blobs])=>({group,blobs})),carve,rotate:cameraFrameRotation(camera),regions:found};
}
