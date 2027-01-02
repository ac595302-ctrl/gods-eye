import {useEffect,useState} from 'react';
import type {MemoryProvenanceFilter} from '../../../shared/memoryProvenance';
import {useScreenShown} from '../../../platform/sessions/screenShown';
export type NeuralDiscoveryTopic={label:string;slug:string;query:string;related:string[]};
export type NeuralDiscoveryRecord={id:string;label:string;kind:string;subtype?:string;description:string;basis:string};
type Discovery={topics:NeuralDiscoveryTopic[];records:NeuralDiscoveryRecord[];hasMore:boolean};
const empty:Discovery={topics:[],records:[],hasMore:false};
export const neuralQueryLabel=(query:string)=>query.replace(/^(topic|text):/,'');
export function useNeuralDiscovery(query:string,enabled:boolean,sourceIds?:string[],provenance?:MemoryProvenanceFilter){
 const [state,setState]=useState<{key:string;data:Discovery;failed?:boolean}|null>(null);
 const shown=useScreenShown();
 const key=JSON.stringify({query:neuralQueryLabel(query).trim(),sourceIds,provenance}),eligible=shown&&enabled&&neuralQueryLabel(query).trim().length>=2;
 useEffect(()=>{
  if(!eligible)return;const controller=new AbortController();
  void fetch('/api/world-memory/discovery',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:key,signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)])}).then(async response=>{if(!response.ok)throw Error();const body=await response.json();if(!Array.isArray(body.records)||body.records.length>8||!Array.isArray(body.topics)||body.topics.length>5)throw Error();if(!controller.signal.aborted)setState({key,data:body});}).catch(()=>{if(!controller.signal.aborted)setState({key,data:empty,failed:true});});
  return()=>controller.abort();
 },[key,eligible]);
 return {data:eligible&&state?.key===key?state.data:empty,loading:eligible&&state?.key!==key,failed:eligible&&state?.key===key&&state.failed};
}
