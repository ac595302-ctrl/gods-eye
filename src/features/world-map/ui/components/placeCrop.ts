/** Where to crop a place photo into a box of `boxAspect` (CSS object-position). Edge detail is measured on band means:
 * each band averages a quarter of the picture across the cropped axis before neighbouring pixels are compared, so long
 * straight edges (buildings, towers, rooflines) count and random texture (foliage, water, crowds) averages away. The
 * window with the most of it wins, gently pulled toward the middle. A 96 px sample takes about a millisecond. A curated
 * banner (Wikidata P948, composed for Wikivoyage, which centre-crops it on narrow screens) keeps its centre. */
export function detailCrop(pixels:Uint8ClampedArray,width:number,height:number,imageAspect:number,boxAspect:number,curated=false){
 const horizontal=imageAspect>boxAspect;
 const keep=horizontal?boxAspect/imageAspect:imageAspect/boxAspect;
 if(keep>=.98||curated)return '50% 50%';
 const lum=new Float32Array(width*height);
 for(let i=0;i<width*height;i++)lum[i]=pixels[i*4]*.299+pixels[i*4+1]*.587+pixels[i*4+2]*.114;
 const n=horizontal?width:height,across=horizontal?height:width,line=new Float32Array(n),bands=4;
 const at=(along:number,cross:number)=>horizontal?lum[cross*width+along]:lum[along*width+cross];
 for(let band=0;band<bands;band++){
  const from=Math.floor(band*across/bands),to=Math.max(from+1,Math.floor((band+1)*across/bands));
  let previous=-1;
  for(let along=0;along<n;along++){
   let sum=0;for(let cross=from;cross<to;cross++)sum+=at(along,cross);
   const mean=sum/(to-from);
   if(previous>=0)line[along]+=Math.abs(mean-previous);
   previous=mean;
  }
 }
 const span=Math.max(1,Math.round(n*keep));
 let sum=0;for(let i=0;i<span;i++)sum+=line[i];
 let best=-1,bestStart=0;
 for(let start=0;start+span<=n;start++){
  if(start)sum+=line[start+span-1]-line[start-1];
  const centre=(start+span/2)/n,prior=1-.3*Math.abs(centre-.5)*2;
  if(sum*prior>best){best=sum*prior;bestStart=start;}
 }
 const percent=n===span?50:Math.round(bestStart/(n-span)*100);
 return horizontal?`${percent}% 50%`:`50% ${percent}%`;
}
