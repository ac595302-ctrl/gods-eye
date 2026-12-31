import {muxMp4,type Mp4ColorSpace,type Mp4Sample} from './mp4Muxer';

/** H.264 in MP4 with the browser's own encoder (WebCodecs; hardware accelerated where the system has it). Frames are
 * fed one at a time with back-pressure, so memory holds a few raw frames and the compressed samples only. Electron
 * ships WebCodecs, so no real-time MediaRecorder path is used: it could not keep an exact frame count. */

/** H.264 levels (level_idc, macroblocks per second, macroblocks per frame), smallest first. */
const LEVELS:Array<[number,number,number]>=[[30,40500,1620],[31,108000,3600],[32,216000,5120],[40,245760,8192],[42,522240,8704],[50,589824,22080],[51,983040,36864]];
export function h264Codecs(width:number,height:number,fps:number):string[]{
 const macroblocks=Math.ceil(width/16)*Math.ceil(height/16),level=LEVELS.find(([,rate,size])=>macroblocks<=size&&macroblocks*fps<=rate);
 if(!level)return [];
 const hex=level[0].toString(16).padStart(2,'0');
 // High, then Main, then Constrained Baseline.
 return [`avc1.6400${hex}`,`avc1.4d00${hex}`,`avc1.42e0${hex}`];
}
export const mp4Bitrate=(width:number,height:number,fps:number)=>Math.round(Math.min(40e6,Math.max(1.5e6,width*height*fps*.14)));

export async function mp4Config(width:number,height:number,fps:number):Promise<VideoEncoderConfig|null>{
 if(typeof VideoEncoder==='undefined'||typeof VideoFrame==='undefined'||width%2||height%2)return null;
 for(const codec of h264Codecs(width,height,fps)){
  const config:VideoEncoderConfig={codec,width,height,framerate:fps,bitrate:mp4Bitrate(width,height,fps),bitrateMode:'variable',latencyMode:'quality',avc:{format:'avc'}};
  try{if((await VideoEncoder.isConfigSupported(config)).supported)return config;}catch{/* an unknown codec string: try the next */}
 }
 return null;
}

export class Mp4Writer{
 private encoder:VideoEncoder;private samples:Mp4Sample[]=[];private description?:Uint8Array;private color?:Mp4ColorSpace;private failure?:Error;private sent=0;
 private readonly timescale:number;
 constructor(private config:VideoEncoderConfig,private fps:number){
  this.timescale=fps*1000;
  this.encoder=new VideoEncoder({
   output:(chunk,metadata)=>{
    const data=new Uint8Array(chunk.byteLength);chunk.copyTo(data);
    // The frame index from the microsecond timestamp, so the container's times are exact multiples of one frame.
    this.samples.push({data,time:Math.round(chunk.timestamp*fps/1e6)*1000,key:chunk.type==='key'});
    const decoder=metadata?.decoderConfig;
    if(decoder?.description){const source=decoder.description;this.description=new Uint8Array(ArrayBuffer.isView(source)?source.buffer.slice(source.byteOffset,source.byteOffset+source.byteLength):source.slice(0));}
    if(decoder?.colorSpace)this.color=decoder.colorSpace as Mp4ColorSpace;
   },
   error:error=>{this.failure=error;},
  });
  this.encoder.configure(config);
 }
 private check(){if(this.failure)throw Error(`The video encoder stopped: ${this.failure.message}`);}
 private drain(){
  return new Promise<void>(resolve=>{const done=()=>{clearTimeout(timer);this.encoder.removeEventListener('dequeue',done);resolve();};const timer=setTimeout(done,100);this.encoder.addEventListener('dequeue',done);});
 }
 /** Adds the next frame, taken from `source` now. A key frame every two seconds keeps the file seekable. */
 async add(source:CanvasImageSource,signal?:AbortSignal){
  this.check();
  while(this.encoder.encodeQueueSize>3){signal?.throwIfAborted();await this.drain();this.check();}
  const index=this.sent++,frame=new VideoFrame(source,{timestamp:Math.round(index*1e6/this.fps),duration:Math.round(1e6/this.fps)});
  try{this.encoder.encode(frame,{keyFrame:index%(this.fps*2)===0});}finally{frame.close();}
 }
 async finish(metadata:{title?:string;comment?:string}):Promise<Blob>{
  this.check();await this.encoder.flush();this.check();
  if(this.samples.length!==this.sent)throw Error(`The video encoder returned ${this.samples.length} of ${this.sent} frames. No file was written.`);
  if(!this.description)throw Error('The video encoder gave no decoder configuration. No file was written.');
  const parts=muxMp4({width:this.config.width,height:this.config.height,timescale:this.timescale,delta:1000,avcC:this.description,color:this.color,...metadata},this.samples);
  this.close();
  return new Blob(parts as BlobPart[],{type:'video/mp4'});
 }
 close(){if(this.encoder.state!=='closed')this.encoder.close();this.samples=[];}
}
