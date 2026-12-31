import {useSyncExternalStore} from 'react';
import type {Job} from './client';

/** The prediction runs of this visit, kept outside the page: a run is the server's and goes on while the person asks something
 * else or opens another feature (owner, 23 Dec 2026: "when it's done … it looks like nothing actually happened"). `shown` is
 * the run that the Ask page shows; the others stand in a line above it until their answer was opened. */
export interface Run{job:Job;/** The question as it was written, so that a failed run can be asked again. */asked?:unknown;seen:boolean}
interface State{runs:Run[];shown:string|null}
let state:State={runs:[],shown:null};
const listeners=new Set<()=>void>(),KEPT=20;
const set=(next:State)=>{state=next;for(const listener of [...listeners])listener();};
const same=(a:Job,b:Job)=>a.status===b.status&&a.steps.length===b.steps.length&&a.error===b.error;

/** A new run, or what a read of it said. */
export function noteRun(job:Job,asked?:unknown){
 const held=state.runs.find(item=>item.job.jobId===job.jobId);
 if(held&&asked===undefined&&same(held.job,job))return;
 set({...state,runs:held?state.runs.map(item=>item===held?{...item,job,...(asked===undefined?{}:{asked})}:item):[{job,asked,seen:false},...state.runs].slice(0,KEPT)});
}
/** A run that the app no longer knows (it started again): it stops here, or it would be read forever. */
export const lostRun=(job:Job):Job=>({...job,status:'failed',error:'This run is no longer available, for example because the app restarted. Nothing was saved from it; run it again.',finishedAt:new Date().toISOString()});
export const showRun=(jobId:string|null)=>{if(state.shown!==jobId)set({...state,shown:jobId});};
/** Its end was seen, so it leaves the line above the page. */
export const seeRun=(jobId:string)=>set({shown:state.shown===jobId?null:state.shown,runs:state.runs.map(item=>item.job.jobId===jobId?{...item,seen:true}:item)});
const subscribe=(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};};
export const useRuns=()=>useSyncExternalStore(subscribe,()=>state,()=>state);
/** What still has something to say: it runs, or it ended and nobody looked. */
export const openRuns=(value:State)=>value.runs.filter(item=>!item.seen);
