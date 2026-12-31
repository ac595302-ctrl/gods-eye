import assert from 'node:assert/strict';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {projectPoints,towardCamera,viewRotation,cameraFrameRotation,unproject,type FitCamera} from '../src/components/nodeEngine/fit/fitCamera';
import {planPass,renderConstruct,searchCamera} from '../src/components/nodeEngine/fit/fitPasses';
import {applyFitPlan,constructNodes,fitToReference,withoutFit,type ReferenceAnalysis} from '../src/components/nodeEngine/fit/fitToReference';
import {segmentReference} from '../src/components/nodeEngine/fit/segmentReference';
import {iou} from '../src/components/nodeEngine/fit/silhouette';
import {nodeSceneSpecSchema,type NodeSceneSpec} from '../src/shared/nodeSceneSpec';
import {decodePaintMask,encodePaintMask} from '../src/shared/referencePaint';
import {sdfRotation} from '../src/shared/sdfTree';

// Fit to a reference picture, on a synthetic reference whose subject is known exactly: a ball with a snout, seen
// from a known camera, drawn analytically (discs and stadiums), not with the fit's own renderer.
const W=240,H=220,truth:FitCamera={yaw:40,pitch:10,roll:5,scale:60,u0:118,v0:104};
const snout={from:[0,-.2,.9],to:[0,-.45,1.8],r:.35},ear={at:[-.55,.75,.2],r:.32};
const linear=(byte:number)=>{const c=byte/255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4;};
const COLOURS={left:[200,60,50],right:[40,90,200],snout:[220,200,60],ear:[60,180,90],back:[30,30,34]};
function picture(){
 const R=viewRotation(truth),view=(p:number[])=>[R[0]*p[0]+R[1]*p[1]+R[2]*p[2],R[3]*p[0]+R[4]*p[1]+R[5]*p[2]];
 const a=view(snout.from),b=view(snout.to),e=view(ear.at),rgba=new Uint8ClampedArray(W*H*4),mask=new Uint8Array(W*H),region=new Uint8Array(W*H);
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){
  const vx=(x+.5-truth.u0)/truth.scale,vy=(truth.v0-y-.5)/truth.scale,at=y*W+x;
  const ab=[b[0]-a[0],b[1]-a[1]],t=Math.max(0,Math.min(1,((vx-a[0])*ab[0]+(vy-a[1])*ab[1])/(ab[0]**2+ab[1]**2)));
  const inSnout=Math.hypot(vx-a[0]-ab[0]*t,vy-a[1]-ab[1]*t)<=snout.r,inBall=Math.hypot(vx,vy)<=1,inEar=Math.hypot(vx-e[0],vy-e[1])<=ear.r;
  // The snout is nearer the camera than the ball where they overlap (it points toward +Z, the camera is in front);
  // the ear only shows outside the ball (it sits on its far left, away from this camera).
  const kind=inSnout?3:inBall?(vx<0?1:2):inEar?4:0;region[at]=kind;mask[at]=kind?1:0;
  const colour=kind===3?COLOURS.snout:kind===1?COLOURS.left:kind===2?COLOURS.right:kind===4?COLOURS.ear:COLOURS.back;
  rgba.set([...colour,255],at*4);
 }
 return {rgba,mask,region};
}
const reference=picture();
const scene=(parts:NodeSceneSpec['parts']):NodeSceneSpec=>nodeSceneSpecSchema.parse({version:1,title:'Fit test',summary:'Synthetic.',space:'object',basis:{kind:'illustration',note:'Synthetic.'},
 groups:[{id:'body',label:'Body',color:'#808080'},{id:'lens',label:'Lens',color:'#202020',material:'glass'}],parts,points:[],links:[],arrangements:[{id:'built',label:'As built',description:'As built.',axes:[{label:'Shape'}],layout:'as-built'}]});
const target=scene([{id:'ball',label:'Ball',group:'body',shape:'sphere',size:[2,2,2],at:[0,0,0],count:30000,details:[]},
 {id:'ear',label:'Ear',group:'body',shape:'sphere',size:[2*ear.r,2*ear.r,2*ear.r],at:ear.at as [number,number,number],count:3000,details:[]},
 {id:'snout',label:'Snout',group:'body',shape:'sdf',size:[1,1,1],at:[0,0,0],count:8000,details:[],sdf:{op:'capsule',r:snout.r,h:Math.hypot(.25,.9)+2*snout.r,at:[0,-.325,1.35],rotate:[Math.atan2(.9,-.25)*180/Math.PI,0,0]}}]);

// 1. Camera algebra: unproject inverts project; the clay frame's axes are the camera's.
{
 const p=[.3,-.7,1.1],[u,v,d]=projectPoints(truth,p);const back=unproject(truth,u,v,d);
 assert.ok(Math.hypot(back[0]-p[0],back[1]-p[1],back[2]-p[2])<1e-5,'unproject inverts project');
 for(const camera of [truth,{...truth,yaw:90,pitch:0,roll:0},{...truth,yaw:-90,pitch:30,roll:-20},{...truth,yaw:180,pitch:-45,roll:0}]){
  const R=sdfRotation(cameraFrameRotation(camera)),V=viewRotation(camera);
  for(let i=0;i<3;i++)for(let j=0;j<3;j++)assert.ok(Math.abs(R[i*3+j]-V[j*3+i])<1e-5,`frame rotation is the view's transpose at yaw ${camera.yaw}`);
 }
 assert.deepEqual(towardCamera({...truth,yaw:0,pitch:0,roll:0}).map(v=>Math.round(v*1e6)/1e6),[0,0,1],'the front camera looks from +Z');
}

// 2. Segmentation finds the analytic subject from colour alone.
const segmented=segmentReference(reference.rgba,W,H,null);
assert.ok(segmented.ok,'the synthetic picture separates');
if(segmented.ok)assert.ok(iou(segmented.mask,reference.mask)>.98,`segmentation IoU ${iou(segmented.mask,reference.mask)}`);
assert.equal(segmentReference(new Uint8ClampedArray(W*H*4).fill(128),W,H,null).ok,false,'a flat grey picture has no subject');
const flat=segmentReference(new Uint8ClampedArray(W*H*4).fill(128),W,H,null);
if(flat.ok===false)assert.match(flat.reason,/could not be separated|less than 1%/);

// 3. With the true shape, the camera search recovers the camera (front half preferred over the mirror view behind).
const analysis:ReferenceAnalysis={width:W,height:H,mask:reference.mask,depth:null,method:'colour',colourSeparation:1,depthSeparation:null,texture:{mime:'image/jpeg',width:W,height:H,data:'AAAA'},source:'Synthetic reference'};
{
 const built=buildSceneFromSpec(target),nodes=constructNodes(target,built)!;
 const found=searchCamera(nodes,analysis),atTruth=iou(renderConstruct(nodes,truth,W,H,nodes.spacing).mask,reference.mask);
 assert.ok(found.iou>=atTruth-.005,`the found camera fits at least as well as the true one (${found.iou} vs ${atTruth})`);
 const turn=(a:number,b:number)=>Math.abs(((a-b)%360+540)%360-180);
 assert.ok(turn(found.camera.yaw,40)<8&&Math.abs(found.camera.pitch-10)<8&&Math.abs(found.camera.roll-5)<8,`camera ${JSON.stringify(found.camera)}`);
 assert.ok(Math.abs(found.camera.scale/60-1)<.06,`scale ${found.camera.scale} vs 60`);
 assert.ok(found.iou>.93,`true shape IoU ${found.iou}`);
}

// 4. A construct too wide and missing the snout: the fit adds clay where the picture has subject, carves where it has
// background, raises IoU, and paints only surface the camera sees, with the picture's colour there.
{
 const attempt=scene([{id:'ball',label:'Ball',group:'body',shape:'sphere',size:[2.5,2,2],at:[0,0,0],count:30000,details:[]},
  {id:'eye',label:'Eye',group:'lens',shape:'sphere',size:[.3,.3,.3],at:[.4,.3,.9],count:600,details:[]}]);
 const texture={width:W,height:H,data:reference.rgba};
 const build=async(spec:NodeSceneSpec)=>buildSceneFromSpec(nodeSceneSpecSchema.parse(spec),{textureOf:()=>texture});
 const stages:string[]=[];
 const {spec,scene:fitted,report}=await fitToReference({spec:attempt,scene:await build(attempt),reference:analysis,build,maxNodes:1000000,onStage:stage=>stages.push(stage.message)});
 if(process.env.GE_FIT_VERBOSE)console.log(JSON.stringify({passes:report.passes,iou:report.iou,cameraIou:report.cameraIou,camera:report.camera,painted:report.painted,surface:report.surface},null,1),stages);
 assert.ok(report.passes.length>=1&&report.passes[0].kept,`first pass kept: ${JSON.stringify(report.passes)}`);
 assert.ok(report.iou>report.cameraIou+.08,`IoU ${report.cameraIou} → ${report.iou}`);
 for(const pass of report.passes.filter(item=>item.kept))assert.ok(pass.iouAfter>pass.iouBefore,'every kept pass improves IoU');
 assert.ok(spec.parts.some(part=>part.id.startsWith('app-fit-add-')),'clay was added');
 assert.ok(spec.parts.some(part=>part.id.startsWith('app-fit-carve-')&&part.cut),'carving was added');
 assert.ok(spec.paint&&decodePaintMask(spec.paint.mask,W*H)?.every((value,i)=>value===analysis.mask[i]),'the paint keeps the subject mask exactly');
 assert.deepEqual(withoutFit(spec),attempt,'without its fit parts and paint the scene is the model\'s own');
 assert.ok(stages.some(message=>/Fit pass 1\/3/.test(message))&&stages.some(message=>/Painted/.test(message)),'stages report real passes');
 // Paint: every painted node faces the camera, is in front at its pixel, inside the subject, and has that region's colour.
 const nodes=constructNodes(spec,fitted)!,camera=spec.paint!.camera,projected=projectPoints(camera,nodes.points,nodes.count),toward=towardCamera(camera);
 const formation=fitted.formations[0],normals=formation.normals!,tints=fitted.cloud!.tints!,cloud=fitted.cloud!;
 // Facing the camera (cosine 0.5 or more) a node takes the picture's colour; toward grazing angles it fades into its
 // own grey (#808080), and at 0.2 or less it is not painted.
 let painted=0,wrong=0,away=0,glass=0,faced=0,blendWrong=0;const grey=linear(128);
 for(let i=0;i<nodes.count;i++){
  const facing=normals[i*3]*toward[0]+normals[i*3+1]*toward[1]+normals[i*3+2]*toward[2];
  if(Number.isNaN(tints[i*3])){continue;}
  painted++;if(facing<=.2)away++;
  if(cloud.parts[cloud.part[i]].group==='lens')glass++;
  const x=Math.floor(projected[i*3]),y=Math.floor(projected[i*3+1]),kind=reference.region[y*W+x];
  const colour=kind===3?COLOURS.snout:kind===1?COLOURS.left:kind===2?COLOURS.right:kind===4?COLOURS.ear:null;
  if(facing>=.5){faced++;if(!colour||colour.some((c,k)=>Math.abs(linear(c)-tints[i*3+k])>.03))wrong++;}
  else if(!colour||colour.some((c,k)=>tints[i*3+k]<Math.min(grey,linear(c))-.03||tints[i*3+k]>Math.max(grey,linear(c))+.03))blendWrong++;
 }
 assert.ok(blendWrong/Math.max(1,painted-faced)<.06,`${blendWrong} of ${painted-faced} feathered nodes are not between their own and the picture's colour`);
 assert.ok(painted>8000,`${painted} nodes painted`);
 assert.equal(away,0,'no node facing away from the camera (or at a grazing angle) is painted');
 assert.equal(glass,0,'glass keeps its own look');
 assert.ok(wrong/faced<.04,`${wrong} of ${faced} painted nodes facing the camera differ from the picture's colour at their pixel (region edges)`);
 // The back half (facing away) keeps the group colour.
 let backNodes=0;for(let i=0;i<nodes.count;i++)if(!nodes.skip?.[i]&&normals[i*3]*toward[0]+normals[i*3+1]*toward[1]+normals[i*3+2]*toward[2]<-.2){backNodes++;assert.ok(Number.isNaN(tints[i*3]),'back nodes are not painted');}
 assert.ok(backNodes>5000,`${backNodes} back nodes checked`);
}

// 5. Occlusion: a plate in front of a ball, straight toward the camera, hides the ball's middle; only the plate there
// takes paint, and the ball's covered nodes keep their colour.
{
 const camera:FitCamera={yaw:0,pitch:0,roll:0,scale:50,u0:W/2,v0:H/2};
 const spec=nodeSceneSpecSchema.parse({...scene([{id:'ball',label:'Ball',group:'body',shape:'sphere',size:[2,2,2],at:[0,0,0],count:20000,details:[]},
  {id:'plate',label:'Plate',group:'body',shape:'box',size:[1,1,.1],at:[0,0,1.6],count:6000,details:[]}]),paint:{source:'Synthetic',texture:{mime:'image/jpeg',width:W,height:H,data:'AAAA'},mask:encodePaintMask(new Uint8Array(W*H).fill(1)),camera}});
 const built=buildSceneFromSpec(spec,{textureOf:()=>({width:W,height:H,data:new Uint8ClampedArray(W*H*4).fill(200)})}),cloud=built.cloud!,positions=built.formations[0].positions,fit=built.formations[0].fit!;
 let coveredBall=0,paintedCovered=0,paintedPlate=0;
 for(let i=0;i<cloud.part.length;i++){
  const part=cloud.parts[cloud.part[i]].id,x=positions[i*3]/fit.scale+fit.centre[0],y=positions[i*3+1]/fit.scale+fit.centre[1],z=positions[i*3+2]/fit.scale+fit.centre[2];
  if(part.startsWith('ball')&&Math.abs(x)<.4&&Math.abs(y)<.4&&z>0){coveredBall++;if(!Number.isNaN(cloud.tints![i*3]))paintedCovered++;}
  if(part.startsWith('plate')&&z>1.6&&!Number.isNaN(cloud.tints![i*3]))paintedPlate++;
 }
 assert.ok(coveredBall>200,`${coveredBall} ball nodes behind the plate`);
 assert.equal(paintedCovered,0,'ball nodes hidden behind the plate are not painted');
 assert.ok(paintedPlate>500,`${paintedPlate} plate nodes painted`);
}

// 6. Scenes without paint carry no per-node colour (unchanged builds), and the mask code round-trips long runs.
{
 assert.equal(buildSceneFromSpec(target).cloud!.tints,undefined);
 const mask=new Uint8Array(200000);mask.fill(1,70000,140001);
 assert.deepEqual(decodePaintMask(encodePaintMask(mask),mask.length),mask);
 assert.equal(decodePaintMask(encodePaintMask(mask),mask.length+1),null,'a mask of the wrong size is refused');
}
// 7. A sparse construct (closing its silhouette's pinholes adds pixels without depth): every planned blob is still
// finite with positive radii, so the fitted parts always pass the sdf checks.
{
 const sparse=scene([{id:'block',label:'Block',group:'body',shape:'box',size:[1.4,1.4,1.4],at:[0,-.5,0],count:900,details:[]},{id:'ball',label:'Ball',group:'body',shape:'sphere',size:[1,1,1],at:[0,.6,0],count:400,details:[]}]);
 const nodes=constructNodes(sparse,buildSceneFromSpec(sparse))!,plan=planPass(nodes,analysis,truth);
 const blobs=[...plan.add.flatMap(clay=>clay.blobs),...plan.carve];
 assert.ok(blobs.length>10,`${blobs.length} blobs planned`);
 assert.ok(blobs.every(blob=>blob.every(Number.isFinite)&&blob.slice(3).every(radius=>radius>0)),'every planned blob is finite with positive radii');
 const next=applyFitPlan(sparse,plan,1,{visibleNodes:1300,constructPixels:5000,maxNodes:1e6,scale:truth.scale});
 assert.ok(nodeSceneSpecSchema.safeParse(next.spec).success,'the fitted scene passes every check');
}
// 8. Misregistration: a minority hue on a part whose own colour is saturated (a red band over an olive part) is not
// painted (those nodes take the part's typical olive), nor a dark feature far darker than both the rest of its part
// and its own light colour; a grey part takes a
// second picture colour (blue beside red). (A part that is wholly misregistered keeps the picture's colour: the rule
// compares a node with the rest of its part.)
{
 const camera:FitCamera={yaw:0,pitch:0,roll:0,scale:50,u0:W/2,v0:H/2},pixels=new Uint8ClampedArray(W*H*4);
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){const at=(y*W+x)*4,vx=(x+.5-W/2)/50,vy=(H/2-y-.5)/50;
  // Red on the left, blue on the right, a black disc at the light ball's centre, and olive where the olive ball is
  // except a red band across its top (the minority there: a feature the picture shows beside where the part is).
  const onOlive=Math.hypot(vx+.1,vy-1.3)<.65,colour=Math.hypot(vx+1.4,vy)<.25?[10,10,10]:onOlive?(vy>1.55?[200,60,50]:[107,122,42]):vx<0?[200,60,50]:[40,90,200];pixels.set([...colour,255],at);}
 const spec=nodeSceneSpecSchema.parse({...scene([{id:'light',label:'Light ball',group:'body',color:'#d8d8d8',shape:'sphere',size:[1.2,1.2,1.2],at:[-1.4,0,0],count:6000,details:[]},
  {id:'olive',label:'Olive ball',group:'body',color:'#6b7a2a',shape:'sphere',size:[1.2,1.2,1.2],at:[-.1,1.3,0],count:6000,details:[]},
  {id:'grey',label:'Grey bar',group:'body',shape:'box',size:[2.4,.6,.6],at:[0,-1.4,0],count:6000,details:[]}]),paint:{source:'Synthetic',texture:{mime:'image/jpeg',width:W,height:H,data:'AAAA'},mask:encodePaintMask(new Uint8Array(W*H).fill(1)),camera}});
 const built=buildSceneFromSpec(spec,{textureOf:()=>({width:W,height:H,data:pixels})}),cloud=built.cloud!,tints=cloud.tints!,positions=built.formations[0].positions,fit=built.formations[0].fit!,normals=built.formations[0].normals!;
 let oliveRed=0,oliveOlive=0,disc=0,discPainted=0,barRed=0,barBlue=0;
 for(let i=0;i<cloud.part.length;i++){
  const id=cloud.parts[cloud.part[i]].id,x=positions[i*3]/fit.scale+fit.centre[0],y=positions[i*3+1]/fit.scale+fit.centre[1];if(normals[i*3+2]<.6)continue;
  if(id.startsWith('olive')&&!Number.isNaN(tints[i*3])){if(tints[i*3]>2*tints[i*3+1])oliveRed++;else oliveOlive++;}
  // The black disc's nodes take the light ball's typical picture colour (red, the left side), never black.
  if(id.startsWith('light')&&Math.hypot(x+1.4,y)<.2){disc++;if(!Number.isNaN(tints[i*3])&&tints[i*3]<.05)discPainted++;}
  if(id.startsWith('grey')&&!Number.isNaN(tints[i*3])){if(tints[i*3]>tints[i*3+2])barRed++;else barBlue++;}
 }
 assert.ok(oliveOlive>300&&oliveRed===0,`the red band is not painted onto the olive part, its olive is (${oliveRed} red, ${oliveOlive} olive)`);
 assert.ok(disc>50&&discPainted===0,`the black disc is not painted onto the light ball (${discPainted} of ${disc} black)`);
 assert.ok(barRed>300&&barBlue>300,`a grey part takes both picture colours (${barRed} red, ${barBlue} blue)`);
}
console.log('reference fit ok');
