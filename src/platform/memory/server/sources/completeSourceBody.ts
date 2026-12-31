import {createHash} from 'node:crypto';
/** Resolve one source-bound multipart reference under the caller's existing
 * exact record/read gate. No arbitrary URLs, originals or recursive pointers. */
export async function completeSourceBody(payload:any,read:(namespace:string)=>Promise<unknown>):Promise<unknown>{
 const large=payload?.content?.data?.largePayload;if(large===undefined)return payload;
 if(!large||!/^large-[a-f0-9]{32}$/.test(large.namespace)||!/^[a-f0-9]{64}$/.test(large.sha256)||!Number.isSafeInteger(large.bytes)||large.bytes<1||large.bytes>32*1024*1024)throw Object.assign(Error('Invalid complete-body reference.'),{statusCode:409});
 const complete=await read(large.namespace)as any;if(!complete)throw Object.assign(Error('Complete source body is unavailable.'),{statusCode:404});
 const text=JSON.stringify(complete);if(Buffer.byteLength(text)!==large.bytes||createHash('sha256').update(text).digest('hex')!==large.sha256||complete.feature!==payload.feature||complete.id!==payload.id)throw Object.assign(Error('Complete source body failed its integrity or identity check.'),{statusCode:409});
 return complete;
}
