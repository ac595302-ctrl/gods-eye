/** Pictures of a construct as the fit sees it: which pixels its surface nodes cover from a camera, how near the
 * first and last surface are there, and which node is in front (for projection paint's occlusion test). Plus the
 * small image tools the fit needs: closing gaps, IoU, exact distance transforms and connected regions. Pure
 * functions over typed arrays, so they run in a worker and in tests alike. */

export type Silhouette={width:number;height:number;mask:Uint8Array;near:Float32Array;far:Float32Array;front:Int32Array};

/** Splats projected points (u, v, depth triples) as discs of `radius` pixels. Nearer is larger depth. */
export function splatSilhouette(projected:ArrayLike<number>,count:number,width:number,height:number,radius:number,skip?:ArrayLike<number>):Silhouette{
 const mask=new Uint8Array(width*height),near=new Float32Array(width*height).fill(-Infinity),far=new Float32Array(width*height).fill(Infinity),front=new Int32Array(width*height).fill(-1);
 const r=Math.max(.5,radius),reach=Math.ceil(r-.5),offsets:number[]=[];
 for(let dy=-reach;dy<=reach;dy++)for(let dx=-reach;dx<=reach;dx++)if(dx*dx+dy*dy<=r*r+1e-9)offsets.push(dx,dy);
 for(let i=0;i<count;i++){
  if(skip&&skip[i])continue;
  const u=projected[i*3],v=projected[i*3+1],depth=projected[i*3+2],cu=Math.floor(u),cv=Math.floor(v);
  if(!Number.isFinite(u)||!Number.isFinite(v)||cu<-reach||cv<-reach||cu>=width+reach||cv>=height+reach)continue;
  for(let k=0;k<offsets.length;k+=2){
   const x=cu+offsets[k],y=cv+offsets[k+1];if(x<0||y<0||x>=width||y>=height)continue;
   const at=y*width+x;mask[at]=1;
   if(depth>near[at]){near[at]=depth;front[at]=i;}
   if(depth<far[at])far[at]=depth;
  }
 }
 return {width,height,mask,near,far,front};
}

/** Morphology with a disc of radius r: grow (dilate) or shrink (erode) a mask. */
export function dilate(mask:Uint8Array,width:number,height:number,r:number):Uint8Array{
 if(r<=0)return Uint8Array.from(mask);
 const out=new Uint8Array(mask.length),offsets:number[]=[];for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++)if(dx*dx+dy*dy<=r*r)offsets.push(dx,dy);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){if(!mask[y*width+x])continue;
  for(let k=0;k<offsets.length;k+=2){const px=x+offsets[k],py=y+offsets[k+1];if(px>=0&&py>=0&&px<width&&py<height)out[py*width+px]=1;}}
 return out;
}
export function erode(mask:Uint8Array,width:number,height:number,r:number):Uint8Array{
 const inverse=new Uint8Array(mask.length);for(let i=0;i<mask.length;i++)inverse[i]=mask[i]?0:1;
 // Outside the picture counts as empty, so shapes touching the edge shrink from it as well.
 const grown=dilateWithBorder(inverse,width,height,r),out=new Uint8Array(mask.length);for(let i=0;i<mask.length;i++)out[i]=grown[i]?0:1;return out;
}
function dilateWithBorder(mask:Uint8Array,width:number,height:number,r:number){
 const padded=new Uint8Array((width+2*r)*(height+2*r)).fill(1),w=width+2*r;
 for(let y=0;y<height;y++)for(let x=0;x<width;x++)padded[(y+r)*w+x+r]=mask[y*width+x];
 const grown=dilate(padded,w,height+2*r,r),out=new Uint8Array(mask.length);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++)out[y*width+x]=grown[(y+r)*w+x+r];
 return out;
}
export const closeMask=(mask:Uint8Array,width:number,height:number,r:number)=>r>0?erode(dilate(mask,width,height,r),width,height,r):Uint8Array.from(mask);
export const openMask=(mask:Uint8Array,width:number,height:number,r:number)=>r>0?dilate(erode(mask,width,height,r),width,height,r):Uint8Array.from(mask);

export function maskArea(mask:ArrayLike<number>){let n=0;for(let i=0;i<mask.length;i++)if(mask[i])n++;return n;}
/** Intersection over union of two masks of the same size (1 when both are empty). */
export function iou(a:ArrayLike<number>,b:ArrayLike<number>){
 let both=0,either=0;for(let i=0;i<a.length;i++){const p=a[i]?1:0,q=b[i]?1:0;both+=p&q;either+=p|q;}
 return either?both/either:1;
}

/** Exact Euclidean distance transform: for every pixel, the squared distance to the nearest pixel where `target`
 * is set, and that pixel's index (Felzenszwalb and Huttenlocher's separable lower envelope, with feature indices). */
export function distanceTo(target:ArrayLike<number>,width:number,height:number):{squared:Float32Array;nearest:Int32Array}{
 const INF=1e20,size=Math.max(width,height),columnD=new Float64Array(width*height),columnY=new Int32Array(width*height);
 const f=new Float64Array(size),d=new Float64Array(size),from=new Int32Array(size),v=new Int32Array(size),z=new Float64Array(size+1);
 const envelope=(n:number)=>{
  let k=0;v[0]=0;z[0]=-INF;z[1]=INF;
  for(let q=1;q<n;q++){
   let s=((f[q]+q*q)-(f[v[k]]+v[k]*v[k]))/(2*q-2*v[k]);
   while(s<=z[k]){k--;s=((f[q]+q*q)-(f[v[k]]+v[k]*v[k]))/(2*q-2*v[k]);}
   k++;v[k]=q;z[k]=s;z[k+1]=INF;
  }
  k=0;for(let q=0;q<n;q++){while(z[k+1]<q)k++;d[q]=(q-v[k])*(q-v[k])+f[v[k]];from[q]=v[k];}
 };
 for(let x=0;x<width;x++){
  for(let y=0;y<height;y++)f[y]=target[y*width+x]?0:INF;
  envelope(height);
  for(let y=0;y<height;y++){columnD[y*width+x]=d[y];columnY[y*width+x]=d[y]>=INF/2?-1:from[y];}
 }
 const squared=new Float32Array(width*height),nearest=new Int32Array(width*height);
 for(let y=0;y<height;y++){
  for(let x=0;x<width;x++)f[x]=columnD[y*width+x];
  envelope(width);
  for(let x=0;x<width;x++){
   if(d[x]>=INF/2){squared[y*width+x]=Infinity;nearest[y*width+x]=-1;continue;}
   const px=from[x],py=columnY[y*width+px];squared[y*width+x]=d[x];nearest[y*width+x]=py<0?-1:py*width+px;
  }
 }
 return {squared,nearest};
}

/** 4-connected regions of a mask: a label per pixel (0 = none) and each region's pixel count (index = label). */
export function regions(mask:ArrayLike<number>,width:number,height:number):{label:Int32Array;sizes:number[]}{
 const label=new Int32Array(width*height),sizes=[0],stack:number[]=[];
 for(let start=0;start<label.length;start++){
  if(!mask[start]||label[start])continue;
  const id=sizes.length;let size=0;label[start]=id;stack.push(start);
  while(stack.length){const at=stack.pop()!;size++;const x=at%width,y=(at-x)/width;
   if(x>0&&mask[at-1]&&!label[at-1]){label[at-1]=id;stack.push(at-1);}
   if(x<width-1&&mask[at+1]&&!label[at+1]){label[at+1]=id;stack.push(at+1);}
   if(y>0&&mask[at-width]&&!label[at-width]){label[at-width]=id;stack.push(at-width);}
   if(y<height-1&&mask[at+width]&&!label[at+width]){label[at+width]=id;stack.push(at+width);}}
  sizes.push(size);
 }
 return {label,sizes};
}

/** Typical spacing between neighbouring surface nodes: surface area (from the voxels a fine grid finds occupied)
 * over the node count. Sets how large a node's splat is, so a picture of the construct has no pinholes. */
export function nodeSpacing(points:ArrayLike<number>,count:number,skip?:ArrayLike<number>){
 const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];let kept=0;
 for(let i=0;i<count;i++){if(skip&&skip[i])continue;kept++;for(let k=0;k<3;k++){const value=points[i*3+k];if(value<low[k])low[k]=value;if(value>high[k])high[k]=value;}}
 if(!kept)return 0;
 const extent=Math.max(high[0]-low[0],high[1]-low[1],high[2]-low[2],1e-9),h=extent/128,occupied=new Set<number>();
 for(let i=0;i<count;i++){if(skip&&skip[i])continue;occupied.add(Math.floor((points[i*3]-low[0])/h)+129*(Math.floor((points[i*3+1]-low[1])/h)+129*Math.floor((points[i*3+2]-low[2])/h)));}
 // A surface crosses about 1.5 voxels per voxel face of its own area.
 const area=occupied.size*h*h/1.5;
 return Math.sqrt(area/kept);
}
