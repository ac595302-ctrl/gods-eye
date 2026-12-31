import {useEffect,useState} from 'react';
import type {Article} from '../../../store/useNewsStore';
import {useAppStore} from '../../../store/useAppStore';
import type {NewsReference} from '../../../shared/newsHandoff';
import {newsReference,resolveNewsReferences} from '../../../shared/newsReferences';
import PublisherMark from '../../global-feed/ui/PublisherMark';
import '../../global-feed/ui/newsWorkspace.css';

export default function ReaderCoverage({article,objectId}:{article:Article;objectId?:string}){
 const [state,setState]=useState<{items?:Array<{id:string;title:string;publisher:string;reference:NewsReference}>;message?:string;off?:boolean}>({}),[attempt,setAttempt]=useState(0);
 const reference=newsReference(article),key=reference?.articleId+':'+reference?.revisionId;
 useEffect(()=>{
  const owner=new AbortController();setState({});
  void(async()=>{
   if(!reference)throw Error('Similar coverage works for public news articles. This one is private or has no address.');
   const id=objectId||(await resolveNewsReferences([reference],'article-reader',owner.signal))[0]?.objectId;
   if(!id)throw Error('This article is not in Unified Memory yet.');
   const response=await fetch('/api/world-memory/search',{method:'POST',credentials:'same-origin',signal:owner.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({similarTo:id,mode:'meaning',limit:16,policyProfile:'operator-catalog'})});
   const data=await response.json();if(!response.ok)throw Error(data.error||'Similar coverage is unavailable.');
   // Asking again cannot help while the setting is off, so this offers the place where it is switched on.
   if(data.lanes?.meaning==='off'){if(!owner.signal.aborted)setState({off:true,message:'Meaning search is off. In Unified Files, choose Meaning, open Search settings and turn meaning search on.'});return;}
   if(data.lanes?.meaning==='failed')throw Error(data.lanes.meaningError||'Meaning search is unavailable.');
   const seen=new Set([reference.articleId]),refs:NewsReference[]=[];
   for(const hit of data.hits||[]){const next=referenceFromMetadata(hit.object?.metadata||{});if(!next||seen.has(next.articleId))continue;seen.add(next.articleId);refs.push(next);}
   // Search hits nominate candidates. Public eligibility and retained presentation
   // come from the same exact-revision resolver used by every News destination.
   const checked=refs.length?await resolveNewsReferences(refs,'article-reader',owner.signal):[];
   const items=checked.map(item=>({id:item.objectId||item.reference.articleId,title:item.article.title,publisher:item.article.source,reference:item.reference}));
   if(!owner.signal.aborted)setState({items});
  })().catch(error=>{if(!owner.signal.aborted)setState({message:error.message});});return()=>owner.abort();
 },[key,objectId,attempt]);
 return <section className="reader-related-coverage" aria-label="Similar coverage"><p>Articles in Unified Memory with a similar meaning. They may be about another event.</p>{!state.items&&!state.message&&<p role="status">Looking for similar articles…</p>}{state.message&&<div role="alert"><p>{state.message}</p><button type="button" className="news-workspace-button" onClick={()=>state.off?useAppStore.getState().openWindow('files','Unified Files'):setAttempt(value=>value+1)}>{state.off?'Open Unified Files':'Try again'}</button></div>}{state.items?.length===0&&<p>No related indexed publications are available yet.</p>}{state.items?.map(item=><article key={item.id}><header><PublisherMark article={{source:item.publisher}}/><span>{item.publisher}</span></header><button type="button" onClick={()=>useAppStore.getState().openWindow('reader','Article Reader',{newsReference:item.reference,returnTo:{title:article.title}},{width:1100,height:760})}>{item.title}<span>Read article →</span></button></article>)}</section>;
}
function referenceFromMetadata(metadata:Record<string,unknown>){return newsReference({canonicalArticleId:typeof metadata.canonicalArticleId==='string'?metadata.canonicalArticleId:undefined,canonicalRevisionId:typeof metadata.canonicalRevisionId==='string'?metadata.canonicalRevisionId:undefined});}
