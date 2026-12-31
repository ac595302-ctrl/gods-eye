import {FaceLandmarker,ImageSegmenter,PoseLandmarker} from '@mediapipe/tasks-vision';
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url';
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url';
import {MAX_BUILD_MEASUREMENTS,MEASURED_TEXTURE_BASE64_MAX,toBase64,type BuildMeasurement} from '../../../shared/measuredSurface';
import {bustCrop,depthScale,faceCrop,faceMeasurement,photoHairReach,photoRelief,type BustGuide,type DepthMap,type FaceCrop,type Landmark} from './faceSurface';
import {photoDepth} from './photoDepth';

/** Measures faces in a Build reference photo, off the main thread, entirely on this computer: MediaPipe Face
 * Landmarker (Apache-2.0; WebAssembly and model shipped with the app, nothing downloaded at run time). */
const MODEL_PATH='/models/mediapipe/face_landmarker.task',TEXTURE_SIDE=1024;
let landmarker:Promise<FaceLandmarker>|null=null;
const open=()=>landmarker||=FaceLandmarker.createFromOptions({wasmLoaderPath,wasmBinaryPath},{baseOptions:{modelAssetPath:MODEL_PATH,delegate:'CPU'},runningMode:'IMAGE',numFaces:MAX_BUILD_MEASUREMENTS,minFaceDetectionConfidence:.5,minFacePresenceConfidence:.5}).catch(error=>{landmarker=null;throw error;});

/** Hair, skin and clothing per pixel (selfie multiclass segmenter) and the shoulders (pose landmarker): both shipped
 * with the app and run on this computer. Either may fail to load; the bust then uses typical proportions. */
type Mask={width:number;height:number;data:Uint8Array};
let segmenter:Promise<ImageSegmenter|null>|null=null,poser:Promise<PoseLandmarker|null>|null=null;
// MediaPipe clears its module factory after each task and a module worker runs an imported script once per URL, so
// each further task loads the same loader under its own URL.
const loaderFor=(task:string)=>`${wasmLoaderPath}${wasmLoaderPath.includes('?')?'&':'?'}task=${task}`;
const openSegmenter=()=>segmenter||=ImageSegmenter.createFromOptions({wasmLoaderPath:loaderFor('segmenter'),wasmBinaryPath},{baseOptions:{modelAssetPath:'/models/mediapipe/selfie_multiclass_256x256.tflite',delegate:'CPU'},runningMode:'IMAGE',outputCategoryMask:true,outputConfidenceMasks:false}).catch(error=>{console.warn('bust: segmenter unavailable',error);return null;});
const openPoser=()=>poser||=PoseLandmarker.createFromOptions({wasmLoaderPath:loaderFor('pose'),wasmBinaryPath},{baseOptions:{modelAssetPath:'/models/mediapipe/pose_landmarker_full.task',delegate:'CPU'},runningMode:'IMAGE',numPoses:MAX_BUILD_MEASUREMENTS}).catch(error=>{console.warn('bust: pose unavailable',error);return null;});

export type FaceMeasureRequest={id:number;mime:string;data:string};
export type FaceMeasureReply={id:number;measurements?:BuildMeasurement[];error?:string};

self.onmessage=async(event:MessageEvent<FaceMeasureRequest>)=>{
 const {id,mime,data}=event.data;
 try{
  const binary=atob(data),bytes=new Uint8Array(binary.length);for(let index=0;index<binary.length;index++)bytes[index]=binary.charCodeAt(index);
  const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(value=>value.toString(16).padStart(2,'0')).join('');
  const bitmap=await createImageBitmap(new Blob([bytes],{type:mime}));
  try{
   const found=(await open()).detect(bitmap).faceLandmarks||[];
   // Largest face first, so face-1 is the main subject.
   const faces=found.map(points=>points as Landmark[]).filter(points=>points.length>=478)
    .map(points=>({points,crop:faceCrop(points,bitmap.width,bitmap.height)})).sort((a,b)=>b.crop.width*b.crop.height-a.crop.width*a.crop.height).slice(0,MAX_BUILD_MEASUREMENTS);
   const measurements:BuildMeasurement[]=[];
   // What the photo shows around each face: hair, skin and clothing per pixel, and the shoulders.
   let mask:Mask|null=null,poses:Landmark[][]=[],depth:DepthMap|null=null;
   if(faces.length){
    // The photo's depth (photoDepth) runs on the GPU while MediaPipe runs on the CPU.
    const depthJob=photoDepth(bitmap).catch(error=>{console.warn('bust: depth failed',error);return null;});
    try{const result=(await openSegmenter())?.segment(bitmap);if(result){const category=result.categoryMask;if(category)mask={width:category.width,height:category.height,data:Uint8Array.from(category.getAsUint8Array())};result.close();}}catch(error){console.warn('bust: segmentation failed',error);mask=null;}
    try{poses=((await openPoser())?.detect(bitmap).landmarks||[]) as Landmark[][];}catch(error){console.warn('bust: pose failed',error);poses=[];}
    depth=await depthJob;
   }
   const whole=new OffscreenCanvas(bitmap.width,bitmap.height).getContext('2d',{willReadFrequently:true})!;whole.drawImage(bitmap,0,0);
   const source=Object.assign(bitmap,{pixels:whole.getImageData(0,0,bitmap.width,bitmap.height).data});
   for(const [index,face] of faces.entries()){
    const crop=bustCrop(face.points,bitmap.width,bitmap.height),nose=face.points[1];
    const pose=poses.map(item=>({item,distance:Math.hypot((item[0].x-nose.x)*bitmap.width,(item[0].y-nose.y)*bitmap.height)})).sort((a,b)=>a.distance-b.distance)[0];
    const near=pose&&pose.distance<face.crop.width*.6?pose.item:null;
    const {texture,tone}=await faceTexture(source,crop,face.points,mask);
    const guide=bustGuide(source,face.points,mask,near);
    // The depth map is calibrated against this face's own landmarks; a map that does not follow the face is not used.
    const mmPerUnit=depth&&mask?depthScale(depth,face.points,bitmap.width,bitmap.height):null;
    const pupils=Math.hypot((face.points[473].x-face.points[468].x)*bitmap.width,(face.points[473].y-face.points[468].y)*bitmap.height);
    const relief=depth&&mask&&mmPerUnit?photoRelief(depth,mask,bitmap.width,bitmap.height,mmPerUnit,63/Math.max(pupils,1e-6)):undefined;
    measurements.push(faceMeasurement(`face-${index+1}`,face.points,bitmap.width,bitmap.height,TESSELLATION,crop,{imageHash:hash,texture,tone,bust:guide,...(relief?{relief}:{}),...(mask?{hairReach:photoHairReach(mask,bitmap.width,bitmap.height)}:{})}));
   }
   // Where each person stands relative to the others, as photographed: the point between the eyes, at one common
   // scale (the median of the faces' own millimetres per pixel). The host places each person's assembly there.
   if(faces.length){
    const eyes=faces.map(face=>{const r=face.points[468],l=face.points[473];return {u:(r.x+l.x)/2*bitmap.width,v:(r.y+l.y)/2*bitmap.height,mm:63/Math.max(1e-6,Math.hypot((l.x-r.x)*bitmap.width,(l.y-r.y)*bitmap.height))};});
    const scale=[...eyes.map(eye=>eye.mm)].sort((a,b)=>a-b)[eyes.length>>1],u=eyes.reduce((sum,eye)=>sum+eye.u,0)/eyes.length,v=eyes.reduce((sum,eye)=>sum+eye.v,0)/eyes.length;
    measurements.forEach((measurement,index)=>{measurement.photoPosition=[Math.round((eyes[index].u-u)*scale),Math.round(-(eyes[index].v-v)*scale),0];});
   }
   (self as unknown as Worker).postMessage({id,measurements} satisfies FaceMeasureReply);
  }finally{bitmap.close();}
 }catch(error){(self as unknown as Worker).postMessage({id,error:error instanceof Error?error.message:'The face could not be measured.'} satisfies FaceMeasureReply);}
};

/** Triangles of MediaPipe's face mesh: its tessellation lists each triangle as three consecutive edges. */
const TESSELLATION=FaceLandmarker.FACE_LANDMARKS_TESSELATION.filter((_,index)=>index%3===0).flatMap((edge,triangle)=>{
 const edges=FaceLandmarker.FACE_LANDMARKS_TESSELATION;return [edge.start,edges[triangle*3+1].start,edges[triangle*3+2].start];
});

/** Hair and clothing as the photo shows them (selfie segmenter), and the shoulders (pose landmarker), for the bust
 * the app builds under the measured face. Every value is optional: a missing one falls back to typical proportions. */
function bustGuide(bitmap:ImageBitmap&{pixels?:Uint8ClampedArray},points:readonly Landmark[],mask:Mask|null,pose:ReadonlyArray<Landmark&{visibility?:number}>|null):BustGuide{
 const W=bitmap.width,H=bitmap.height,px=(index:number)=>[points[index].x*W,points[index].y*H] as const;
 const [rx,ry]=px(468),[lx,ly]=px(473),mm=63/Math.max(1e-6,Math.hypot(lx-rx,ly-ry)),[fx,fy]=px(10),[,cy]=px(152),[ex0]=px(127),[ex1]=px(356);
 const left=Math.min(ex0,ex1),right=Math.max(ex0,ex1),fw=Math.max(4,right-left),fh=Math.max(4,cy-fy),guide:BustGuide={};
 if(mask&&bitmap.pixels){
  const at=(x:number,y:number)=>x<0||y<0||x>=W||y>=H?0:mask.data[Math.min(mask.height-1,Math.floor(y*mask.height/H))*mask.width+Math.min(mask.width-1,Math.floor(x*mask.width/W))];
  const mean=(category:number,x0:number,x1:number,y0:number,y1:number)=>{const sum=[0,0,0];let count=0,seen=0;
   for(let y=Math.max(0,Math.floor(y0));y<Math.min(H,y1);y++)for(let x=Math.max(0,Math.floor(x0));x<Math.min(W,x1);x++){seen++;if(at(x,y)!==category)continue;const i=(y*W+x)*4;sum[0]+=bitmap.pixels![i];sum[1]+=bitmap.pixels![i+1];sum[2]+=bitmap.pixels![i+2];count++;}
   return {share:count/Math.max(1,seen),count,hex:count?'#'+sum.map(value=>Math.round(value/count).toString(16).padStart(2,'0')).join(''):undefined};};
  const hair=mean(1,left-fw*.6,right+fw*.6,fy-fh*.9,cy);
  if(hair.hex&&hair.count>fw*fh*.04){
   guide.hairColour=hair.hex;
   // How far the hair rises above the forehead-top landmark (the median over the middle columns).
   const tops:number[]=[];for(let x=Math.round(fx-fw*.25);x<=fx+fw*.25;x+=Math.max(1,Math.round(fw/24))){let top=fy,found=false;for(let y=Math.round(fy+fh*.1);y>=fy-fh*.9;y--){if(at(x,y)===1){top=Math.min(top,y);found=true;}else if(found?top-y>fh*.08:fy-y>fh*.3)break;}tops.push(fy-top);}
   tops.sort((a,b)=>a-b);guide.hairAboveForehead=tops[tops.length>>1]*mm;
   // How far it stands out beside the temples (between the brows and the forehead top).
   const row=Math.round((fy+(ry+ly)/2)/2);let out=0;
   for(const [edge,step] of [[left,-1],[right,1]] as const){let reach=0;for(let d=0;d<fw*.6;d++){if(at(Math.round(edge+step*d),row)===1)reach=d;else if(d-reach>fw*.06)break;}out+=reach/2;}
   guide.hairBesideTemple=out*mm;
  }else guide.hairColour='none';
  const clothes=mean(4,left-fw*1.5,right+fw*1.5,cy,cy+fh*2.2);if(clothes.hex&&clothes.share>.04)guide.clothingColour=clothes.hex;
 }
 if(pose&&pose.length>24){
  const a=pose[11],b=pose[12],eyeY=(ry+ly)/2,eyeX=(rx+lx)/2;
  if((a.visibility??1)>.5&&(b.visibility??1)>.5){
   guide.shoulderHalfWidth=Math.abs(a.x-b.x)*W*mm/2;guide.shoulderJointBelowEyes=((a.y+b.y)/2*H-eyeY)*mm;guide.shoulderCentreOffset=((a.x+b.x)/2*W-eyeX)*mm;
  }
 }
 return guide;
}

/** The bust's colour for the engine. Skin is not a photo pasted on: it is one tone (the median at the cheeks,
 * forehead and chin) and the photo adds only its fine detail (lips, brows, eyes, stubble, freckles) as a ratio to the
 * local average, with broad lighting and colour cast removed; the engine's skin material and lights do the shading.
 * Hair, clothing and accessories keep their own photo colours. Background pixels take the nearest colour of the
 * person, so a surface that reaches past the photographed outline never shows the background. */
async function faceTexture(bitmap:ImageBitmap&{pixels?:Uint8ClampedArray},crop:FaceCrop,points:readonly Landmark[],mask:Mask|null):Promise<{texture:{mime:'image/jpeg';width:number;height:number;data:string};tone:string}>{
 // A small photo is enlarged with high-quality resampling before it is processed (to 512 px on its longer side): no
 // new detail, but smooth gradients instead of blocky pixels where the engine samples it once per node.
 const longest=Math.max(crop.width,crop.height),factor=Math.min(TEXTURE_SIDE/longest,Math.max(1,512/longest)),width=Math.max(8,Math.round(crop.width*factor)),height=Math.max(8,Math.round(crop.height*factor));
 const canvas=new OffscreenCanvas(width,height),context=canvas.getContext('2d',{willReadFrequently:true})!;
 context.imageSmoothingQuality='high';context.drawImage(bitmap,crop.x,crop.y,crop.width,crop.height,0,0,width,height);
 const image=context.getImageData(0,0,width,height),pixels=image.data,size=width*height;
 const toLinear=(c:number)=>{c/=255;return c<=.04045?c/12.92:Math.pow((c+.055)/1.055,2.4);},toByte=(c:number)=>Math.round(255*(c<=.0031308?c*12.92:1.055*Math.pow(Math.max(0,c),1/2.4)-.055));
 const linear=[0,1,2].map(channel=>{const values=new Float32Array(size);for(let index=0;index<size;index++)values[index]=toLinear(pixels[index*4+channel]);return values;});
 // The face's outline in texture pixels, in order.
 const ovalEdges=FaceLandmarker.FACE_LANDMARKS_FACE_OVAL,next=new Map(ovalEdges.map(edge=>[edge.start,edge.end])),outline:Array<[number,number]>=[];
 for(let at=ovalEdges[0].start,step=0;step<ovalEdges.length;step++){const point=points[at];outline.push([(point.x*bitmap.width-crop.x)*factor,(point.y*bitmap.height-crop.y)*factor]);const following=next.get(at);if(following===undefined||following===ovalEdges[0].start)break;at=following;}
 // What each texture pixel shows (0 background, 1 hair, 2 body skin, 3 face skin, 4 clothes, 5 other).
 const category=new Uint8Array(size),fade=Math.max(3,width*.012);let skin=new Float32Array(size);
 let ox0=Infinity,ox1=-Infinity,oy0=Infinity,oy1=-Infinity;for(const [x,y] of outline){ox0=Math.min(ox0,x);ox1=Math.max(ox1,x);oy0=Math.min(oy0,y);oy1=Math.max(oy1,y);}
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const index=y*width+x;
  const inBox=x>=ox0-1&&x<=ox1+1&&y>=oy0-1&&y<=oy1+1,inside=inBox&&insidePolygon(outline,x+.5,y+.5);
  if(mask){const ix=Math.min(bitmap.width-1,crop.x+(x+.5)/factor),iy=Math.min(bitmap.height-1,crop.y+(y+.5)/factor);
   category[index]=mask.data[Math.min(mask.height-1,Math.floor(iy*mask.height/bitmap.height))*mask.width+Math.min(mask.width-1,Math.floor(ix*mask.width/bitmap.width))];}
  else category[index]=inside?3:5;
  const kind=category[index];
  skin[index]=kind===2||kind===3?1:inside&&kind!==1&&kind!==4?smooth(Math.min(1,edgeDistance(outline,x+.5,y+.5)/fade)):0;
 }
 if(mask)fillBackground(linear,category,width,height);
 const soften=Math.max(1,Math.round(width/256));skin=boxBlur(skin,width,height,soften);
 // Brightness carries the detail; colour is smoothed a little and only partly kept, so a small or compressed photo
 // cannot turn into coloured blotches (owner, 25 Nov 2026: blotchy skin). Averages are taken over skin only, so dark
 // hair beside the forehead does not read as a shadow on it.
 const luminance=new Float32Array(size);for(let index=0;index<size;index++)luminance[index]=.2126*linear[0][index]+.7152*linear[1][index]+.0722*linear[2][index];
 let oval=0;for(const [x,y] of outline)oval=Math.max(oval,x);oval-=Math.min(...outline.map(point=>point[0]));
 const radius=Math.max(3,Math.round(oval/14)),twice=(values:Float32Array,r:number)=>boxBlur(boxBlur(values,width,height,r),width,height,r);
 const weight=twice(skin,radius),over=(values:Float32Array)=>{const out=twice(values.map((value,index)=>value*skin[index]),radius);for(let index=0;index<size;index++)out[index]/=Math.max(1e-4,weight[index]);return out;};
 const broadLight=over(luminance),broad=linear.map(over);
 const fine=Math.max(1,Math.round(oval/128)),hue=linear.map(values=>boxBlur(values,width,height,fine)),light=boxBlur(luminance,width,height,fine);
 // A face only a few dozen photo pixels across carries the photo's sun and shade at the same scale as its features;
 // its detail keeps half its contrast (at 64 photo pixels or fewer across the face, full contrast from 128), so it
 // reads as brows, eyes and lips rather than blotches (owner, 26 Nov 2026: the two-men photo's faces are about 30 px).
 const contrast=Math.min(1,Math.max(.5,oval/factor/128));
 const pixel=(point:Landmark)=>{const u=Math.min(width-1,Math.max(0,Math.round((point.x*bitmap.width-crop.x)*factor))),v=Math.min(height-1,Math.max(0,Math.round((point.y*bitmap.height-crop.y)*factor)));return v*width+u;};
 const skinPoints=[50,280,151,199,205,425,101,330],median=(values:number[])=>[...values].sort((a,b)=>a-b)[values.length>>1];
 const tone=[0,1,2].map(channel=>median(skinPoints.map(index=>broad[channel][pixel(points[index])]))),toneLight=.2126*tone[0]+.7152*tone[1]+.0722*tone[2];
 for(let index=0;index<size;index++){
  const keep=skin[index];
  const detail=Math.pow(Math.min(2,Math.max(.35,luminance[index]/Math.max(1e-4,broadLight[index]))),contrast),low=Math.min(1.25,Math.max(.8,Math.pow(broadLight[index]/Math.max(1e-4,toneLight),.25)));
  for(let channel=0;channel<3;channel++){
   // This pixel's colour relative to the skin's colour, at equal brightness: lips redder, brows and stubble cooler.
   const tint=Math.min(1.35,Math.max(.75,Math.pow((hue[channel][index]/Math.max(1e-4,light[index]))/(tone[channel]/Math.max(1e-4,toneLight)),.55)));
   const value=keep>0?tone[channel]*detail*low*tint*keep+linear[channel][index]*(1-keep):linear[channel][index];
   pixels[index*4+channel]=Math.min(255,Math.max(0,toByte(value)));
  }
  pixels[index*4+3]=255;
 }
 context.putImageData(image,0,0);
 const hex='#'+tone.map(value=>Math.min(255,Math.max(0,toByte(value))).toString(16).padStart(2,'0')).join('');
 // Under the surface contract's texture limit: lower the JPEG quality until it fits.
 let data='';
 for(const quality of [.9,.84,.76,.66,.55,.4]){data=toBase64(new Uint8Array(await (await canvas.convertToBlob({type:'image/jpeg',quality})).arrayBuffer()));if(data.length<=MEASURED_TEXTURE_BASE64_MAX)break;}
 return {texture:{mime:'image/jpeg',width,height,data},tone:hex};
}
/** Background pixels take the nearest person pixel's colour: along their row first, then from the nearest row. */
function fillBackground(linear:Float32Array[],category:Uint8Array,width:number,height:number){
 const known=new Uint8Array(height);
 for(let y=0;y<height;y++){
  const row=y*width,from=new Int32Array(width).fill(-1);let last=-1;
  for(let x=0;x<width;x++){if(category[row+x])last=x;from[x]=last;}
  last=-1;for(let x=width-1;x>=0;x--){if(category[row+x])last=x;if(last>=0&&(from[x]<0||last-x<x-from[x]))from[x]=last;}
  if(from[0]<0&&from[width-1]<0)continue;known[y]=1;
  for(let x=0;x<width;x++)if(!category[row+x])for(const values of linear)values[row+x]=values[row+from[x]];
 }
 const source=new Int32Array(height).fill(-1);let last=-1;
 for(let y=0;y<height;y++){if(known[y])last=y;source[y]=last;}
 last=-1;for(let y=height-1;y>=0;y--){if(known[y])last=y;if(last>=0&&(source[y]<0||last-y<y-source[y]))source[y]=last;}
 for(let y=0;y<height;y++)if(!known[y]&&source[y]>=0)for(const values of linear)values.copyWithin(y*width,source[y]*width,source[y]*width+width);
}
const smooth=(t:number)=>t*t*(3-2*t);
function insidePolygon(polygon:ReadonlyArray<[number,number]>,x:number,y:number){
 let inside=false;for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){const [xi,yi]=polygon[i],[xj,yj]=polygon[j];if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)inside=!inside;}return inside;
}
function edgeDistance(polygon:ReadonlyArray<[number,number]>,x:number,y:number){
 let best=Infinity;for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){const [ax,ay]=polygon[j],[bx,by]=polygon[i],dx=bx-ax,dy=by-ay,t=Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/Math.max(1e-9,dx*dx+dy*dy)));best=Math.min(best,Math.hypot(x-ax-t*dx,y-ay-t*dy));}return best;
}

function boxBlur(values:Float32Array,width:number,height:number,radius:number){
 const across=new Float32Array(values.length),out=new Float32Array(values.length);
 for(let y=0;y<height;y++){let sum=0,count=0;for(let x=-radius;x<width+radius;x++){
  if(x+radius<width){sum+=values[y*width+x+radius];count++;}if(x-radius-1>=0){sum-=values[y*width+x-radius-1];count--;}if(x>=0&&x<width)across[y*width+x]=sum/Math.max(1,count);}}
 for(let x=0;x<width;x++){let sum=0,count=0;for(let y=-radius;y<height+radius;y++){
  if(y+radius<height){sum+=across[(y+radius)*width+x];count++;}if(y-radius-1>=0){sum-=across[(y-radius-1)*width+x];count--;}if(y>=0&&y<height)out[y*width+x]=sum/Math.max(1,count);}}
 return out;
}
