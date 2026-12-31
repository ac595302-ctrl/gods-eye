import React,{useEffect,useRef,useState} from 'react';
import {Download,FileVideo,Save,X} from 'lucide-react';
import type {NodeScene} from '../../../components/nodeEngine/nodeScene';
import {GIF_RATES,MP4_RATES,playbackSecondsPerView,TIMELAPSE_SECONDS,TIMELAPSE_SIZES} from '../../../components/nodeEngine/timelapse/schedule';
import {downloadTimelapse,timelapseBlocker,type TimelapseFile,type TimelapseOptions} from './buildTimelapse';
import './timelapse.css';

/** What the panel shows about the last or current export; kept by the Build panel, so collapsing it loses nothing. */
export type TimelapseStatus={fraction?:number;file?:TimelapseFile;saving?:boolean;saved?:{recordId:string};message?:string;problem?:string};

export default function TimelapsePanel({scene,captures,simulation,timedArrivals,running,status,onExport,onSave,onOpenRecord,onClose}:{
 scene:NodeScene;captures:number;simulation:boolean;
 /** This session recorded when each part arrived. */
 timedArrivals:boolean;
 running:boolean;status:TimelapseStatus|null;
 onExport(options:TimelapseOptions):void;onSave():void;onOpenRecord(recordId:string):void;onClose():void;
}){
 const constructionBlocked=timelapseBlocker(scene,captures,'construction'),playbackBlocked=timelapseBlocker(scene,captures,'arrangements');
 const [chosen,setChosen]=useState<TimelapseOptions['method']|null>(null);
 const method:TimelapseOptions['method']=chosen&&!(chosen==='construction'?constructionBlocked:playbackBlocked)?chosen:constructionBlocked&&!playbackBlocked?'arrangements':'construction';
 const [format,setFormat]=useState<'mp4'|'gif'>('mp4'),[size,setSize]=useState(0),[rate,setRate]=useState<Record<'mp4'|'gif',number>>({mp4:30,gif:20});
 const [length,setLength]=useState<string>('6'),[view,setView]=useState<'fit'|'current'>('fit');
 const [width,height]=TIMELAPSE_SIZES[format][Math.min(size,TIMELAPSE_SIZES[format].length-1)];
 const fps=rate[format],views=scene.formations.length;
 const playback=method==='arrangements'&&length==='playback';
 const seconds=playback?views*playbackSecondsPerView(simulation):Number(length==='playback'?'6':length);
 const frames=Math.round(seconds*fps),blocked=method==='construction'?constructionBlocked:playbackBlocked;
 const file=status?.file,saved=file?.provenance.construct.saved;
 const panel=useRef<HTMLElement>(null),result=useRef<HTMLDivElement>(null);
 // The Build island scrolls: show the controls when they open, and each finished file when it arrives.
 useEffect(()=>{panel.current?.scrollIntoView?.({block:'nearest'});},[]);
 useEffect(()=>{result.current?.scrollIntoView?.({block:'nearest'});},[file,status?.saved,status?.problem]);
 return <section ref={panel} className="node-timelapse ge-panel" aria-label="Timelapse export">
  <header><FileVideo size={14}/><strong>Timelapse</strong><button type="button" aria-label="Close timelapse export" onClick={onClose}><X size={14}/></button></header>
  <div className="node-timelapse-options">
   <label>Shows<select aria-label="Timelapse content" value={method} disabled={running} onChange={event=>setChosen(event.target.value as TimelapseOptions['method'])}>
    <option value="construction" disabled={Boolean(constructionBlocked)}>Construction</option>
    <option value="arrangements" disabled={Boolean(playbackBlocked)}>Arrangements</option></select></label>
   <label>Format<select aria-label="Timelapse format" value={format} disabled={running} onChange={event=>{setFormat(event.target.value as 'mp4'|'gif');setSize(0);}}><option value="mp4">MP4 video</option><option value="gif">GIF</option></select></label>
   <label>Size<select aria-label="Timelapse size" value={size} disabled={running} onChange={event=>setSize(Number(event.target.value))}>{TIMELAPSE_SIZES[format].map(([w,h],index)=><option key={`${w}x${h}`} value={index}>{w} × {h}</option>)}</select></label>
   <label>Frames/s<select aria-label="Timelapse frame rate" value={fps} disabled={running} onChange={event=>setRate(current=>({...current,[format]:Number(event.target.value)}))}>{(format==='gif'?GIF_RATES:MP4_RATES).map(value=><option key={value} value={value}>{value}</option>)}</select></label>
   <label>Length<select aria-label="Timelapse length" value={playback?'playback':length==='playback'?'6':length} disabled={running} onChange={event=>setLength(event.target.value)}>
    {method==='arrangements'&&<option value="playback">As Play</option>}{TIMELAPSE_SECONDS.map(value=><option key={value} value={value}>{value} s</option>)}</select></label>
   <label>Camera<select aria-label="Timelapse camera" value={view} disabled={running} onChange={event=>setView(event.target.value as 'fit'|'current')}><option value="fit">Fit construct</option><option value="current">Current view</option></select></label>
  </div>
  <p className="node-timelapse-note">{blocked||(method==='construction'
    ?timedArrivals?'Parts appear in the order and rhythm they arrived from the model; the wait before the first part is left out.':'Arrival times were not kept for this construct: parts appear in their authored order, evenly spaced.'
    :`${views} arrangements in order, each held for an equal time.`)} {blocked?'':`${frames.toLocaleString()} frames · ${(frames/fps).toLocaleString(undefined,{maximumFractionDigits:2})} s. Keep this window visible while it draws.`}</p>
  <div className="node-timelapse-actions">
   <button type="button" className="ge-btn ge-btn-primary ge-btn-small" disabled={running||Boolean(blocked)} onClick={()=>onExport({method,format,width,height,fps,seconds:playback?'playback':Number(length==='playback'?'6':length),camera:view})}>Export timelapse</button>
   {running&&status?.fraction!==undefined&&<progress aria-label="Timelapse export progress" max={1} value={status.fraction}/>}
  </div>
  {file&&<div ref={result} className="node-timelapse-result" role="group" aria-label="Exported timelapse">
   <p><strong>{file.name}</strong><br/>{file.provenance.output.width} × {file.provenance.output.height} · {file.provenance.output.frames.toLocaleString()} frames · {file.provenance.output.seconds.toLocaleString(undefined,{maximumFractionDigits:2})} s · {(file.blob.size/1024/1024).toLocaleString(undefined,{maximumFractionDigits:2})} MB. A derived rendering, not evidence.</p>
   <div>
    <button type="button" className="ge-btn ge-btn-small" onClick={()=>downloadTimelapse(file)}><Download size={13}/><span>Download again</span></button>
    {status?.saved?<button type="button" className="ge-btn ge-btn-small" onClick={()=>onOpenRecord(status.saved!.recordId)}>Open in Unified Files ↗</button>
     :<button type="button" className="ge-btn ge-btn-small" disabled={running||status?.saving||!saved} onClick={onSave}><Save size={13}/><span>{status?.saving?'Saving…':'Save video to Unified Memory'}</span></button>}
   </div>
   {!saved&&!status?.saved&&<p>To keep it in Memory, save the construct first, then export again: the video links to the saved construct.</p>}
  </div>}
  {(status?.problem||status?.message)&&<p role={status.problem?'alert':'status'} className="node-timelapse-note">{status.problem||status.message}</p>}
 </section>;
}
