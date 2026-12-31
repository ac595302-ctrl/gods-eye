import {useEffect,useRef,useState} from 'react';
import {Network} from 'lucide-react';
import {isBackgroundMapReceipt} from '../mapReceipt';
import {useFeatureHost} from '../../../../platform/sessions/runningWork';
import {useOwnerWindow} from '../../../../platform/windows/ownerWindow';
import {useAppStore} from '../../../../store/useAppStore';
import {graphSelectionLimits,type ResolvedGraphHandoff} from '../../../../shared/graphHandoff';
import {checkDisplayGraph,issueDisplayGraph,revokeDisplayGraph} from '../../../unified-memory/runtime/graphArrival';
import {activeSituation} from '../situationStore';
import {situationSelection,type MapChoice} from '../situationGraphSelection';

export function SituationGraphPicker({rows,partial}:{rows:MapChoice[];partial:boolean}){
  const [open,setOpen]=useState(false);
  const key=JSON.stringify(rows.map(r=>[r.objectId,r.title,r.pin]));
  return <>
    <button type="button" disabled={!rows.length} aria-expanded={open} onClick={()=>setOpen(v=>!v)}>
      <Network size={13} aria-hidden/>Neural Map</button>
    {open&&rows.length>0&&<Choose key={key} rows={rows} partial={partial}/>}
  </>;
}

function Choose({rows,partial}:{rows:MapChoice[];partial:boolean}){
  const owner=useOwnerWindow(),host=useFeatureHost();
  const [selected,pick]=useState<Set<string>>(()=>new Set());
  const [query,search]=useState('');
  const match=query.trim().toLocaleLowerCase();
  const matching=match?rows.filter(r=>[r.kind,r.title,r.objectId].some(v=>v.toLocaleLowerCase().includes(match))):rows;
  const [preview,show]=useState<ResolvedGraphHandoff>(),[status,tell]=useState('');
  const [busy,wait]=useState(false),run=useRef<AbortController|undefined>(undefined);
  const request=situationSelection(rows,selected),watch=rows[0].pin;
  const limit=graphSelectionLimits.records;
  const path=owner.location.pathname;
  const current=()=>{
    const active=activeSituation();
    return !!watch&&active.confirmed&&!active.pending&&!active.issue&&active.pin?.sourceId===watch.sourceId&&
      active.pin.version===watch.version&&active.pin.objectId===watch.objectId&&
      (host.kind==='window'?useAppStore.getState().windows.some(w=>w.id===host.windowId&&w.type==='world-map'):
        owner.location.pathname===path);
  };
  const foreground=()=>current()&&owner.document.visibilityState!=='hidden'&&
    (host.kind!=='window'||useAppStore.getState().activeWindowId===host.windowId);
  useEffect(()=>{
    const reset=(event?:Event)=>{
      // Seeing a post or recording a background sweep cannot change the picked editions.
      if(event?.type==='world-memory:invalidated'&&isBackgroundMapReceipt(event))return;
      run.current?.abort();run.current=undefined;wait(false);show(undefined);tell('Check the selection again.');
    };
    const unsubscribe=useAppStore.subscribe((s,p)=>{
      if(run.current&&!run.current.signal.aborted&&s.activeWindowId!==p.activeWindowId)reset();
    });
    owner.document.addEventListener('visibilitychange',reset);
    for(const w of new Set([owner,window]))w.addEventListener('world-memory:invalidated',reset);
    return ()=>{unsubscribe();run.current?.abort();owner.document.removeEventListener('visibilitychange',reset);
      for(const w of new Set([owner,window]))w.removeEventListener('world-memory:invalidated',reset);};
  },[owner]);
  async function prepare(){
    if(!request||busy||!foreground())return;
    run.current?.abort();
    const read=new AbortController();run.current=read;
    wait(true);tell('Checking the selected versions for both maps…');
    try{
      const checked=await checkDisplayGraph(request,AbortSignal.any([read.signal,AbortSignal.timeout(12_000)]));
      if(!read.signal.aborted&&foreground()){show(checked);tell('Review the exact records below.');}
    }catch{if(!read.signal.aborted)tell('No records were sent. Check access or select fewer records and try again.');}
    finally{if(run.current===read){wait(false);run.current=undefined;}}
  }
  function send(){
    if(!preview||!foreground())return;
    let key:string|undefined;
    try{
      key=issueDisplayGraph(preview,{windowId:host.kind==='window'?host.windowId:undefined,stillCurrent:current,
        restore:host.kind==='route'?()=>{const s=useAppStore.getState(),w=s.windows.find(w=>w.data?.graphTicket===key);
          if(w)s.minimizeWindow(w.id);}:undefined,
        onAccepted:()=>tell('Opened the checked selection in Neural Map.')});
      const id=useAppStore.getState().openWindow('neural-map','Neural Map',{graphTicket:key,returnTo:{}},{width:1200,height:800});
      if(!id)throw Error();
      tell('Waiting for Neural Map to check this selection…');show(undefined);
    }catch{revokeDisplayGraph(key);show(undefined);tell('Nothing was opened. Check this selection again.');}
  }
  return <section className="map-graph-choose" aria-label="Choose records for Neural Map">
    <div><strong>Choose records</strong><span>{selected.size} / {Math.min(rows.length,limit)}</span></div>
    <p>Pick reports separately from a private situation.{partial?' Coverage is incomplete.':''}</p>
    {rows.length>6&&<input type="search" value={query} onChange={e=>search(e.target.value)}
      aria-label="Find a map record" placeholder="Find a record…"/>}
    <fieldset disabled={busy}>
      <legend className="sr-only">Checked map records</legend>
      {matching.length===0&&<p>No records match.</p>}
      {matching.map(row=><label key={row.objectId} title={row.objectId} data-selected={selected.has(row.objectId)||undefined}>
        <input type="checkbox" checked={selected.has(row.objectId)} disabled={!row.pin||(!selected.has(row.objectId)&&selected.size>=limit)}
          onChange={()=>{const next=new Set(selected);if(!next.delete(row.objectId))next.add(row.objectId);
            show(undefined);tell('');pick(next);}}/>
        <span>{row.title}<small>{row.kind}
          {row.pin?' · revision '+row.pin.revision:' · unavailable'}</small></span>
      </label>)}
    </fieldset>
    {status&&<p role="status">{status}</p>}
    {preview?<><ol>{preview.items.map(r=><li key={r.objectId}>{r.title}
      <small>Revision {r.revision} · {r.reviewStatus} · {r.sourceIds.length} {r.sourceIds.length===1?'source':'sources'}</small>
      <details><summary>Record ID</summary><code>{r.objectId}</code></details>
    </li>)}</ol><button type="button" onClick={send}>Open {preview.items.length} in Neural Map</button></>:
      <button type="button" disabled={!request||busy||!watch} onClick={prepare}>{busy?'Checking…':'Check access'}</button>}
  </section>;
}
