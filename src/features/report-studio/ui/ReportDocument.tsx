import GraphReferenceBlock from '../../unified-memory/ui/graph-consumer/GraphReferenceBlock';
import { citationAuthor } from '../../../shared/publisherLabel';
import React,{Suspense,useMemo,useState,useRef,useEffect,useLayoutEffect,useSyncExternalStore} from 'react';
import { lazy } from '../../../platform/lazyView';
import { BookOpen, X, Image, ChartNoAxesCombined, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import LightArt from '../../../shared/ui/LightArt';
import ResearchAnswer, { type AnswerSceneContext } from '../../ask-ai/ui/research/ResearchAnswer';
import type {ResearchCitation,ResearchAgentActivity} from '../../../shared/externalResearch';
import {publicationReportSections, type StudioReport} from '../contracts/report';
import {splitAnswerVisuals} from '../../ask-ai/runtime/answerVisuals';
import {parseResearchVisual} from '../../../shared/researchVisual';
import {researchOutputUrl} from '../../../shared/researchOutputUrl';
import {generatedImageUrl} from '../../../shared/generatedImageUrl';
import {citationsAfter} from '../runtime/reportAsOf';
import {sourceDay} from '../runtime/sourceDay';
import type {ChatTurn} from '../../ask-ai/ui/research/ResearchPanel';
import { mapPictureCitation, MAP_PICTURE_UNAVAILABLE } from '../runtime/reportMapPictures';
import { CARD_UNAVAILABLE, isSituationCard } from '../runtime/reportCard';
import ReportSituationCard from './ReportSituationCard';
import ReportMapPicture from './ReportMapPicture';
import './reportDocument.css';
// Citation check (7 Dec 2026): each cited link is opened and each quote looked for in its source, on request; no model.
const CitationCheck=lazy(()=>import('../../ask-ai/ui/research/CitationCheck'));

const asOfWords=(value:string)=>{const at=Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value)?value+'T12:00:00Z':value);return Number.isFinite(at)?new Date(at).toLocaleDateString(undefined,{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}):value;};

/** Interactive views drawn at once when a report opens; later ones open on request. */
/** More drawings than this in one report: the far ones do not keep a frame. */
const MANY_SCENES=6;

/** The sidebar of a report is open or folded away: one choice for every open report, kept for the next visit. */
const SIDEBAR_KEY='godseye.report-studio.sidebar-folded';
let sidebarFolded:boolean|undefined;
const sidebarReaders=new Set<()=>void>();
const readSidebar=()=>{if(sidebarFolded===undefined){try{sidebarFolded=localStorage.getItem(SIDEBAR_KEY)==='1';}catch{sidebarFolded=false;}}return sidebarFolded;};
const watchSidebar=(reader:()=>void)=>{sidebarReaders.add(reader);return()=>{sidebarReaders.delete(reader);};};
const foldSidebar=(folded:boolean)=>{sidebarFolded=folded;try{localStorage.setItem(SIDEBAR_KEY,folded?'1':'0');}catch{/* The choice then holds until the app closes. */}sidebarReaders.forEach(reader=>reader());};

/** Complete reading flow; navigation changes scroll, never replaces a chapter's visual state. */
export default function ReportDocument({title,answer,citations,mapEvidence,updatedAt,importedAt,incomplete=false,agents=[],formatLabel='Research report',asOf,onOpenCitation,reportId,graphReferences,ownerActive,onRemoveGraph,displayOnly=false}: {displayOnly?:boolean;title:string;answer:string;citations:ResearchCitation[];mapEvidence?:StudioReport['mapEvidence'];reportId?:string;graphReferences?:StudioReport['graphReferences'];ownerActive?:boolean;onRemoveGraph?:(id:string)=>void;updatedAt:number;importedAt?:number;incomplete?:boolean;agents?:ResearchAgentActivity[];formatLabel?:string;asOf?:string;onOpenCitation:(citation:ResearchCitation)=>void;}){
  const renderDocumentGraph = (elementId:string) => {
    const reference=graphReferences?.find(item=>item.elementId===elementId);
    return reference && reportId ? <GraphReferenceBlock key={elementId} reference={reference}
      binding={{kind:'report',documentId:reportId,elementId}} active={!!ownerActive}
      onRemove={!displayOnly&&onRemoveGraph ? ()=>onRemoveGraph(elementId) : undefined}/> : <p>Protected graph reference unavailable.</p>;
  };
  const dated=useMemo(()=>asOf?citationsAfter(citations,asOf,Intl.DateTimeFormat().resolvedOptions().timeZone):null,[citations,asOf]);
  const allSections=useMemo(()=>publicationReportSections(answer,title),[answer,title]);
  const preface=allSections.length>1&&allSections[0]?.title==='Report context'&&allSections[0].text.length<=700&&!/```|!\[/.test(allSections[0].text)?allSections[0]:null;
  const sections=useMemo(()=>preface?allSections.slice(1):allSections,[allSections,preface]);
  const [activeId,setActiveId]=useState(''),[contentsOpen,setContentsOpen]=useState(false);
  const root=useRef<HTMLElement>(null),contentsButton=useRef<HTMLButtonElement>(null),navigation=useRef<HTMLElement>(null);
  const drawer=useRef<HTMLDivElement>(null),sourceList=useRef<HTMLElement>(null),showButton=useRef<HTMLButtonElement>(null),foldButton=useRef<HTMLButtonElement>(null);
  const folded=useSyncExternalStore(watchSidebar,readSidebar,()=>false);
  const contentsId=useRef('report-contents-'+crypto.randomUUID());
  const active=sections.find(section=>section.id===activeId)||sections[0];
  // The interactive views the model writes into a report are shown in it, as in Intel Search (owner, 16 Dec 2026: "the
  // research has visuals the reports dont share"). Each drawing opens when the reader comes near it (25 Dec 2026: after the
  // fourth chapter each one waited for a button), and in a report with many the far ones give their frame back.
  const reportTurn=useMemo<ChatTurn>(()=>({id:'report:'+title,engine:'codex',question:title,answer,streamedText:'',state:'completed',traces:[],citations}),[title,answer,citations]);
  const sceneChapters=useMemo(()=>sections.filter(section=>/```godseye-scene\b/.test(section.text)).map(section=>section.id),[sections]);
  const sceneFor=(id:string)=>incomplete||!sceneChapters.includes(id)?undefined:{turn:reportTurn,active:true,onActivate:()=>undefined,later:sceneChapters[0]!==id,release:sceneChapters.length>MANY_SCENES};
  const media=useMemo(()=>{const images:string[]=[],views:string[]=[];for(const section of sections)for(const item of splitAnswerVisuals(section.text).visuals){if(item.kind==='image'&&(researchOutputUrl(item.content)||generatedImageUrl(item.content)||mapPictureCitation(item.content,citations,mapEvidence)))images.push(section.id);else if(item.language==='godseye-ui'){try{parseResearchVisual(item.content);views.push(section.id);}catch{/* An invalid retained view is not advertised as usable. */}}}return {images,views};},[sections,citations,mapEvidence]);
  const receipt = useMemo(() => ({ citations, mapEvidence }), [citations, mapEvidence]);
  const renderDocumentScene = (supplied: string, context?: AnswerSceneContext) => {
    if (!isSituationCard(supplied)) return null;
    if (!context || !receipt.mapEvidence?.card) return <p role="status" className="studio-draft-disclaimer">{CARD_UNAVAILABLE}</p>;
    return <ReportSituationCard report={receipt} supplied={supplied} context={context} onOpenCitation={onOpenCitation}/>;
  };
  const renderDocumentImage = React.useCallback((url:string, alt:string, automatic:boolean) => {
    if (!url.startsWith('/api/workspace/originals/')) return displayOnly?<span role="status">{alt} · Open its source to inspect this image.</span>:null;
    const ref = mapPictureCitation(url,citations,mapEvidence);
    if (!ref) return <span role="status">{MAP_PICTURE_UNAVAILABLE}</span>;
    return <ReportMapPicture key={ref.pin.objectId+ref.pin.revision+url} citation={ref.citation} pin={ref.pin} automatic={automatic} alt={alt} preview={displayOnly}/>;
  },[citations,mapEvidence,displayOnly]);
  // The cover shows the first picture that one of the report's own sources published, with its credit; none is made or looked for.
  const [lostPicture,setLostPicture]=useState('');
  const picture=useMemo(()=>{
    if(displayOnly)return null;
    for(const citation of citations){const src=citation.image&&(generatedImageUrl(citation.image)||(/^https:\/\//i.test(citation.image)?'/api/connectors/research/image?url='+encodeURIComponent(citation.image):null));if(src&&src!==lostPicture)return {src,citation};}
    return null;
  },[citations,lostPicture,displayOnly]);
  const minutes=useMemo(()=>{const words=answer.replace(/```[\s\S]*?```/g,' ').match(/[\p{L}\p{N}]+/gu)?.length||0;return words?Math.max(1,Math.round(words/230)):0;},[answer]);
  const experts=agents.filter(agent=>!['deep-plan','deep-context'].includes(agent.id));
  const completed=experts.filter(agent=>agent.state==='completed').length,gaps=experts.filter(agent=>agent.state!=='completed').length;
  // Where a jump from Contents ended: a short last chapter cannot reach the reading line, so its label holds until the next scroll.
  const jumped=useRef(-10);
  const jump=(id:string)=>{
    const document=root.current,target=document?.querySelector<HTMLElement>('[data-report-section="'+id+'"]');
    // The outline stands beside the text, or it is a bar over it. Only a bar takes height from the page: to subtract the
    // sidebar too put every jump one chapter too high.
    const outline=navigation.current?.getBoundingClientRect(),place=target?.getBoundingClientRect(),bar=outline&&place&&outline.right>place.left?outline.height:0;
    if(document&&place){document.scrollTo({top:document.scrollTop+place.top-document.getBoundingClientRect().top-bar-16,behavior:'auto'});jumped.current=document.scrollTop;}
    setActiveId(id);setContentsOpen(false);contentsButton.current?.focus({preventScroll:true});
  };
  // Folding the sidebar gives its room to the page. The line being read stays where it is, and the page slides to its new
  // place by moving finished pictures of it, so a long report is laid out once and not in every frame.
  const held=useRef<{element:HTMLElement;top:number;left:number;focus:'show'|'fold'|'sources'}|null>(null);
  const setFolded=(next:boolean,focus:'show'|'fold'|'sources'=next?'show':'fold')=>{
    const document=root.current;
    if(document){
      const line=document.getBoundingClientRect().top+24;
      const element=[...document.querySelectorAll<HTMLElement>('.studio-report-cover h1,.studio-report-chapter :is(h2,h4,p,li,table,.research-visual)')].find(item=>item.getBoundingClientRect().bottom>line);
      const cover=document.querySelector<HTMLElement>('.studio-report-cover h1'),at=(element||cover)?.getBoundingClientRect();
      if(at)held.current={element:(element||cover)!,top:at.top,left:cover!.getBoundingClientRect().left,focus};
    }
    foldSidebar(next);
  };
  useLayoutEffect(()=>{
    const document=root.current,before=held.current;held.current=null;if(!document||!before)return;
    if(document.scrollTop>1){const same=Math.abs(document.scrollTop-jumped.current)<2;document.scrollTop+=before.element.getBoundingClientRect().top-before.top;if(same)jumped.current=document.scrollTop;}
    if(before.focus==='sources')revealSources();else(before.focus==='show'?showButton:foldButton).current?.focus({preventScroll:true});
    const shift=before.left-document.querySelector('.studio-report-cover h1')!.getBoundingClientRect().left;
    if(Math.abs(shift)<1||document.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    for(const part of document.children)if(part!==navigation.current&&!part.classList.contains('studio-report-art'))part.animate([{transform:`translateX(${shift}px)`},{transform:'none'}],{duration:220,easing:'cubic-bezier(.22,.7,.2,1)'});
  },[folded]);
  const revealSources=()=>{
    const list=sourceList.current;if(!list)return;
    for(const box of [drawer.current,navigation.current])if(box&&box.scrollHeight>box.clientHeight&&list.getBoundingClientRect().bottom>box.getBoundingClientRect().bottom-parseFloat(getComputedStyle(box).paddingBottom))box.scrollTop+=list.getBoundingClientRect().top-box.getBoundingClientRect().top-8;
    list.querySelector('button')?.focus({preventScroll:true});
    list.animate([{backgroundColor:'rgb(255 255 255 / .08)'},{backgroundColor:'rgb(255 255 255 / 0)'}],{duration:900,easing:'ease-out'});
  };
  // Where there is no room for the sidebar the sources are behind Contents.
  const showSources=()=>{
    if(contentsButton.current?.offsetParent){setContentsOpen(true);requestAnimationFrame(revealSources);}
    else if(folded)setFolded(false,'sources');else revealSources();
  };
  // The chapter that holds a line near the top is the one whose heading crossed it last (F-411): with a band instead of a
  // line, the end of a long chapter kept its label while the next chapter was already being read.
  useEffect(()=>{
    const document=root.current;if(!document||sections.length>200||typeof IntersectionObserver==='undefined')return;
    const observer=new IntersectionObserver(entries=>{
      if(Math.abs(document.scrollTop-jumped.current)<2)return;
      const crossed=entries.filter(entry=>entry.isIntersecting).sort((a,b)=>b.boundingClientRect.top-a.boundingClientRect.top)[0];
      if(crossed){setActiveId((crossed.target as HTMLElement).dataset.reportSection||'');return;}
      // Scrolled back over a heading: its chapter is below the line again, so the reader is in the one before it.
      // A long jump back can pass several chapters at once, so the place is read from the page.
      const line=entries.find(entry=>entry.rootBounds)?.rootBounds?.bottom;if(line===undefined)return;
      const chapters=[...document.querySelectorAll<HTMLElement>('[data-report-section]')];
      if(chapters.length)setActiveId((chapters.filter(chapter=>chapter.getBoundingClientRect().top<=line).at(-1)||chapters[0]).dataset.reportSection||'');
    },{root:document,rootMargin:'-20% 0px -79% 0px',threshold:0});
    document.querySelectorAll('[data-report-section]').forEach(element=>observer.observe(element));return()=>observer.disconnect();
  },[sections]);
  useEffect(()=>{
    if(!contentsOpen)return;
    const close=(event:PointerEvent)=>{if(navigation.current&&!navigation.current.contains(event.target as Node))setContentsOpen(false);};
    const doc=navigation.current?.ownerDocument??document;doc.addEventListener('pointerdown',close);return()=>doc.removeEventListener('pointerdown',close);
  },[contentsOpen]);
  return <section ref={root} className="studio-rich-document" data-sidebar={folded?'folded':'open'} aria-label={incomplete?'Report draft preview':'Report document'} onCopy={displayOnly?event=>event.preventDefault():undefined} onCut={displayOnly?event=>event.preventDefault():undefined} onDragStart={displayOnly?event=>event.preventDefault():undefined}>
    <LightArt className="studio-report-art" x={0.84} y={0.1} strength={0.62} tilt={-0.42}/>
    <nav ref={navigation} className="studio-document-navigation" aria-label="Report contents and sources" onKeyDown={event=>{if(event.key==='Escape'&&contentsOpen){event.stopPropagation();setContentsOpen(false);contentsButton.current?.focus({preventScroll:true});}}}>
      <button ref={showButton} type="button" className="studio-sidebar-show" aria-label="Show contents and sources" title="Show contents and sources" aria-expanded={false} onClick={()=>setFolded(false)}><PanelLeftOpen size={16} aria-hidden="true"/><span>Contents</span></button>
      <button ref={contentsButton} type="button" className="studio-contents-button" aria-expanded={contentsOpen} aria-controls={contentsId.current} onClick={()=>setContentsOpen(value=>!value)}><BookOpen size={15}/>Contents</button>
      <span>{sections.findIndex(section=>section.id===active.id)+1} of {sections.length}<strong>{active.title}</strong></span>
      <div ref={drawer} id={contentsId.current} className="studio-contents-drawer" data-open={contentsOpen||undefined}>
        <header><strong>In this report</strong><button ref={foldButton} type="button" className="studio-sidebar-fold" aria-label="Hide contents and sources" title="Hide contents and sources" aria-expanded={true} onClick={()=>{setContentsOpen(false);setFolded(true);}}><PanelLeftClose size={16} aria-hidden="true"/></button><button type="button" className="studio-contents-close" aria-label="Close contents" onClick={()=>{setContentsOpen(false);contentsButton.current?.focus({preventScroll:true});}}><X size={16}/></button></header>
        {sections.map((section,index)=><button type="button" key={section.id} aria-label={section.title} aria-current={section.id===active.id?'location':undefined} onClick={()=>jump(section.id)}><small>{index+1}</small><strong>{section.title}</strong></button>)}
        {citations.length>0&&<section ref={sourceList} className="studio-report-sources" aria-label="Report sources"><header><strong>Sources</strong><small>{citations.length}</small></header><p>What this report retrieved. A source here is not proof of every claim.</p><ol>{citations.map((citation,index)=><li key={citation.id+':'+index}><button type="button" onClick={()=>{setContentsOpen(false);onOpenCitation(citation);}}><span>{index+1}</span><div><strong>{citation.title}</strong>{(citation.author||citation.date)&&<small>{citation.author&&<span>{citationAuthor(citation.author)}</span>}{citation.date&&<time dateTime={citation.date}>{sourceDay(citation.date)}</time>}</small>}</div></button></li>)}</ol></section>}
      </div>
    </nav>
    <header className="studio-report-cover" data-picture={picture?true:undefined}>
      <div>
        <p className="studio-report-kicker">{formatLabel}{incomplete?<b>Working draft, not certified</b>:gaps?<b>Expert gaps</b>:null}</p>
        <h1>{title}</h1>
        <div className="studio-report-facts">
          <time dateTime={new Date(updatedAt).toISOString()}>{new Date(updatedAt).toLocaleDateString(undefined,{day:'numeric',month:'long',year:'numeric'})}</time>
          {minutes>0&&<span>{minutes} min read</span>}
          {citations.length?<button type="button" title="Show the sources" onClick={showSources}>{citations.length} {graphReferences?.length?(citations.length===1?'citation':'citations'):(citations.length===1?'source':'sources')}</button>:graphReferences?.length?null:<span>0 sources</span>}
          {!!graphReferences?.length&&<span>{graphReferences.length} {graphReferences.some(ref=>ref.version===2)
            ?(graphReferences.length===1?'protected reference':'protected references')
            :(graphReferences.length===1?'graph':'graphs')+' · sources shown with each graph'}</span>}
          <span>{sections.length} {sections.length===1?'section':'sections'}</span>
          {experts.length>0&&<span>{completed} of {experts.length} expert contributions completed</span>}
          {media.images.length>0&&<button type="button" aria-label="Jump to images" onClick={()=>jump(media.images[0])}><Image size={14} aria-hidden="true"/>{media.images.length} {media.images.length===1?'image':'images'}</button>}
          {media.views.length>0&&<button type="button" aria-label="Jump to interactive views" onClick={()=>jump(media.views[0])}><ChartNoAxesCombined size={14} aria-hidden="true"/>{media.views.length} interactive {media.views.length===1?'view':'views'}</button>}
        </div>
      </div>
      {picture&&<figure><img src={picture.src} alt="" decoding="async" referrerPolicy="same-origin" onError={()=>setLostPicture(picture.src)}/><figcaption><button type="button" onClick={()=>onOpenCitation(picture.citation)}>Picture from {citationAuthor(picture.citation.author)||'a source'}</button></figcaption></figure>}
    </header>
    {/* Gap 9 (7 Dec 2026): a report written as of a date names every source dated after it, or with no date. */}
    {asOf&&dated&&<section className="studio-report-asof" aria-label="Sources and the report date">
      <p><strong>As of {asOfWords(asOf)}.</strong> {dated.after.length||dated.undated.length?'Sources outside that date are named here and must not support this report.':`All ${dated.within.length} ${dated.within.length===1?'source is':'sources are'} dated on or before it.`}</p>
      {dated.after.length>0&&<div><small>Published after {asOfWords(asOf)} · {dated.after.length}</small><ul>{dated.after.map(item=><li key={item.id}><button type="button" onClick={()=>onOpenCitation(item)}>{item.title}</button>{item.date&&<span>{asOfWords(item.date)}</span>}</li>)}</ul></div>}
      {dated.undated.length>0&&<div><small>No publication date · {dated.undated.length}</small><ul>{dated.undated.map(item=><li key={item.id}><button type="button" onClick={()=>onOpenCitation(item)}>{item.title}</button></li>)}</ul></div>}
    </section>}
    {importedAt!==undefined&&<details className="studio-import-provenance"><summary>Imported copy · {new Date(importedAt).toLocaleDateString()}</summary><p>Source and expert receipts belong to the exported document. They were not rerun or independently verified during import.</p></details>}
    {!incomplete&&gaps>0&&<p className="studio-draft-disclaimer">{gaps} expert {gaps===1?'contribution did':'contributions did'} not complete. The report retains those gaps; inspect the receipts before relying on their coverage.</p>}
    {preface&&<div className="studio-report-preface"><ResearchAnswer displayOnly={displayOnly} renderDocumentScene={renderDocumentScene} text={preface.text} citations={citations} automaticVisuals={false} onOpenCitation={onOpenCitation}/></div>}
    {incomplete&&<p className="studio-draft-disclaimer">This preview is still being assembled. Partial statements and sources have not passed final verification.</p>}
    {!!agents.length&&<details className="studio-expert-receipts"><summary>Expert contribution receipts · {experts.length}</summary><p>Observed execution states, not proof that each claim is verified. Preparation and planning receipts are shown separately from expert contributions. The report reconciles their gaps.</p><div>{agents.map(agent=><article key={agent.id}><header><strong>{agent.name}</strong><span data-state={agent.state}>{agent.state}</span></header><small>{agent.task}</small>{agent.summary&&<p>{agent.summary}</p>}</article>)}</div></details>}
    <div className="studio-report-body"><main className="studio-report-reading">{sections.map((section,index)=><article className="studio-report-chapter" key={section.id} data-report-section={section.id}><div className="studio-chapter-heading"><h2>{section.title}</h2></div>{answer?<ResearchAnswer displayOnly={displayOnly} renderDocumentGraph={renderDocumentGraph} renderDocumentScene={renderDocumentScene} text={section.text} citations={citations} automaticVisuals={!incomplete} renderDocumentImage={incomplete ? undefined : renderDocumentImage} visualPlacement="document" sceneContext={sceneFor(section.id)} onOpenCitation={onOpenCitation}/>:<p className="studio-document-building">The report will build here as sourced sections arrive. Expert progress stays visible in the conversation.</p>}</article>)}</main></div>
    {!displayOnly&&!incomplete&&answer&&citations.length>0&&<section className="studio-citation-check" aria-label="Citation check"><Suspense fallback={null}><CitationCheck text={answer} citations={citations} auto={false} onOpenCitation={onOpenCitation}/></Suspense></section>}
    <details className="studio-document-sources"><summary>Inspect source receipts · {citations.length}</summary><p>Source entries record retrieval, not independent verification of every report claim.</p>{citations.map((citation,index)=><button key={citation.id+':'+index} onClick={()=>onOpenCitation(citation)}><span>{citation.id}</span><div><strong>{citation.title}</strong><small>{citation.author}{citation.date&&' · '+citation.date}</small></div></button>)}</details>
  </section>;
}
