/** A small ISO base media (MP4) writer for one H.264 video track: ftyp, moov (before the data, so players start at
 * once) and mdat. Samples are the length-prefixed NAL units WebCodecs gives with `avc: {format: 'avc'}`; `avcC` is the
 * encoder's decoder configuration record. The movie timescale equals the track's, so durations are exact integers.
 * Creation times are zero: the same frames give the same file. */
export type Mp4Sample={data:Uint8Array;
 /** Presentation time in timescale units. */
 time:number;key:boolean};
export type Mp4ColorSpace={primaries?:string|null;transfer?:string|null;matrix?:string|null;fullRange?:boolean|null};
export type Mp4Track={width:number;height:number;timescale:number;
 /** Duration of every sample (a constant frame rate). */
 delta:number;avcC:Uint8Array;color?:Mp4ColorSpace;title?:string;comment?:string};

const bytes=(...values:number[])=>Uint8Array.from(values);
const u16=(value:number)=>bytes(value>>>8&255,value&255);
const u32=(value:number)=>bytes(value>>>24&255,value>>>16&255,value>>>8&255,value&255);
const ascii=(value:string)=>Uint8Array.from(value,char=>char.charCodeAt(0)&255);
const utf8=(value:string)=>new TextEncoder().encode(value);
const zeros=(count:number)=>new Uint8Array(count);
export function concatBytes(parts:readonly Uint8Array[]){
 const out=new Uint8Array(parts.reduce((sum,part)=>sum+part.length,0));let at=0;
 for(const part of parts){out.set(part,at);at+=part.length;}return out;
}
const box=(type:string|Uint8Array,...payload:Uint8Array[])=>{const body=concatBytes(payload);return concatBytes([u32(8+body.length),typeof type==='string'?ascii(type):type,body]);};
const full=(type:string,version:number,flags:number,...payload:Uint8Array[])=>box(type,bytes(version,flags>>>16&255,flags>>>8&255,flags&255),...payload);
const MATRIX=concatBytes([u32(0x00010000),u32(0),u32(0),u32(0),u32(0x00010000),u32(0),u32(0),u32(0),u32(0x40000000)]);

const PRIMARIES:Record<string,number>={bt709:1,bt470bg:5,smpte170m:6,bt2020:9,smpte432:12};
const TRANSFER:Record<string,number>={bt709:1,smpte170m:6,'iec61966-2-1':13,linear:8,pq:16,hlg:18};
const MATRICES:Record<string,number>={rgb:0,bt709:1,bt470bg:5,smpte170m:6,'bt2020-ncl':9};

function sampleTable(track:Mp4Track,samples:readonly Mp4Sample[],dataStart:number){
 const description=full('stsd',0,0,u32(1),box('avc1',zeros(6),u16(1),zeros(16),u16(track.width),u16(track.height),u32(0x00480000),u32(0x00480000),u32(0),u16(1),zeros(32),u16(24),u16(0xffff),
  box('avcC',track.avcC),
  ...(track.color&&PRIMARIES[track.color.primaries||'']&&TRANSFER[track.color.transfer||'']&&MATRICES[track.color.matrix||'']!==undefined
   ?[box('colr',ascii('nclx'),u16(PRIMARIES[track.color.primaries!]),u16(TRANSFER[track.color.transfer!]),u16(MATRICES[track.color.matrix!]),bytes(track.color.fullRange?128:0))]:[])));
 // Decode order is the sample order; a reordering encoder needs composition offsets (signed, version 1).
 const offsets=samples.map((sample,index)=>sample.time-index*track.delta);
 const runs:Array<[number,number]>=[];
 for(const offset of offsets){const last=runs.at(-1);if(last&&last[1]===offset)last[0]++;else runs.push([1,offset]);}
 const keys=samples.flatMap((sample,index)=>sample.key?[index+1]:[]);
 return box('stbl',description,
  full('stts',0,0,u32(1),u32(samples.length),u32(track.delta)),
  ...(offsets.some(Boolean)?[full('ctts',1,0,u32(runs.length),...runs.flatMap(([count,offset])=>[u32(count),u32(offset>>>0)]))]:[]),
  full('stss',0,0,u32(keys.length),...keys.map(u32)),
  full('stsc',0,0,u32(1),u32(1),u32(samples.length),u32(1)),
  full('stsz',0,0,u32(0),u32(samples.length),...samples.map(sample=>u32(sample.data.length))),
  full('stco',0,0,u32(1),u32(dataStart)));
}

/** iTunes-style metadata, which common players and ffprobe read as title and comment. */
function userData(track:Mp4Track){
 const tag=(name:Uint8Array,value:string)=>box(name,box('data',u32(1),u32(0),utf8(value)));
 const items=[...(track.title?[tag(bytes(0xa9,0x6e,0x61,0x6d),track.title)]:[]),...(track.comment?[tag(bytes(0xa9,0x63,0x6d,0x74),track.comment)]:[]),tag(bytes(0xa9,0x74,0x6f,0x6f),"God's Eye Node Engine")];
 return box('udta',full('meta',0,0,full('hdlr',0,0,u32(0),ascii('mdir'),ascii('appl'),zeros(9)),box('ilst',...items)));
}

function movie(track:Mp4Track,samples:readonly Mp4Sample[],dataStart:number){
 const duration=samples.length*track.delta;
 return box('moov',
  full('mvhd',0,0,u32(0),u32(0),u32(track.timescale),u32(duration),u32(0x00010000),u16(0x0100),zeros(10),MATRIX,zeros(24),u32(2)),
  box('trak',
   full('tkhd',0,3,u32(0),u32(0),u32(1),u32(0),u32(duration),zeros(8),u16(0),u16(0),u16(0),u16(0),MATRIX,u32(track.width*65536),u32(track.height*65536)),
   box('mdia',
    full('mdhd',0,0,u32(0),u32(0),u32(track.timescale),u32(duration),u16(0x55c4),u16(0)),
    full('hdlr',0,0,u32(0),ascii('vide'),zeros(12),ascii('VideoHandler\0')),
    box('minf',full('vmhd',0,1,zeros(8)),box('dinf',full('dref',0,0,u32(1),full('url ',0,1))),sampleTable(track,samples,dataStart)))),
  userData(track));
}

/** The whole file as a list of parts, so a long clip is never copied into one buffer before it becomes a Blob. */
export function muxMp4(track:Mp4Track,samples:readonly Mp4Sample[]):Uint8Array[]{
 if(!samples.length)throw Error('There are no video frames to write.');
 if(!samples[0].key)throw Error('The first video frame must be a key frame.');
 if(!track.avcC.length)throw Error('The encoder gave no decoder configuration.');
 const size=samples.reduce((sum,sample)=>sum+sample.data.length,0);
 if(size>0xfffff000)throw Error('The video is over 4 GB. Choose a shorter or smaller timelapse.');
 const ftyp=box('ftyp',ascii('isom'),u32(0x200),ascii('isom'),ascii('iso2'),ascii('avc1'),ascii('mp41'));
 // The movie box's size does not depend on the offset it holds: measure it first, then write the real offset.
 const dataStart=ftyp.length+movie(track,samples,0).length+8;
 return [ftyp,movie(track,samples,dataStart),concatBytes([u32(8+size),ascii('mdat')]),...samples.map(sample=>sample.data)];
}
