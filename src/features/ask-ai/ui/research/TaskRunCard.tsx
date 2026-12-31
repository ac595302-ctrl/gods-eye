import React,{useEffect,useState} from 'react';
import {LoaderCircle} from 'lucide-react';
import {startVisibilityOwnedInterval} from '../../../../utils/visibilityScheduler';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import {formatClock} from './runCardModel';

export type TaskSegment={key:string;state:'completed'|'failed'|'cancelled'|'running'|'waiting';weight:number;label:string};

/** The run card's look for Codex work that reports one status rather than a list of steps. */
export default function TaskRunCard({surface,title,detail,status,measure,segments,running=true,children,testId}:{
 surface:string;title:string;detail:React.ReactNode;status:string;measure?:string;segments?:TaskSegment[];running?:boolean;children?:React.ReactNode;testId?:string;
}){
 const [startedAt]=useState(()=>Date.now()),[now,setNow]=useState(startedAt);
 const ownerWindow = useOwnerWindow();
 useEffect(()=>{if(!running)return;const timer=startVisibilityOwnedInterval(()=>setNow(Date.now()),1000,{ownerWindow});return()=>timer.stop();},[running]);
 return <section className="research-run-card research-task-card" aria-label={title} data-surface={surface} data-state={running?'running':'completed'} data-testid={testId}>
  <header className="research-run-head"><div><strong>{title}</strong></div>{measure&&<small>{measure}</small>}<em>{status}</em></header>
  <div className="research-run-current" role="status">
   {running&&<span className="research-run-icon"><LoaderCircle size={14} className="research-spin" aria-hidden="true"/></span>}
   <div><strong>{detail}</strong></div>
   {running&&<span className="research-run-clock">{formatClock(now-startedAt)}</span>}
  </div>
  {!!segments?.length&&<div className="research-run-bar research-task-bar" aria-hidden="true">{segments.filter(segment=>segment.weight>0).map(segment=><i key={segment.key} title={segment.label} data-state={segment.state} style={{flexGrow:segment.weight}}/>)}</div>}
  {children&&<footer className="research-run-foot">{children}</footer>}
 </section>;
}
