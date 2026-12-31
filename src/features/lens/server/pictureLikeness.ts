import {hashDistance,type LensAlignment,type LensBox} from '../contracts/lens';
import {pictureCodec} from '../../../platform/media/server/smallPicture';

/** Whether two pictures are the same picture, also when one is a smaller cut, was saved again, or had its colors changed.
 * The Mac's own reader compares what pictures show; a cut of a picture often shows something else to it (a part of one
 * photograph measured 1.01, as far as an unrelated one). This finds the place of the one in the other instead: both in
 * grey, the smaller one moved over the larger one at many sizes, and the best agreement measured. No model, no network. */
export interface Raster{width:number;height:number;grey:Float32Array;/** Mean difference of the strongest and the weakest color, 0 to 255. */chroma?:Float32Array}

const MAX_PIXELS=80_000_000;
export async function raster(picture:Uint8Array|string,edge:number,color=false):Promise<Raster|null>{
 const sharp=pictureCodec();if(!sharp)return null;
 const {data,info}=await sharp(picture,{limitInputPixels:MAX_PIXELS,animated:false}).rotate().resize(edge,edge,{fit:'inside'}).flatten({background:'#808080'}).toColourspace('srgb').removeAlpha().raw().toBuffer({resolveWithObject:true});
 const count=info.width*info.height,grey=new Float32Array(count),chroma=color?new Float32Array(count):undefined;
 for(let index=0;index<count;index++){
  const at=index*info.channels,r=data[at],g=info.channels>2?data[at+1]:r,b=info.channels>2?data[at+2]:r;
  grey[index]=r*.299+g*.587+b*.114;
  if(chroma)chroma[index]=Math.max(r,g,b)-Math.min(r,g,b);
 }
 return {width:info.width,height:info.height,grey,...(chroma?{chroma}:{})};
}
/** The same 64-bit hash as the Mac reader: each bit says whether a point is lighter than the next one in its row. */
export async function differenceHash(picture:Uint8Array|string):Promise<string>{
 const sharp=pictureCodec();if(!sharp)return '';
 const data=await sharp(picture,{limitInputPixels:MAX_PIXELS,animated:false}).rotate().flatten({background:'#808080'}).greyscale().resize(9,8,{fit:'fill'}).raw().toBuffer();
 let bits=0n;
 for(let row=0;row<8;row++)for(let column=0;column<8;column++)bits=bits<<1n|(data[row*9+column]>data[row*9+column+1]?1n:0n);
 return bits.toString(16).padStart(16,'0');
}

/** A smaller copy of one part of a raster, each point the mean of what it covers. */
function scaled(source:Raster,width:number,height:number):Raster{
 const grey=new Float32Array(width*height),sx=source.width/width,sy=source.height/height;
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const x0=Math.floor(x*sx),x1=Math.min(source.width,Math.max(x0+1,Math.round((x+1)*sx))),y0=Math.floor(y*sy),y1=Math.min(source.height,Math.max(y0+1,Math.round((y+1)*sy)));
  let sum=0;
  for(let v=y0;v<y1;v++)for(let u=x0;u<x1;u++)sum+=source.grey[v*source.width+u];
  grey[y*width+x]=sum/((x1-x0)*(y1-y0));
 }
 return {width,height,grey};
}
interface Place{score:number;x:number;y:number;width:number;height:number}
/** The best agreement (-1 to 1) of `part` inside `whole` at one size, over the given places. A flat part agrees with any
 * flat place, so one without detail is not compared. */
function slide(whole:Raster,part:Raster,fromX=0,toX=whole.width-part.width,fromY=0,toY=whole.height-part.height):Place{
 const {width,height}=part,count=width*height,best:Place={score:-1,x:0,y:0,width,height};
 let mean=0;for(const value of part.grey)mean+=value;mean/=count;
 let energy=0;const centred=part.grey.map(value=>{const centredValue=value-mean;energy+=centredValue*centredValue;return centredValue;});
 if(energy/count<49)return best;
 for(let y=Math.max(0,fromY);y<=Math.min(toY,whole.height-height);y++)for(let x=Math.max(0,fromX);x<=Math.min(toX,whole.width-width);x++){
  let sum=0,squares=0,cross=0;
  for(let row=0;row<height;row++){
   let at=(y+row)*whole.width+x,from=row*width;
   for(let column=0;column<width;column++){const value=whole.grey[at++];sum+=value;squares+=value*value;cross+=value*centred[from++];}
  }
  const spread=squares-sum*sum/count;
  if(spread<=count*9)continue;
  const score=cross/Math.sqrt(spread*energy);
  if(score>best.score){best.score=score;best.x=x;best.y=y;}
 }
 return best;
}
const SMALLEST=.3,STEP=1.09;
function inside(whole:Raster,part:Raster,sizes?:{from:number;to:number;step:number;near:Place}):Place{
 const fit=Math.min(whole.width/part.width,whole.height/part.height);
 let best:Place={score:-1,x:0,y:0,width:0,height:0};
 for(let size=sizes?sizes.to:1;size>=(sizes?sizes.from:SMALLEST);size/=sizes?.step||STEP){
  const width=Math.round(part.width*fit*Math.min(1,size)),height=Math.round(part.height*fit*Math.min(1,size));
  if(width<6||height<5||width>whole.width||height>whole.height)continue;
  const copy=scaled(part,width,height),near=sizes?.near;
  const found=near?slide(whole,copy,near.x-3,near.x+3,near.y-3,near.y+3):slide(whole,copy);
  if(found.score>best.score)best=found;
 }
 return best;
}
/** A quick first look on two very small rasters: how well the one can be placed in the other. */
export const roughAgreement=(a:Raster,b:Raster)=>Math.max(inside(a,b).score,inside(b,a).score);

/** What is left of a raster when each point's surroundings are taken away: edges and texture, without light and shade. */
function detail(source:Raster,radius=2):Float32Array{
 const {width,height,grey}=source,out=new Float32Array(width*height);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  let sum=0,count=0;
  for(let v=Math.max(0,y-radius);v<=Math.min(height-1,y+radius);v++)for(let u=Math.max(0,x-radius);u<=Math.min(width-1,x+radius);u++){sum+=grey[v*width+u];count++;}
  out[y*width+x]=grey[y*width+x]-sum/count;
 }
 return out;
}
const TILES=4;
/** How well the edges of `piece` agree with the place it was put in `whole`: overall (-1 to 1), in how many of the parts
 * that have edges (0 to 1), and over how many rows and columns of parts. Light and shade alone put a dark, soft picture on almost any other one (.90 to .97
 * between pictures that have nothing in common), and one strong line can do it for the edges; the same picture agrees
 * nearly everywhere. */
export function edgeAgreement(whole:Raster,piece:Raster,place:{x:number;y:number;width:number;height:number}):{score:number;parts:number;measured:number;spread:number}{
 const {width,height}=place,theirs=detail(scaled(piece,width,height)),every=detail(whole);
 let best={score:-1,parts:0,measured:0,spread:0};
 for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
  const cross=new Float64Array(TILES*TILES),a=new Float64Array(TILES*TILES),b=new Float64Array(TILES*TILES),count=new Float64Array(TILES*TILES);
  for(let y=1;y<height-1;y++)for(let x=1;x<width-1;x++){
   const u=place.x+x+dx,v=place.y+y+dy;if(u<0||v<0||u>=whole.width||v>=whole.height)continue;
   const tile=Math.floor(y*TILES/height)*TILES+Math.floor(x*TILES/width),one=every[v*whole.width+u],two=theirs[y*width+x];
   cross[tile]+=one*two;a[tile]+=one*one;b[tile]+=two*two;count[tile]++;
  }
  const sum=(values:Float64Array)=>values.reduce((total,value)=>total+value,0),spread=Math.sqrt(sum(a)*sum(b)),score=spread?sum(cross)/spread:0;
  if(score<=best.score)continue;
  let measured=0,agree=0;const rows=new Set<number>(),columns=new Set<number>();
  for(let tile=0;tile<TILES*TILES;tile++)if(count[tile]&&Math.max(a[tile],b[tile])/count[tile]>=EDGE){measured++;const both=Math.sqrt(a[tile]*b[tile]);if(both&&cross[tile]/both>=.5){agree++;rows.add(Math.floor(tile/TILES));columns.add(tile%TILES);}}
  best={score,parts:measured?agree/measured:0,measured,spread:Math.min(rows.size,columns.size)};
 }
 return best;
}
/** Mean square of a part's edges, in grey levels, from which it says something: less is the noise of a compressed file. */
const EDGE=4;
/** Measured on 170 pictures (21 Dec 2026). Of the copies that agree in light and shade, these pass: 160 of 165 recompressed or
 * greyed, 160 of 164 darkened, 151 of 163 cuts. Of 14,365 pairs of a dark, blurred picture and another one, 575 agreed
 * in light and shade and 1 passes. Without the spread 12 passed: one hard line down the middle of two pictures is
 * enough for the other two. A true copy that fails here can still be listed by the Mac reader's own distance. */
const SAME_EDGES=.55,SAME_PARTS=.72,SAME_SPREAD=3;

const COARSE=44,FINE=128,AGREES=.9;
const unit=(place:Place,whole:Raster):LensBox=>[place.x/whole.width,place.y/whole.height,place.width/whole.width,place.height/whole.height].map(value=>Math.round(value*10_000)/10_000) as unknown as LensBox;
function meanOf(values:Float32Array,width:number,[x,y,w,h]:LensBox,height:number){
 let sum=0,count=0;
 for(let row=Math.floor(y*height);row<Math.min(height,Math.ceil((y+h)*height));row++)for(let column=Math.floor(x*width);column<Math.min(width,Math.ceil((x+w)*width));column++){sum+=values[row*width+column];count++;}
 return count?sum/count:0;
}
export const ALIGN_EDGE=FINE;
/** `yours` and `kept` as rasters of ALIGN_EDGE with color. Null: not the same picture. */
export function alignPictures(yours:Raster,kept:Raster):LensAlignment|null{
 const small=(value:Raster)=>{const by=COARSE/Math.max(value.width,value.height);return by>=1?value:scaled(value,Math.max(1,Math.round(value.width*by)),Math.max(1,Math.round(value.height*by)));};
 const a=small(yours),b=small(kept),cut=inside(a,b),part=inside(b,a),keptInside=cut.score>=part.score,rough=keptInside?cut:part;
 if(rough.score<.72)return null;
 const [whole,piece,wholeSmall]=keptInside?[yours,kept,a]:[kept,yours,b],by=whole.width/wholeSmall.width,fit=Math.min(wholeSmall.width/(keptInside?b:a).width,wholeSmall.height/(keptInside?b:a).height),size=rough.width/((keptInside?b:a).width*fit);
 const near={...rough,x:Math.round(rough.x*by),y:Math.round(rough.y*by)};
 const fine=inside(whole,piece,{from:Math.max(SMALLEST*.9,size/1.1),to:Math.min(1,size*1.1),step:1.02,near});
 if(fine.score<AGREES)return null;
 const edges=edgeAgreement(whole,piece,fine);
 if(edges.score<SAME_EDGES||edges.parts<SAME_PARTS||edges.spread<SAME_SPREAD)return null;
 const box=unit(fine,whole),covers=box[2]*box[3]>=.93,yourBox:LensBox=keptInside&&!covers?box:[0,0,1,1],keptBox:LensBox=!keptInside&&!covers?box:[0,0,1,1];
 const yourColor=meanOf(yours.chroma!,yours.width,yourBox,yours.height),keptColor=meanOf(kept.chroma!,kept.width,keptBox,kept.height),light=Math.abs(meanOf(yours.grey,yours.width,yourBox,yours.height)-meanOf(kept.grey,kept.width,keptBox,kept.height));
 const colors=keptColor<5&&yourColor>=9?'removed':yourColor<5&&keptColor>=9?'added':keptColor>yourColor*1.6+6||yourColor>keptColor*1.6+6||light>26?'changed':undefined;
 return {kind:covers?'whole':keptInside?'cut':'part',box:covers?[0,0,1,1]:box,...(colors?{colors}:{})};
}
/** What is kept of a picture for the first look through many. */
export const THUMB_EDGE=24;
export const hashesAgree=(a:string,b:string)=>(hashDistance(a,b)??64)<=5;
