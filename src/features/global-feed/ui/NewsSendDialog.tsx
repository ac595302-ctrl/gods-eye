import {useEffect,useRef,useState} from 'react';
import {useOwnerBody,useOwnerWindow} from '../../../platform/windows/ownerWindow';
import {createPortal} from 'react-dom';
import {BookOpen,FileText,Globe2,Library,Network,Radar,ScanSearch,Search,Sparkles,Telescope,Workflow,X} from 'lucide-react';
import {USE_IN_WORKFLOW,sendToWorkflow} from '../../automation/runtime/flowEntry';
import type {Article} from '../../../store/useNewsStore';
import {useAppStore} from '../../../store/useAppStore';
import {intelRuntimeClient} from '../../../application/clients/intelRuntimeClient';
import { newsOrigin } from '../../../shared/newsOrigin';
import { situationStart } from '../../world-map/contracts/situationStart';
import {useNewsMapLayerStore} from '../../../store/useNewsMapLayerStore';
import {intelSearchSendPlan,reportStudioSendPlan,worldMapSendPlan} from './newsSendPlans';
import {previewReaderSelection,startReaderSelection,type ReaderSelectionPreview} from '../../../shared/readerSelection';
import {newsReference,resolveNewsReferences,NewsRevisionChanged,type ResolvedNewsReference,type NewsHandoff,type NewsUpdatedReference} from '../../../shared/newsHandoff';
import type {NewsPassageRequest} from '../../../shared/readerSource';
import {HANDOFF_SELF,handoffLabel} from '../../../shared/handoffWording';
import type {UniversalHandoffDestination} from '../../../shared/universalHandoff';
import {sendPicturesToLens,storyPictureOffers} from './sendPicturesToLens';
import AddToInvestigation from '../../investigations/ui/AddToInvestigation';
import {articleInvestigationItems} from './articleInvestigationItems';
import './newsWorkspace.css';

/** First destination adapter: current public News. All opens are free navigation
 * or an unsent research draft; this dialog never enqueues inference. */
/** `pictures`: the publisher pictures the operator saw in a rendered article (Reader), sent to Lens with each article's own. */
export default function NewsSendDialog({articles,origin='global-feed',passage,pictures=[],onClose}:{articles:Article[];origin?:NewsHandoff['origin'];passage?:NewsPassageRequest;pictures?:readonly string[];onClose():void}){
 const ownerWindow=useOwnerWindow(),ownerBody=useOwnerBody(),dialog=useRef<HTMLDivElement>(null),[state,setState]=useState<{items?:ResolvedNewsReference[];error?:string;updated?:NewsUpdatedReference[]}>({}),[attempt,setAttempt]=useState(0);
 // Current revisions the person chose after the server named them as changed (article id → revision id).
 const [chosen,setChosen]=useState<Record<string,string>>({}),chosenKey=Object.entries(chosen).map(entry=>entry.join(':')).join('|');
 const key=articles.map(article=>article.canonicalArticleId+':'+article.canonicalRevisionId).join('|');
 useEffect(()=>{
  const doc=ownerWindow.document,before=doc.activeElement as HTMLElement|null,root=dialog.current;
  root?.querySelector<HTMLButtonElement>('button')?.focus();
  const keydown=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();onClose();}if(event.key==='Tab'&&root){const controls=[...root.querySelectorAll<HTMLElement>('button:not(:disabled),a[href]')];if(!controls.length)return;const first=controls[0],last=controls.at(-1);if(event.shiftKey&&doc.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&doc.activeElement===last){event.preventDefault();first.focus();}}};
  doc.addEventListener('keydown',keydown);return()=>{doc.removeEventListener('keydown',keydown);before?.focus();};
 },[onClose,ownerWindow]);
 useEffect(()=>{
  const owner=new AbortController();setState({});
  const pick=(article:Article)=>{const ref=newsReference(article);return ref&&chosen[ref.articleId]?{...ref,revisionId:chosen[ref.articleId]}:ref;};
  (async()=>{
   if(!articles.length)throw Error('Choose at least one article.');
   // The selection is a snapshot of the cards; an article that has no Memory record yet is delivered now, as Reader
   // does before a send (the feed's own delivery, no model work), and the returned record is checked like the rest.
   const missing=articles.filter(article=>!newsReference(article)),delivered=new Map<string,Article>();
   for(const topic of new Set(missing.map(article=>article.category||'WORLD'))){
    const batch=missing.filter(article=>(article.category||'WORLD')===topic);
    const result=await intelRuntimeClient.automaticallyProjectCanonicalNewsArticles(batch,topic,owner.signal,true);
    batch.forEach((article,index)=>{const next=result.articles[index]as Article|undefined;if(next&&newsReference(next)&&['promoted','reused'].includes(result.outcomes[index]?.status||''))delivered.set(article.id,next);});
   }
   const refs=articles.map(article=>pick(delivered.get(article.id)||article));
   if(refs.some(ref=>!ref))throw Error(missing.length-delivered.size===1?'One article could not be saved to Memory yet. Check again in a moment.':`${missing.length-delivered.size} articles could not be saved to Memory yet. Check again in a moment.`);
   return resolveNewsReferences(refs.filter(ref=>ref!==null),origin,owner.signal,passage);
  })().then(items=>{if(!owner.signal.aborted)setState({items});}).catch(error=>{if(!owner.signal.aborted)setState({error:error instanceof Error?error.message:'The selected reporting is unavailable.',...(error instanceof NewsRevisionChanged?{updated:error.updated}:{})});});
  return()=>owner.abort();
 },[key,chosenKey,origin,attempt,passage?.text,passage?.articleId,passage?.revisionId]);
 // A saved passage belongs to its exact revision: that article is reopened, never moved to its newer version here.
 const passageChanged=Boolean(passage&&state.updated?.some(item=>item.articleId===passage.articleId));
 const useCurrent=()=>{const next={...chosen};for(const item of state.updated||[])next[item.articleId]=item.revisionId;setChosen(next);};
 const items=state.items||[],ids=items.flatMap(item=>item.objectId?[item.objectId]:[]),ready=Boolean(state.items);
 const worldPlan=worldMapSendPlan(items);
 const watchDraft = origin === 'global-feed' && items.length === 1 && worldPlan.focus && worldPlan.layer
   ? situationStart('story', { ...worldPlan.focus, label: worldPlan.layer.locationName || '' }, {
       ...newsOrigin(articles[0], items[0].article),
       id: items[0].reference.articleId, title: items[0].article.title, tags: items[0].article.tags, summary: items[0].article.contentSnippet,
     }) : null;
 // Other reports of the selected articles' stored stories (each story once); Report Studio and Intel Search drafts list them.
 const storyReports=[...new Map(items.flatMap(item=>item.story?[[item.story.storyId,item.story] as const]:[])).values()]
  .reduce((total,story)=>total+Math.max(0,story.reportCount-items.filter(item=>item.story?.storyId===story.storyId).length),0);
 const [enrich,setEnrich]=useState<{preview?:ReaderSelectionPreview;error?:string;busy?:boolean}|null>(null);
 const revisionIds=items.map(item=>item.reference.revisionId);
 const reviewEnrichment=()=>{setEnrich({busy:true});previewReaderSelection(revisionIds).then(preview=>setEnrich({preview})).catch(error=>setEnrich({error:error.message}));};
 const startEnrichment=()=>{setEnrich(current=>({...current,busy:true}));startReaderSelection(revisionIds).then(()=>{const store=useAppStore.getState();store.openWindow('neural-map','Neural Map',{initialObjectIds:ids,initialEntityLabel:items.length===1?items[0].article.title:`${items.length} selected articles`,initialIncludeNeighbours:true,enrichmentRevisionIds:revisionIds,...(items[0]?.objectId?{evidenceNavigation:{context:{kind:'memory',objectId:items[0].objectId,title:items[0].article.title},objectId:items[0].objectId,...(items[0].passage?{passage:items[0].passage}:{})}}:{}),returnTo:{title:origin==='article-reader'?'Article Reader':'Global Feed',windowId:store.activeWindowId||undefined}});onClose();}).catch(error=>setEnrich(current=>({...current,busy:false,error:error.message})));};
 const offers=storyPictureOffers(articles,pictures);
 const open=(destination:'reader'|'map'|'library'|'research'|'world'|'situation'|'report'|'predict'|'enrich'|'lens'|'workflow')=>{
  const store=useAppStore.getState(),first=items[0];if(!first)return;
  const returnTo={title:origin==='global-feed'?'Global Feed':'Article Reader',windowId:store.activeWindowId||undefined,newsSelection:items.map(item=>({articleId:item.reference.articleId,revisionId:item.reference.revisionId,title:item.article.title}))},context=first.objectId?{context:{kind:'memory',objectId:first.objectId,title:first.article.title},objectId:first.objectId,...(first.passage?{passage:first.passage}:{})}:undefined;
  if(destination==='reader')store.openWindow('reader','Article Reader',{newsReference:first.reference,...(context?{evidenceNavigation:context}:{}),returnTo},{width:1100,height:760});
  if(destination==='map')store.openWindow('neural-map','Neural Map',{initialObjectIds:ids,initialEntityLabel:items.length===1?first.article.title:`${items.length} selected articles`,initialIncludeNeighbours:true,...(context?{evidenceNavigation:context}:{}),returnTo});
  if (destination === 'situation' && watchDraft) {
    store.openWindow('world-map', 'World Map', { situationStart: watchDraft, returnTo }, { width: 1240, height: 820 });
  }
  if(destination==='world'&&worldPlan.layer){useNewsMapLayerStore.getState().upsertLayer(worldPlan.layer);store.openWindow('world-map','World Map',{focus:worldPlan.focus,...(context?{evidenceNavigation:context}:{}),returnTo});}
  if(destination==='report')store.openWindow('report-studio','Report Studio',{...reportStudioSendPlan(items),...(context?{evidenceNavigation:context}:{}),returnTo});
  if(destination==='predict')store.openWindow('predictions','Predictions',{story:{storyTitle:items.length===1?first.article.title:`${items.length} selected articles`,articles:storyArticles},...(context?{evidenceNavigation:context}:{}),returnTo},{width:1200,height:800});
  if(destination==='lens')sendPicturesToLens(offers,items.length===1?first.article.title:`${items.length} selected articles`);
  if(destination==='workflow')void sendToWorkflow({from:'story',url:storyArticles[0].link,title:first.article.title});
  if(destination==='library')store.openWindow('database','Unified Memory',{objectId:first.objectId,...(context?{evidenceNavigation:context}:{}),returnTo});
  if(destination==='research')store.openWindow('intel-search','Intel Search',{createdAt:Date.now(),...intelSearchSendPlan(items),...(context?{evidenceNavigation:context}:{}),returnTo});
  onClose();
 };
 // Predictions start from the story: who and what its reports name are offered as the subject.
 const storyArticles=items.map(item=>({link:item.article.link||item.article.url||'',title:item.article.title})).filter(item=>/^https?:/.test(item.link));
 // Same names as the shared Handoff menu (handoffWording): Open in first, then Send to, then the one model action.
 const destinations=[{id:'reader' as const,icon:BookOpen,label:handoffLabel('open','reader'),note:'The saved article, with its source text',eligible:items.length===1,reason:'Choose one article to read.'},{id:'map' as const,icon:Network,label:handoffLabel('open','neural-map'),note:'Explore existing records and their connections',eligible:ids.length===items.length,reason:'Some articles are not in Memory yet.'},{id:'library' as const,icon:Library,label:handoffLabel('open','files'),note:'See everything Memory keeps about it',eligible:items.length===1&&ids.length===1,reason:'Choose one article that is in Memory.'},{id:'research' as const,icon:Search,label:handoffLabel('send','intel-search'),note:'Start a question with these articles attached',eligible:ids.length===items.length,reason:'Some articles are not in Memory yet.'},{id:'world' as const,icon:Globe2,label:handoffLabel('send','world-map'),note:`${worldPlan.placed} of ${worldPlan.total} have a saved place`,eligible:worldPlan.placed>0,reason:'None of these articles has a saved place yet.'},
  ...(watchDraft ? [{id:'situation' as const,icon:Radar,label:'Watch as a situation',
    note:`Open a World Map draft near ${watchDraft.place}. Review the area and words before saving.`,eligible:true,reason:''}] : []),
  {id:'lens' as const,icon:ScanSearch,label:'Send pictures to Lens',note:`${offers.length} ${offers.length===1?'picture':'pictures'} · open any, remove the rest`,eligible:offers.length>0,reason:'No pictures were found in this reporting.'},{id:'report' as const,icon:FileText,label:handoffLabel('send','report-studio'),note:'Start a report draft with it',eligible:items.length>0,reason:''},{id:'predict' as const,icon:Telescope,label:handoffLabel('send','predictions'),note:'Ask a dated question about this story',eligible:items.length<=12&&storyArticles.length===items.length,reason:items.length>12?'Choose up to 12 articles.':'Some articles have no link to read them by.'},{id:'workflow' as const,icon:Workflow,label:USE_IN_WORKFLOW,note:'Opens a draft that starts with this page',eligible:items.length===1&&storyArticles.length===1,reason:items.length===1?'This article has no link to read it by.':'Choose one article.'},{id:'enrich' as const,icon:Sparkles,label:'Enrich in Neural Map',note:'Analyse with a model and see the map fill in. The cost shows first',eligible:ids.length===items.length,reason:'Some articles are not in Memory yet.'}];
 // A feature never offers itself (handoffWording HANDOFF_SELF): the Reader does not list Open in Article Reader.
 const asDestination:Partial<Record<(typeof destinations)[number]['id'],UniversalHandoffDestination>>={reader:'reader',map:'neural-map',library:'files',research:'intel-search',world:'world-map',report:'report-studio',predict:'predictions'};
 const self=HANDOFF_SELF[origin],offered=destinations.filter(destination=>!self||asDestination[destination.id]!==self);
 // What can be done stands first; what cannot says why, at the end.
 const rows=[...offered].sort((left,right)=>Number(right.eligible)-Number(left.eligible));
 const story=storyReports>0?`Drafts also list the ${storyReports} other ${storyReports===1?'report':'reports'} on ${items.length===1?'this story':'these stories'}.`:'';
 return createPortal(<div className="news-send-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)onClose();}}><div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="news-send-heading" className="news-send-dialog">
  <header><div><h2 id="news-send-heading">Send reporting</h2><p>{articles.length===1?articles[0].title:`${articles.length} articles.`} {story}</p></div><button type="button" className="ge-btn ge-btn-icon ge-btn-small" aria-label="Close Send reporting" title="Close" onClick={onClose}><X size={16} aria-hidden="true"/></button></header>
  {!ready&&!state.error&&<p role="status" className="news-send-wait">Checking the saved articles…</p>}
  {state.error&&<div role="alert" className="news-send-problem"><p>{state.error}</p>{state.updated?.length?<><ul>{state.updated.map(item=><li key={item.articleId}>{item.title||'Untitled article'}</li>)}</ul>{passageChanged?<p>Reopen the article and select the passage again; a saved passage belongs to the version it came from.</p>:<><p>Use the current version to check it again here. Nothing is sent until you choose where it goes.</p><button type="button" className="ge-btn ge-btn-small" onClick={useCurrent}>Use the current version</button></>}</>:<button type="button" className="ge-btn ge-btn-small" onClick={()=>setAttempt(value=>value+1)}>Check again</button>}</div>}
  {ready&&items.some(item=>item.passage)&&<blockquote className="news-send-passage" aria-label="Selected source passage">{items.find(item=>item.passage)?.passage?.text}<small>Exact text from the saved article</small></blockquote>}
  {ready&&enrich&&<div className="news-send-enrich" role="group" aria-label="Review enrichment">{enrich.error&&<p role="alert">{enrich.error}</p>}{enrich.busy&&!enrich.preview&&<p role="status">Checking what this would use…</p>}{enrich.preview&&<><p><strong>{enrich.preview.toAnalyse} {enrich.preview.toAnalyse===1?'article':'articles'} to analyse</strong></p><p>About {enrich.preview.batches} {enrich.preview.batches===1?'request':'requests'} to {enrich.preview.model}, {enrich.preview.effort} effort. {enrich.preview.alreadyAnalysed?`${enrich.preview.alreadyAnalysed} already analysed. `:''}{enrich.preview.unavailable?`${enrich.preview.unavailable} unavailable. `:''}Today has {enrich.preview.batchesLeftToday} requests and {enrich.preview.articlesLeftToday} articles left{enrich.preview.withinDailyBudget?'.':'; the rest waits until the limit resets.'} It uses your Codex plan, and you can stop it from the map.</p></>}<div><button type="button" className="ge-btn ge-btn-small" onClick={()=>setEnrich(null)}>Back</button>{enrich.preview&&<button type="button" className="ge-btn ge-btn-primary ge-btn-small" disabled={enrich.busy||!enrich.preview.toAnalyse||!ids.length} onClick={startEnrichment}>{enrich.preview.toAnalyse?'Start enrichment':'Nothing to analyse'}</button>}</div></div>}
  {!enrich&&<div className="news-send-destinations">
   {ready&&rows.filter(row=>row.eligible).map(({id,icon:Icon,label,note})=><button key={id} type="button" className="news-send-row" onClick={()=>id==='enrich'?reviewEnrichment():open(id)}><Icon size={18} aria-hidden="true"/><span><strong>{label}</strong><small>{note}</small></span></button>)}
   <AddToInvestigation className="news-send-row" items={()=>articleInvestigationItems(articles,origin)} label={articles.length===1?'Add to investigation':`Add ${articles.length} to investigation`}/>
   {ready&&rows.filter(row=>!row.eligible).map(({id,icon:Icon,label,reason})=><div key={id} className="news-send-row news-send-unavailable"><Icon size={18} aria-hidden="true"/><span><strong>{label}</strong><small>{reason}</small></span></div>)}
  </div>}
  <footer>Only Enrich uses a model, after you confirm. A draft waits until you run it.</footer>
 </div></div>,ownerBody);
}
