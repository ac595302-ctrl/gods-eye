import {useEffect,useRef,useState} from 'react';
import {buildingLimits} from '../../../shared/buildingView';
import './buildingPanel.css';

export default function BuildingImport({close,refresh,find}:{close:()=>void;refresh:()=>void;find:(name:string)=>void}){
  const dialog=useRef<HTMLDialogElement>(null),pending=useRef<AbortController|undefined>(undefined);
  const [file,setFile]=useState<File>(),[map,allowMap]=useState(false),[approved,approve]=useState(false);
  const [saved,received]=useState<{name:string;replayed:boolean}>(),[busy,setBusy]=useState(false),[error,setError]=useState('');
  useEffect(()=>{
    const element=dialog.current!;
    element.showModal();
    return ()=>{pending.current?.abort();element.close();};
  },[]);
  const retain=async()=>{
    if(!file||!approved||busy)return;
    if(!/\.geojson$/i.test(file.name)||!file.size||file.size>buildingLimits.bytes){
      setError('Choose a nonempty .geojson file up to 1 MiB.');return;
    }
    const controller=new AbortController();
    pending.current=controller;
    setBusy(true);setError('');
    const timer=setTimeout(()=>{
      if(controller.signal.aborted)return;
      controller.abort();setBusy(false);setError('The request timed out. Check Files before retrying.');refresh();
    },50_000);
    try{
      const query=new URLSearchParams({name:file.name,mimeType:'application/geo+json'});
      const response=await fetch('/api/workspace/originals?'+query,{method:'POST',credentials:'same-origin',
        headers:{'Content-Type':'application/octet-stream','X-GodsEye-Building-View':map?'world-map':'files'},
        body:file,signal:controller.signal});
      const result=await response.json();
      if(!response.ok)throw Error(result.error||'This file could not be saved.');
      if(!controller.signal.aborted){
        received({name:result.original.name,replayed:result.replayed===true});
        refresh();
      }
    }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Check Files before retrying.');}
    finally{clearTimeout(timer);if(!controller.signal.aborted)setBusy(false);}
  };
  return <dialog ref={dialog} aria-label="Building footprints" onCancel={e=>{e.preventDefault();if(!busy)close();}}
    style={{margin:'auto',width:'min(430px,calc(100% - 32px))',maxHeight:'calc(100% - 32px)',overflow:'auto',border:0,padding:0,borderRadius:14}}>
    <div className="bld-view">
      <header><strong>Building footprints</strong><button type="button" disabled={busy} onClick={close}>Close</button></header>
      {saved?<><p role="status">{saved.replayed?'These bytes already exist. The original name and access are unchanged.':
        'Saved locally. Open its source record when it appears in Files.'}</p>
        <button type="button" onClick={()=>find(saved.name)}>Find {saved.name}</button></>:<>
        <button type="button" disabled={busy} onClick={()=>find('.geojson')}>Find existing GeoJSON in Files</button>
        <p>Save a new WGS84 GeoJSON collection of whole buildings. Up to 128 buildings, 6,400 positions, 20 km and 1 MiB.</p>
        <details><summary>Supported fields</summary>
          <p>Each Feature needs a unique id, Polygon or MultiPolygon coordinates in longitude, latitude order and a building tag or kind=building.
            Up to 8 rings and 192 positions per feature. No parts or roofprints.</p>
          <p>Use source, license and observed_at on the collection or feature properties. Include height_m or height_ft and height_basis measured or surveyed for a height schematic. Other heights stay in plan.</p>
        </details>
        <input type="file" aria-label="New GeoJSON file" accept=".geojson" disabled={busy} style={{maxWidth:'100%'}}
          onChange={e=>{setFile(e.target.files?.[0]);allowMap(false);approve(false);setError('');}}/>
        <label><input type="checkbox" disabled={!file||busy} checked={map} onChange={e=>{allowMap(e.target.checked);approve(false);}}/> Also allow local viewing in World Map</label>
        <p>Files retains the original until removed. New files prohibit model processing and export through this grant. Existing originals keep their first permissions.</p>
        <label><input type="checkbox" checked={approved} disabled={!file||busy} onChange={e=>approve(e.target.checked)}/> I have permission to retain this file and view it in {map?'Files and World Map':'Files'}.</label>
        {error&&<p role="alert">{error}</p>}
        <button type="button" disabled={!approved||busy} onClick={()=>void retain()}>{busy?'Validating file…':'Save in Unified Files'}</button>
      </>}
    </div>
  </dialog>;
}
