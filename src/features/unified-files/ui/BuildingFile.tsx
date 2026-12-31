import {useEffect,useMemo,useRef,useState} from 'react';
import {buildingLimits,type BuildingPin} from '../../../shared/buildingView';
import type {RetainedOriginal} from '../../../platform/workspace/shared/originals';
import type {WorldMemorySource} from '../../../types/worldMemory';
import {launchBuilding} from '../runtime/buildingTicket';
import {currentBuildingFile,unavailable} from '../runtime/buildingRead';
import {BuildingRead} from './BuildingPanel';
import {useOwnerWindow} from '../../../platform/windows/ownerWindow';
import {watchBuildingAccess} from '../runtime/useBuildingRead';

export default function BuildingFile({id,revision,source,file}:{id:string;revision:number;source:WorldMemorySource;file:RetainedOriginal}){
  const delivery=source.metadata.worldMemoryDelivery as {generation:number;policyRevision:string}|undefined;
  const grants=(source.metadata.policyEnvelope as {allowedApplications?:unknown})?.allowedApplications;
  const pin=useMemo<BuildingPin|undefined>(()=>delivery?{objectId:id,revision,sourceId:source.id,version:source.contentHash,
    policyRevision:delivery.policyRevision,generation:delivery.generation,originalId:file.id,sha256:file.sha256,
    bytes:file.bytes,name:file.name,createdAt:file.createdAt}:undefined,[id,revision,file,source,delivery]);
  if(!pin||file.role||file.trashedAt||file.bytes>buildingLimits.bytes||!Array.isArray(grants)||!grants.includes('files'))
    return <p>Footprints require a current file with Files access, up to 1 MiB.</p>;
  return <Actions key={JSON.stringify(pin)} pin={pin} allowMap={grants.includes('world-map')}/>;
}
function Actions({pin,allowMap}:{pin:BuildingPin;allowMap:boolean}){
  const [until,view]=useState(0),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const host=useOwnerWindow();
  const op=useRef<AbortController|undefined>(undefined);
  useEffect(()=>()=>op.current?.abort(),[]);
  const open=async()=>{
    const read=new AbortController();
    op.current?.abort();op.current=read;
    setBusy(true);setError('');
    const cancel=()=>{
      if(read.signal.aborted)return;
      read.abort();setBusy(false);setError(unavailable);
    };
    const timer=host.setTimeout(cancel,8000);
    const stop=watchBuildingAccess(host,pin.sourceId,cancel);
    try{
      const {until}=await currentBuildingFile(pin,'world-map',read.signal,'check');
      if(!read.signal.aborted){view(0);launchBuilding(pin,until);}
    }catch{if(!read.signal.aborted)setError(unavailable);}
    finally{stop();host.clearTimeout(timer);if(!read.signal.aborted)setBusy(false);}
  };
  const session=useMemo(()=>({pin,until}),[pin,until]);
  return <>
    <p>Building footprints · Open a temporary local view for up to three minutes. Use only files you have permission to view. No AI, export or camera movement starts here.</p>
    <div className="bld-controls">
      {!until&&<button type="button" onClick={()=>view(Date.now()+180000)}>Inspect in Files</button>}
      {allowMap?<button type="button" disabled={busy} onClick={open}>{busy?'Checking access…':'View footprints in World Map'}</button>:
        <span>World Map access was not granted for this file.</span>}
    </div>
    {error&&<p role="alert">{error}</p>}
    {!!until&&<BuildingRead session={session} close={()=>view(0)}/>}
  </>;
}
