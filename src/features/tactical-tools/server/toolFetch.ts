import {safeExternalFetch} from '../../../platform/network/server/safeExternalFetch';

/** Public reads for the investigation tools: bounded, with the app's own plain name, through the shared safe transport. */
export type ToolFetch=typeof safeExternalFetch;
export const TOOL_USER_AGENT='GodsEyeDesktop/1.0 (local research application)';
export const toolError=(message:string,statusCode=400)=>Object.assign(Error(message),{statusCode});
export const LIMITED='This source is limiting requests. Try again in a minute.',UNREACHED='It could not be reached.',TOO_SLOW='It took too long to answer.',SILENT='It did not answer.';
/** What a failed read means to the person: a source's own words stay, a transport's code does not reach the screen. */
export function plainReason(error:unknown):string{
 const item=error as {message?:string;code?:string;name?:string;statusCode?:number;cause?:{code?:string;message?:string}}|undefined,said=String(item?.message||'');
 if(item?.statusCode)return said;
 const text=[said,item?.code,item?.cause?.code,item?.cause?.message].join(' ');
 if(item?.name==='TimeoutError'||/tim(?:ed? ?|e-)out|deadline|ETIMEDOUT/i.test(text))return TOO_SLOW;
 if(/did not resolve|ENOTFOUND|EAI_AGAIN|ENETUNREACH|ENETDOWN|EHOSTUNREACH/i.test(text))return UNREACHED;
 if(/ECONN|EPIPE|fetch failed|socket|terminated|certificate|\bTLS\b|\bSSL\b|aborted|^offline$/i.test(text))return SILENT;
 return said.slice(0,160)||SILENT;
}
/** When no source answered: no connection and a limit are said as such, because what to do next is different. */
export function nothingAnswered(failed:Array<{reason:string}>,message:string){
 if(failed.length&&failed.every(item=>item.reason===UNREACHED))return toolError('No source could be reached. This computer looks offline: connect it, then try again.',503);
 if(failed.some(item=>item.reason===LIMITED))return toolError('The source is limiting requests. Wait a minute, then try again.',429);
 return toolError(message,502);
}

export async function readBounded(response:Response,limit:number,timeoutMs=60_000):Promise<string>{
 const reader=response.body?.getReader();
 if(!reader)return '';
 const chunks:Uint8Array[]=[];let size=0,late=false;
 // The transport's own time limit ends at the headers; a body that trickles in is ended here.
 const end=setTimeout(()=>{late=true;void reader.cancel().catch(()=>{});},timeoutMs);
 try{for(;;){const part=await reader.read();if(late)throw toolError(TOO_SLOW,504);if(part.done)break;size+=part.value.byteLength;if(size>limit){chunks.push(part.value.subarray(0,part.value.byteLength-(size-limit)));await reader.cancel().catch(()=>{});break;}chunks.push(part.value);}}
 catch(error){await reader.cancel().catch(()=>{});throw error;}
 finally{clearTimeout(end);}
 return Buffer.concat(chunks).toString('utf8');
}
export async function getText(fetchUrl:ToolFetch,url:string,signal:AbortSignal,options:{limit?:number;timeoutMs?:number;accept?:string;allowStatus?:number[];/** Sent as JSON: a question that the source takes by POST. It changes nothing there. */ask?:unknown}={}){
 const {response,finalUrl}=await fetchUrl(url,{headers:{Accept:options.accept||'*/*','User-Agent':TOOL_USER_AGENT,...(options.ask===undefined?{}:{'Content-Type':'application/json'})},...(options.ask===undefined?{}:{method:'POST',body:JSON.stringify(options.ask)})},{timeoutMs:options.timeoutMs||15_000,maxRedirects:4,signal}).catch(error=>{signal.throwIfAborted();const reason=plainReason(error);throw toolError(reason,reason===UNREACHED?503:reason===TOO_SLOW?504:502);});
 if(!response.ok&&!options.allowStatus?.includes(response.status)){await response.body?.cancel();throw response.status===429?toolError(LIMITED,429):response.status===404?toolError('No record.',404):toolError(response.status>=500?`It is not working just now (${response.status}).`:`It refused the request (${response.status}).`,502);}
 return {text:await readBounded(response,options.limit||2*1024*1024,(options.timeoutMs||15_000)*2),status:response.status,headers:response.headers,finalUrl};
}
export async function getJson<T=any>(fetchUrl:ToolFetch,url:string,signal:AbortSignal,options:{limit?:number;timeoutMs?:number;ask?:unknown}={}):Promise<T>{
 const {text}=await getText(fetchUrl,url,signal,{...options,accept:'application/json, application/rdap+json;q=.9, */*;q=.5'});
 try{return JSON.parse(text) as T;}catch{throw toolError('It sent an answer that cannot be read.',502);}
}
/** Runs named sources together. One failing is reported by name; the others still count. */
export async function gather<T extends Record<string,()=>Promise<unknown>>>(sources:T,signal:AbortSignal){
 const names=Object.keys(sources) as Array<keyof T&string>,settled=await Promise.allSettled(names.map(name=>sources[name]()));
 signal.throwIfAborted();
 const values={} as {[K in keyof T]?:Awaited<ReturnType<T[K]>>},failed:Array<{source:string;reason:string}>=[];
 settled.forEach((result,index)=>{if(result.status==='fulfilled')values[names[index]]=result.value as never;else failed.push({source:names[index],reason:plainReason(result.reason)});});
 return {values,failed};
}
