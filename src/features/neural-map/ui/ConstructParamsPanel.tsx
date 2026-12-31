import React,{useEffect,useRef,useState} from 'react';
import type {NodeSceneSpec} from '../../../shared/nodeSceneSpec';
import {rerunSceneProgram} from '../../../shared/sceneScript/rerunSceneProgram';
import type {ParamValues} from '../../../shared/sceneScript/sceneApi';

/** Adjustable values of a construct the model wrote as a scene script (owner, 12 Dec 2026: recreations "in a
 * manipulative 3D space", beyond what the models make alone). Each value is a param() the script declared; moving it
 * runs the same script again on this computer, with no model call, and the new shape goes through the scene's undo
 * history like any other edit. The script keeps the construct coherent: parts derived from a value follow it. */
const RERUN_DELAY_MS=180;
export default function ConstructParamsPanel({spec,locked,onChange}:{spec:NodeSceneSpec;locked:boolean;onChange:(next:NodeSceneSpec)=>void}){
 const params=spec.program?.params||[];
 const [draft,setDraft]=useState<ParamValues>(()=>Object.fromEntries(params.map(param=>[param.id,param.value])));
 const [problem,setProblem]=useState(''),[notes,setNotes]=useState<string[]>([]);
 const timer=useRef<ReturnType<typeof setTimeout>>(undefined);
 // An undo, a refinement or another construct replaces the values shown.
 const signature=JSON.stringify(params.map(param=>[param.id,param.value]))+(spec.program?.source.length??0);
 // A slider change that still waits belonged to the values before: it must not put them back.
 useEffect(()=>{clearTimeout(timer.current);setDraft(Object.fromEntries(params.map(param=>[param.id,param.value])));setProblem('');},[signature]);// eslint-disable-line react-hooks/exhaustive-deps
 useEffect(()=>()=>clearTimeout(timer.current),[]);
 if(!params.length)return null;
 const commit=(values:ParamValues)=>{
  const result=rerunSceneProgram(spec,values);
  if('problem' in result){setProblem(result.problem);return;}
  setProblem('');setNotes(result.notes.slice(0,4));onChange(result.spec);
 };
 const change=(id:string,value:number|boolean|string,now=false)=>{
  const values={...draft,[id]:value};setDraft(values);clearTimeout(timer.current);
  if(now)commit(values);else timer.current=setTimeout(()=>commit(values),RERUN_DELAY_MS);
 };
 // Back to the values the model wrote (one more undoable edit).
 const reset=()=>{clearTimeout(timer.current);const values=Object.fromEntries(params.map(param=>[param.id,param.initial]));setDraft(values);commit(values);};
 const adjusted=params.some(param=>(draft[param.id]??param.value)!==param.initial);
 return <section className="construct-params" aria-label="Adjustable values of this construct">
  <div className="construct-params-head"><h4>Adjust</h4>{adjusted&&<button type="button" className="construct-params-reset" onClick={reset} disabled={locked}>Model’s values</button>}</div>
  <p>Values the model made adjustable. A change rebuilds the construct here, with no model call.</p>
  <ul>{params.map(param=>{
   const value=draft[param.id]??param.value;
   if(typeof param.value==='boolean')return <li key={param.id} className="construct-param is-toggle"><label>
    <input type="checkbox" checked={Boolean(value)} disabled={locked} onChange={event=>change(param.id,event.target.checked,true)}/><span>{param.label}</span></label></li>;
   if(param.choices?.length)return <li key={param.id} className="construct-param"><label><span>{param.label}</span>
    <select className="base-select" value={String(value)} disabled={locked} onChange={event=>change(param.id,event.target.value,true)}>{param.choices.map(choice=><option key={choice} value={choice}>{choice}</option>)}</select></label></li>;
   const min=param.min??0,max=param.max??1,step=param.step??Number(((max-min)/100).toPrecision(2));
   const shown=Number(value).toLocaleString('en-US',{maximumFractionDigits:Math.max(0,Math.min(4,-Math.floor(Math.log10(step))))});
   return <li key={param.id} className="construct-param"><label>
    <span className="construct-param-row"><span>{param.label}</span><strong>{shown}{param.unit?` ${param.unit}`:''}</strong></span>
    <input type="range" min={min} max={max} step={step} value={Number(value)} disabled={locked} aria-valuetext={`${shown}${param.unit?` ${param.unit}`:''}`}
     onChange={event=>change(param.id,Number(event.target.value))}/>
   </label></li>;
  })}</ul>
  {problem&&<p role="alert" className="construct-params-problem">{problem}</p>}
  {!problem&&notes.length>0&&<ul className="construct-params-notes">{notes.map(note=><li key={note}>{note}</li>)}</ul>}
 </section>;
}
