import type {SplatCapture} from '../../../components/nodeEngine/splat/splatCapture';
import {ConstructAccessDenied} from './constructReadAccess';

/** Read metadata only. Never fetch a large body merely to decide whether the
 * retained construct can still be shown or exported. */
export async function verifyCaptureReadAccess(captures:readonly SplatCapture[],signal:AbortSignal,request:typeof fetch=fetch):Promise<void>{
  if(captures.length>24)throw new ConstructAccessDenied('This scene exceeds the capture limit.');
  for(const capture of captures){
    signal.throwIfAborted();
    const response=await request('/api/workspace/originals/'+encodeURIComponent(capture.originalId),{signal,credentials:'same-origin',cache:'no-store'});
    if(response.status>=500||response.status===408||response.status===429)throw Error('Capture access check failed with HTTP '+response.status+'.');
    const value=await response.json();signal.throwIfAborted();const original=value.original;
    if(!response.ok||!original||original.trashedAt||original.id!==capture.originalId||original.sha256!==capture.sha256||original.bytes!==capture.bytes)throw new ConstructAccessDenied('This capture is hidden because its exact original is unavailable or in Trash. Restore it and retry.');
  }
}
