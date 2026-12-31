import React,{useEffect,useRef,useState} from 'react';
import {Check,CircleSlash,Loader2,PencilLine,Plus} from 'lucide-react';
import {startVisibilityOwnedInterval} from '../../../utils/visibilityScheduler';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import LightArt from '../../../shared/ui/LightArt';
import {predictionsClient,type Job,type Outcome,type RunResult,type Step} from './client';
import {followRun} from './followRun';
import {lostRun,noteRun} from './runs';
import {dayLabel} from './words';
import {modelLabel} from '../../../shared/modelName';

/** The real steps of a run, in the order they happen, in plain words. */
const STEPS:Array<{step:Step;label:string}>=[{step:'bind',label:'Finds the record that the question is about'},{step:'pack',label:'Collects what is known now and freezes it'},{step:'predict',label:'Gives each answer a chance, with its sources'},{step:'critic',label:'Looks for faults in that forecast'},{step:'revise',label:'Corrects the forecast once'},{step:'validate',label:'Checks that every citation is real'},{step:'commit',label:'Saves the forecast to Memory'},{step:'recommend',label:'Suggests what to do, if the evidence supports it'}];
export const stepLabel=(step:Step)=>STEPS.find(item=>item.step===step)?.label||'Starts';
export const seconds=(value:number)=>value<60?`${value} s`:`${Math.floor(value/60)} min ${String(value%60).padStart(2,'0')} s`;

/** How questions with the same outcomes resolved here. Context, not evidence; hidden below 5. */
export function BaseRateNote({rate,outcomes}:{rate:NonNullable<RunResult['baseRate']>;outcomes:Outcome[]}){
 if(rate.n<5)return <p className="predictions-note">No base rate yet: {rate.n} earlier question{rate.n===1?'':'s'} with these outcomes resolved (5 needed).</p>;
 return <p className="predictions-note">Base rate from {rate.n} earlier questions with these outcomes: {rate.outcomeIds.map(id=>`${outcomes.find(item=>item.id===id)?.label||id} ${rate.counts[id]||0}`).join(', ')}. Shown to the model as context only.</p>;
}

export function RunProgress({initial,onDone,onSettled,onAskAnother,onAskAgain}:{initial:Job;onDone(result?:RunResult):void;onSettled?():void;/** Leaves the run to go on and opens an empty question. */onAskAnother?():void;/** After a run that made nothing: the question comes back to be changed. */onAskAgain?():void}){
 const [job,setJob]=useState(initial),[now,setNow]=useState(Date.now());
 const [cancelling,setCancelling]=useState(false),[cancelError,setCancelError]=useState('');
 const cancel=()=>{setCancelling(true);setCancelError('');void predictionsClient.cancel(job.jobId).then(setJob).catch(()=>setCancelError('The run could not be cancelled. Try again.')).finally(()=>setCancelling(false));};
 useEffect(()=>followRun(initial),[initial.jobId]); // eslint-disable-line react-hooks/exhaustive-deps
 useEffect(()=>noteRun(job),[job]);
 const settled=useRef(onSettled);settled.current=onSettled;
 useEffect(()=>{if(job.status!=='running')settled.current?.();},[job.status]);
 const ownerWindow=useOwnerWindow();
 useEffect(()=>{if(job.status!=='running')return;const owner=new AbortController();
  // Polls only while the window is visible; a hidden window resumes with a fresh read.
  const poll=startVisibilityOwnedInterval(async()=>{setNow(Date.now());await predictionsClient.job(job.jobId,owner.signal).then(setJob).catch(cause=>{
   // A run that no longer exists (for example after the app restarted) stops here instead of polling forever.
   if(!owner.signal.aborted&&/not found/i.test(String(cause?.message)))setJob(lostRun);});},900,{ownerWindow});
  return()=>{owner.abort();poll.stop();};},[job.jobId,job.status]);
 // A saved prediction opens by itself; a stop or a failure stays here to be read.
 const done=useRef(onDone);done.current=onDone;
 const saved=job.status==='finished'&&job.result?.status==='committed'&&job.result.predictionId?job.result:undefined;
 useEffect(()=>{if(!saved)return;const timer=setTimeout(()=>done.current(saved),700);return()=>clearTimeout(timer);
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[saved?.predictionId]);
 // The separate forecasts are asked at the same time, so one step can be named more than once: its first time counts.
 const steps=job.steps.filter((item,index)=>item.step!==job.steps[index-1]?.step);
 const at=new Map(steps.map(item=>[item.step,Date.parse(item.at)])),end=job.finishedAt?Date.parse(job.finishedAt):now,running=job.status==='running',result=job.result;
 const elapsed=Math.max(0,Math.round((end-Date.parse(job.startedAt))/1000));
 /** How long a finished step took: from its own start to the start of the next one. */
 const took=(step:Step)=>{const start=at.get(step);if(start===undefined)return null;const next=steps[steps.findIndex(item=>item.step===step)+1];return next?Math.max(0,Math.round((Date.parse(next.at)-start)/1000)):null;};
 return <section className="predictions-progress ge-card ge-card-clear" aria-live="polite">
  <LightArt className="predictions-lead-art" x={.82} y={.1} strength={.6}/>
  <header><h2>{running?'Predicting…':job.status==='finished'?(result?.status==='committed'?'Prediction saved':result?.status==='rejected'?'Prediction rejected':'Run stopped'):job.status==='cancelled'?'Cancelled':'Run failed'}</h2>
   {job.question?.text&&<p className="predictions-progress-question">{job.question.text}</p>}
   <p>{modelLabel(job.model)}, {seconds(elapsed)}{job.question?.horizon?`. The question settles by ${dayLabel(job.question.horizon)}`:''}.</p></header>
  <ol className="predictions-steps">{STEPS.map(item=>{const current=running&&job.step===item.step,reached=at.has(item.step)&&!current,time=took(item.step);return <li key={item.step} className={current?'is-current':reached?'is-done':''}>
   <span className="predictions-step-mark" aria-hidden="true">{reached?<Check size={14} strokeWidth={1.8}/>:current?<Loader2 className="predictions-spin" size={15} strokeWidth={1.6}/>:null}</span><span>{item.label}</span>{reached&&time!==null&&<small className="ge-figure">{seconds(time)}</small>}</li>;})}</ol>
  {job.error&&<p className="predictions-error" role="alert">{job.error}</p>}
  {running&&cancelError&&<p className="predictions-error" role="alert">{cancelError}</p>}
  {result?.reason&&<p className="predictions-note">{result.reason}</p>}
  <div className="predictions-actions">
   {running?<><span className="predictions-note">{onAskAnother?'The run goes on when you ask something else or open another feature.':'You can open another feature. The run goes on.'}</span>{onAskAnother&&<button type="button" className="ge-btn" onClick={onAskAnother}><Plus size={15} strokeWidth={1.5} aria-hidden="true"/>Ask another question</button>}<button type="button" className="ge-btn" disabled={cancelling} onClick={cancel}><CircleSlash size={15} strokeWidth={1.5} aria-hidden="true"/>Cancel</button></>
    :<>{onAskAgain&&!saved&&<button type="button" className="ge-btn ge-btn-primary" onClick={onAskAgain}><PencilLine size={15} strokeWidth={1.5} aria-hidden="true"/>Change the question</button>}
     <button type="button" className={`ge-btn${onAskAgain&&!saved?'':' ge-btn-primary'}`} onClick={()=>onDone(result)}>{saved?'See the answer':result?.predictionId?'Open the record':'Back'}</button></>}
  </div>
 </section>;
}
