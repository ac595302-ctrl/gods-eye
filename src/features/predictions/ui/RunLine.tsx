import React,{useEffect,useRef,useState} from 'react';
import {Check,CircleAlert,Loader2,X} from 'lucide-react';
import {startVisibilityOwnedInterval} from '../../../utils/visibilityScheduler';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import {predictionsClient,type Summary} from './client';
import {lostRun,noteRun,seeRun,type Run} from './runs';
import {seconds,stepLabel} from './RunProgress';
import {percent} from './words';

/** The predictions that run, or that ended while the person did something else. Each keeps its place here until its answer is
 * opened, so a finished one is never lost. */
export function RunLine({runs,list:made,ask,onShow,onAnswer}:{runs:Run[];/** Above the question field, whose cards stand in from the page's edge. */ask:boolean;list:Summary[];onShow(jobId:string):void;onAnswer(jobId:string,predictionId:string):void}){
 const list=useRef(runs);list.current=runs;
 const [now,setNow]=useState(Date.now()),running=runs.filter(item=>item.job.status==='running').map(item=>item.job.jobId).join(',');
 const ownerWindow=useOwnerWindow();
 useEffect(()=>{if(!running)return;const owner=new AbortController();
  const poll=startVisibilityOwnedInterval(async()=>{setNow(Date.now());await Promise.all(running.split(',').map(id=>predictionsClient.job(id,owner.signal).then(job=>noteRun(job)).catch(cause=>{const held=owner.signal.aborted||!/not found/i.test(String(cause?.message))?undefined:list.current.find(item=>item.job.jobId===id);if(held)noteRun(lostRun(held.job));})));},1500,{ownerWindow});
  return()=>{owner.abort();poll.stop();};},[running]);
 if(!runs.length)return null;
 return <section className={`predictions-runs${ask?' is-ask':''}`} aria-label="Your runs"><ul>{runs.map(({job})=>{
  const going=job.status==='running',id=job.status==='finished'&&job.result?.status==='committed'?job.result.predictionId:undefined;
  const answer=id?made.find(item=>item.predictionId===id):undefined,said=answer&&typeof answer.probability==='number'?`${answer.outcomeLabel||answer.outcome}, ${percent(answer.probability)}`:'';
  const line=going?`${stepLabel(job.step)}, ${seconds(Math.max(0,Math.round((now-Date.parse(job.startedAt))/1000)))}`:id?said?`The answer: ${said}`:'The answer is ready':job.status==='cancelled'?'You stopped this one':'It ended without a prediction';
  return <li key={job.jobId} data-state={going?'going':id?'ready':'failed'}>
   <span className="predictions-step-mark" aria-hidden="true">{going?<Loader2 className="predictions-spin" size={15} strokeWidth={1.6}/>:id?<Check size={14} strokeWidth={1.8}/>:<CircleAlert size={15} strokeWidth={1.6}/>}</span>
   <span className="predictions-run-text"><strong>{job.question?.text||'A prediction'}</strong><small role={going?undefined:'status'}>{line}</small></span>
   {id?<button type="button" className="ge-btn ge-btn-primary" onClick={()=>onAnswer(job.jobId,id)}>See the answer</button>:<button type="button" className="ge-btn" onClick={()=>onShow(job.jobId)}>{going?'Show':'Why'}</button>}
   {!going&&<button type="button" className="predictions-icon-button" aria-label={`Close the line of “${job.question?.text||'a prediction'}”`} title="Close" onClick={()=>seeRun(job.jobId)}><X size={15} strokeWidth={1.5} aria-hidden="true"/></button>}
  </li>;})}</ul></section>;
}
