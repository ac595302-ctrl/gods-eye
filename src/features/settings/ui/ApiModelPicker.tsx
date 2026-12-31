import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import './settingsWorkspace.css';
import ModelPickerControl from '../../../components/ai/ModelPickerControl';
import ModelCatalog from '../../../components/ai/ModelCatalog';

type Provider = 'gemini' | 'openrouter' | 'groq';
/** Provider metadata is loaded only on demand. A catalog failure never replaces a saved model. */
export default function ApiModelPicker({provider,value,onChange}:{provider:Provider;value:string;onChange(value:string):void}) {
  const [open,setOpen]=useState(false),[retry,setRetry]=useState(0);
  const [models,setModels]=useState<{id:string;name:string}[]>([]),[loading,setLoading]=useState(false),[error,setError]=useState('');
  useEffect(()=>{setModels([]);},[provider]);
  useEffect(()=>{
    if(!open)return;
    const owner=new AbortController();setLoading(true);setError('');
    fetch(`/api/ai/models?provider=${provider}`,{signal:AbortSignal.any([owner.signal,AbortSignal.timeout(15000)]),credentials:'same-origin',cache:'no-store'}).then(async response=>{const result=await response.json();if(!response.ok)throw Error(result.error||'Models unavailable.');if(!owner.signal.aborted)setModels(result.models);}).catch(failure=>{if(!owner.signal.aborted)setError(failure.message||'Models unavailable.');}).finally(()=>{if(!owner.signal.aborted)setLoading(false);});
    return()=>owner.abort();
  },[open,provider,retry]);
  return <ModelPickerControl label={`${provider} model`} dialogLabel={`${provider} models`} selection={models.find(model=>model.id===value)?.name||value||'Choose a model'} onOpenChange={setOpen}>{close=><div className="research-model-control" data-stage="models">
   <header className="research-quick-header"><strong>Choose a model</strong><button type="button" aria-label="Close picker" onClick={close}><X size={15}/></button></header>
   <div className="research-quick-content"><ModelCatalog key={provider} models={models} value={value} loading={loading} available={!error} searchLabel="Search API models" unavailableText={!error&&value&&!models.some(model=>model.id===value)?`Saved choice: ${value}. Not listed by this provider; choose a current model before running.`:undefined} onSelect={id=>{onChange(id);close();}}/>
    {error&&<p role="alert">{error} <button type="button" className="ge-control" onClick={()=>setRetry(retry+1)}>Retry</button></p>}
   </div>
  </div>}</ModelPickerControl>;
}
