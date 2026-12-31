import {useDeferredValue,useLayoutEffect,useMemo,useRef,useState,type RefObject} from 'react';
import {useAppStore} from '../../../../store/useAppStore';
import {useFeatureHost} from '../../../../platform/sessions/runningWork';
import {useOwnerWindow} from '../../../../platform/windows/ownerWindow';
import type {GraphReturn} from '../../../unified-memory/runtime/graphArrival';
import {choicesForTransfer,indexTransferScopes,type neuralTransferScopes,type TransferScopeInput} from './neuralTransferScopes';
import {displayGraphTransfer} from './displayGraphTransfer';
import {nativeGraphTransfer} from './nativeGraphTransfer';
import type {GraphTransferInput,GraphTransferMode} from './graphTransferModel';
import GraphTransferPanel from './GraphTransferPanel';

type Scope=ReturnType<typeof neuralTransferScopes>;
type Props=Omit<TransferScopeInput,'picked'|'focused'>&{
  mode:GraphTransferMode; viewKey:string; liveView:RefObject<string>;
  focusedIds?:readonly string[]; onClose():void; returnFocus():void;
};

// Store only a small owner token in the destination's lease, never its source
// array, renderer, component or the current transfer dialog.
function graphOrigin(owner:Window,windowId:string|undefined,liveView:RefObject<string>,viewKey:string):GraphReturn{
  const path=owner.location.pathname;
  return {windowId,stillCurrent:()=>{
    if(owner.closed||liveView.current!==viewKey)return false;
    const state=useAppStore.getState();
    return !state.privacyBlur&&(windowId?state.windows.some(w=>w.id===windowId&&w.type==='neural-map'):owner.location.pathname===path);
  }};
}

function RecordPicker({scope,onChange}:{scope:Scope;onChange(ids:Set<string>):void}){
  const [query,setQuery]=useState('');
  const needle=useDeferredValue(query);
  const {choices,limit}=useMemo(()=>choicesForTransfer(scope.visible,scope.ids,needle,scope.selection),[scope,needle]);
  const {ids}=scope;
  return <details className="graph-record-picker">
    <summary>Choose records <span>{ids.size} / {limit}</span></summary>
    <div>
      <input type="search" className="ge-field" value={query} onChange={e=>setQuery(e.target.value)}
        aria-label="Search loaded records" placeholder="Search this map" maxLength={240}/>
      <button type="button" className="ge-btn ge-btn-small" disabled={!ids.size} onClick={()=>onChange(new Set())}>Clear</button>
    </div>
    <section aria-label="Matching map records" aria-busy={query!==needle}>
      {choices.map(({id,label})=><label key={id}>
        <input type="checkbox" checked={ids.has(id)} disabled={query!==needle||(!ids.has(id)&&ids.size>=limit)}
          onChange={event=>{const next=new Set(ids);if(event.target.checked)next.add(id);else next.delete(id);onChange(next);}}/>
        <span>{label}</span>
      </label>)}
      {!choices.length&&<p>No matches in this map.</p>}
    </section>
    <p>Search to narrow the list. Up to 16 unchecked matches are shown at a time.</p>
  </details>;
}

export default function NeuralGraphTransfer({mode,focusedIds,graph,selectedNode,selectedLink,busy,incomplete,viewKey,liveView,onClose,returnFocus}:Props){
  const owner=useOwnerWindow(),host=useFeatureHost();
  const windowId=host.kind==='window'?host.windowId:undefined;
  const [picked,setPicked]=useState<ReadonlySet<string>>();
  const pick=useMemo(()=>indexTransferScopes({graph,selectedNode,selectedLink,busy,incomplete,
    focused:focusedIds?new Set(focusedIds):undefined}),[graph,selectedNode,selectedLink,busy,incomplete,focusedIds]);
  const scope=useMemo(()=>pick(picked),[pick,picked]);
  const current=useRef<Scope|null>(null);
  useLayoutEffect(()=>{current.current=scope;return()=>{current.current=null;};},[scope]);
  // Native dialogs are always owned by the desktop host. In detached views,
  // Electron still runs the React tree in the original renderer.
  const bridge=window.desktopGraphExport;
  const {file,display}=useMemo(()=>{
    const origin=graphOrigin(owner,windowId,liveView,viewKey);
    const select=(input:GraphTransferInput)=>input.viewKey===viewKey&&origin.stillCurrent()?current.current?.select(input):undefined;
    return {file:nativeGraphTransfer(bridge,select),display:displayGraphTransfer(select,origin)};
  },[owner,windowId,liveView,viewKey,bridge]);
  useLayoutEffect(()=>()=>{file.close();display.close();},[file,display]);
  const adapter=(input:GraphTransferInput)=>input.target.kind==='export'?file:display;
  return <GraphTransferPanel mode={mode} destination={scope.candidates[0]?.operatorOnly?'intel-search':'world-map'} viewKey={viewKey}
    candidates={scope.candidates} desktop={!!bridge} picker={<RecordPicker scope={scope} onChange={setPicked}/>}
    initialScope={selectedNode||selectedLink||scope.candidates[2]?.block?'selection':'visible'}
    prepare={(input,signal)=>adapter(input).prepare(input,signal)}
    deliver={(input,receipt,signal)=>adapter(input).deliver(input,receipt,signal)}
    temporary={display.temporary} onClose={onClose} returnFocus={returnFocus}/>;
}
