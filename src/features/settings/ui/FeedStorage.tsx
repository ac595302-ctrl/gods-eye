import React,{useEffect,useState} from 'react';
import {Database,RotateCcw} from 'lucide-react';
import {memoryOriginLabel} from '../../../shared/memoryOriginLabel';
import './feedStorage.css';

const base='/api/world-memory/storage/';
type Summary={
  settings:{backupGB:number;databaseGB:number;unreadDays:number};
  used:number; allocated:number; wal?:number; limit:number; free:number|null; low:boolean; paused:boolean;
  trash:{article:string;title:string}[];
};
type AppSize={app:string;bytes:number;records:number};
const size=(bytes:number)=>bytes>=1e9?(bytes/1e9).toFixed(2)+' GB':bytes>=1e6?(bytes/1e6).toFixed(1)+' MB':Math.ceil(bytes/1000)+' KB';
const choices=(values:number[],current:number)=>Array.from(new Set([...values,current])).sort((a,b)=>a-b);
async function call(path:string,signal?:AbortSignal,body?:object) {
  const response=await fetch(base+path,{credentials:'same-origin',cache:'no-store',signal,
    ...(body?{method:path==='settings'?'PUT':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  if(!response.ok) throw Error('Storage could not be updated. Refresh and try again.');
  if(response.status!==204)return response.json();
}

export default function FeedStorage({bin=false,onTrash}:{bin?:boolean;onTrash?:(present:boolean)=>void}) {
  const [info,setInfo]=useState<Summary>(),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [revision,refresh]=useState(0),[expand,setExpand]=useState(false),[apps,setApps]=useState<AppSize[]>();
  useEffect(()=>{
    const controller=new AbortController();
    void call('feed',controller.signal).then(value=>{
      if(!Array.isArray(value?.trash) || !value.settings || !Number.isFinite(value.used)) throw Error('Invalid storage summary');
      if(!controller.signal.aborted){setInfo(value);setBusy(false);setError('');}})
      .catch(()=>{if(!controller.signal.aborted){setError('Could not read storage.');setBusy(false);}});
    return ()=>controller.abort();
  },[revision]);
  useEffect(()=>{
    if(!expand)return;
    const controller=new AbortController();
    setApps(undefined);
    void call('features',controller.signal).then(data=>{if(!Array.isArray(data))throw Error("Invalid sources");if(!controller.signal.aborted)setApps(data);})
      .catch(()=>{if(!controller.signal.aborted){setError('Could not measure saved sources.');setExpand(false);}});
    return ()=>controller.abort();
  },[expand,revision]);
  useEffect(()=>{onTrash?.(!!info?.trash.length);},[info,onTrash]);
  async function change(path:string,body:object){
    setBusy(true);
    try{await call(path,undefined,body);refresh(v=>v+1);}
    catch{setError('Change failed. Refresh and try again.');setBusy(false);}
  }
  if(!info)return error?<button className="ge-btn" onClick={()=>refresh(v=>v+1)}>{error} Retry</button>:null;
  const {settings,trash}=info;
  if(bin && !trash.length)return null;
  const list=trash.length>0 && <details className="feed-restore">
    <summary>Unread articles in Trash · {trash.length}{trash.length===50?' shown':''}</summary>
    <p>These articles stay recoverable when you empty other Trash. Restoring keeps them out of automatic cleanup.</p>
    {trash.map(item=><div className="feed-space-row" key={item.article}><span>{item.title}</span>
      <button disabled={busy} onClick={()=>void change('restore',{article:item.article})}>Restore</button></div>)}
  </details>;
  return <section aria-label={bin?'Unread article recovery':'Database storage'} className="feed-space">
    {!bin && <>
      <header><Database size={18}/><h2>Database storage</h2>
        <button aria-label="Refresh storage" disabled={busy} onClick={()=>refresh(v=>v+1)}><RotateCcw size={14}/></button>
      </header>
      <div className="feed-space-row"><strong>{size(info.used)} of {settings.databaseGB} GB</strong>
        <span>{info.free===null?'Free space unknown':size(info.free)+' free on disk'}</span></div>
      <progress aria-label="Workspace database use" max={info.limit} value={Math.min(info.limit,info.used)}/>
      <p>{size(info.allocated)} allocated to the database, {size(info.wal ?? 0)} in the write-ahead log.</p>
      {info.paused && <strong role="status">Automatic feed saving paused. {info.low?'Check disk space. Saving needs at least 3 GB free.':'The database reached its limit.'} You can still browse Global Feed.</strong>}
      <label>Automatic saving limit<select disabled={busy} value={settings.databaseGB} onChange={e=>void change('settings',{databaseGB:Number(e.target.value)})}>
        {choices([1,2,4,8,16,32,64,128],settings.databaseGB).map(n=><option value={n} key={n}>{n} GB</option>)}</select></label>
      <label>Move unread articles to Trash<select disabled={busy} value={settings.unreadDays} onChange={e=>void change('settings',{unreadDays:Number(e.target.value)})}>
        {choices([0,7,14,30,60,90,180,365],settings.unreadDays).map(n=><option value={n} key={n}>{n?'After '+n+' days or at limit':'Only at limit'}</option>)}</select></label>
      <p>At the limit, automatic feed saving pauses. Memory moves a small batch of eligible unread automatic imports to recoverable Trash during idle time. Read, saved and unclassified articles stay. Trash still uses database space, and allocated space can be reused. Manual saves can exceed the limit.</p>
      <details>
        <summary>Upgrade backups</summary>
        <label>Backup budget<select disabled={busy} value={settings.backupGB} onChange={e=>void change('settings',{backupGB:Number(e.target.value)})}>
          {choices([1,2,4,8,16,32,64,128],settings.backupGB).map(n=><option value={n} key={n}>{n} GB</option>)}</select></label>
        <p>Applies on the next upgrade that needs a database backup. Keeps up to three copies, always keeping the latest verified one even if larger. Your exports stay untouched.</p>
      </details>
      <details onToggle={e=>setExpand(e.currentTarget.open)}>
        <summary>Saved sources by app</summary>
        <p>Source content before compression. The database also holds shared indexes, images and links. {size(info.allocated-info.used)} available for reuse inside the database.</p>
        {!apps?'Measuring…':!apps.length?'No sources yet.':apps.map(a=><div key={a.app} className="feed-space-row"><span>{memoryOriginLabel(a.app)} · {a.records.toLocaleString()}</span><strong>{size(a.bytes)}</strong></div>)}
      </details>
    </>}
    {list}
    {error && <p role="alert">{error}</p>}
  </section>;
}
