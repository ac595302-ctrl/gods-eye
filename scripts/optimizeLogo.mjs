import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { inflateSync, deflateSync } from 'node:zlib';

const signature = Buffer.from([137,80,78,71,13,10,26,10]);
const crcTable = Array.from({length:256}, (_,n) => {
  let c=n; for(let i=0;i<8;i++) c=(c&1)?0xedb88320^(c>>>1):c>>>1; return c>>>0;
});
function chunk(type, data) {
  const body=Buffer.concat([Buffer.from(type),data]), out=Buffer.alloc(data.length+12);
  out.writeUInt32BE(data.length); body.copy(out,4);
  let crc=0xffffffff; for(const byte of body) crc=crcTable[(crc^byte)&255]^(crc>>>8);
  out.writeUInt32BE((crc^0xffffffff)>>>0,out.length-4); return out;
}
const paeth=(a,b,c)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
function decode(png) {
  if(!png.subarray(0,8).equals(signature)) throw Error('Not PNG');
  let at=8,header,blocks=[],metadata=[];
  while(at<png.length){const n=png.readUInt32BE(at),t=png.toString('ascii',at+4,at+8),data=png.subarray(at+8,at+8+n);if(t==='IHDR')header=Buffer.from(data);else if(t==='IDAT')blocks.push(data);else if(t!=='IEND')metadata.push({t,data});at+=n+12;}
  if(!header||header[8]!==8||header[9]!==6||header[12]!==0)throw Error('Optimizer requires non-interlaced 8-bit RGBA');
  const width=header.readUInt32BE(0),height=header.readUInt32BE(4),stride=width*4,raw=inflateSync(Buffer.concat(blocks)),pixels=Buffer.alloc(stride*height);
  for(let y=0;y<height;y++){const f=raw[y*(stride+1)];if(f>4)throw Error('Invalid PNG filter');for(let x=0;x<stride;x++){const a=x>=4?pixels[y*stride+x-4]:0,b=y?pixels[(y-1)*stride+x]:0,c=y&&x>=4?pixels[(y-1)*stride+x-4]:0;const predictor=[0,a,b,Math.floor((a+b)/2),paeth(a,b,c)][f];pixels[y*stride+x]=(raw[y*(stride+1)+1+x]+predictor)&255;}}
  return {header,metadata,width,height,pixels};
}
function encode(image) {
  const {width,height,pixels,metadata=[]}=image,stride=width*4,raw=Buffer.alloc((stride+1)*height);
  for(let y=0;y<height;y++){
    let best,score=Infinity,bestFilter=0;
    for(let f=0;f<5;f++){const row=Buffer.alloc(stride);let cost=0;
      for(let x=0;x<stride;x++){const a=x>=4?pixels[y*stride+x-4]:0,b=y?pixels[(y-1)*stride+x]:0,c=y&&x>=4?pixels[(y-1)*stride+x-4]:0;const p=[0,a,b,Math.floor((a+b)/2),paeth(a,b,c)][f];const v=(pixels[y*stride+x]-p)&255;row[x]=v;cost+=Math.min(v,256-v);}
      if(cost<score){score=cost;best=row;bestFilter=f;}
    }
    raw[y*(stride+1)]=bestFilter;best.copy(raw,y*(stride+1)+1);
  }
  const header=Buffer.from(image.header);header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);
  let data=deflateSync(raw,{level:9});
  for(let strategy=1;strategy<=4;strategy++){const candidate=deflateSync(raw,{level:9,strategy});if(candidate.length<data.length)data=candidate;}
  return Buffer.concat([signature,chunk('IHDR',header),...metadata.map(({t,data})=>chunk(t,data)),chunk('IDAT',data),chunk('IEND',Buffer.alloc(0))]);
}
// Integer-ratio premultiplied-alpha area resampling. Original full resolution is retained.
function resize(image,size){
  if(image.width!==image.height||image.width%size)throw Error('Only exact-ratio square variants supported');
  const scale=image.width/size,pixels=Buffer.alloc(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    let alpha=0,r=0,g=0,b=0;
    for(let dy=0;dy<scale;dy++)for(let dx=0;dx<scale;dx++){const i=((y*scale+dy)*image.width+x*scale+dx)*4,a=image.pixels[i+3];alpha+=a;r+=image.pixels[i]*a;g+=image.pixels[i+1]*a;b+=image.pixels[i+2]*a;}
    const i=(y*size+x)*4;pixels[i]=alpha?Math.round(r/alpha):0;pixels[i+1]=alpha?Math.round(g/alpha):0;pixels[i+2]=alpha?Math.round(b/alpha):0;pixels[i+3]=Math.round(alpha/(scale*scale));
  }
  return {...image,width:size,height:size,pixels};
}

const filename=path.resolve(process.argv[2]||'public/logo.png'),original=fs.readFileSync(filename),image=decode(original),optimized=encode(image);
if(!decode(optimized).pixels.equals(image.pixels))throw Error('Lossless pixel equality failed');
if(optimized.length<original.length)fs.writeFileSync(filename,optimized);
const outputs=[];
for(const size of [64,128,256,512]){const data=encode(resize(image,size)),target=path.join(path.dirname(filename),`logo-${size}.png`);fs.writeFileSync(target,data);outputs.push({size,bytes:data.length});}
console.log(JSON.stringify({originalBytes:original.length,optimizedBytes:Math.min(optimized.length,original.length),pixelSha256:crypto.createHash('sha256').update(image.pixels).digest('hex'),outputs},null,2));
