import {dictationWave,DICTATION_RATE,DICTATION_SECONDS} from '../../../shared/dictation';
import type {DictationTransport} from '../../../components/ai/dictationTransport';
import {SPEECH_RECORDING_SECONDS,SPEECH_SECONDS} from '../../../platform/speech/shared/speech';
import {speechPieces} from '../../../platform/speech/shared/speechPieces';
import {openSound} from '../../../platform/speech/client/speechClient';
export interface EchoPassage{id:string;start:number;end:number;text:string}
const TOO_LONG=`Choose an audio memo up to ${SPEECH_RECORDING_SECONDS/60} minutes. The original recording is unchanged.`;
/** The length from the file's own header: a long recording is refused before it is unpacked in memory. */
async function memoSeconds(bytes:ArrayBuffer,signal:AbortSignal){
 const url=URL.createObjectURL(new Blob([bytes])),media=new Audio();
 try{return await new Promise<number>((resolve,reject)=>{
  const finish=(error?:Error)=>{clearTimeout(timer);signal.removeEventListener('abort',abort);media.onloadedmetadata=null;media.onerror=null;if(error)reject(error);else resolve(media.duration);};
  const timer=setTimeout(()=>finish(Error('Audio metadata could not be read.')),10000),abort=()=>finish(new DOMException('Cancelled','AbortError'));
  signal.addEventListener('abort',abort,{once:true});media.onloadedmetadata=()=>finish();media.onerror=()=>finish(Error('This recording cannot be opened here. The original is unchanged.'));media.preload='metadata';media.src=url;
 });}finally{media.removeAttribute('src');media.load();URL.revokeObjectURL(url);}
}
/** Passages are cut at quiet places; their times describe recording intervals, never word-accurate timestamps. */
export async function transcribeMemo(bytes:ArrayBuffer,bridge:DictationTransport,signal:AbortSignal,onProgress:(text:string)=>void):Promise<EchoPassage[]>{
 const id=crypto.randomUUID();const abort=()=>{void bridge.cancel(id).catch(()=>{});};signal.addEventListener('abort',abort,{once:true});
 try{
  const known=await memoSeconds(bytes,signal);
  if(Number.isFinite(known)&&known>SPEECH_RECORDING_SECONDS)throw Error(TOO_LONG);
  // A long recording is written by the speech model; the system's own dictation is made for short ones.
  if(known>SPEECH_SECONDS)await bridge.useModel();else await bridge.prepare(id);
  signal.throwIfAborted();
  const {samples,seconds}=await openSound(bytes,SPEECH_RECORDING_SECONDS);
  signal.throwIfAborted();
  const passages:EchoPassage[]=[];
  for(const piece of speechPieces(samples,DICTATION_SECONDS,1/6)){
   const start=piece.start/DICTATION_RATE,end=Math.min(seconds,piece.end/DICTATION_RATE);
   onProgress(`Transcribing ${memoTime(start)}–${memoTime(end)} of ${memoTime(seconds)} on this computer…`);
   const result=await bridge.transcribe(id,dictationWave([samples.subarray(piece.start,piece.end)]));
   signal.throwIfAborted();
   if(typeof result.text!=='string'||result.text.length>4000)throw Error('The local transcript exceeded its passage limit.');
   if(result.text.trim())passages.push({id:crypto.randomUUID(),start,end,text:result.text.trim()});
  }
  if(!passages.length)throw Error('No speech was recognized. Play the original recording or add a corrected transcript.');
  return passages;
 }finally{signal.removeEventListener('abort',abort);await bridge.cancel(id).catch(()=>{});}
}
/** Decode retained bytes locally: fetch(data:) would violate the app's connection policy. */
export function decodeMemoDataUrl(value:string){
 if(value.length>34*1024*1024)throw Error('Retained audio exceeds its decoding limit.');
 const match=/^data:[^,;]{0,120};base64,([A-Za-z0-9+/]*={0,2})$/.exec(value);
 if(!match)throw Error('The retained recording cannot be decoded. Choose the original audio again.');
 const raw=atob(match[1]),bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);return bytes.buffer;
}
export function memoTime(seconds:number){return `${Math.floor(seconds/60)}:${String(Math.floor(seconds%60)).padStart(2,'0')}`;}
