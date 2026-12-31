import {decodePaintMask,type ReferencePaint} from '../../../shared/referencePaint';
import type {DecodedTexture} from '../meshSurface';
import {projectPoints,towardCamera} from './fitCamera';
import {nodeSpacing,splatSilhouette} from './silhouette';

/** Projection paint: each surface node the fitted camera actually sees, inside the picture's subject, takes the
 * picture's colour there (linear light, like measured textures). A node is seen when it faces the camera and nothing
 * nearer covers its pixel (a z-buffer of every visible node, splatted a little wider than the node spacing, nearest
 * of each 3 × 3 window, so no pinhole lets a hidden surface through). Everything else stays NaN
 * (its group colour applies): the back, undersides, occluded parts and anything outside the subject are never given
 * an invented colour. A colour that disagrees with the rest of what the picture shows on the same part is treated as
 * misregistered and replaced by that part's typical picture colour, and paint fades into the part's own colour toward
 * grazing angles. */
const byteToLinear=new Float32Array(256).map((_,value)=>{const c=value/255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4;});

function nearestAround(depth:Float32Array,width:number,height:number){
 const out=new Float32Array(depth.length);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){let best=-Infinity;
  for(let dy=-1;dy<=1;dy++){const py=y+dy;if(py<0||py>=height)continue;for(let dx=-1;dx<=1;dx++){const px=x+dx;if(px<0||px>=width)continue;const value=depth[py*width+px];if(value>best)best=value;}}
  out[y*width+x]=best;}
 return out;
}
export type PaintResult={tints:Float32Array;painted:number;facing:number;misregistered:number};
/** Chromaticity (colour without brightness) and brightness of a linear colour. */
const chroma=(r:number,g:number,b:number,out:number[])=>{const sum=r+g+b+1e-4;out[0]=r/sum;out[1]=g/sum;out[2]=sum/3;return out;};
export function projectPaint(paint:ReferencePaint,texture:DecodedTexture,positions:ArrayLike<number>,normals:ArrayLike<number>,count:number,
 {hidden,paintable,spacing,part,base}:{hidden?:ArrayLike<number>|null;paintable:(node:number)=>boolean;spacing?:number;
  /** Each node's part (for the misregistration test) and own colour (linear, for feathering into the paint). */
  part?:ArrayLike<number>;base?:(node:number,out:number[])=>void}):PaintResult{
 const tints=new Float32Array(count*3).fill(NaN),{width,height}=texture,mask=decodePaintMask(paint.mask,width*height);
 if(!mask||paint.texture.width!==width||paint.texture.height!==height)return {tints,painted:0,facing:0,misregistered:0};
 const camera=paint.camera,projected=projectPoints(camera,positions,count);
 // Points and strokes (no normal) and hidden nodes neither occlude nor take paint.
 const skip=new Uint8Array(count);for(let i=0;i<count;i++)skip[i]=(hidden&&hidden[i])||(normals[i*3]===0&&normals[i*3+1]===0&&normals[i*3+2]===0)?1:0;
 // Splats a little wider than the node spacing, so randomly spaced nodes leave no pinholes for a hidden surface to show
 // through, then each pixel takes the nearest depth among its neighbours (a 3 × 3 window) for the same reason.
 const step=spacing??nodeSpacing(positions,count,skip),radius=Math.max(1,1.25*step*camera.scale);
 const near=nearestAround(splatSilhouette(projected,count,width,height,radius,skip).near,width,height);
 // A node is in front when it is within about two node spacings (or two pixels) of the nearest surface there, plus
 // how much its own surface can come nearer across the window (steeper where it turns away from the camera).
 const tolerance=Math.max(2*step,2/camera.scale),[tx,ty,tz]=towardCamera(camera),data=texture.data,pixel=1/camera.scale;
 let painted=0,facing=0;const weightOf=new Float32Array(count);
 for(let i=0;i<count;i++){
  if(skip[i]||!paintable(i))continue;
  const cosine=normals[i*3]*tx+normals[i*3+1]*ty+normals[i*3+2]*tz;
  if(cosine<.05)continue;
  facing++;
  const u=projected[i*3],v=projected[i*3+1],px=Math.floor(u),py=Math.floor(v);
  if(px<0||py<0||px>=width||py>=height||!mask[py*width+px])continue;
  const slope=Math.min(8,Math.sqrt(Math.max(0,1-cosine*cosine))/cosine);
  if(projected[i*3+2]<near[py*width+px]-tolerance-1.5*pixel*slope)continue;
  // Bilinear over the subject's pixels only, so the background never bleeds into an edge.
  const x=Math.min(width-1,Math.max(0,u-.5)),y=Math.min(height-1,Math.max(0,v-.5)),x0=Math.floor(x),y0=Math.floor(y),fx=x-x0,fy=y-y0;
  let r=0,g=0,b=0,weight=0;
  for(const [cx,cy,w] of [[x0,y0,(1-fx)*(1-fy)],[x0+1,y0,fx*(1-fy)],[x0,y0+1,(1-fx)*fy],[x0+1,y0+1,fx*fy]]){
   if(cx>=width||cy>=height||!mask[cy*width+cx]||w<=0)continue;const at=(cy*width+cx)*4;
   r+=byteToLinear[data[at]]*w;g+=byteToLinear[data[at+1]]*w;b+=byteToLinear[data[at+2]]*w;weight+=w;}
  if(weight<=0){const at=(py*width+px)*4;r=byteToLinear[data[at]];g=byteToLinear[data[at+1]];b=byteToLinear[data[at+2]];weight=1;}
  tints[i*3]=r/weight;tints[i*3+1]=g/weight;tints[i*3+2]=b/weight;painted++;
  // How much of the picture a node takes: all of it facing the camera, fading out toward grazing angles, where one
  // pixel spreads over a long strip of surface.
  weightOf[i]=cosine>=.5?1:cosine<=.2?0:((cosine-.2)/.3)**2*(3-2*(cosine-.2)/.3);
 }
 // Misregistration: where the picture's feature is not where the construct's is (an eyepiece projected beside the
 // construct's own, a hood's colour on a canister's top), a node receives a colour unlike both the rest of what the
 // picture shows on its part and the part's own colour. Such a node takes the part's typical picture colour instead. Two colours agree when their brightness is within three times either way and, if the second is not grey,
 // their chromaticity is close; so folds and shading stay, and so does a second colour on a part the model left grey.
 let misregistered=0;
 if(part&&base){
  const byPart=new Map<number,number[]>(),c=[0,0,0],d=[0,0,0],own=[0,0,0];
  const agrees=(a:number[],b:number[])=>a[2]>=b[2]/3&&a[2]<=b[2]*3&&(Math.hypot(b[0]-1/3,b[1]-1/3)<.03||Math.hypot(a[0]-b[0],a[1]-b[1])<=.06);
  for(let i=0;i<count;i++)if(!Number.isNaN(tints[i*3])){const list=byPart.get(part[i]);if(list)list.push(i);else byPart.set(part[i],[i]);}
  for(const nodes of byPart.values()){
   const red=new Float64Array(nodes.length),green=new Float64Array(nodes.length),light=new Float64Array(nodes.length);
   nodes.forEach((i,k)=>{chroma(tints[i*3],tints[i*3+1],tints[i*3+2],c);red[k]=c[0];green[k]=c[1];light[k]=c[2];});
   const median=(values:Float64Array)=>Float64Array.from(values).sort()[values.length>>1],typical=[median(red),median(green),median(light)];
   base(nodes[0],own);const ownChroma=chroma(own[0],own[1],own[2],[0,0,0]);
   // A misregistered node takes the part's typical picture colour (still the picture's own colour for this part,
   // not invented), so the part reads as one surface instead of a patchwork of painted and unpainted nodes.
   const sum=3*typical[2],fill=[typical[0]*sum,typical[1]*sum,Math.max(0,1-typical[0]-typical[1])*sum];void d;
   nodes.forEach((i,k)=>{c[0]=red[k];c[1]=green[k];c[2]=light[k];
    if(!agrees(c,typical)&&!agrees(c,ownChroma)){tints[i*3]=fill[0];tints[i*3+1]=fill[1];tints[i*3+2]=fill[2];misregistered++;}});
  }
 }
 // Feathering: a partly weighted node mixes the picture with its own colour, so the paint has no hard edge.
 if(base){const own=[0,0,0];for(let i=0;i<count;i++){const w=weightOf[i];if(Number.isNaN(tints[i*3])||w>=1)continue;
  if(w<=0){tints[i*3]=tints[i*3+1]=tints[i*3+2]=NaN;painted--;continue;}
  base(i,own);for(let k=0;k<3;k++)tints[i*3+k]=own[k]+(tints[i*3+k]-own[k])*w;}}
 return {tints,painted,facing,misregistered};
}
