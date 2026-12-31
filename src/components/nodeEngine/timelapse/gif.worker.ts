import {GifEncoder} from './gifEncoder';

/** GIF encoding off the UI thread. One frame is in flight at a time (the caller waits for each reply), so memory
 * holds one raw frame, the previous source frame and the compressed output. */
export type GifWorkerRequest=
 |{type:'start';width:number;height:number;comment?:string}
 |{type:'frame';pixels:ArrayBuffer;delayHundredths:number}
 |{type:'finish'};
export type GifWorkerReply={type:'ready'}|{type:'frame';frames:number}|{type:'file';parts:Uint8Array[]}|{type:'error';message:string};

let encoder:GifEncoder|undefined;
const reply=(message:GifWorkerReply,transfer:Transferable[]=[])=>(self as unknown as Worker).postMessage(message,transfer);
self.onmessage=(event:MessageEvent<GifWorkerRequest>)=>{
 const request=event.data;
 try{
  if(request.type==='start'){encoder=new GifEncoder(request.width,request.height,{comment:request.comment});reply({type:'ready'});return;}
  if(!encoder)throw Error('The GIF encoder was not started.');
  if(request.type==='frame'){encoder.addFrame(new Uint8Array(request.pixels),request.delayHundredths);reply({type:'frame',frames:encoder.frames});return;}
  const parts=encoder.finish();encoder=undefined;reply({type:'file',parts},parts.map(part=>part.buffer as ArrayBuffer));
 }catch(error){reply({type:'error',message:error instanceof Error?error.message:'The GIF could not be encoded.'});}
};
