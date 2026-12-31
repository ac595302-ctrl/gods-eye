import assert from 'node:assert/strict';
import {muxMp4} from '../src/components/nodeEngine/timelapse/mp4Muxer';
import {h264Codecs} from '../src/components/nodeEngine/timelapse/mp4Encoder';

// An independent box walk over the written file (ISO/IEC 14496-12): structure, sample count, durations, key frames,
// sample bytes at the offsets the tables give, and the provenance comment.
type Box={type:string;start:number;body:Uint8Array;offset:number};
function boxes(data:Uint8Array,offset=0):Box[]{
 const out:Box[]=[];let at=0;
 while(at<data.length){const view=new DataView(data.buffer,data.byteOffset+at),size=view.getUint32(0),type=String.fromCharCode(...data.subarray(at+4,at+8));
  assert.ok(size>=8&&at+size<=data.length,`box ${type} has a sound size`);out.push({type,start:offset+at,offset:offset+at+8,body:data.subarray(at+8,at+size)});at+=size;}
 return out;
}
const one=(list:Box[],type:string)=>{const found=list.filter(box=>box.type===type);assert.equal(found.length,1,`exactly one ${type}`);return found[0];};
const u32=(data:Uint8Array,at:number)=>new DataView(data.buffer,data.byteOffset+at).getUint32(0);
const u16=(data:Uint8Array,at:number)=>new DataView(data.buffer,data.byteOffset+at).getUint16(0);

const fps=30,frames=90,timescale=fps*1000;
const samples=Array.from({length:frames},(_,i)=>({data:Uint8Array.from({length:20+(i%7)*3},(_,k)=>(i*31+k)&255),time:i*1000,key:i%60===0}));
const avcC=Uint8Array.from([1,0x64,0,0x1f,0xff,0xe1,0,2,0x67,0x64,1,0,2,0x68,0xee]);
const parts=muxMp4({width:1280,height:720,timescale,delta:1000,avcC,title:'Mug – arrangements',comment:'{"schema":"gods-eye.timelapse/v1"}',color:{primaries:'bt709',transfer:'bt709',matrix:'bt709',fullRange:false}},samples);
const file=Uint8Array.from(Buffer.concat(parts));

const top=boxes(file);
assert.deepEqual(top.map(box=>box.type),['ftyp','moov','mdat'],'the movie box comes before the data');
assert.equal(String.fromCharCode(...top[0].body.subarray(0,4)),'isom');
const moov=boxes(top[1].body,top[1].offset);
const mvhd=one(moov,'mvhd').body;
assert.equal(u32(mvhd,12),timescale);assert.equal(u32(mvhd,16),frames*1000,'3 seconds exactly');
const trak=boxes(one(moov,'trak').body),tkhd=one(trak,'tkhd').body;
assert.equal(u32(tkhd,20),frames*1000);assert.equal(u32(tkhd,76)/65536,1280);assert.equal(u32(tkhd,80)/65536,720);
const mdia=boxes(one(trak,'mdia').body),mdhd=one(mdia,'mdhd').body;
assert.equal(u32(mdhd,12),timescale);assert.equal(u32(mdhd,16),frames*1000);
assert.equal(String.fromCharCode(...one(mdia,'hdlr').body.subarray(8,12)),'vide');
const minf=boxes(one(mdia,'minf').body);one(minf,'vmhd');one(minf,'dinf');
const stbl=boxes(one(minf,'stbl').body);
const stsd=one(stbl,'stsd').body;
assert.equal(u32(stsd,4),1);
const entry=boxes(stsd.subarray(8))[0];
assert.equal(entry.type,'avc1');assert.equal(u16(entry.body,24),1280);assert.equal(u16(entry.body,26),720);
const extensions=boxes(entry.body.subarray(78));
assert.deepEqual([...one(extensions,'avcC').body],[...avcC]);
const colr=one(extensions,'colr').body;
assert.deepEqual([String.fromCharCode(...colr.subarray(0,4)),u16(colr,4),u16(colr,6),u16(colr,8),colr[10]],['nclx',1,1,1,0]);
const stts=one(stbl,'stts').body;
assert.deepEqual([u32(stts,4),u32(stts,8),u32(stts,12)],[1,frames,1000],'every frame lasts exactly one thirtieth of a second');
assert.ok(!stbl.some(box=>box.type==='ctts'),'no composition offsets when frames are in order');
const stss=one(stbl,'stss').body;
assert.deepEqual(Array.from({length:u32(stss,4)},(_,i)=>u32(stss,8+i*4)),[1,61]);
const stsz=one(stbl,'stsz').body;
assert.equal(u32(stsz,8),frames,'sample count');
const sizes=Array.from({length:frames},(_,i)=>u32(stsz,12+i*4));
assert.deepEqual(sizes,samples.map(sample=>sample.data.length));
const stsc=one(stbl,'stsc').body;
assert.deepEqual([u32(stsc,4),u32(stsc,8),u32(stsc,12),u32(stsc,16)],[1,1,frames,1]);
const stco=one(stbl,'stco').body;
assert.equal(u32(stco,4),1);
let at=u32(stco,8);
assert.equal(at,top[2].offset,'the chunk starts at the first byte of mdat');
for(const sample of samples){assert.deepEqual([...file.subarray(at,at+sample.data.length)],[...sample.data]);at+=sample.data.length;}
assert.equal(at,file.length);
const udta=boxes(one(moov,'udta').body),meta=one(udta,'meta').body,metadata=boxes(meta.subarray(4));
const items=boxes(one(metadata,'ilst').body);
const read=(type:string)=>new TextDecoder().decode(boxes(items.find(item=>item.type===type)!.body)[0].body.subarray(8));
assert.equal(read('\xa9nam'),'Mug – arrangements');
assert.equal(read('\xa9cmt'),'{"schema":"gods-eye.timelapse/v1"}');

// A reordering encoder (presentation order differs from decode order) gets signed composition offsets.
{
 const reordered=[0,3,1,2].map((time,i)=>({data:Uint8Array.of(i),time:time*1000,key:i===0}));
 const out=Uint8Array.from(Buffer.concat(muxMp4({width:64,height:64,timescale,delta:1000,avcC},reordered)));
 const table=boxes(one(boxes(one(boxes(one(boxes(one(boxes(one(boxes(out),'moov').body),'trak').body),'mdia').body),'minf').body),'stbl').body);
 const ctts=one(table,'ctts').body;
 assert.equal(ctts[0],1,'version 1 allows negative offsets');
 const runs=Array.from({length:u32(ctts,4)},(_,i)=>[u32(ctts,8+i*8),u32(ctts,12+i*8)|0]);
 assert.deepEqual(runs.flatMap(([count,offset])=>Array(count).fill(offset)),[0,2000,-1000,-1000]);
}

assert.throws(()=>muxMp4({width:64,height:64,timescale,delta:1000,avcC},[]),/no video frames/);
assert.throws(()=>muxMp4({width:64,height:64,timescale,delta:1000,avcC},[{data:Uint8Array.of(1),time:0,key:false}]),/key frame/);
// H.264 level from macroblock rate: 720p30 is level 3.1, 1080p30 4.0, 1080p60 4.2; beyond 5.1 there is none.
assert.equal(h264Codecs(1280,720,30)[0],'avc1.64001f');
assert.equal(h264Codecs(1920,1080,30)[0],'avc1.640028');
assert.equal(h264Codecs(1920,1080,60)[0],'avc1.64002a');
assert.deepEqual(h264Codecs(8192,8192,60),[]);
console.log('nodeTimelapseMp4: ok');
