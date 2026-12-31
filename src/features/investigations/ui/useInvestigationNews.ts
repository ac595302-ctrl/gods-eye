import {useEffect,useMemo,useState} from 'react';
import type {Article} from '../../../store/useNewsStore';
import {useInvestigationLens} from './investigationScopeStore';
import {investigationEntityUsable} from '../../../shared/investigationLens';
type Result={articles:Article[];truncated:boolean;failed?:boolean};
const empty:Article[]=[];
const cache=new Map<string,Promise<Result>>();
/** One bounded retained-feed read is shared by Feed and map, never a web search. */
export function useInvestigationNews(lens:ReturnType<typeof useInvestigationLens>){
 const request=useMemo(()=>{
  if(!lens.focus||lens.evidenceState==='loading')return null;
  const names=lens.focus.entityMatch==='linked'?[]:(lens.focus.entities||[]).flatMap(entity=>{const current=lens.evidence?.entities.find(e=>e.requestedId===entity.objectId);return !investigationEntityUsable(current)?[]:[current?.label||entity.label,...(current?.aliases||[]).slice(0,2)];});
  const queries=[...new Set([...lens.focus.terms,...names].filter(name=>name.length>=2).map(name=>name.slice(0,200)))].slice(0,16);
  const urls=[...new Set([...lens.anchors.urls,...(lens.evidence?.entities.flatMap(e=>e.urls)||[])])];
  if(!queries.length&&!urls.length)return null;
  return {queries,urls:urls.slice(0,120),limit:200,truncated:urls.length>120};
 },[lens.focus,lens.evidence,lens.anchors,lens.evidenceState]);
 const key=request?JSON.stringify({request,revision:lens.chat?.investigation?.revision,graph:lens.evidence?.graphRevision,refresh:lens.refreshedAt}):'', [state,setState]=useState<{key:string;value:Result}|null>(null);
 useEffect(()=>{
  if(!request)return;let live=true;let promise=cache.get(key);
  if(!promise){promise=fetch('/api/news/feed/articles/scope',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({queries:request.queries,urls:request.urls,limit:request.limit}),signal:AbortSignal.timeout(15000)}).then(async response=>{if(!response.ok)throw Error();const body=await response.json();if(!Array.isArray(body.articles)||body.articles.length>200)throw Error();return {articles:body.articles as Article[],truncated:body.truncated===true||request.truncated};}).catch(()=>{cache.delete(key);return {articles:[],truncated:false,failed:true};});cache.set(key,promise);while(cache.size>4)cache.delete(cache.keys().next().value!);}
  void promise.then(value=>{if(live)setState({key,value});});return()=>{live=false;};
 },[key]);
 return !request?{articles:empty,truncated:false,loading:false}:state?.key===key?{...state.value,loading:false}:{articles:empty,truncated:request.truncated,loading:true};
}
