import {useEffect,useRef,useState} from 'react';
import type {Article} from '../../../store/useNewsStore';
const EMPTY:Article[]=[];
/** The query owns its retained rows. Local loaded-card matching can run
 * immediately; debounce applies only to the cancellable server read. */
export function useRetainedFeedSearch(raw:string){
 const query=raw.trim();
 const [result,setResult]=useState<{query:string;articles:Article[];state:'ready'|'failed'|'stopped'}|null>(null);
 const [epoch,setEpoch]=useState(0);
 const active=useRef<{owner:AbortController;timer:number}|undefined>(undefined);
 useEffect(()=>{
  const invalidate=()=>{setResult(null);setEpoch(value=>value+1);};
  window.addEventListener('world-memory:invalidated',invalidate);
  return()=>window.removeEventListener('world-memory:invalidated',invalidate);
 },[]);
 useEffect(()=>{
  if(query.length<2)return;
  const owner=new AbortController();
  const timer=window.setTimeout(async()=>{
   try{
    const response=await fetch('/api/news/feed/articles/search?q='+encodeURIComponent(query),{
     signal:AbortSignal.any([owner.signal,AbortSignal.timeout(12000)]),credentials:'same-origin',cache:'no-store',
    });
    if(!response.ok)throw Error('Saved articles cannot be searched now.');
    const value=await response.json()as{articles?:Article[]};
    if(!owner.signal.aborted)setResult({query,articles:Array.isArray(value.articles)?value.articles.slice(0,100):EMPTY,state:'ready'});
   }catch{if(!owner.signal.aborted)setResult({query,articles:EMPTY,state:'failed'});}
  },120);
  active.current={owner,timer};
  return()=>{window.clearTimeout(timer);owner.abort();if(active.current?.owner===owner)active.current=undefined;};
 },[query,epoch]);
 const owned=result?.query===query?result:null;
 return {articles:query?owned?.articles||EMPTY:EMPTY,loading:query.length>=2&&!owned,failed:query.length>=2&&owned?.state==='failed',
  retry:()=>{setResult(null);setEpoch(value=>value+1);},
  stop:()=>{active.current?.owner.abort();window.clearTimeout(active.current?.timer);setResult({query,articles:EMPTY,state:'stopped'});},
 };
}
