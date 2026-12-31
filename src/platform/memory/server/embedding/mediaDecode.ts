import {ownFolder,spawnOwned} from '../../../process/server/ownedProcesses';
import {mkdir,mkdtemp,readdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {EMBEDDING_LIMITS} from './embeddingSpace';

const FFMPEG=process.env.GODS_EYE_FFMPEG||'ffmpeg';
const MAX_DECODE_MS=120_000;

function run(args:string[],input:Uint8Array|null,signal?:AbortSignal){
 return new Promise<Buffer>((resolve,reject)=>{
  const child=spawnOwned(FFMPEG,['-hide_banner','-loglevel','error',...args],{stdio:['pipe','pipe','pipe']});
  const output:Buffer[]=[],errors:Buffer[]=[];
  let bytes=0;
  const stop=(reason:Error)=>{child.kill('SIGKILL');reject(reason);};
  const timer=setTimeout(()=>stop(Error('Media decoding exceeded '+MAX_DECODE_MS/1000+' s.')),MAX_DECODE_MS);
  const abort=()=>stop(Error('Media decoding cancelled.'));
  signal?.addEventListener('abort',abort,{once:true});
  child.stdout!.on('data',chunk=>{bytes+=chunk.length;if(bytes>256*1024*1024)stop(Error('Decoded media exceeds 256 MiB.'));else output.push(chunk);});
  child.stderr!.on('data',chunk=>{if(errors.length<20)errors.push(chunk);});
  child.on('error',error=>{clearTimeout(timer);reject(Object.assign(Error('ffmpeg is unavailable: '+error.message),{code:'FFMPEG_UNAVAILABLE'}));});
  child.on('close',code=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);if(code===0)resolve(Buffer.concat(output));else reject(Error('ffmpeg failed: '+Buffer.concat(errors).toString().trim().slice(0,300)));});
  child.stdin!.on('error',()=>{});
  child.stdin!.end(input?Buffer.from(input):undefined);
 });
}

export interface AudioWindow{index:number;startSeconds:number;endSeconds:number;samples:Float32Array}
export interface VideoWindow{index:number;startSeconds:number;endSeconds:number;frames:Uint8Array[]}

/** Any ffmpeg-readable audio (or a video's audio track) → mono 16 kHz float32 windows
 * of at most 300 s with 15 s overlap, as the model card requires. Windows are decoded
 * lazily from `from` onward; the caller decides how many to take in one bounded run,
 * and resumes later from the next index. Nothing past a budget is discarded. */
export async function* audioWindows(bytes:Uint8Array,signal?:AbortSignal,from=0):AsyncGenerator<AudioWindow>{
 const rate=EMBEDDING_LIMITS.audioSampleRate,step=EMBEDDING_LIMITS.audioWindowSeconds-EMBEDDING_LIMITS.audioOverlapSeconds;
 const directory=await mkdtemp(path.join(tmpdir(),'ge-embed-audio-'));
 ownFolder(directory);
 try{
  const file=path.join(directory,'input');await writeFile(file,bytes);
  for(let index=from;;index++){
   const startSeconds=index*step;
   const pcm=await run(['-ss',String(startSeconds),'-i',file,'-t',String(EMBEDDING_LIMITS.audioWindowSeconds),'-vn','-ac','1','-ar',String(rate),'-f','f32le','pipe:1'],null,signal);
   const samples=new Float32Array(pcm.buffer,pcm.byteOffset,Math.floor(pcm.byteLength/4)).slice();
   if(samples.length<rate/2&&(index>0||!samples.length))return;
   yield {index,startSeconds,endSeconds:startSeconds+samples.length/rate,samples};
   if(samples.length<EMBEDDING_LIMITS.audioWindowSeconds*rate)return;
  }
 }finally{await rm(directory,{recursive:true,force:true});}
}

/** Every audio window of a short clip (tests and small callers). */
export async function decodeAudioWindows(bytes:Uint8Array,signal?:AbortSignal){
 const windows:AudioWindow[]=[];
 for await(const window of audioWindows(bytes,signal))windows.push(window);
 return windows;
}

/** Video → PNG frames at 1 fps in windows of at most 58 frames, decoded lazily per
 * window with an input seek. The full duration is covered across resumable runs. */
export async function* videoWindows(bytes:Uint8Array,signal?:AbortSignal,from=0):AsyncGenerator<VideoWindow>{
 const fps=EMBEDDING_LIMITS.videoFramesPerSecond,size=EMBEDDING_LIMITS.videoWindowFrames,seconds=size/fps;
 const directory=await mkdtemp(path.join(tmpdir(),'ge-embed-video-'));
 ownFolder(directory);
 try{
  const input=path.join(directory,'input');await writeFile(input,bytes);
  for(let index=from;;index++){
   const startSeconds=index*seconds,output=path.join(directory,'w'+index);
   await mkdir(output);
   await run(['-ss',String(startSeconds),'-i',input,'-t',String(seconds),'-vf','fps='+fps+',scale=\'min(768,iw)\':-2','-frames:v',String(size),path.join(output,'frame-%05d.png')],null,signal);
   const names=(await readdir(output)).filter(name=>name.startsWith('frame-')).sort();
   const frames=await Promise.all(names.map(name=>readFile(path.join(output,name))));
   await rm(output,{recursive:true,force:true});
   if(!frames.length)return;
   yield {index,startSeconds,endSeconds:startSeconds+frames.length/fps,frames};
   if(frames.length<size)return;
  }
 }finally{await rm(directory,{recursive:true,force:true});}
}

/** Every video window of a short clip (tests and small callers). */
export async function decodeVideoWindows(bytes:Uint8Array,signal?:AbortSignal){
 const windows:VideoWindow[]=[];
 for await(const window of videoWindows(bytes,signal))windows.push(window);
 return windows;
}

/** Formats the image decoder may not read (HEIC/HEIF, TIFF, AVIF, BMP) become PNG. */
export async function normalizeImage(bytes:Uint8Array,mimeType:string,signal?:AbortSignal){
 if(/^image\/(jpeg|png|webp|gif)$/.test(mimeType))return {bytes,mimeType};
 return {bytes:new Uint8Array(await run(['-i','pipe:0','-frames:v','1','-f','image2pipe','-vcodec','png','pipe:1'],bytes,signal)),mimeType:'image/png'};
}
