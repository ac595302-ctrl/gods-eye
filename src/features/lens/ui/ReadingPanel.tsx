import {useState} from 'react';
import {CalendarClock,Check,ChevronRight,Globe2,Images,MapPin,QrCode,Search,TextQuote,Users} from 'lucide-react';
import {isWhole,LENS_CLOSENESS_LABELS,lensCloseness,sameBox,type LensReadSubject} from '../contracts/lens';
import {pictureUrl,thumbUrl} from './lensClient';
import type {LensTab} from './LensMenu';
import {chooseLabel,clearDecision,matchesFor,searchReferences,selectRegion,setLens,useLens,type LensRegion} from './lensSession';

/** The answer's own links, shown by their site. A picture address can end in brackets, as Commons file names do. */
function answerParts(answer:string){
 return answer.split(/\[?(https?:\/\/[^\s\]]+)\]?/g).map((text,index)=>{
  if(index%2===0)return {text};
  const url=text.replace(/[.,;]+$/,'');
  try{return {text:` (${site(url)})`,url};}catch{return {text};}
 });
}
const site=(url:string)=>new URL(url).hostname.replace(/^www\./,'');
const CERTAINTY={sure:'Clear signs',likely:'Likely',possible:'Possible'} as const;
/** The part of the picture itself, so a name stands beside what it names. The whole picture is already on the left. */
function Crop({region,edge=640}:{region:LensRegion;edge?:number}){
 const id=useLens(state=>state.picture!.imageId),[broken,setBroken]=useState(false),url=isWhole(region.box)||broken?pictureUrl(id):pictureUrl(id,region.box,{edge});
 return <span className="lens-crop"><img src={url} alt="" draggable={false} onError={()=>setBroken(true)}/></span>;
}
const STEPS=[['reading','Reading the picture'],['searching','Searching the web'],['comparing','Comparing pages with it']] as const;
function Steps(){
 const run=useLens(state=>state.lookUp),at=STEPS.findIndex(([id])=>id===run.stage);
 return <ol className="lens-steps" aria-label="Progress">{STEPS.map(([id,name],index)=><li key={id} data-state={index<at?'done':index===at?'now':undefined} aria-current={index===at?'step':undefined}>{index<at?<Check aria-hidden="true"/>:<i aria-hidden="true"/>}<span>{name}{index===at&&run.searches.length?<small>{run.searches.at(-1)!.replace(/^Search · /,'')}</small>:null}</span></li>)}</ol>;
}
/** What this computer saw by itself, at no cost, and the one press that has a model name it. */
function Before({onTab,onLookUp,ready}:{onTab(tab:LensTab):void;onLookUp():void;ready:boolean}){
 const picture=useLens(state=>state.picture)!,run=useLens(state=>state.lookUp),region=useLens(state=>state.regions.find(item=>item.id===state.regionId)||state.regions[0]),regions=useLens(state=>state.regions),text=useLens(state=>state.text),looking=useLens(state=>state.looking);
 const running=run.state==='running',labels=picture.labels.slice(0,8),parts=regions.filter(item=>!isWhole(item.box)).slice(0,6),words=(text||[]).filter(line=>line.confidence>=.5&&/\p{L}{3,}/u.test(line.text)).slice(0,3).map(line=>line.text).join(' · '),gps=picture.metadata.gps;
 const row=(Icon:typeof Users,title:string,detail:string,tab?:LensTab)=>tab?<li><button type="button" onClick={()=>onTab(tab)}><Icon size={16} strokeWidth={1.6} aria-hidden="true"/><span><b>{title}</b><small>{detail}</small></span><ChevronRight size={15} aria-hidden="true"/></button></li>:<li><div><Icon size={16} strokeWidth={1.6} aria-hidden="true"/><span><b>{title}</b><small>{detail}</small></span></div></li>;
 return <div className="lens-reading">
  <section className="lens-lead" data-running={running||undefined} data-plain={isWhole(region.box)||undefined}>
   {!isWhole(region.box)&&<Crop region={region}/>}
   <div>{running?<><h2>Looking it up</h2><Steps/></>:<><h2>{isWhole(region.box)?'Find out what this is':`Find out what this part is`}</h2>
    <p>The model names it, says which signs it goes by, and what else it may be.</p>
    <button type="button" className="ge-btn ge-btn-primary" disabled={!ready} onClick={onLookUp}><Search/>Look up {isWhole(region.box)?'this picture':'this part'}</button></>}</div>
  </section>
  {parts.length>0&&<section><h3>{running?'Parts of the picture':'Or choose one part'}</h3><ul className="lens-parts">{parts.map(item=><li key={item.id}><button type="button" aria-pressed={item.id===region.id} onClick={()=>selectRegion(item.id===region.id?'whole':item.id)}><Crop region={item} edge={320}/><span>{item.name}</span></button></li>)}</ul></section>}
  <section><h3>Already seen by this computer</h3>
   {labels.length>0&&<p className="lens-chips">{labels.map(item=><button key={item.label} type="button" title="Find pictures" onClick={()=>{void searchReferences(item.label);onTab('matches');}}>{item.label}</button>)}</p>}
   <ul className="lens-seen">
    {picture.people>0&&row(Users,picture.people===1?'1 person':`${picture.people} people`,'Counted only. Lens never names a person from how they look.')}
    {words&&row(TextQuote,'Words',words,'text')}
    {picture.codes.length>0&&row(QrCode,picture.codes.length===1?'1 code':`${picture.codes.length} codes`,picture.codes.slice(0,2).map(code=>code.value).join(' · '),'text')}
    {gps&&row(MapPin,'A position in the file',`${gps.lat.toFixed(4)}, ${gps.lng.toFixed(4)}`,'place')}
    {picture.metadata.taken&&row(CalendarClock,'A date in the file',picture.metadata.taken.replace(/^(\d{4}):(\d\d):(\d\d)/,'$1-$2-$3'),'file')}
   </ul>
   {looking?<p className="lens-note" role="status">Still reading the picture</p>:!labels.length&&!picture.people&&!words&&!picture.codes.length&&!gps&&!picture.metadata.taken&&<p className="lens-note">No words, codes, dates or places were found in it.</p>}
  </section>
 </div>;
}
/** The model's reading: the chosen subject beside its own part of the picture, why it got that name, what else it may be,
 * and pictures of the real thing to compare. Every name is a proposal until the operator agrees or picks a match. */
export default function ReadingPanel({onTab,onLookUp,ready}:{onTab(tab:LensTab):void;onLookUp():void;ready:boolean}){
 const run=useLens(state=>state.lookUp),regions=useLens(state=>state.regions),regionId=useLens(state=>state.regionId),decisions=useLens(state=>state.decisions),references=useLens(state=>state.references),current=useLens(state=>state),reading=run.reading,[shown,setShown]=useState(0);
 if(!reading)return <Before onTab={onTab} onLookUp={onLookUp} ready={ready}/>;
 const regionOf=(subject:LensReadSubject)=>isWhole(subject.box)?regions[0]:regions.find(region=>sameBox(region.box,subject.box))||regions[0];
 const chosen=reading.subjects.findIndex(subject=>regionOf(subject).id===regionId&&!isWhole(subject.box)),at=chosen>=0?chosen:Math.min(shown,reading.subjects.length-1),lead=reading.subjects[at],region=lead&&regionOf(lead),accepted=lead&&decisions[region.id]?.label===lead.label;
 const look=(subject:LensReadSubject,query:string)=>{const part=regionOf(subject);selectRegion(part.id);void searchReferences(query,part.id);onTab('matches');};
 // Pictures of the named thing, already found and measured against this one. Those of another name are not shown.
 const leadId=region?.id||'',search=references[leadId]||references[run.regionId],alike=lead&&search?.query===lead.label?matchesFor(current,references[leadId]?leadId:run.regionId).filter(match=>match.source!=='memory'&&['same','very close','close','loose'].includes(lensCloseness(match))&&thumbUrl(match)).slice(0,4):[];
 return <div className="lens-reading">
  {lead&&<section className="lens-lead" aria-label={lead.label} data-plain={isWhole(region.box)||undefined}>
   {!isWhole(region.box)&&<Crop region={region}/>}
   <div><small className="lens-sure" data-certainty={lead.certainty}><i aria-hidden="true"/><i aria-hidden="true"/><i aria-hidden="true"/>{CERTAINTY[lead.certainty]}</small><h2>{lead.label}</h2>
    {lead.why&&<p>{lead.why}</p>}
    <div className="lens-actions">
     <button type="button" className={accepted?'ge-btn':'ge-btn ge-btn-primary'} aria-pressed={accepted} onClick={()=>{if(accepted)return clearDecision(region.id);selectRegion(region.id);chooseLabel(lead.label,'ai',region.id);}}><Check/>{accepted?'You agreed':'That is it'}</button>
     <button type="button" className="ge-btn" onClick={()=>look(lead,lead.label)}><Images/>Compare pictures</button>
    </div>
   </div>
   {alike.length>0&&<div className="lens-alike"><h3>Pictures of it, nearest first</h3><ul>{alike.map(match=><li key={match.id}><button type="button" onClick={()=>look(lead,lead.label)} aria-label={`Compare with ${match.title}`}><img src={thumbUrl(match)!} alt="" loading="lazy" onError={event=>{event.currentTarget.closest('li')!.hidden=true;}}/><small>{LENS_CLOSENESS_LABELS[lensCloseness(match)]}</small></button></li>)}</ul></div>}
   {lead.alternatives.length>0&&<div className="lens-or"><h3>It could also be</h3><ul>{lead.alternatives.map(name=><li key={name}><button type="button" onClick={()=>look(lead,name)}><span>{name}</span><small>Compare</small><ChevronRight size={14} aria-hidden="true"/></button></li>)}</ul></div>}
  </section>}
  <p className="lens-summary">{reading.summary}</p>
  {reading.subjects.length>1&&<section><h3>Also in the picture</h3><ul className="lens-parts" data-named>{reading.subjects.map((subject,index)=>index===at?null:<li key={`${subject.label}:${index}`}><button type="button" onClick={()=>{setShown(index);selectRegion(regionOf(subject).id);}}><Crop region={regionOf(subject)} edge={320}/><span>{subject.label}<small>{decisions[regionOf(subject).id]?.label===subject.label?'You agreed':CERTAINTY[subject.certainty]}</small></span></button></li>)}</ul></section>}
  {reading.when&&<section className="lens-when"><h3><CalendarClock size={15} aria-hidden="true"/>When</h3><p><b>{reading.when.estimate}</b>{reading.when.evidence?` ${reading.when.evidence}`:''}</p></section>}
  {run.state==='running'?<section><h3><Globe2 size={15} aria-hidden="true"/>What the web says</h3><Steps/></section>
   :(run.answer||run.matches.length>0)&&<section><h3><Globe2 size={15} aria-hidden="true"/>What the web says</h3>{run.answer&&<p className="lens-answer">{answerParts(run.answer).map((part,index)=>part.url?<a key={index} href={part.url} target="_blank" rel="noopener noreferrer">{part.text}</a>:part.text)}</p>}
    {run.matches.length>0&&<ul className="lens-pages">{run.matches.filter(match=>match.url).slice(0,5).map(match=><li key={match.id}><a href={match.url} target="_blank" rel="noopener noreferrer"><b>{match.title}</b><small>{[site(match.url!),match.relation,match.date].filter(Boolean).join(' · ')}</small></a></li>)}</ul>}</section>}
  {run.problem&&<p className="lens-note" role="status">{run.problem}</p>}
  {reading.caution&&<p className="lens-note">{reading.caution}</p>}
  {run.searches.length>0&&run.state!=='running'&&<details><summary>{run.searches.length} web {run.searches.length===1?'search':'searches'} made</summary><ul className="lens-list">{run.searches.map((query,index)=><li key={index}>{query}</li>)}</ul></details>}
  <p className="lens-note">Read by {run.model}{run.saved?`${run.startedAt?` on ${new Date(run.startedAt).toLocaleDateString()}`:''}, kept with the saved finding`:''}. The names are proposals until you agree. <button type="button" className="lens-link" onClick={()=>setLens(state=>({lookUp:{...state.lookUp,reading:null,answer:'',matches:[],searches:[],state:'idle'}}))}>Clear this reading</button></p>
 </div>;
}
