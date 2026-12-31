import {useAppStore} from '../../../../store/useAppStore';
import {until} from '../../../../shared/matchesDisplayGraph';
import type {GraphHandoffRequest,ResolvedGraphHandoff} from '../../../../shared/graphHandoff';
import {checkDisplayGraph,issueDisplayGraph,issueOperatorGraph,revokeDisplayGraph,type GraphReturn} from '../../../unified-memory/runtime/graphArrival';
import {candidateBlock,validPreview,type DeliverGraphTransfer,type GraphTransferInput,
  type GraphTransferPreview,type PrepareGraphTransfer,type TransferBlock} from './graphTransferModel';

type Select=(input:GraphTransferInput)=>GraphHandoffRequest|undefined;
const changed={state:'blocked',reason:'stale'} as const;
function refusal(error:unknown,request:GraphHandoffRequest):TransferBlock{
  const status=(error as {status?:number})?.status;
  return status===422?(request.destination==='world-map'?'placement':'limit'):
    status===403?'policy':status===400?'integrity':status===409?'stale':status===503?'unavailable':'failed';
}
function project(graph:ResolvedGraphHandoff):GraphTransferPreview{
  const {items,relations}=graph,all=[...items,...relations];
  const sources=new Set(all.flatMap(entry=>entry.sourceIds.map(pin=>pin.sourceId)));
  return {includesSource:id=>sources.has(id),receipt:crypto.randomUUID(),expiresAt:Math.min(Date.now()+60_000,until(graph)),
    records:items.map(({objectId:id,revision,title,kind,subtype,reviewStatus,epistemicClass,sourceIds})=>
      ({id,revision,title,kind,subtype,reviewStatus,epistemicClass,operator:!sourceIds.length})),
    relationships:relations.map(({relationId:id,revision,sourceObjectId:sourceId,targetObjectId:targetId,
      label,relationType,direction,status,epistemicStatus,validationStatus,scheme,basis,validFrom,validTo,validFromPrecision,validToPrecision})=>
      ({id,revision,sourceId,targetId,label,relationType,direction,status,epistemicStatus,validationStatus,scheme,basis,validFrom,validTo,validFromPrecision,validToPrecision})),
    sourceMemberships:all.reduce((n,r)=>n+r.sourceIds.length,0),originalDigests:all.reduce((n,r)=>n+r.originals.length,0),
    ...(graph.destination==='world-map'?{geographic:{placed:items.filter(i=>i.location).length,
      unlocated:items.filter(i=>!i.location).length,hasRecordList:true as const}}:{})};
}

type Outcome=Awaited<ReturnType<DeliverGraphTransfer>>;
// Approval is tied to this in-memory selection. Window data carries neither the
// graph nor a credential. Success means the receiver actually rendered the view.
async function openView(request:GraphHandoffRequest,preview:ResolvedGraphHandoff|undefined,source:GraphReturn,
  signal:AbortSignal,stillSelected:()=>boolean):Promise<Outcome>{
  if(signal.aborted||!source.stillCurrent()||!stillSelected()||request.destination==='neural-map')return changed;
  const destination=request.destination;
  let ticket:string|undefined;
  let acknowledge:(()=>void)|undefined;
  const origin:GraphReturn={...source,
    restore:source.restore??(source.windowId?undefined:()=>{
      const state=useAppStore.getState(),active=state.windows.find(w=>w.data?.graphTicket===ticket);
      if(active)state.minimizeWindow(active.id);
    }),
    onAccepted:()=>acknowledge?.()};
  try{
    ticket=preview?issueDisplayGraph(preview,origin):await issueOperatorGraph(request,origin,signal);
  }catch(e){
    if(signal.aborted||e instanceof DOMException&&e.name==='AbortError')return {state:'cancelled'};
    return {state:'blocked',reason:refusal(e,request)};
  }
  if(signal.aborted||!source.stillCurrent()||!stillSelected()){revokeDisplayGraph(ticket);return changed;}
  const key=ticket;
  return new Promise(resolve=>{
    let finished=false;
    const finish=(result:Outcome)=>{
      if(finished)return;
      finished=true;
      acknowledge=undefined;
      window.clearTimeout(timer);
      window.removeEventListener('map-selection:expired',expired);
      signal.removeEventListener('abort',cancel);
      if(result.state!=='completed')revokeDisplayGraph(key);
      resolve(result);
    };
    const cancel=()=>finish({state:'cancelled'});
    const expired=(e:Event)=>{if((e as CustomEvent).detail===key)finish(changed);};
    const timer=window.setTimeout(()=>finish({state:'blocked',reason:'unavailable'}),20_000);
    signal.addEventListener('abort',cancel,{once:true});
    window.addEventListener('map-selection:expired',expired);
    acknowledge=()=>finish({state:'completed',result:'display-opened'});
    try{
      const titles={'world-map':'World Map','intel-search':'Intel Search','report-studio':'Report Studio'};
      const id=useAppStore.getState().openWindow(destination,titles[destination],
        {graphTicket:key,...(request.consumer?{graphConsumer:request.consumer}:{})},
        destination==='world-map'?{width:1400,height:850}:{width:1180,height:760});
      if(!id||!useAppStore.getState().windows.some(w=>w.id===id&&w.type===destination&&w.data?.graphTicket===key))
        finish({state:'blocked',reason:'unavailable'});
    }catch{finish({state:'blocked',reason:'unavailable'});}
  });
}

export function displayGraphTransfer(select:Select,source:GraphReturn){
  let ready:{graph:ResolvedGraphHandoff;key:string;expiresAt:number;receipt:string}|undefined;
  const current=(input:GraphTransferInput)=>{
    const request=select(input);
    if(!request||input.target.kind!=='display'||candidateBlock(input.candidate)||request.stage!=='prepare'||
      request.scope!==input.policy||request.origin!=='neural-map'||
      (request.consumer??request.destination)!==input.target.destination)return;
    return {request,key:JSON.stringify([input.viewKey,input.candidate.key,request])};
  };
  const prepare:PrepareGraphTransfer=async(input,signal)=>{
    ready=undefined;
    const start=current(input);
    if(!start||!source.stillCurrent()||signal.aborted)return changed;
    try{
      const graph=await checkDisplayGraph(start.request,AbortSignal.any([signal,AbortSignal.timeout(12_000)]));
      if(signal.aborted||!source.stillCurrent()||current(input)?.key!==start.key)return changed;
      const preview=project(graph);
      if(!validPreview(input,preview))return {state:'blocked',reason:'integrity'};
      const hold=ready={graph,key:start.key,expiresAt:preview.expiresAt,receipt:preview.receipt};
      signal.addEventListener('abort',()=>{if(ready===hold)ready=undefined;},{once:true});
      return {state:'ready',preview};
    }catch(e){return {state:'blocked',reason:refusal(e,start.request)};}
  };
  const deliver:DeliverGraphTransfer=async(input,receipt,signal)=>{
    const start=current(input),hold=ready;ready=undefined;
    if(!start||!hold||hold.receipt!==receipt||hold.key!==start.key||hold.expiresAt<=Date.now())return changed;
    return openView(start.request,hold.graph,source,signal,()=>current(input)?.key===start.key);
  };
  const temporary=async(input:GraphTransferInput,signal:AbortSignal):Promise<Outcome>=>{
    const start=current(input);
    if(!start||!start.request.consumer||!input.candidate.operatorOnly)return changed;
    return openView(start.request,undefined,source,signal,()=>current(input)?.key===start.key);
  };
  return {prepare,deliver,temporary,close:()=>{ready=undefined;}};
}
