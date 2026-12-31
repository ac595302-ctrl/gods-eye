import {FileSearch,Globe2,Images,MapPin,ScanEye,TextQuote} from 'lucide-react';
import {useLens} from './lensSession';
import {useLensPlaces} from './lensPlacesHook';

export type LensTab='matches'|'web'|'reading'|'place'|'text'|'file';
export const LENS_TABS:ReadonlyArray<LensTab>=['matches','web','reading','place','text','file'];
const NAMES:Record<LensTab,[string,typeof Images]>={matches:['Matches',Images],web:['On the web',Globe2],reading:['What it is',ScanEye],place:['Where',MapPin],text:['Words',TextQuote],file:['File',FileSearch]};
const count=(value:number,one:string,many:string)=>`${value.toLocaleString('en-US')} ${value===1?one:many}`;
/** The six questions about a picture, each with its answer so far (owner, 23 Dec 2026: "make the menu more intuitive"):
 * a person sees what is known, and where nothing is, before opening a part. */
export default function LensMenu({tab,onTab,found,others,webSent}:{tab:LensTab;onTab(tab:LensTab):void;found:number;others:number;webSent:boolean}){
 const memory=useLens(state=>state.memory[state.regionId]),run=useLens(state=>state.lookUp),looking=useLens(state=>state.looking),picture=useLens(state=>state.picture)!,text=useLens(state=>state.text),chosen=useLens(state=>state.place),label=useLens(state=>state.decisions[state.regionId]?.label),places=useLensPlaces();
 const checking=memory?.state!=='done'&&memory?.state!=='failed'||Boolean(!found&&memory?.compared?.reading),facts=picture.file?.findings.filter(item=>item.title!=='No camera details').length||0,camera=picture.metadata.model,first=(value:string)=>/^-?[\d.]+,/.test(value)?value:value.split(',')[0].trim();
 const answers:Record<LensTab,string>={
  reading:run.state==='running'&&!run.reading?'Looking it up':label||run.reading?.subjects[0]?.label||(run.reading?'Looked up':'Not looked up yet'),
  matches:checking&&!others?'Checking Memory':found?`${found.toLocaleString('en-US')} in Memory`:others?count(others,'other picture','other pictures'):'None in Memory',
  web:webSent?'Asked three sites':'Not searched yet',
  place:chosen?first(chosen.name):places.length?places[0].basis==='file'?'Written in the file':count(places.length,'possible place','possible places'):'Not known yet',
  text:text===null&&picture.reader?'Reading':text?.length?count(text.length,'line','lines'):'None found',
  file:looking&&!picture.file?'Reading':facts?count(facts,'thing stands out','things stand out'):camera?first(camera):'No camera details',
 };
 const tabs:readonly LensTab[]=picture.localOnly?['reading','place','file']:LENS_TABS;
 const move=(event:React.KeyboardEvent<HTMLButtonElement>,id:LensTab)=>{
  const step=({ArrowRight:1,ArrowLeft:-1,ArrowDown:3,ArrowUp:-3} as Record<string,number>)[event.key];if(!step)return;
  event.preventDefault();const next=tabs[(tabs.indexOf(id)+step+tabs.length)%tabs.length];onTab(next);event.currentTarget.ownerDocument.getElementById(`lens-tab-${next}`)?.focus();
 };
 return <div className="lens-menu-grid" role="tablist" aria-label="Findings">{tabs.map(id=>{const [name,Icon]=NAMES[id];
  return <button key={id} type="button" role="tab" id={`lens-tab-${id}`} aria-controls="lens-panel" aria-label={`${name}: ${answers[id]}`} aria-selected={tab===id} tabIndex={tab===id?0:-1} onClick={()=>onTab(id)} onKeyDown={event=>move(event,id)}><Icon size={17} strokeWidth={1.6} aria-hidden="true"/><span><b>{name}</b><small>{answers[id]}</small></span></button>;})}</div>;
}
