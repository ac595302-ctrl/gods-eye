import {useMemo,useState} from 'react';
import {Check,ExternalLink,Library,X} from 'lucide-react';
import {LENS_CLOSENESS_LABELS,LENS_SOURCE_LABELS,lensCloseness,type LensMatch,type LensMatchSource} from '../contracts/lens';
import {pictureUrl,thumbUrl} from './lensClient';
import {activeRegion,chooseMatch,clearDecision,rejectMatch,useLens} from './lensSession';

const host=(url?:string)=>{try{return url?new URL(url).hostname.replace(/^www\./,''):'';}catch{return '';}};
const where=(match:LensMatch)=>match.source==='memory'||match.source==='news'?LENS_SOURCE_LABELS[match.source]:['web-detection','ai-search','brave'].includes(match.source)?host(match.url)||LENS_SOURCE_LABELS[match.source]:LENS_SOURCE_LABELS[match.source];

/** One candidate large beside the chosen region, with everything its source says about it. */
function Compare({match,onClose,onOpenRecord}:{match:LensMatch;onClose():void;onOpenRecord(id:string):void}){
 const picture=useLens(state=>state.picture)!,region=useLens(activeRegion),decision=useLens(state=>state.decisions[state.regionId]),image=thumbUrl(match),near=lensCloseness(match);
 const chosen=decision?.match?.id===match.id,rejected=decision?.rejected.some(item=>item.id===match.id);
 const facts=([['Likeness',near==='unmeasured'?'Not compared':`${LENS_CLOSENESS_LABELS[near]} (distance ${match.distance?.toFixed(2)})`],['Source',LENS_SOURCE_LABELS[match.source]],['Found as',match.source==='ai-search'&&match.relation?`${match.relation[0].toUpperCase()}${match.relation.slice(1)}, according to the model${match.relation==='same picture'&&near!=='same'&&near!=='unmeasured'?'; measured as a different picture':''}`:match.source==='web-detection'?match.relation:undefined],['Author',match.author],['Licence',match.licence],['Date',match.date],['Distance',match.metres===undefined?undefined:match.metres>=1000?`${(match.metres/1000).toFixed(1)} km from the candidate place`:`${match.metres} m from the candidate place`],['Position',match.lat!==undefined&&match.lng!==undefined?`${match.lat.toFixed(4)}, ${match.lng.toFixed(4)}`:undefined],['Wikidata',match.qid]] as const).filter(([,value])=>value);
 return <div className="lens-compare" role="dialog" aria-label={`Compare with ${match.title}`}>
  <div className="lens-compare-pair">
   <figure><img src={pictureUrl(picture.imageId,region?.box,{edge:900})} alt="Your picture"/><figcaption>Your picture</figcaption></figure>
   <figure>{image?<img src={image} alt={match.title}/>:<div className="lens-no-image">No picture from this source</div>}<figcaption>{where(match)}</figcaption></figure>
  </div>
  <div className="lens-compare-text">
   <h3>{match.title}</h3>
   {match.detail&&<p>{match.detail}</p>}
   <dl>{facts.map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
   <div className="lens-actions">
    <button type="button" className="ge-btn ge-btn-primary" onClick={()=>{if(chosen)clearDecision();else chooseMatch(match);onClose();}}><Check/>{chosen?'Undo choice':'This is it'}</button>
    <button type="button" className="ge-btn" aria-pressed={Boolean(rejected)} onClick={()=>rejectMatch(match)}><X/>{rejected?'Ruled out':'Not this'}</button>
    {match.recordId&&<button type="button" className="ge-btn" onClick={()=>onOpenRecord(match.recordId!)}><Library/>Open record</button>}
    {match.url&&<a className="ge-btn" href={match.url} target="_blank" rel="noopener noreferrer"><ExternalLink/>Open page</a>}
    <button type="button" className="ge-btn" onClick={onClose}>Back to results</button>
   </div>
  </div>
 </div>;
}

export default function MatchGrid({matches,empty,onOpenRecord}:{matches:LensMatch[];empty?:string;onOpenRecord(id:string):void}){
 const decision=useLens(state=>state.decisions[state.regionId]),[source,setSource]=useState<LensMatchSource|'all'>('all'),[openId,setOpenId]=useState(''),[broken,setBroken]=useState<ReadonlySet<string>>(new Set()),[wide,setWide]=useState(false);
 const sources=useMemo(()=>{const counts=new Map<LensMatchSource,number>();for(const match of matches)counts.set(match.source,(counts.get(match.source)||0)+1);return [...counts];},[matches]);
 const filtered=source==='all'||!sources.some(([name])=>name===source)?matches:matches.filter(match=>match.source===source);
 const rejected=new Set(decision?.rejected.map(item=>item.id));
 const close=filtered.filter(match=>!rejected.has(match.id)&&lensCloseness(match)!=='different'),rest=filtered.filter(match=>rejected.has(match.id)||lensCloseness(match)==='different');
 const open=matches.find(match=>match.id===openId);
 if(open)return <Compare match={open} onClose={()=>setOpenId('')} onOpenRecord={onOpenRecord}/>;
 if(!matches.length)return empty?<p className="lens-empty">{empty}</p>:null;
 const card=(match:LensMatch)=>{
  const image=broken.has(match.id)?null:thumbUrl(match),near=lensCloseness(match),chosen=decision?.match?.id===match.id;
  return <li key={match.id} className="lens-card" data-chosen={chosen||undefined} data-rejected={rejected.has(match.id)||undefined}>
   <button type="button" className="lens-card-open" onClick={()=>setOpenId(match.id)} aria-label={`Compare with ${match.title}, ${where(match)}`}>
    {image?<img src={image} alt="" loading="lazy" onError={()=>setBroken(current=>new Set(current).add(match.id))}/>:<span className="lens-card-text">{match.detail||match.title}</span>}
    <span className="lens-card-copy"><strong>{match.title}</strong><small>{near==='unmeasured'?'':<b data-near={near}>{LENS_CLOSENESS_LABELS[near]}</b>}{where(match)}</small></span>
   </button>
   <span className="lens-card-actions">
    <button type="button" aria-pressed={chosen} aria-label={chosen?'Undo this choice':`This is it: ${match.title}`} title={chosen?'Undo this choice':'This is it'} onClick={()=>chosen?clearDecision():chooseMatch(match)}><Check size={14}/></button>
    <button type="button" aria-pressed={rejected.has(match.id)} aria-label={`Not this: ${match.title}`} title="Not this" onClick={()=>rejectMatch(match)}><X size={14}/></button>
   </span>
  </li>;
 };
 return <div className="lens-matches">
  {sources.length>1&&<div className="lens-filter" role="group" aria-label="Show results from">
   <button type="button" aria-pressed={source==='all'} onClick={()=>setSource('all')}>All <span>{matches.length}</span></button>
   {sources.map(([name,count])=><button key={name} type="button" aria-pressed={source===name} onClick={()=>setSource(name)}>{LENS_SOURCE_LABELS[name]} <span>{count}</span></button>)}
  </div>}
  <ul className="lens-grid">{close.map(card)}</ul>
  {rest.length>0&&<><button type="button" className="lens-more" aria-expanded={wide} onClick={()=>setWide(value=>!value)}>{wide?'Hide':'Show'} {rest.length} that look different or were ruled out</button>{wide&&<ul className="lens-grid">{rest.map(card)}</ul>}</>}
 </div>;
}
