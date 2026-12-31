import CatalogModelControl from './CatalogModelControl';
import './research.css';
import {useAppStore} from '../../../../store/useAppStore';
import React,{useEffect,useState} from 'react';
import type {ResearchModel} from '../../../../shared/externalResearch';
import {isResearchEngineValidated} from '../../../../shared/researchDiscovery';
export function useNativePreparation(){
 const [models,setModels]=useState<ResearchModel[]>([]),[model,setModel]=useState(''),[effort,setEffort]=useState(''),[error,setError]=useState(''),[retry,setRetry]=useState(0);
 useEffect(()=>{const c=new AbortController();setError('');fetch('/api/connectors/research/engines?engine=codex',{credentials:'same-origin',signal:c.signal}).then(async r=>{const v=await r.json();if(!r.ok)throw Error(v.error||'Codex discovery failed.');const e=v.engines?.find((e:any)=>e.id==='codex');if(!e||!isResearchEngineValidated(e))throw Error(e?.error||'Connect Codex in Settings to prepare a draft.');if(!c.signal.aborted){setModels(e.models);setModel(current=>e.models.some((m:ResearchModel)=>m.id===current)?current:e.models.find((m:ResearchModel)=>/luna/i.test(m.id))?.id||e.models[0]?.id||'');}}).catch(e=>{if(!c.signal.aborted)setError(e.message);});return()=>c.abort();},[retry]);
 const selected=models.find(m=>m.id===model),effectiveEffort=selected?.efforts.includes(effort)?effort:selected?.defaultEffort||selected?.efforts[0];
 return {models,model,setModel,effort:effectiveEffort,setEffort,error,retry:()=>setRetry(v=>v+1),ready:!!selected&&!error};
}
export function NativePreparationControl({value,disabled=false}:{value:ReturnType<typeof useNativePreparation>;disabled?:boolean}){
 const engine={id:'codex' as const,installed:value.models.length>0,authenticated:value.ready,models:value.models};
 return <CatalogModelControl label="Codex preparation model and reasoning" engines={[engine]} engineIds={['codex']} engine={engine} model={value.models.find(model=>model.id===value.model)||null} effort={value.effort} disabled={disabled} loading={!value.models.length&&!value.error} error={value.error} onRetry={value.retry} onEngine={()=>{}} onModel={value.setModel} onEffort={value.setEffort} onManage={()=>useAppStore.getState().openWindow('external-apps','External Apps')}/>;
}
export async function runNativePreparation(body:Record<string,unknown>,signal:AbortSignal){const r=await fetch('/api/connectors/research/prepare',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal});const v=await r.json();if(!r.ok)throw Error(v.error||'Codex preparation failed.');return v;}
