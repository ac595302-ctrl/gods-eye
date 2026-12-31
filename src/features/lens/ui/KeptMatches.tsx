import {useState,type CSSProperties} from 'react';
import {ChevronsLeftRight} from 'lucide-react';
import {isWhole,lensCloseness,type LensBox,type LensMatch,type LensUse} from '../contracts/lens';
import {SectionHead} from '../../../shared/ui/hubParts';
import {keptUrl,pictureUrl,thumbUrl,type LensSameFile} from './lensClient';
import {activeRegion,chooseMatch,clearDecision,rejectMatch,useLens} from './lensSession';
import {askIntelSearch,openUse} from './lensActions';

const SAME=new Set(['same']),CLOSE=new Set(['same','very close','close']);
/** "4 December", with the year when it is another one. An unreadable or missing date stays missing. */
export function day(value:string|undefined,month:'long'|'short'='long'){
 const at=new Date(value||'');if(!value||Number.isNaN(at.getTime()))return '';
 return at.toLocaleDateString('en-GB',{day:'numeric',month,...(at.getFullYear()===new Date().getFullYear()?{}:{year:'numeric'})});
}
const usedBy=(use:LensUse)=>use.kind==='saved'?'You saved it':`${use.by||use.title} used it`;
export function matchTitle(match:LensMatch){
 const same=match.alignment;
 if(!same)return lensCloseness(match)==='very close'?'Looks very close':'Looks close';
 const colors=same.colors==='removed'?'without its colors':same.colors==='added'?'with its colors':same.colors==='changed'?'with other colors':'';
 return same.kind==='cut'?'The same picture, cut smaller':same.kind==='part'?'The same picture, and it shows more':colors?`The same picture, ${colors}`:'The same picture';
}
/** Why this is a match, from what was measured and what its records say. */
export function matchReason(match:LensMatch){
 const [first,...others]=match.uses||[],when=day(first?.date),parts:string[]=[];
 if(first)parts.push(`${usedBy(first)}${when?` on ${when}`:''}.`);
 if(others.length)parts.push(`${others.length===1?'1 more place has':`${others.length} more places have`} it.`);
 if(match.alignment){
  if(match.alignment.kind!=='whole'&&match.alignment.colors)parts.push({removed:'Its colors were removed.',added:'Yours has no colors.',changed:'Its colors were changed.'}[match.alignment.colors]);
  parts.push('Drag to compare.');
 }else parts.push('It is another picture that looks like yours.');
 return parts.join(' ');
}
/** One part of a picture, filling its frame: the same area of both pictures lies on top of each other. */
function Part({src,box,alt,onSize}:{src:string;box:LensBox;alt:string;onSize?(width:number,height:number):void}){
 const [x,y,w,h]=box,style:CSSProperties={left:`${-x/w*100}%`,top:`${-y/h*100}%`,width:`${100/w}%`,height:`${100/h}%`};
 return <img src={src} alt={alt} style={style} draggable={false} onLoad={event=>onSize?.(event.currentTarget.naturalWidth*w,event.currentTarget.naturalHeight*h)}/>;
}
const ALL:LensBox=[0,0,1,1];
/** The operator's own yes or no. A yes names the picture after the match. */
function Decide({match,title,no}:{match:LensMatch;title:string;no?:boolean}){
 const chosen=useLens(state=>state.decisions[state.regionId]?.match?.id)===match.id;
 return <>
  {!no&&<button type="button" className="ge-btn ge-btn-small" aria-pressed={chosen} aria-label={`This is it: ${title}`} onClick={()=>chosen?clearDecision():chooseMatch(match)}>This is it</button>}
  <button type="button" className="ge-btn ge-btn-small" aria-label={no?`Take back your no for ${title}`:`Not this: ${title}`} onClick={()=>rejectMatch(match)}>{no?'Take it back':'Not this'}</button>
 </>;
}
function BestMatch({match}:{match:LensMatch}){
 const picture=useLens(state=>state.picture)!,region=useLens(activeRegion),[at,setAt]=useState(50),[ratio,setRatio]=useState(1.42);
 const same=match.alignment!,kept=keptUrl(match)||'',use=match.uses?.[0];
 return <article className="lens-best ge-card">
  <div className="lens-slide" style={{'--at':`${at}%`,aspectRatio:String(ratio)} as CSSProperties}>
   <Part src={pictureUrl(picture.imageId,region?.box,{edge:1280,pad:0})} box={same.kind==='cut'?same.box:ALL} alt="Your picture" onSize={(width,height)=>setRatio(Math.min(2.2,Math.max(.7,width/height)))}/>
   <span className="lens-slide-kept"><Part src={kept} box={same.kind==='part'?same.box:ALL} alt={match.title}/></span>
   <span className="lens-slide-bar" aria-hidden="true"><i><ChevronsLeftRight size={15} strokeWidth={1.8}/></i></span>
   <input type="range" min={0} max={100} value={at} aria-label="Compare: the kept picture on the left, yours on the right" onChange={event=>setAt(Number(event.target.value))}/>
  </div>
  <div className="lens-best-copy">
   <h2>{matchTitle(match)}</h2>
   <p>{matchReason(match)}</p>
   {use&&<p className="lens-best-record">{use.title}</p>}
   <div className="lens-actions">
    {use&&<button type="button" className="ge-btn ge-btn-primary" onClick={()=>openUse(use)}>{use.kind==='story'?'Open the story':'Open the file'}</button>}
    <button type="button" className="ge-btn" onClick={askIntelSearch}>Ask</button>
   </div>
   <div className="lens-decide"><Decide match={match} title={use?.title||match.title}/></div>
  </div>
 </article>;
}
function CloseCard({match,ruledOut}:{match:LensMatch;ruledOut?:string}){
 const [broken,setBroken]=useState(false),use=match.uses?.[0]||{kind:'saved' as const,title:match.title,...(match.recordId?{recordId:match.recordId}:{}),...(match.originalId?{originalId:match.originalId}:{}),...(match.date?{date:match.date}:{})},image=thumbUrl(match),when=day(use.date,'short');
 return <li className="lens-kept-card ge-card" data-ruled-out={ruledOut!==undefined||undefined}>
  <button type="button" className="lens-kept-open" onClick={()=>openUse(use)}>
   {image&&!broken?<img src={image} alt="" loading="lazy" onError={()=>setBroken(true)}/>:<span className="lens-kept-missing">The picture cannot be shown</span>}
   <strong>{use.title}</strong>
   <small>{ruledOut!==undefined?`You said no${ruledOut?` on ${ruledOut}`:''}`:[use.kind==='story'?use.by:'Saved picture',when].filter(Boolean).join(', ')}</small>
  </button>
  <div className="lens-decide"><Decide match={match} title={use.title} no={ruledOut!==undefined}/></div>
 </li>;
}
/** Where the picture was, by date: each story that carried it and each time it was saved. Only kept records count. */
function WhereItWas({same,own}:{same:LensMatch[];own?:LensSameFile|null}){
 const uses=same.flatMap(match=>(match.uses||[]).map(use=>({...use,colors:match.alignment?.colors}))).filter(use=>day(use.date));
 if(own?.date)uses.push({kind:'saved',title:own.name,date:own.date,colors:undefined});
 if(!uses.length)return null;
 uses.sort((a,b)=>Date.parse(a.date!)-Date.parse(b.date!));
 const shown=uses.length>9?[...uses.slice(0,5),...uses.slice(-4)]:uses,firstStory=uses.find(use=>use.kind==='story');
 const note=(use:typeof uses[number])=>use===firstStory?'first use that you have':use.kind==='saved'?'saved it':use.colors==='removed'?'used it without its colors':use.colors==='changed'?'used it with other colors':'used it';
 return <section className="lens-where"><SectionHead title="Where this picture was"/><ol className="ge-card">
  {shown.map((use,index)=><li key={`${use.date}-${use.title}-${index}`}><time dateTime={use.date}>{day(use.date,'short')}</time><span><b>{use.kind==='saved'?'You':use.by||use.title}</b> {note(use)}</span></li>)}
  {uses.length>shown.length&&<li><time/><span>{uses.length-shown.length} more uses between these dates</span></li>}
  <li><time>Today</time><span><b>You</b> looked it up here</span></li>
 </ol></section>;
}

/** What in Memory is this picture, or looks like it (owner, 20 Dec 2026: "make sure it works with the whole matching the
 * memory thing"). Pictures only, never text records. */
export default function KeptMatches({matches,same}:{matches:LensMatch[];same?:LensSameFile|null}){
 const decision=useLens(state=>state.decisions[state.regionId]),region=useLens(activeRegion),[more,setMore]=useState(false);
 const no=new Map((decision?.rejected||[]).map(item=>[item.id,day(item.ruledOutAt,'short')])),open=matches.filter(match=>!no.has(match.id)),said=matches.filter(match=>no.has(match.id));
 const sure=open.filter(match=>match.alignment),near=open.filter(match=>!match.alignment&&CLOSE.has(lensCloseness(match))),far=open.filter(match=>!match.alignment&&!CLOSE.has(lensCloseness(match))&&lensCloseness(match)!=='different');
 const best=sure[0],cards=[...sure.slice(1),...near];
 return <>
  {best&&<BestMatch key={best.id+region?.id} match={best}/>}
  {(cards.length>0||said.length>0||far.length>0)&&<section className="lens-close"><SectionHead title="Looks close" note="Pictures only, never text records"/>
   {(cards.length>0||said.length>0||more)&&<ul>{cards.map(match=><CloseCard key={match.id} match={match}/>)}{more&&far.map(match=><CloseCard key={match.id} match={match}/>)}{said.map(match=><CloseCard key={match.id} match={match} ruledOut={no.get(match.id)||''}/>)}</ul>}
   {far.length>0&&<button type="button" className="ge-btn ge-btn-small" aria-expanded={more} onClick={()=>setMore(value=>!value)}>{more?'Hide the ones that look less close':`Show ${far.length} more that ${far.length===1?'looks':'look'} a little like it`}</button>}
  </section>}
  {(region&&isWhole(region.box)||best)&&<WhereItWas same={sure.filter(match=>SAME.has(lensCloseness(match)))} own={same}/>}
 </>;
}
