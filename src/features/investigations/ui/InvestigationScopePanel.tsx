import {Suspense,useEffect,useRef,useState} from 'react';
import { lazy } from '../../../platform/lazyView';
import {Download,ArrowUpRight,ChevronDown,FileText,RefreshCw,X} from 'lucide-react';
import {investigationTimeline,timelineCsv,timelineJson} from '../../../shared/investigationFollowUps';
import {conversationClient} from '../../ask-ai/ui/research/conversationClient';
import type {SavedResearchConversation} from '../../../shared/researchConversations';
import {emptyIntelInvestigation} from '../../../shared/intelInvestigation';
import {investigationLensSchema,type InvestigationLens} from '../../../shared/investigationLens';
import {investigationScopeText,investigationUrlKey} from '../../../shared/investigationLensMatch';
import {investigationLaunch} from '../../../shared/investigationContext';
import {useAppStore} from '../../../store/useAppStore';
import {MemoryRecordPicker} from './InvestigationLensBar';
import {refreshInvestigationScope,selectInvestigation,useInvestigationLens,useInvestigationSurfaces} from './investigationScopeStore';
import './investigationWorkspace.css';
import DateField from '../../../components/ui/DateField';
const SavedWorkflows=lazy(()=>import('../../../components/layout/SidebarAutomationMenu'));
// The saved list read earlier in this app session. Reopening shows it at once while the server read runs again: each read
// decrypts and checks the whole saved-chat file, so the panel stayed empty until it returned (owner, 26 Nov 2026).
let knownRows:SavedResearchConversation[]|undefined;

/** One scope across the Feed, the timeline and the map, kept with an Intel Search chat. */
export default function InvestigationScopePanel(){
 const lens=useInvestigationLens(),surfaces=useInvestigationSurfaces(),openWindow=useAppStore(s=>s.openWindow);
 const [rows,setRows]=useState<SavedResearchConversation[]>(()=>knownRows||[]),[choice,setChoice]=useState(lens.id.startsWith('inv:')?'':lens.id),[chat,setChat]=useState<SavedResearchConversation|null>(null),[draft,setDraft]=useState<InvestigationLens>({terms:[]}),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[workflowReady,setWorkflowReady]=useState(false),[loading,setLoading]=useState(()=>!knownRows);
 const request=useRef<AbortController|null>(null),alive=useRef(true),draftOwner=useRef('');
 useEffect(()=>{alive.current=true;const c=new AbortController();void conversationClient.list(c.signal).then(value=>{if(!c.signal.aborted){knownRows=value.conversations.filter(c=>!c.archived);setRows(knownRows);}}).catch(()=>{if(!c.signal.aborted)setError('Saved investigations could not be loaded.');}).finally(()=>{if(!c.signal.aborted)setLoading(false);});return()=>{alive.current=false;c.abort();request.current?.abort();};},[]);
 // A copy this app session already holds shows at once. The server read still runs and replaces it; it replaces the draft
 // only while the draft is untouched, and a failed read withdraws the copy as before.
 useEffect(()=>{if(!choice){setChat(null);draftOwner.current='';return;}const c=new AbortController();const held=lens.chat?.id===choice?lens.chat:conversationClient.peek(choice)||null,seed:InvestigationLens=held?.investigation?.focus||{terms:[]};setChat(held);if(held){setDraft(seed);draftOwner.current=held.id;}setError('');void conversationClient.read(choice,c.signal).then(value=>{if(c.signal.aborted)return;setChat(value);const fresh=value.investigation?.focus||{terms:[]};setDraft(draft=>held&&draft!==seed?draft:fresh);draftOwner.current=value.id;}).catch(()=>{if(!c.signal.aborted){setChat(null);draftOwner.current='';setError('This investigation could not be opened. Choose another or retry.');}});return()=>c.abort();},[choice]);
 // A concurrent annotation edit must not be silently written over by the scope editor.
 const current=chat&&lens.chat?.id===chat.id?lens.chat:chat;
 const stale=Boolean(chat&&current&&(chat.investigation?.revision||0)!==(current.investigation?.revision||0));
 const resolved=new Map(lens.evidence?.entities.map(e=>[e.requestedId,e]));
 const entities=draft.entities||[],focus=lens.focus,links=lens.evidence?.entities.reduce((n,e)=>n+e.sourceCount,0)||0,webLinks=new Set([...(lens.evidence?.entities.flatMap(e=>e.urls)||[]),...lens.anchors.urls].map(url=>investigationUrlKey(url)).filter(Boolean)).size;
 const hasScope=(row:SavedResearchConversation)=>Boolean(row.investigation?.focus||row.investigation?.annotations?.length||row.id===lens.id);
 const scoped=rows.filter(hasScope),others=rows.filter(row=>!hasScope(row)).slice(0,40),short=(title:string)=>title;
 const pins=current?.investigation?.annotations.filter(a=>a.context)||[];
 const ticker=!draft.symbol?entities.map(e=>resolved.get(e.objectId)?.symbol).find(Boolean):undefined;
 const setRange=(kind:'publicationRange'|'observationRange',side:'start'|'end',value:string)=>setDraft(d=>({...d,[kind]:{...(d[kind]||{start:'',end:''}),[side]:value}}));
 // Records what the operator kept and its versions, not new findings. Nothing is sent anywhere.
 const exportTimeline=(format:'csv'|'json')=>{
  if(!current?.investigation)return;
  const rows=investigationTimeline(current.investigation),exportedAt=new Date().toISOString();
  const body=format==='csv'?timelineCsv(rows):timelineJson(rows,{conversationId:current.id,title:current.title,revision:current.investigation.revision,exportedAt});
  const url=URL.createObjectURL(new Blob([body],{type:format==='csv'?'text/csv':'application/json'})),link=document.createElement('a');
  link.href=url;link.download=`evidence-timeline-${current.id.slice(0,8)}.${format}`;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
  setNotice('Timeline exported to your downloads.');
 };
 const apply=async()=>{
  if(!current||draftOwner.current!==current.id||busy||stale)return;
  setBusy(true);setError('');setNotice('');
  try{
   const parsed=investigationLensSchema.parse({...draft,terms:[...new Set(draft.terms.map(t=>t.trim()).filter(Boolean))]});
   const original=current.investigation||emptyIntelInvestigation();
   const saved=JSON.stringify(parsed)===JSON.stringify(original.focus||{terms:[]})?current:await conversationClient.saveInvestigation(current.id,{...original,focus:parsed});
   if(!alive.current)return;setChat(saved);selectInvestigation(saved.id,saved);setNotice('Shared across Feed, Timeline and World Map news.');
  }catch(e){if(alive.current)setError(e&&typeof e==='object'&&'issues'in e?'Choose up to eight phrases (100 characters each) and valid date ranges of at most 370 days.':e instanceof Error?e.message:'The scope was not saved. Your draft is still here.');}finally{if(alive.current)setBusy(false);}
 };
 const reload=async()=>{if(!current||busy)return;request.current?.abort();const controller=request.current=new AbortController();setBusy(true);try{const saved=await conversationClient.read(current.id,controller.signal);if(controller.signal.aborted)return;setChat(saved);setDraft(saved.investigation?.focus||{terms:[]});setError('');setNotice('This is the saved version.');if(lens.id===saved.id)selectInvestigation(saved.id,saved);}catch{if(alive.current)setError('The saved version could not be read. Your changes are still here.');}finally{if(alive.current)setBusy(false);}};
 return <>
  <div className="investigation-workspace-body">
   <label className="investigation-choice">Intel Search chat<select aria-label="Shared investigation" disabled={busy||loading} value={choice} onChange={event=>{setChoice(event.target.value);setNotice('');}}><option value="">{loading?'Loading chats…':'Choose a chat'}</option>{chat&&!rows.some(row=>row.id===chat.id)&&<option value={chat.id}>{chat.title}</option>}{scoped.length>0&&<optgroup label="With a saved scope">{scoped.map(row=><option key={row.id} value={row.id}>{short(row.title)}</option>)}</optgroup>}{others.length>0&&<optgroup label="Other Intel Search chats">{others.map(row=><option key={row.id} value={row.id}>{short(row.title)}</option>)}</optgroup>}</select></label>
   {!choice&&<div className="inv-empty"><p>Its subjects and pinned sources then filter the Feed, the map and the timeline.</p><button type="button" className="ge-btn ge-btn-small" onClick={()=>openWindow('intel-search','Intel Search')}>Open Intel Search</button></div>}
   {current&&<>
    <div className="investigation-active-status"><h3>{lens.id===current.id?'Active across apps':'Not in use yet'}</h3>{lens.id===current.id&&<button type="button" aria-label="Refresh investigation links" title="Read the links again" disabled={lens.state==='loading'||busy} onClick={()=>void refreshInvestigationScope()}><RefreshCw size={14}/></button>}<p>{lens.id===current.id?(lens.evidenceState==='loading'?'Reading the links in Memory…':lens.evidenceState==='failed'?'The links in Memory could not be read. Names and phrases still match.':(focus?.entities?.length||0)+' selected '+(focus?.entities?.length===1?'record':'records')+(focus?.terms.length?' · '+focus.terms.length+' '+(focus.terms.length===1?'phrase':'phrases'):'')+' · '+webLinks+' usable web '+(webLinks===1?'link':'links')):'Check the subjects, then use them across apps.'}</p>{lens.id===current.id&&!!entities.length&&!links&&lens.evidenceState==='ready'&&<small>No source links are stored yet. A name that matches is not proof that it is the same person or thing.</small>}</div>
    <section className="investigation-subjects"><div className="investigation-section-title"><h3>Subjects</h3>{!!entities.length&&<small>{entities.length} of 8</small>}</div>
     {!!entities.length&&<ul aria-label="Selected Memory records">{entities.map(entity=>{const r=lens.id===current.id?resolved.get(entity.objectId):undefined;return <li key={entity.objectId}><span><strong>{r?.label||entity.label}</strong><small>{entity.kind}{r?' · '+(r.state==='merged'?'merged · ':r.state==='withheld'?'withheld · ':'')+r.sourceCount+' linked '+(r.sourceCount===1?'source':'sources'):''}</small></span><button type="button" aria-label={'Open '+entity.label+' in Neural Map'} onClick={()=>openWindow('neural-map','Neural Map',{initialEntityId:r?.objectId||entity.objectId,initialEntityLabel:r?.label||entity.label,initialIncludeNeighbours:true})}><ArrowUpRight size={14}/></button><button type="button" aria-label={'Remove '+entity.label} disabled={busy} onClick={()=>setDraft(d=>{const next=d.entities?.filter(e=>e.objectId!==entity.objectId)||[];const {entities:_,entityMatch:__,...rest}=d;return next.length?{...d,entities:next}:rest;})}><X size={14}/></button></li>;})}</ul>}
     <MemoryRecordPicker selected={entities} disabled={busy} onAdd={entity=>setDraft(d=>({...d,entities:[...(d.entities||[]),entity]}))}/>
     <label>Phrases<input aria-label="Investigation subjects" placeholder="e.g. Riyadh airport, Houthi attacks" maxLength={807} disabled={busy} value={draft.terms.join(',')} onChange={event=>setDraft(d=>({...d,terms:event.target.value.split(',')}))}/><small>Put a comma between phrases.</small></label>
     {surfaces.filter(s=>s.query?.trim()).slice(0,2).map(s=><button className="investigation-use-search" key={s.surface} type="button" disabled={busy||draft.terms.filter(Boolean).length>=8} onClick={()=>setDraft(d=>({...d,terms:[...new Set([...d.terms.filter(Boolean),s.query!.trim().slice(0,100)])]}))}>Use the search in {s.surface}: {s.query}</button>)}
    </section>
    <details className="investigation-options"><summary>Matching & dates<ChevronDown size={14}/></summary><div>
     {!!entities.length&&<label>Record matching<select aria-label="Record matching" disabled={busy} value={draft.entityMatch||'linked-or-name'} onChange={e=>setDraft(d=>({...d,entityMatch:e.target.value==='linked'?'linked':undefined}))}><option value="linked-or-name">Linked sources and full names</option><option value="linked">Linked sources only</option></select></label>}
     <label>Market symbol<span className="investigation-symbol-row"><input aria-label="Investigation market symbol" maxLength={24} value={draft.symbol||''} disabled={busy} onChange={e=>setDraft(d=>({...d,symbol:e.target.value.toUpperCase()||undefined}))}/>{ticker&&<button type="button" onClick={()=>setDraft(d=>({...d,symbol:ticker}))}>Use {ticker} from record</button>}</span></label>
     {(['publicationRange','observationRange'] as const).map(kind=><fieldset key={kind}><legend>{kind==='publicationRange'?'Published between (Feed and map news)':'Observed between (market chart)'}</legend><div><DateField aria-label={kind+' start'} value={draft[kind]?.start||''} onValueChange={value=>setRange(kind,'start',value)}/><span>to</span><DateField aria-label={kind+' end'} value={draft[kind]?.end||''} onValueChange={value=>setRange(kind,'end',value)}/></div>{draft[kind]&&<button type="button" onClick={()=>setDraft(d=>{const next={...d};delete next[kind];return next;})}>Clear dates</button>}</fieldset>)}
     <p>These dates are when a report was published, not when the event happened.</p>
    </div></details>
    {!!current.investigation?.annotations.length&&<div className="investigation-timeline-export" aria-label="Export evidence timeline"><button type="button" className="ge-btn ge-btn-small" onClick={()=>exportTimeline('csv')}><Download/>Timeline CSV</button><button type="button" className="ge-btn ge-btn-small" onClick={()=>exportTimeline('json')}><Download/>Timeline JSON</button></div>}
    {!!pins.length&&<details className="investigation-pins"><summary>Pinned evidence <small>{pins.length}</small><ChevronDown size={14}/></summary><ul>{pins.map(pin=><li key={pin.id}><button type="button" onClick={()=>{const target=investigationLaunch(pin.context!);openWindow(target.type,target.title,target.data);}}><FileText size={14}/><span>{pin.context!.title}<small>{pin.context!.kind==='artifact'?'Output':pin.context!.kind==='memory'?'Record':pin.context!.kind==='article'?new URL(pin.context!.url).hostname:pin.context!.kind==='analytics'?'File':'Market view'}</small></span><ArrowUpRight size={13}/></button></li>)}</ul></details>}
    {lens.id===current.id&&<section className="investigation-coverage"><div className="investigation-section-title"><h3>What matches now</h3></div>{surfaces.length?surfaces.map((s,i)=><div key={s.surface+i}><span>{s.surface}<small>{s.detail||(s.query?'Its own search also applies':'')}</small></span><strong>{s.matched}<small> matches</small></strong></div>):<p>Open the Feed, the timeline or the map to see what matches there.</p>}{surfaces.length>0&&<small>Counted in what each app has loaded.</small>}</section>}
    <div className="investigation-workspace-actions"><button type="button" onClick={()=>openWindow('intel-search','Intel Search',{conversationId:current.id})}>Open the chat <ArrowUpRight size={13}/></button><button type="button" onClick={()=>openWindow('notepad','Notepad',{investigationScope:investigationScopeText(current.investigation?.focus||focus,lens.evidence)+'\nInvestigation: '+current.title})}>Write a note about it</button></div>
   </>}
   <details className="investigation-saved-workflows" onToggle={e=>{if(e.currentTarget.open)setWorkflowReady(true);}}><summary>Saved workflows<ChevronDown size={14}/></summary>{workflowReady&&<Suspense fallback={<p>Opening saved workflows…</p>}><SavedWorkflows isOpen embedded isSidebarCollapsed={false} onClose={()=>{}}/></Suspense>}</details>
  </div>
  <footer className="investigation-workspace-footer">{stale&&<p role="alert">This investigation changed while you edited it. Read it again before you use it.<button type="button" onClick={()=>void reload()}>Reload saved scope</button></p>}{error&&<p role="alert">{error}{current&&<button type="button" disabled={busy} onClick={()=>void reload()}>Reload saved scope</button>}</p>}{lens.error&&<p role="alert">{lens.error}</p>}{notice&&<p role="status">{notice}</p>}<div><button type="button" disabled={!current||busy||stale} className="investigation-apply" onClick={()=>void apply()}>{busy?'Saving…':lens.id===current?.id?'Apply shared context':'Use across apps'}</button>{lens.id&&<button type="button" onClick={()=>{selectInvestigation('');setNotice('Shared filtering cleared. Saved investigation unchanged.');}}>Clear filter</button>}</div></footer>
 </>;
}
