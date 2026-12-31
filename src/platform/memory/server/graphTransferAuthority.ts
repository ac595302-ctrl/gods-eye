import {memoryReadsFor} from './sharedMemoryReads';
import {randomUUID} from 'node:crypto';
import type {IntelRuntimeStore} from './intelRuntimeStore';
import {graphHandoffRequestSchema,graphHandoffVerification,type ResolvedGraphHandoff} from '../../../shared/graphHandoff';
import {GraphRefusal,requireGraphInput} from './graphSelectionProof';
import {graphTarget,resolveGraphTransferRead,type GraphTransferRead,type GraphTransferResult,type GraphTarget} from './graphTransferRead';
import {GRAPH_EXPORT_LIMITS,type GraphExportPacket} from '../../export/graph/graphExportPacket';

type Approved=Extract<GraphTransferResult,{ok:true}>;
type Read=(query:GraphTransferRead,signal:AbortSignal)=>Promise<GraphTransferResult>;
type Preview=ReturnType<typeof summarize>;
type FileFormat=Extract<GraphTarget,{kind:'export'}>['format'];
type Delivery={
  // Host-provided implementations only. An API field is never an approval.
  confirm:(preview:Preview,signal:AbortSignal)=>Promise<boolean>;
  render:(packet:GraphExportPacket,format:FileFormat,signal:AbortSignal)=>Promise<Uint8Array>;
  // Finish any private staging first. Recheck synchronously immediately before
  // publication, with no await or queued destination after the recheck.
  save:(file:Uint8Array,format:FileFormat,recheck:()=>void)=>boolean|Promise<boolean>;
  display:(selection:ResolvedGraphHandoff)=>boolean;
};
type Hold={owner:symbol;expires:number;query:GraphTransferRead;bytes:number};
function summarize(result:Approved,receipt:string,target:GraphTarget,expiresAt:number){
  const {items,relations,scope,origin}=result.selection;
  const all=[...items,...relations];
  return {
    receipt,target,scope,origin,expiresAt,
    records:items.map(({objectId:id,revision,title,kind,subtype,reviewStatus,epistemicClass,sourceIds})=>
      ({id,revision,title,kind,subtype,reviewStatus,epistemicClass,operator:!sourceIds.length})),
    relationships:relations.map(({relationId:id,revision,sourceObjectId:sourceId,targetObjectId:targetId,label,
      relationType,direction,status,epistemicStatus,validationStatus,scheme,basis,validFrom,validTo,validFromPrecision,validToPrecision})=>
      ({id,revision,sourceId,targetId,label,relationType,direction,status,epistemicStatus,validationStatus,scheme,basis,validFrom,validTo,validFromPrecision,validToPrecision})),
    sourceMemberships:all.reduce((n,r)=>n+r.sourceIds.length,0),originalDigests:all.reduce((n,r)=>n+r.originals.length,0),
    ...(target.kind==='display'&&target.destination==='world-map'?
      {geographic:{placed:items.filter(i=>i.location).length,unlocated:items.filter(i=>!i.location).length}}:{}),
    ...(result.packet?{sensitivity:result.packet.receipt.sensitivity,
      ...(result.figure===null?{}:{figure:result.figure?'included' as const:'omitted-bounded' as const})}:{}),
  };
}
function accept(result:GraphTransferResult,signal:AbortSignal,deadline:number){
  signal.throwIfAborted();
  if(result.ok===false)throw new GraphRefusal(result.status);
  requireGraphInput(Date.now()<deadline&&(!result.selection.expiresAt||Date.now()<Date.parse(result.selection.expiresAt)));
  return result;
}

// One controller per authenticated local host. Derive owner from the live
// window + session on both calls. Invalidate on navigation, lock or teardown.
// Neither this authority nor a plain selected graph is an HTTP export route.
export function createGraphTransferAuthority(store:IntelRuntimeStore,delivery:Delivery,
  read:Read=(query,signal)=>memoryReadsFor(store).graphTransfer(query,signal)){
  const pending=new Map<string,Hold>();
  const active=new Map<symbol,AbortController>();
  const prune=()=>{for(const [id,h] of pending)if(Date.now()>=h.expires)pending.delete(id);};
  function close(owner:symbol){
    active.get(owner)?.abort();
    closePending(owner);
  }
  async function run<T>(owner:symbol,signal:AbortSignal,job:(cancel:AbortSignal)=>Promise<T>){
    requireGraphInput(typeof owner==='symbol'&&!active.has(owner)&&active.size<4,422);
    const controller=new AbortController();
    const stop=()=>controller.abort();
    signal.throwIfAborted();
    signal.addEventListener('abort',stop,{once:true});
    active.set(owner,controller);
    try{return await job(controller.signal);}
    finally{signal.removeEventListener('abort',stop);active.delete(owner);}
  }
  function prepare(owner:symbol,rawSelection:unknown,rawTarget:unknown,signal:AbortSignal){
    return run(owner,signal,async cancel=>{
      prune();closePending(owner);
      const target=graphTarget.safeParse(rawTarget),selection=graphHandoffRequestSchema.safeParse(rawSelection);
      requireGraphInput(target.success&&selection.success&&selection.data.stage==='prepare',400);
      const response=accept(await read({selection:selection.data,target:target.data},cancel),cancel,Infinity);
      const query={selection:graphHandoffVerification(response.selection),target:target.data};
      const expires=Math.min(Date.now()+60_000,response.selection.expiresAt?Date.parse(response.selection.expiresAt):Infinity);
      const bytes=Buffer.byteLength(JSON.stringify(query));
      requireGraphInput(pending.size<16&&[...pending.values()].reduce((sum,h)=>sum+h.bytes,bytes)<=4*1024*1024,422);
      const receipt=randomUUID();
      pending.set(receipt,{owner,query,expires,bytes});
      return summarize(response,receipt,structuredClone(target.data),expires);
    });
  }
  function closePending(owner:symbol){
    for(const [id,h] of pending)if(h.owner===owner)pending.delete(id);
  }
  function deliver(owner:symbol,receipt:string,rawTarget:unknown,signal:AbortSignal){
    return run(owner,signal,async cancel=>{
      prune();
      const held=pending.get(receipt);
      requireGraphInput(held&&held.owner===owner,403);
      pending.delete(receipt); // consume before any wait, including cancellation
      const target=graphTarget.safeParse(rawTarget);
      requireGraphInput(target.success&&JSON.stringify(target.data)===JSON.stringify(held.query.target),403);
      const recheck=async()=>accept(await read(held.query,cancel),cancel,held.expires);
      const checked=await recheck();
      const confirmed=await delivery.confirm(summarize(checked,receipt,target.data,held.expires),cancel);
      requireGraphInput(confirmed===true,403);
      cancel.throwIfAborted();
      const final=()=>accept(resolveGraphTransferRead(store,held.query),cancel,held.expires);
      const destination=held.query.target;
      if(destination.kind!=='export')return delivery.display(final().selection);
      const {packet}=await recheck();
      requireGraphInput(packet);
      const bytes=await delivery.render(packet,destination.format,cancel);
      cancel.throwIfAborted();
      requireGraphInput(bytes instanceof Uint8Array&&bytes.byteLength>0&&bytes.byteLength<=GRAPH_EXPORT_LIMITS.fileBytes,422);
      // Synchronous final read on the writer connection closes the worker
      // response queue gap. No blob, renderer, user dialog or await inside.
      final();
      return delivery.save(bytes,destination.format,()=>{final();});
    });
  }
  return {prepare,deliver,close};
}
