import {echoMemoReadRefSchema,echoMemoDisplayDataSchema,type EchoMemoDisplay,type EchoMemoListRow,type EchoMemoReadRef} from '../../../shared/echoMemoRead';

async function json<T>(url:string,body:unknown,signal:AbortSignal):Promise<T>{
 const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});
 if(!response.ok)throw Error('The saved memo could not be opened under its current access. Review its record in Unified Files.');
 return response.json();
}
export function listEchoMemos(offset:number,signal:AbortSignal){
 return json<{items:EchoMemoListRow[];next:number|null;inaccessible:number}>('/api/world-memory/echo-memos/list',{offset},signal);
}
export async function readEchoMemo(ref:unknown,signal:AbortSignal){
 const parsed=echoMemoReadRefSchema.parse(ref);
 const received=await json<EchoMemoDisplay>('/api/world-memory/echo-memos/open',parsed,signal);
 const {recordId,sourceId,namespace,pin}=received.ref||{};
 if(parsed.recordId!==recordId||parsed.sourceId!==sourceId||parsed.namespace!==namespace||
    parsed.pin&&parsed.pin!==pin||typeof pin!=='string'||!/^[a-f0-9]{64}$/.test(pin))throw Error('Memory returned another memo edition.');
 if(received.ref.expiresAt!=null&&!(Date.parse(received.ref.expiresAt)>Date.now()))throw Error('The saved memo has expired.');
 const memo=echoMemoDisplayDataSchema.parse(received.memo);
 const audio=received.audio;
 if(!audio||!['none','available','unavailable'].includes(audio.state)||audio.state==='available'&&
    (audio.id!==memo.original?.id||audio.sha256!==memo.original.sha256||
     !/^[a-f0-9]{64}$/.test(audio.grant)||audio.expiresAt!=null&&!Number.isFinite(Date.parse(audio.expiresAt))))throw Error('Memory returned an unconfirmed recording reference.');
 return {...received,memo};
}
export function checkEchoMemo(ref:EchoMemoReadRef,original:EchoMemoDisplay['memo']['original'],signal:AbortSignal){
 const {recordId,sourceId,namespace,pin}=ref;
 return json<{available:boolean;audio:'available'|'unavailable'|'none';grant:string|null}>('/api/world-memory/echo-memos/check',{ref:{recordId,sourceId,namespace,pin},original},signal);
}
export function echoMemoAudioUrl(ref:EchoMemoReadRef){
 return '/api/world-memory/echo-memos/audio?'+new URLSearchParams({recordId:ref.recordId,sourceId:ref.sourceId,namespace:ref.namespace,pin:ref.pin||''});
}

/** One clock for the earliest relevant grant, including long retention windows. */
export function watchMemoExpiry(at:number,expire:()=>void){
 let timer:ReturnType<typeof setTimeout>|undefined;
 const tick=()=>{
  const ms=at-Date.now();
  if(ms>0)timer=setTimeout(tick,Math.min(ms,2_147_483_647));
  else expire();
 };
 if(at!==Infinity)tick();
 return ()=>clearTimeout(timer);
}
