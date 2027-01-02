import {useEffect,useState} from 'react';

type SearchState<T> = {query:string; status:'loading'|'ready'|'failed'; items:T[]};
/** A search owns its timer and request. Results never cross query scopes. */
export function useEvidenceSearch<T>(query:string, search:(query:string,signal:AbortSignal)=>Promise<T[]>, delay:number, ownerWindow:Window){
 const [attempt,setAttempt]=useState(0);
 const [state,setState]=useState<SearchState<T>>({query:'',status:'loading',items:[]});
 useEffect(()=>{
  if(query.length<2)return;
  const owner=new AbortController();
  setState({query,status:'loading',items:[]});
  let deadline:number|undefined;
  const timer=ownerWindow.setTimeout(()=>{
   deadline=ownerWindow.setTimeout(()=>{owner.abort();setState({query,status:'failed',items:[]});},15000);
   void search(query,owner.signal).then(items=>{if(!owner.signal.aborted)setState({query,status:'ready',items});},()=>{if(!owner.signal.aborted)setState({query,status:'failed',items:[]});}).finally(()=>{if(deadline!==undefined)ownerWindow.clearTimeout(deadline);});
  },delay);
  return()=>{owner.abort();ownerWindow.clearTimeout(timer);if(deadline!==undefined)ownerWindow.clearTimeout(deadline);};
 },[query,search,delay,ownerWindow,attempt]);
 return {state:state.query===query?state:{query,status:'loading' as const,items:[]},retry:()=>setAttempt(value=>value+1)};
}
