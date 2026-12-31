import {noJson} from '../../../../shared/noJson';
import {requestError} from '../../../../platform/keptState';
import type {FollowState,FollowSummary} from '../../../../shared/followContract';

/** Client calls for following records (4 Dec 2026). Every write announces itself, so each open view of the same
 * record (its detail, the attention list, a Stock Desk issuer card) refreshes. Reads start no model run. */
const json=async<T>(response:Response):Promise<T>=>{const value=await response.json().catch(noJson);if(!response.ok)throw requestError((value as {error?:string}).error||'Unified Memory could not be read.',response.status);return value as T;};
const request=(url:string,init:RequestInit={})=>fetch(url,{credentials:'same-origin',cache:'no-store',redirect:'error',...init});
const announce=()=>window.dispatchEvent(new Event('world-memory:invalidated'));
const base=(id:string)=>'/api/world-memory/records/'+encodeURIComponent(id)+'/follow';
const post=(url:string,body:unknown)=>request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}).then(json<FollowState>);

export const readFollow=(id:string,signal:AbortSignal)=>request(base(id),{signal}).then(json<FollowState>);
export const readFollows=(signal:AbortSignal)=>request('/api/world-memory/follows',{signal}).then(json<{follows:FollowSummary[]}>);
export async function setFollow(id:string,follow:boolean){const state=await post(base(id),{follow});announce();return state;}
export async function markFollowSeen(id:string){const state=await post(base(id)+'/seen',{});announce();return state;}
/** Follow or unfollow several records in order, announcing once at the end (an investigation's collected records).
 * Stops at the first refusal, such as the follow limit, and says how far it got. */
export async function setFollows(ids:readonly string[],follow:boolean):Promise<{done:number;error?:string}>{
 let done=0;
 try{for(const id of ids){await post(base(id),{follow});done+=1;}return{done};}
 catch(error){return{done,error:error instanceof Error?error.message:'Following was not changed.'};}
 finally{if(done)announce();}
}
