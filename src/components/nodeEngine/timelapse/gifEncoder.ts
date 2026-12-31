/** A streaming animated GIF writer (GIF89a). Each frame keeps its own 255-colour palette (median cut) plus one
 * transparent index; pixels the source left unchanged since the previous frame are transparent, and only the changed
 * rectangle is written. One input frame is always one GIF frame, so frame count and timing stay exact. Memory holds the
 * previous source frame and the compressed output only. */
const TRANSPARENT=255;
const BINS=32768; // 5 bits per channel

const binOf=(r:number,g:number,b:number)=>((r>>3)<<10)|((g>>3)<<5)|(b>>3);

type ColorBox={bins:number[];pixels:number;spread:number;axis:number};

/** Median cut over the colours present: returns the palette and each occupied bin's palette index. */
export function quantize(count:Uint32Array,sums:Float64Array,occupied:number[],colors=255):{palette:Uint8Array;index:Uint8Array}{
 const channel=(bin:number,axis:number)=>axis===0?bin>>10:axis===1?(bin>>5)&31:bin&31;
 const measure=(bins:number[]):ColorBox=>{
  const low=[31,31,31],high=[0,0,0];let pixels=0;
  for(const bin of bins){pixels+=count[bin];for(let axis=0;axis<3;axis++){const value=channel(bin,axis);if(value<low[axis])low[axis]=value;if(value>high[axis])high[axis]=value;}}
  // Green differences show most, blue least.
  const ranges=[(high[0]-low[0])*3,(high[1]-low[1])*4,(high[2]-low[2])*2];
  const axis=ranges[1]>=ranges[0]&&ranges[1]>=ranges[2]?1:ranges[0]>=ranges[2]?0:2;
  return {bins,pixels,spread:ranges[axis],axis};
 };
 const boxes:ColorBox[]=occupied.length?[measure(occupied)]:[];
 while(boxes.length<colors){
  let best=-1,score=0;
  for(let k=0;k<boxes.length;k++){const value=boxes[k].bins.length>1?boxes[k].spread*Math.sqrt(boxes[k].pixels):0;if(value>score){score=value;best=k;}}
  if(best<0)break;
  const {bins,pixels,axis}=boxes[best];
  bins.sort((a,b)=>channel(a,axis)-channel(b,axis)||a-b);
  let half=0,cut=1;
  for(let k=0;k<bins.length-1;k++){half+=count[bins[k]];cut=k+1;if(half>=pixels/2)break;}
  boxes.splice(best,1,measure(bins.slice(0,cut)),measure(bins.slice(cut)));
 }
 const palette=new Uint8Array(768),index=new Uint8Array(BINS);
 boxes.forEach((box,at)=>{
  let r=0,g=0,b=0;
  for(const bin of box.bins){r+=sums[bin*3];g+=sums[bin*3+1];b+=sums[bin*3+2];index[bin]=at;}
  palette[at*3]=Math.round(r/box.pixels);palette[at*3+1]=Math.round(g/box.pixels);palette[at*3+2]=Math.round(b/box.pixels);
 });
 return {palette,index};
}

/** Growable output of GIF data sub-blocks and headers. */
class ByteSink{
 private chunks:Uint8Array[]=[];private block=new Uint8Array(1<<16);private used=0;length=0;
 byte(value:number){if(this.used===this.block.length)this.flush();this.block[this.used++]=value;this.length++;}
 short(value:number){this.byte(value&255);this.byte(value>>8&255);}
 bytes(values:ArrayLike<number>){for(let i=0;i<values.length;i++)this.byte(values[i]);}
 text(value:string){for(let i=0;i<value.length;i++)this.byte(value.charCodeAt(i)&255);}
 private flush(){if(this.used){this.chunks.push(this.block.slice(0,this.used));this.used=0;}}
 take(){this.flush();const out=this.chunks;this.chunks=[];return out;}
}

/** Writes bytes as GIF sub-blocks of at most 255 bytes, ending with the zero-length block. */
function subBlocks(sink:ByteSink,data:ArrayLike<number>,length=data.length){
 for(let at=0;at<length;at+=255){const size=Math.min(255,length-at);sink.byte(size);for(let i=0;i<size;i++)sink.byte(data[at+i]);}
 sink.byte(0);
}

/** GIF's variable-width LZW over palette indices (minimum code size 8). */
class Lzw{
 private keys=new Int32Array(16384);private codes=new Int16Array(16384);private out=new Uint8Array(1<<16);
 encode(sink:ByteSink,pixels:Uint8Array){
  const CLEAR=256,END=257;
  let length=0,buffer=0,bits=0,size=9,next=END+1;
  const emit=(code:number)=>{
   buffer|=code<<bits;bits+=size;
   while(bits>=8){if(length===this.out.length){const grown=new Uint8Array(length*2);grown.set(this.out);this.out=grown;}this.out[length++]=buffer&255;buffer>>>=8;bits-=8;}
  };
  const reset=()=>{this.keys.fill(-1);size=9;next=END+1;};
  reset();emit(CLEAR);
  let prefix=pixels[0];
  for(let i=1;i<pixels.length;i++){
   const value=pixels[i],key=(prefix<<8)|value;
   let slot=(key*2654435761>>>18)&16383,found=-1;
   while(this.keys[slot]!==-1){if(this.keys[slot]===key){found=this.codes[slot];break;}slot=(slot+1)&16383;}
   if(found>=0){prefix=found;continue;}
   emit(prefix);
   if(next===4096){emit(CLEAR);reset();}
   else{if(next>=(1<<size))size++;this.keys[slot]=key;this.codes[slot]=next++;}
   prefix=value;
  }
  emit(prefix);
  // The decoder adds one entry for that last code, which can widen the end code.
  if(next<4096&&next>=(1<<size))size++;
  emit(END);
  if(bits>0){if(length===this.out.length){const grown=new Uint8Array(length+1);grown.set(this.out);this.out=grown;}this.out[length++]=buffer&255;}
  sink.byte(8);subBlocks(sink,this.out,length);
 }
}

export class GifEncoder{
 private sink=new ByteSink();private parts:Uint8Array[]=[];private lzw=new Lzw();
 private previous?:Uint8Array;private finished=false;frames=0;
 private count=new Uint32Array(BINS);private sums=new Float64Array(BINS*3);
 constructor(readonly width:number,readonly height:number,{comment,loop=true}:{comment?:string;loop?:boolean}={}){
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>4096||height>4096)throw Error('A GIF needs a size from 1 to 4096 pixels.');
  const sink=this.sink;
  sink.text('GIF89a');sink.short(width);sink.short(height);sink.bytes([0x70,0,0]);
  if(loop){sink.bytes([0x21,0xff,11]);sink.text('NETSCAPE2.0');sink.bytes([3,1,0,0,0]);}
  if(comment){const data=new TextEncoder().encode(comment);sink.bytes([0x21,0xfe]);subBlocks(sink,data);}
  this.parts.push(...sink.take());
 }
 /** `rgba` is width×height×4 bytes (alpha is ignored: composite onto the background first). */
 addFrame(rgba:Uint8Array|Uint8ClampedArray,delayHundredths:number){
  if(this.finished)throw Error('This GIF is already finished.');
  const {width,height,count,sums}=this,total=width*height;
  if(rgba.length!==total*4)throw Error(`A ${width}×${height} frame needs ${total*4} bytes.`);
  if(!Number.isInteger(delayHundredths)||delayHundredths<2||delayHundredths>65535)throw Error('A GIF frame delay is 2 to 65535 hundredths of a second.');
  const previous=this.previous,changed=new Uint8Array(total);
  let left=width,top=height,right=-1,bottom=-1;
  count.fill(0);sums.fill(0);
  const occupied:number[]=[];
  for(let pixel=0,at=0;pixel<total;pixel++,at+=4){
   const r=rgba[at],g=rgba[at+1],b=rgba[at+2];
   if(previous&&previous[pixel*3]===r&&previous[pixel*3+1]===g&&previous[pixel*3+2]===b)continue;
   changed[pixel]=1;
   const x=pixel%width,y=(pixel-x)/width;
   if(x<left)left=x;if(x>right)right=x;if(y<top)top=y;if(y>bottom)bottom=y;
   const bin=binOf(r,g,b);
   if(!count[bin]++)occupied.push(bin);
   sums[bin*3]+=r;sums[bin*3+1]+=g;sums[bin*3+2]+=b;
  }
  // Nothing changed: one transparent pixel keeps the frame and its delay.
  if(right<0){left=top=right=bottom=0;}
  const {palette,index}=quantize(count,sums,occupied.sort((a,b)=>a-b));
  const boxWidth=right-left+1,boxHeight=bottom-top+1,pixels=new Uint8Array(boxWidth*boxHeight);
  for(let y=0,at=0;y<boxHeight;y++)for(let x=0;x<boxWidth;x++,at++){
   const pixel=(top+y)*width+left+x;
   pixels[at]=changed[pixel]?index[binOf(rgba[pixel*4],rgba[pixel*4+1],rgba[pixel*4+2])]:TRANSPARENT;
  }
  const keep=previous||new Uint8Array(total*3);
  for(let pixel=0;pixel<total;pixel++){keep[pixel*3]=rgba[pixel*4];keep[pixel*3+1]=rgba[pixel*4+1];keep[pixel*3+2]=rgba[pixel*4+2];}
  this.previous=keep;
  const sink=this.sink;
  // Disposal 1 (leave in place) with the transparent index, so unchanged pixels keep showing.
  sink.bytes([0x21,0xf9,4,previous?0x05:0x04]);sink.short(delayHundredths);sink.bytes([previous?TRANSPARENT:0,0]);
  sink.byte(0x2c);sink.short(left);sink.short(top);sink.short(boxWidth);sink.short(boxHeight);sink.byte(0x87);
  sink.bytes(palette);
  this.lzw.encode(sink,pixels);
  this.parts.push(...sink.take());
  this.frames++;
 }
 /** The file as a list of parts (for a Blob). */
 finish():Uint8Array[]{
  if(this.finished)throw Error('This GIF is already finished.');
  if(!this.frames)throw Error('There are no frames to write.');
  this.finished=true;this.previous=undefined;
  this.sink.byte(0x3b);this.parts.push(...this.sink.take());
  return this.parts;
 }
}
