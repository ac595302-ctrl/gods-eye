import assert from 'node:assert/strict';
import {GifEncoder} from '../src/components/nodeEngine/timelapse/gifEncoder';

// An independent GIF89a reader, written from the specification and sharing no code with the encoder: it walks the
// blocks, undoes the LZW, applies each frame's rectangle over the canvas (disposal 1, transparent index) and returns
// what a viewer would see after every frame.
function decodeGif(bytes:Uint8Array){
 let at=0;
 const byte=()=>{assert.ok(at<bytes.length,'the file ends early');return bytes[at++];};
 const short=()=>byte()|(byte()<<8);
 const text=(n:number)=>String.fromCharCode(...Array.from({length:n},byte));
 assert.equal(text(6),'GIF89a');
 const width=short(),height=short(),packed=byte();byte();byte();
 assert.equal(packed&0x80,0,'no global colour table');
 const blocks=()=>{const out:number[]=[];for(let size=byte();size;size=byte())for(let i=0;i<size;i++)out.push(byte());return out;};
 const canvas=new Uint8Array(width*height*3),frames:Array<{delay:number;pixels:Uint8Array;rect:number[]}>=[];
 let delay=0,transparent=-1,loops:number|null=null,comment='';
 for(;;){
  const intro=byte();
  if(intro===0x3b)break;
  if(intro===0x21){
   const label=byte();
   if(label===0xf9){assert.equal(byte(),4);const flags=byte();delay=short();const index=byte();transparent=flags&1?index:-1;assert.equal((flags>>2)&7,1,'frames stay in place');assert.equal(byte(),0);}
   else if(label===0xff){assert.equal(byte(),11);assert.equal(text(11),'NETSCAPE2.0');const data=blocks();loops=data[1]|(data[2]<<8);}
   else if(label===0xfe)comment=new TextDecoder().decode(Uint8Array.from(blocks()));
   else assert.fail(`unexpected extension ${label}`);
   continue;
  }
  assert.equal(intro,0x2c,'an image descriptor');
  const left=short(),top=short(),w=short(),h=short(),flags=byte();
  assert.ok(left+w<=width&&top+h<=height,'the rectangle is inside the screen');
  assert.equal(flags&0x80,0x80,'a local colour table');
  const table=Array.from({length:3*(2<<(flags&7))},byte);
  const minimum=byte(),data=blocks();
  const clear=1<<minimum,end=clear+1;
  let size=minimum+1,buffer=0,bits=0,cursor=0,previous:number[]|null=null;
  let dictionary:number[][]=[];
  const reset=()=>{dictionary=Array.from({length:clear+2},(_,i)=>i<clear?[i]:[]);size=minimum+1;previous=null;};
  const read=()=>{while(bits<size){assert.ok(cursor<data.length,'LZW data ends before the end code');buffer|=data[cursor++]<<bits;bits+=8;}const code=buffer&((1<<size)-1);buffer>>>=size;bits-=size;return code;};
  const out:number[]=[];
  reset();
  for(;;){
   const code=read();
   if(code===clear){reset();continue;}
   if(code===end)break;
   let entry:number[];
   if(code<dictionary.length)entry=dictionary[code];
   else{assert.equal(code,dictionary.length,'a code beyond the dictionary');assert.ok(previous);entry=[...previous!,previous![0]];}
   for(const value of entry)out.push(value);
   if(previous&&dictionary.length<4096){dictionary.push([...previous,entry[0]]);if(dictionary.length===(1<<size)&&size<12)size++;}
   previous=entry;
  }
  assert.equal(cursor,data.length,'no bytes after the end code');
  assert.equal(out.length,w*h,'one index per pixel of the rectangle');
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const index=out[y*w+x];if(index===transparent)continue;const to=((top+y)*width+left+x)*3;canvas[to]=table[index*3];canvas[to+1]=table[index*3+1];canvas[to+2]=table[index*3+2];}
  frames.push({delay,pixels:canvas.slice(),rect:[left,top,w,h]});
 }
 assert.equal(at,bytes.length,'nothing after the trailer');
 return {width,height,loops,comment,frames};
}
const join=(parts:Uint8Array[])=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0;for(const p of parts){out.set(p,at);at+=p.length;}return out;};
const frame=(width:number,height:number,color:(x:number,y:number)=>[number,number,number])=>{const rgba=new Uint8ClampedArray(width*height*4);for(let y=0;y<height;y++)for(let x=0;x<width;x++){const [r,g,b]=color(x,y),at=(y*width+x)*4;rgba.set([r,g,b,255],at);}return rgba;};

// Flat colours far apart: decoded frames are exact, the second frame writes only its changed square, and an unchanged
// frame still counts, with its own delay.
{
 const width=64,height=48;
 const background:[number,number,number]=[7,17,28],red:[number,number,number]=[232,40,40],green:[number,number,number]=[40,200,90];
 const frames=[
  frame(width,height,(x,y)=>x<8&&y<8?red:background),
  frame(width,height,(x,y)=>x<8&&y<8?red:x>=20&&x<30&&y>=10&&y<16?green:background),
 ];
 frames.push(frames[1].slice());
 frames.push(frame(width,height,()=>background));
 const gif=new GifEncoder(width,height,{comment:'derived · {"construct":"x"}'});
 const delays=[10,4,4,150];
 frames.forEach((pixels,i)=>gif.addFrame(pixels,delays[i]));
 const decoded=decodeGif(join(gif.finish()));
 assert.deepEqual([decoded.width,decoded.height,decoded.loops],[64,48,0],'size and endless loop');
 assert.equal(decoded.comment,'derived · {"construct":"x"}');
 assert.equal(decoded.frames.length,4,'one GIF frame per input frame, unchanged ones included');
 assert.deepEqual(decoded.frames.map(f=>f.delay),delays);
 decoded.frames.forEach((got,i)=>{for(let p=0;p<width*height;p++)assert.deepEqual([...got.pixels.subarray(p*3,p*3+3)],[...frames[i].subarray(p*4,p*4+3)],`frame ${i} pixel ${p}`);});
 assert.deepEqual(decoded.frames[0].rect,[0,0,64,48]);
 assert.deepEqual(decoded.frames[1].rect,[20,10,10,6],'only the changed rectangle');
 assert.deepEqual(decoded.frames[2].rect,[0,0,1,1],'an identical frame is one transparent pixel');
}

// Noise forces LZW past its 4,096-code limit (clear codes) and past 255 colours (quantisation): the stream still
// decodes to one index per pixel, and every colour lands close to its source.
{
 const width=200,height=150;let seed=7;const random=()=>(seed=(seed*1103515245+12345)>>>0)>>>16;
 const noisy=frame(width,height,()=>[random()&255,random()&255,random()&255]);
 const smooth=frame(width,height,(x,y)=>[Math.round(x/(width-1)*255),Math.round(y/(height-1)*255),128]);
 const gif=new GifEncoder(width,height);gif.addFrame(noisy,5);gif.addFrame(smooth,5);
 const decoded=decodeGif(join(gif.finish()));
 assert.equal(decoded.frames.length,2);
 const error=(a:Uint8Array,b:Uint8ClampedArray)=>{let sum=0;for(let p=0;p<width*height;p++)for(let c=0;c<3;c++)sum+=Math.abs(a[p*3+c]-b[p*4+c]);return sum/(width*height*3);};
 assert.ok(error(decoded.frames[0].pixels,noisy)<22,`noise mean error ${error(decoded.frames[0].pixels,noisy)}`);
 assert.ok(error(decoded.frames[1].pixels,smooth)<7,`gradient mean error ${error(decoded.frames[1].pixels,smooth)}`);
}

// Every LZW width boundary: runs of increasing length with few colours, in several sizes.
for(const [width,height] of [[1,1],[2,1],[17,3],[255,2],[256,17],[511,9],[97,61]]){
 const pixels=frame(width,height,(x,y)=>((x*7+y*13+((x*y)%11))%5<2?[255,255,255]:[(x%3)*100,(y%4)*60,20]));
 const gif=new GifEncoder(width,height,{loop:false});gif.addFrame(pixels,4);
 const decoded=decodeGif(join(gif.finish()));
 assert.equal(decoded.loops,null);
 for(let p=0;p<width*height;p++)assert.deepEqual([...decoded.frames[0].pixels.subarray(p*3,p*3+3)],[...pixels.subarray(p*4,p*4+3)],`${width}×${height} pixel ${p}`);
}

assert.throws(()=>new GifEncoder(8,8).finish(),/no frames/);
assert.throws(()=>new GifEncoder(8,8).addFrame(new Uint8Array(4),5),/needs 256 bytes/);
assert.throws(()=>new GifEncoder(1,1).addFrame(new Uint8Array(4),1),/2 to 65535/);
console.log('nodeTimelapseGif: ok');
