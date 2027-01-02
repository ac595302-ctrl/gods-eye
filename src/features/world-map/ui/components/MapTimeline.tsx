import type { ArchiveControls } from './FrontlineTimeline';
import { lazy } from '../../../../platform/lazyView';
const FrontlineTimeline = lazy(() => import('./FrontlineTimeline').then(({FrontlineTimeline})=>({default:FrontlineTimeline})));
import './frontlineTimeline.css';
import React,{useEffect,useId,useRef,useState} from 'react';
import { useScreenShown } from '../../../../platform/sessions/screenShown';
import {ChevronDown,ChevronUp,Clock,Pause,Play,Radio,X} from 'lucide-react';
import {startVisibilityOwnedInterval} from '../../../../utils/visibilityScheduler';
import {TIMELINE_FUTURE_HOURS,TIMELINE_PAST_HOURS,TIMELINE_SPEEDS,clampTimelineTime} from '../../runtime/mapTimeline';

const SPEED_LABEL:Record<number,string>={1:'Real time',60:'1 min / s',600:'10 min / s',3600:'1 hour / s'};
const relative=(ms:number)=>{const minutes=Math.round(ms/60000);if(Math.abs(minutes)<1)return 'now';const unit=Math.abs(minutes)>=90?`${Math.round(Math.abs(minutes)/60)} h`:`${Math.abs(minutes)} min`;return minutes<0?`${unit} ago`:`in ${unit}`;};

/** World Map timeline: Live by default. Moving the time shows satellites where they will be or were,
 * news and quakes reported by then, natural events at their reported position by then (with their reported track),
 * and aircraft positions from loaded tracks.
 * Play moves time forward at the chosen speed. Nothing is fetched for a past or future time. */
export default function MapTimeline({value,onChange,recordedSince,open,onOpenChange,archive}:{archive?:ArchiveControls;value:Date|null;onChange(value:Date|null):void;recordedSince:number|null;open:boolean;onOpenChange(open:boolean):void}){
 const timelineId=useId();
 const [opening,setOpening]=useState(false),[failure,setFailure]=useState(false);
 const generation=useRef(0);
 useEffect(()=>()=>{generation.current++;},[open]);
 useEffect(()=>{if(!open)setOpening(false);},[open]);
 const enterArchive=async()=>{
  const attempt=++generation.current;
  setPlaying(false);setOpening(true);setFailure(false);
  try{
   const {loadFrontlineArchive}=await import('../../runtime/frontlineArchive');
   const editions=await loadFrontlineArchive();
   if(!editions.length)throw Error();
   if(attempt===generation.current)archive?.select({editions,index:editions.length-1});
  }catch{if(attempt===generation.current)setFailure(true);}
  finally{if(attempt===generation.current)setOpening(false);}
 };
 const selected=archive?.selection;
 // Entering from the situation panel opens the same timeline as the map clock.
 const inReplay=Boolean(selected);
 const [playing,setPlaying]=useState(false),[speed,setSpeed]=useState<number>(600);
 // The recent-time clock clamps to its own window. It must never tick into an archive.
 useEffect(()=>{
  if(!inReplay)return;
  generation.current++;
  setPlaying(false);
  setOpening(false);
  onOpenChange(true);
 },[inReplay,onOpenChange]);
 const latest=useRef(value);latest.current=value;
 const seen=useScreenShown();
 useEffect(()=>{if(inReplay||!playing||!seen)return;let last=performance.now();const timer=startVisibilityOwnedInterval(()=>{const now=performance.now(),step=Math.min(now-last,1000)*speed;last=now;
  const base=(latest.current||new Date()).getTime(),next=clampTimelineTime(base+step);onChange(new Date(next));if(next>=Date.now()+TIMELINE_FUTURE_HOURS*3600_000-1000)setPlaying(false);},250);return ()=>timer.stop();},[playing,speed,onChange,seen,inReplay]);
 useEffect(()=>{if(!value)setPlaying(false);},[value]);
 useEffect(()=>{if(!open)setPlaying(false);},[open]);
 const now=Date.now(),current=value?value.getTime():now;
 return <div className="world-timeline-segment">
  <button type="button" className="world-timeline-toggle" onClick={()=>onOpenChange(!open)} aria-label="Open the map timeline" aria-expanded={open} aria-controls={timelineId} data-set={value?true:undefined}><Clock size={15} aria-hidden="true"/><span>{selected?selected.editions[selected.index].date:value?relative(value.getTime()-now):'Live'}</span>{open?<ChevronDown size={14}/>:<ChevronUp size={14}/>}</button>
  {open&&<section id={timelineId} className="world-timeline world-map-glass" aria-label="Map timeline" onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();onOpenChange(false);}}}>
  {selected && archive ? <React.Suspense fallback={<span role="status">Opening timeline…</span>}><FrontlineTimeline select={archive.select} events={archive.events} selection={selected} close={()=>onOpenChange(false)}/></React.Suspense> : <>
  <div className="world-timeline-row">
   <button type="button" className="world-timeline-live" data-active={!value||undefined} onClick={()=>{setPlaying(false);onChange(null);}}><Radio size={13} aria-hidden="true"/>Live</button>
   <button type="button" className="world-timeline-icon" aria-label={playing?'Pause':'Play'} onClick={()=>{if(!value)onChange(new Date(now-3*3600_000));setPlaying(state=>!state);}}>{playing?<Pause size={14}/>:<Play size={14}/>}</button>
   <input type="range" aria-label="Map time" min={now-TIMELINE_PAST_HOURS*3600_000} max={now+TIMELINE_FUTURE_HOURS*3600_000} step={60_000} value={current} onChange={event=>{setPlaying(false);const next=Number(event.target.value);onChange(Math.abs(next-Date.now())<90_000?null:new Date(next));}}/>
   <span className="world-timeline-time"><strong>{new Date(current).toLocaleString(undefined,{weekday:'short',hour:'2-digit',minute:'2-digit'})}</strong>{value?` · ${relative(current-now)}`:' · live'}</span>
   <select aria-label="Playback speed" value={speed} onChange={event=>setSpeed(Number(event.target.value))}>{TIMELINE_SPEEDS.map(item=><option key={item} value={item}>{SPEED_LABEL[item]}</option>)}</select>
   <button type="button" className="world-timeline-icon" aria-label="Collapse the timeline" onClick={()=>{setPlaying(false);onOpenChange(false);}}><X size={15}/></button>
  </div>
  <p className="world-timeline-note">News and quakes: the {TIMELINE_PAST_HOURS} hours before this time. Natural events, fires and outages: as reported by then. Satellites: where they are then. Cameras: the picture from then, where there is one. Aircraft: loaded positions{recordedSince?` since ${new Date(recordedSince).toLocaleString(undefined,new Date(recordedSince).toDateString()===new Date().toDateString()?{hour:'2-digit',minute:'2-digit'}:{weekday:'short',hour:'2-digit',minute:'2-digit'})}`:', where available'}.</p>
  {archive?.history && <button type="button" className="frontline-enter" disabled={opening} onClick={archive.history}>Conflict history · {archive.scopeName || 'Map view'}<ChevronDown size={14}/></button>}
  {archive && <button className="frontline-enter" type="button" onClick={enterArchive} disabled={opening}>{opening?'Loading dated maps…':failure?'Unable to read the archive. Try again':'Ukraine · Replay territorial control'}<ChevronDown size={14}/></button>}
  </>}
 </section>}
 </div>;
}
