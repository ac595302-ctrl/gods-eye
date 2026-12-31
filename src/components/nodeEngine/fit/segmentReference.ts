import {openMask,regions} from './silhouette';

/** Separates a reference picture's subject from its background, generically: the background is learnt from the
 * picture's border (up to three colours, with their own spread, so a gradient or a noisy backdrop stays background),
 * every pixel is scored by how far its colour is from that background, and, when a depth map is available (Depth
 * Anything, bundled), by how much nearer than the border it is. Otsu's threshold splits each score; a split that does
 * not separate two clear groups is not trusted. The clear subject then grows into touching pixels that are only
 * beyond the background's colour noise (hysteresis), so its darker parts join it. Holes enclosed by the subject are filled (a dark lens is still the
 * subject), specks are removed and the largest region (with any of comparable size) is kept.
 *
 * When neither colour nor depth separates the picture, it says so and why: the fit then does not run on a guess. */
export type Segmentation=
 |{ok:true;mask:Uint8Array;method:'colour'|'depth'|'colour and depth';foreground:number;colourSeparation:number;depthSeparation:number|null}
 |{ok:false;reason:string;colourSeparation:number;depthSeparation:number|null};

/** Otsu's threshold over values in [0, top]: the split and how much of the variance it explains (0 to 1). */
export function otsu(values:ArrayLike<number>,top:number,bins=256):{threshold:number;separation:number}{
 const hist=new Float64Array(bins);let n=0,sum=0,sumSq=0;
 for(let i=0;i<values.length;i++){const value=Math.min(top,Math.max(0,values[i]));hist[Math.min(bins-1,Math.floor(value/top*bins))]++;n++;sum+=value;sumSq+=value*value;}
 if(!n||top<=0)return {threshold:0,separation:0};
 const total=sumSq/n-(sum/n)**2;let best=0,bestAt=0,w0=0,s0=0;
 for(let b=0;b<bins-1;b++){
  const centre=(b+.5)/bins*top;w0+=hist[b];s0+=hist[b]*centre;if(!w0||w0===n)continue;
  const m0=s0/w0,m1=(sum-s0)/(n-w0),between=w0/n*(1-w0/n)*(m0-m1)**2;
  if(between>best){best=between;bestAt=b;}
 }
 return {threshold:(bestAt+1)/bins*top,separation:total>1e-12?Math.min(1,best/total):0};
}

function percentile(values:ArrayLike<number>,p:number){const copy=Float64Array.from(values as ArrayLike<number>).sort();return copy[Math.min(copy.length-1,Math.max(0,Math.floor(p*(copy.length-1))))];}

/** Up to three background colours from the border, with each one's spread (k-means, deterministic start). */
export function borderColours(rgba:ArrayLike<number>,width:number,height:number){
 const band=Math.max(2,Math.round(.03*Math.min(width,height))),samples:number[][]=[];
 const step=Math.max(1,Math.floor((2*(width+height)*band)/6000));let counter=0;
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  if(x>=band&&y>=band&&x<width-band&&y<height-band)continue;
  if(counter++%step)continue;const at=(y*width+x)*4;samples.push([rgba[at]/255,rgba[at+1]/255,rgba[at+2]/255]);
 }
 const mean=[0,1,2].map(k=>samples.reduce((sum,s)=>sum+s[k],0)/samples.length);
 // Start: the mean, then each time the sample farthest from every centre chosen so far.
 const centres=[mean];
 while(centres.length<3){let far=-1,at=0;samples.forEach((s,i)=>{const d=Math.min(...centres.map(c=>Math.hypot(s[0]-c[0],s[1]-c[1],s[2]-c[2])));if(d>far){far=d;at=i;}});if(far<.04)break;centres.push([...samples[at]]);}
 let owner=new Int32Array(samples.length);
 for(let round=0;round<12;round++){
  owner=Int32Array.from(samples.map(s=>{let best=0,bestD=Infinity;centres.forEach((c,i)=>{const d=Math.hypot(s[0]-c[0],s[1]-c[1],s[2]-c[2]);if(d<bestD){bestD=d;best=i;}});return best;}));
  centres.forEach((c,i)=>{const mine=samples.filter((_,j)=>owner[j]===i);if(mine.length)for(let k=0;k<3;k++)c[k]=mine.reduce((sum,s)=>sum+s[k],0)/mine.length;});
 }
 // Spread: the median distance (robust): a subject touching the border must not widen what counts as background.
 return centres.map((c,i)=>{const mine=samples.filter((_,j)=>owner[j]===i),distances=mine.map(s=>Math.hypot(s[0]-c[0],s[1]-c[1],s[2]-c[2])).sort((a,b)=>a-b);
  return {colour:c,spread:distances.length?1.4826*distances[distances.length>>1]:0,share:mine.length/samples.length};}).filter(cluster=>cluster.share>=.08);
}

export function segmentReference(rgba:ArrayLike<number>,width:number,height:number,depth?:ArrayLike<number>|null):Segmentation{
 const n=width*height,background=borderColours(rgba,width,height);
 // Colour score: distance to the nearest background colour, in units of that colour's own spread (at least 0.04).
 const colour=new Float32Array(n);
 for(let i=0;i<n;i++){const r=rgba[i*4]/255,g=rgba[i*4+1]/255,b=rgba[i*4+2]/255;let best=Infinity;
  for(const cluster of background){const d=Math.hypot(r-cluster.colour[0],g-cluster.colour[1],b-cluster.colour[2])/Math.max(.04,2.5*cluster.spread);if(d<best)best=d;}
  colour[i]=best;}
 const colourTop=Math.max(1e-6,percentile(colour,.995)),colourSplit=otsu(colour,colourTop),colourCut=Math.max(1,colourSplit.threshold);
 // Depth score: how much nearer than the border, over the picture's depth range.
 let depthScore:Float32Array|null=null,depthSplit:{threshold:number;separation:number}|null=null;
 if(depth&&depth.length===n){
  const band=Math.max(2,Math.round(.03*Math.min(width,height))),border:number[]=[];
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(x<band||y<band||x>=width-band||y>=height-band)border.push(depth[y*width+x]);
  const base=percentile(border,.5),range=Math.max(1e-6,percentile(depth,.98)-percentile(depth,.02));
  depthScore=new Float32Array(n);for(let i=0;i<n;i++)depthScore[i]=Math.max(0,(depth[i]-base)/range);
  depthSplit=otsu(depthScore,Math.max(1e-6,percentile(depthScore,.995)));
 }
 const colourGood=colourSplit.separation>=.5,depthGood=Boolean(depthSplit&&depthSplit.separation>=.55);
 const report={colourSeparation:Math.round(colourSplit.separation*100)/100,depthSeparation:depthSplit?Math.round(depthSplit.separation*100)/100:null};
 if(!colourGood&&!depthGood)return {ok:false,reason:`the subject could not be separated from its background (colour separation ${report.colourSeparation}${depthSplit?`, depth separation ${report.depthSeparation}`:', no depth map'}; 0.5 or more is needed)`,...report};
 let mask=new Uint8Array(n);const weak=new Uint8Array(n);
 for(let i=0;i<n;i++){
  const byColour=colour[i]>colourCut,byDepth=depthGood&&depthScore![i]>depthSplit!.threshold;
  // Colour decides when it separates; a nearer pixel the colour of the background (a highlight, a shadowed edge)
  // still counts when depth separates too.
  mask[i]=colourGood?(byColour||(byDepth&&colour[i]>.5*colourCut)?1:0):(byDepth?1:0);
  // Weaker evidence: clearly outside the background's own colour noise (and, with depth, not behind the subject).
  weak[i]=colour[i]>1.5&&(!depthGood||depthScore![i]>.5*depthSplit!.threshold)?1:0;
 }
 // Hysteresis: the clear subject grows into touching pixels with weaker evidence, so a dark part of the subject on a
 // dark backdrop (a canister, a shadowed side) joins the bright part it is attached to, while background noise does not.
 if(colourGood){const grow:number[]=[];for(let i=0;i<n;i++)if(mask[i])grow.push(i);
  while(grow.length){const at=grow.pop()!,x=at%width,y=(at-x)/width;
   for(const next of [x>0?at-1:-1,x<width-1?at+1:-1,y>0?at-width:-1,y<height-1?at+width:-1])if(next>=0&&!mask[next]&&weak[next]){mask[next]=1;grow.push(next);}}}
 mask=openMask(mask,width,height,1);
 // Holes: background is what connects to the picture's border.
 const reached=new Uint8Array(n),stack:number[]=[];
 for(let x=0;x<width;x++)for(const y of [0,height-1]){const at=y*width+x;if(!mask[at]&&!reached[at]){reached[at]=1;stack.push(at);}}
 for(let y=0;y<height;y++)for(const x of [0,width-1]){const at=y*width+x;if(!mask[at]&&!reached[at]){reached[at]=1;stack.push(at);}}
 while(stack.length){const at=stack.pop()!,x=at%width,y=(at-x)/width;
  for(const next of [x>0?at-1:-1,x<width-1?at+1:-1,y>0?at-width:-1,y<height-1?at+width:-1])if(next>=0&&!mask[next]&&!reached[next]){reached[next]=1;stack.push(next);}}
 for(let i=0;i<n;i++)if(!mask[i]&&!reached[i])mask[i]=1;
 // The subject: the largest region and any at least a fifth of its size.
 const {label,sizes}=regions(mask,width,height),largest=Math.max(0,...sizes.slice(1));
 for(let i=0;i<n;i++)if(mask[i]&&sizes[label[i]]<.2*largest)mask[i]=0;
 let area=0,edge=0,edgeCount=0;for(let i=0;i<n;i++)area+=mask[i];
 for(let x=0;x<width;x++){edge+=mask[x]+mask[(height-1)*width+x];edgeCount+=2;}for(let y=0;y<height;y++){edge+=mask[y*width]+mask[y*width+width-1];edgeCount+=2;}
 const foreground=area/n;
 if(foreground<.01)return {ok:false,reason:'the subject covers less than 1% of the picture',...report};
 if(foreground>.92)return {ok:false,reason:'almost the whole picture looks like the subject, so its outline is unknown',...report};
 if(edge/edgeCount>.6)return {ok:false,reason:'the subject runs off most of the picture\'s border, so its outline is unknown',...report};
 return {ok:true,mask,method:colourGood&&depthGood?'colour and depth':colourGood?'colour':'depth',foreground:Math.round(foreground*1000)/1000,...report};
}
