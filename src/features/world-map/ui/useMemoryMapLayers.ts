import {listenForMemoryChanges} from '../../unified-memory/runtime/worldMemoryInvalidation';
import {isBackgroundMapReceipt} from './mapReceipt';
import {useScreenShown} from '../../../platform/sessions/screenShown';
import {useCallback,useEffect,useMemo,useState} from 'react';
import {listRetainedAppRecords,receiveAppRecord,type RetainedAppRecordRef} from '../../../platform/memory/adapter/appDataReceiver';
import {appDataSourceId} from '../../../platform/memory/adapter/appDataAdapter';
import {useOwnerWindow} from '../../../platform/windows/ownerWindow';
import {LAYER_COLORS,MEMORY_MAP_LAYER_FEATURE,decodeMemoryMapLayer,memoryMapLayerSchema,type MemoryMapLayer} from '../../../shared/memoryMapLayer';
import {MemoryLayerReader,type MemoryLayerReadState} from '../runtime/memoryLayerReader';
import {isTransientMemoryLayer,parseTransientSelection,readTransientMemoryLayer} from '../runtime/transientMemoryLayer';

/** Layers saved before each send chose its own colour all share the first palette colour. On screen,
 * a layer whose colour another (newer) layer already uses gets the next unused palette colour, in the
 * panel and on the map alike. Display only: the saved record keeps its colour. */
export function distinctLayerColors(layers:readonly MemoryMapLayer[]):MemoryMapLayer[]{
 const used=new Set<string>();
 return layers.map(layer=>{const own=layer.color.toLowerCase();if(!used.has(own)){used.add(own);return layer;}
  const next=LAYER_COLORS.find(color=>!used.has(color));if(!next)return layer;used.add(next);return {...layer,color:next};});
}
const EMPTY_READ:MemoryLayerReadState<MemoryMapLayer>={rows:[],loading:true,unavailable:0,failed:false};

/** Saved map layers read back from Unified Memory (the canonical home), plus one just sent from
 * Neural Map. Reading is bounded (40 layers) and never starts a model call. */
export function useMemoryMapLayers(initial:unknown,initialSelection?:unknown,startCatalog=true){
 const launched=useMemo(()=>{const parsed=memoryMapLayerSchema.safeParse(initial);return parsed.success?parsed.data:null;},[initial]);
 const host=useOwnerWindow(), screenShown=useScreenShown();
 const readAllowed=startCatalog||!!launched;
 const transientLaunch=isTransientMemoryLayer(launched);
 const selection=useMemo(()=>initialSelection===undefined?undefined:parseTransientSelection(initialSelection),[initialSelection]);
 const layerKey=useMemo(()=>launched?JSON.stringify(launched):'',[launched]);
 const selectionKey=selection===undefined?'legacy':selection===null?'invalid':JSON.stringify(selection);
 const launchKey=transientLaunch?layerKey+'\u0000'+selectionKey:layerKey;
 const [snapshot,setSnapshot]=useState<{key:string;value:MemoryLayerReadState<MemoryMapLayer>}>(()=>({key:launchKey,value:{rows:[],loading:true,unavailable:0,failed:false}}));
 const read=snapshot.key===launchKey?snapshot.value:EMPTY_READ;
 const [selected,setSelected]=useState<Set<string>>(()=>new Set(launched?[launched.id]:[]));
 const [confirmedLaunch,setConfirmedLaunch]=useState('');
 const [attempt,setAttempt]=useState(0);
 // A handoff may still be staged. Do not present it, or an older saved revision with the same
 // ID, as committed until the exact payload has been read back from canonical Memory.
 const matchesLaunch=Boolean(!transientLaunch&&launchKey&&read.rows.some(layer=>layer.id===launched?.id&&JSON.stringify(layer)===layerKey));
 const waitingLaunch=Boolean(!transientLaunch&&launchKey&&confirmedLaunch!==launchKey&&!matchesLaunch);
 useEffect(()=>{if(launched)setSelected(current=>new Set([...current,launched.id]));},[launched]);
 useEffect(()=>{if(matchesLaunch)setConfirmedLaunch(launchKey);},[launchKey,matchesLaunch]);
 useEffect(()=>{
  type Entry={kind:'retained';ref:RetainedAppRecordRef}|{kind:'handoff';layer:MemoryMapLayer};
  const reader=new MemoryLayerReader<Entry,MemoryMapLayer>({
   list:async(signal:AbortSignal)=>{
    const refs=(await listRetainedAppRecords(MEMORY_MAP_LAYER_FEATURE,{limit:40,signal})).slice(0,40)
     .filter(ref=>!transientLaunch||ref.sourceId!==appDataSourceId(MEMORY_MAP_LAYER_FEATURE,launched!.id));
    return [...(transientLaunch&&launched?[{kind:'handoff' as const,layer:launched}]:[]),...refs.map(ref=>({kind:'retained' as const,ref}))];
   },
   receive:async(entry,signal:AbortSignal)=>{
    if(entry.kind==='handoff')return readTransientMemoryLayer(entry.layer,selection,signal);
    const result=await receiveAppRecord(entry.ref,decodeMemoryMapLayer,signal);
    return result.status==='received'&&entry.ref.sourceId===appDataSourceId(MEMORY_MAP_LAYER_FEATURE,result.value.id)?result.value:null;
   },
   publish:value=>setSnapshot({key:launchKey,value}),
   requestFrame:callback=>host.requestAnimationFrame(callback),
   cancelFrame:handle=>host.cancelAnimationFrame(handle),
  });
  const visible=()=>screenShown&&readAllowed&&host.document.visibilityState!=='hidden';
  const sync=()=>reader.refresh(visible());
  const changed=(event:Event)=>{if(!isBackgroundMapReceipt(event))sync();};
  host.document.addEventListener('visibilitychange',sync);
  host.addEventListener('world-memory:invalidated',changed);
  // The shared bridge emits in its owning page, which can differ from a moved-out host window.
  if(typeof window!=='undefined'&&host!==window)window.addEventListener('world-memory:invalidated',changed);
  const stopReceiving=listenForMemoryChanges();
  sync();
  return ()=>{reader.stop(); stopReceiving(); host.document.removeEventListener('visibilitychange',sync);
    host.removeEventListener('world-memory:invalidated',changed);
    if(typeof window!=='undefined'&&host!==window)window.removeEventListener('world-memory:invalidated',changed);};
 },[host,launchKey,transientLaunch,attempt,screenShown,readAllowed]);
 const layers=useMemo(()=>{const map=new Map<string,MemoryMapLayer>();for(const layer of read.rows){if(waitingLaunch&&layer.id===launched?.id)continue;const prior=map.get(layer.id);if(!prior||prior.createdAt<layer.createdAt)map.set(layer.id,layer);}return distinctLayerColors([...map.values()].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)));},[read.rows,launched,waitingLaunch]);
 const shown=useMemo(()=>new Set(layers.filter(layer=>selected.has(layer.id)).map(layer=>layer.id)),[layers,selected]);
 const toggle=useCallback((id:string)=>setSelected(current=>{const next=new Set(current);if(next.has(id))next.delete(id);else next.add(id);return next;}),[]);
 const unchecked=transientLaunch?layers.find(layer=>layer.id===launched?.id)?.notChecked||0:0;
 const handoffUnavailable=transientLaunch&&!read.loading&&!layers.some(layer=>layer.id===launched?.id);
 const status=read.failed?'Map layers could not be read from Unified Memory.':handoffUnavailable?'The selected records changed or are unavailable. Send them to World Map again.':read.unavailable?`${read.unavailable} map layer${read.unavailable===1?' is':'s are'} unavailable or in a format this build cannot open.`:waitingLaunch?'The sent layer is waiting for its committed Unified Memory record.':unchecked?`${unchecked} other selected record${unchecked===1?' was':'s were'} not rechecked. Send the selection again to refresh its coverage.`:'';
 const retry=useCallback(()=>setAttempt(value=>value+1),[]);
 const canRetry=!read.loading&&(read.failed||read.unavailable>0||waitingLaunch);
 return {layers,shown,toggle,status,loading:read.loading,retry,canRetry,visible:useMemo(()=>layers.filter(layer=>shown.has(layer.id)),[layers,shown])};
}
