import type {NodePreviewEvent} from '../../../shared/nodeBuildPreview';
import type {NodeBuildJob} from '../../../shared/nodeBuildJob';
export type BuildProgress={message:string;stage:string;characters?:number;sourceCount?:number;nodeCount?:number};
/** What a Build that belongs to the server adds to its stream. */
export interface BuildJobStream{
 started(job:NodeBuildJob):void;
 /** The model writes the scene again after an interruption: what was drawn goes. */
 reset():void;
 notKept(reason:string):void;
 /** Opens the stream again after the last event that arrived. */
 reopen(after:number,signal:AbortSignal):Promise<Response>;
}
/** One reply: its geometry and its finished scene. */
const MAX_BYTES=8*1024*1024;
const REOPEN_AFTER=[300,1000,2000,4000,8000];
const wait=(ms:number,signal:AbortSignal)=>new Promise<void>((done,fail)=>{const stop=()=>{clearTimeout(timer);fail(signal.reason);},timer=setTimeout(()=>{signal.removeEventListener('abort',stop);done();},ms);signal.addEventListener('abort',stop,{once:true});});
/** One bounded response stream, without synthetic percentages. A cancelled owner closes the request. When the
 * connection breaks and the server owns the run, the stream is opened again where it was. */
export async function readBuildResponse(first:Response,progress:(value:BuildProgress)=>void,signal:AbortSignal,preview?:(event:NodePreviewEvent)=>Promise<void>,job?:BuildJobStream):Promise<any>{
 let seq=0,owned=false,completed:any;
 const line=async(text:string)=>{
  if(!text.trim())return;
  const event=JSON.parse(text);
  if(Number.isSafeInteger(event.seq)){if(event.seq<=seq)return;seq=event.seq;}
  if(event.type==='job'){owned=true;job?.started(event.job);}
  if(event.type==='reset')job?.reset();
  if(event.type==='not-kept')job?.notKept(String(event.reason||''));
  if(['preview-start','preview-part','preview-point'].includes(event.type)){const {seq:_seq,...plain}=event;await preview?.(plain);}
  if(event.type==='stopped')throw Object.assign(Error('Stopped.'),{stopped:true});
  if(event.type==='error')throw Object.assign(Error(event.message||'Build failed.'),{diagnostic:event.diagnostic,sourceBlock:event.sourceBlock,interrupted:event.interrupted===true,sameConversation:event.sameConversation===true,withdrawn:event.withdrawn===true,lost:event.unread===true});
  if(event.type==='complete')completed=event.kept===false?{...event.result,kept:false}:event.result;
  if(event.type==='progress'&&typeof event.message==='string'&&typeof event.stage==='string')progress({message:event.message.slice(0,300),stage:event.stage,characters:Number.isSafeInteger(event.characters)?event.characters:undefined,sourceCount:Number.isSafeInteger(event.sourceCount)?event.sourceCount:undefined});
 };
 /** False when the connection ended before the Build did. */
 const read=async(response:Response)=>{
  if(!response.body)throw Error('Build stream is unavailable.');
  const reader=response.body.getReader(),decoder=new TextDecoder();let pending='',bytes=0;
  try{while(true){
   signal.throwIfAborted();
   let chunk:ReadableStreamReadResult<Uint8Array>;
   try{chunk=await reader.read();}catch(error){signal.throwIfAborted();if(!owned)throw error;return false;}
   if(chunk.done)break;
   bytes+=chunk.value.byteLength;if(bytes>MAX_BYTES)throw Error('Build response exceeded its transport budget.');
   pending+=decoder.decode(chunk.value,{stream:true});let end;while((end=pending.indexOf('\n'))>=0){await line(pending.slice(0,end));pending=pending.slice(end+1);}
  }
  // A line that was cut off with the connection is sent again.
  pending+=decoder.decode();if(!owned)await line(pending);
  return completed!==undefined;}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 };
 const streamed=(response:Response)=>Boolean(response.headers.get('content-type')?.includes('application/x-ndjson'));
 if(!streamed(first))return first.json();
 let done=await read(first);
 for(let attempt=0;!done&&owned&&job&&attempt<REOPEN_AFTER.length;attempt++){
  await wait(REOPEN_AFTER[attempt],signal);const before=seq;
  let again:Response;
  try{again=await job.reopen(seq,signal);}catch{signal.throwIfAborted();continue;}
  if(!streamed(again))continue;
  done=await read(again);if(seq>before)attempt=-1;
 }
 if(!done)throw Object.assign(Error(owned?'The connection to the app was lost. The Build itself goes on.':'Build ended without a complete scene.'),{lost:owned});
 return completed;
}
