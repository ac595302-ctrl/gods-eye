import React,{useCallback,useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {Calendar,ChevronDown,GitFork,Hash,ListChecks,Loader2,Split,Target,X} from 'lucide-react';
import DateField from '../../../components/ui/DateField';
import {useCloseOnOutside} from '../../../shared/ui/closeOnOutside';
import {useOwnerWindow} from '../../../platform/windows/ownerWindow';
import {predictionsClient,type Subject} from './client';
import type {Answer} from './questionReading';
import {dayLabel,subjectTypeLabel} from './words';

/** One quiet control of the question field with its panel. The panel stays inside the feature's own box. */
export function ChipMenu({icon,label,name,panel='',className='ge-composer-quiet',children,openWhen}:{icon:ReactNode;label:ReactNode;name:string;panel?:string;className?:string;children:(close:()=>void)=>ReactNode;/** Opens the panel each time that this number changes. */openWhen?:number}){
 const [open,setOpen]=useState(false),root=useRef<HTMLSpanElement>(null),box=useRef<HTMLDivElement>(null);
 useCloseOnOutside(root,open,()=>setOpen(false));
 useEffect(()=>{if(openWhen)setOpen(true);},[openWhen]);
 useLayoutEffect(()=>{const place=box.current,host=root.current?.closest('.predictions-app');if(!open||!place||!host)return;
  place.style.left='0px';const view=host.getBoundingClientRect(),at=place.getBoundingClientRect(),scale=at.width/place.offsetWidth||1;
  // Page zoom scales what a rectangle reports, not what a length sets.
  place.style.left=`${Math.min(0,Math.max((view.left+10-at.left)/scale,(view.right-10-at.right)/scale))}px`;
 },[open]);
 const close=useCallback(()=>{setOpen(false);root.current?.querySelector<HTMLElement>('[aria-expanded]')?.focus();},[]);
 return <span ref={root} className="predictions-menu"><button type="button" className={className} aria-haspopup="dialog" aria-expanded={open} aria-label={name} onClick={()=>setOpen(value=>!value)}>{icon}{label}<ChevronDown size={13} strokeWidth={1.5} aria-hidden="true"/></button>
  {open&&<div ref={box} className={`predictions-menu-panel ${panel}`} role="dialog" aria-label={name}>{children(close)}</div>}</span>;
}

const stroke={size:16,strokeWidth:1.5,'aria-hidden':true} as const;
const ANSWERS:Array<{id:Answer;label:string;text:string;icon:ReactNode}>=[
 {id:'yesno',label:'Yes or No',text:'It happens by the date, or it does not.',icon:<Split {...stroke}/>},
 {id:'names',label:'One of several names',text:'You write the names, for example two teams.',icon:<ListChecks {...stroke}/>},
 {id:'number',label:'A number',text:'You give one or more limits. Each range gets a chance.',icon:<Hash {...stroke}/>},
 {id:'date',label:'A date',text:'When it happens, or not by the date.',icon:<Calendar {...stroke}/>}];
export function AnswerMenu({value,onChange}:{value:Answer;onChange(next:Answer):void}){
 const now=ANSWERS.find(item=>item.id===value)!;
 return <ChipMenu icon={now.icon} label={now.label} name={`The answer is: ${now.label}`}>{close=>ANSWERS.map(item=><button key={item.id} type="button" className="predictions-option" aria-pressed={item.id===value} onClick={()=>{onChange(item.id);close();}}>{item.icon}<span><strong>{item.label}</strong><small>{item.text}</small></span></button>)}</ChipMenu>;
}

const ahead=(days:number,now=new Date())=>new Date(Date.UTC(now.getFullYear(),now.getMonth(),now.getDate()+days)).toISOString().slice(0,10);
const months=(count:number,now=new Date())=>new Date(Date.UTC(now.getFullYear(),now.getMonth()+count,now.getDate())).toISOString().slice(0,10);
export function DateMenu({value,fromQuestion,onChange}:{value:string;fromQuestion:boolean;onChange(next:string):void}){
 const now=new Date(),year=now.getMonth()>10?now.getFullYear()+1:now.getFullYear();
 const choices=[{label:'In a week',day:ahead(7)},{label:'In a month',day:months(1)},{label:'In three months',day:months(3)},{label:`At the end of ${year}`,day:`${year}-12-31`}];
 return <ChipMenu icon={<Calendar {...stroke}/>} label={`By ${dayLabel(value)}`} name={`Settles by ${dayLabel(value)}`} panel="is-date">{close=><>
  {choices.map(item=><button key={item.label} type="button" className="predictions-option is-line" aria-pressed={item.day===value} onClick={()=>{onChange(item.day);close();}}><strong>{item.label}</strong><small>{dayLabel(item.day)}</small></button>)}
  <label className="predictions-field"><span>Another day</span><DateField aria-label="Settles by" value={value} min={ahead(1)} onValueChange={onChange}/></label>
  {fromQuestion&&<p className="predictions-note">This day is from your question.</p>}</>}</ChipMenu>;
}

/** Finds one record by its name. Only records that Memory holds can be what a question is about. */
export function SubjectPicker({onChoose,initialQuery=''}:{onChoose(subject:Subject):void;initialQuery?:string}){
 const [query,setQuery]=useState(initialQuery.slice(0,120)),[results,setResults]=useState<Subject[]>([]),[loading,setLoading]=useState(false),[failed,setFailed]=useState(false),ownerWindow=useOwnerWindow();
 useEffect(()=>{setFailed(false);if(query.trim().length<2){setResults([]);return;}const owner=new AbortController();setLoading(true);
  const timer=ownerWindow.setTimeout(()=>predictionsClient.subjects(query,owner.signal).then(result=>setResults(result.subjects)).catch(()=>{if(!owner.signal.aborted){setResults([]);setFailed(true);}}).finally(()=>{if(!owner.signal.aborted)setLoading(false);}),220);
  return()=>{owner.abort();ownerWindow.clearTimeout(timer);};},[query,ownerWindow]);
 return <div className="predictions-subject-search">
  <input aria-label="Find the subject" placeholder="A person, an organisation, a place, an event" value={query} onChange={event=>setQuery(event.target.value)}/>
  {loading&&<Loader2 className="predictions-spin" size={14} aria-hidden="true"/>}
  {!loading&&!results.length&&query.trim().length>=2&&<p className="predictions-note" role="status">{failed?'The search did not answer. Type again to retry.':<>Memory holds no record with “{query.trim()}” in its name. Try another spelling.</>}</p>}
  {results.length>0&&<div className="predictions-subject-results" role="listbox" aria-label="Subjects">{results.map(item=><button key={item.id} type="button" role="option" aria-selected="false" disabled={Boolean(item.blocked)} onClick={()=>{onChoose(item);setQuery('');}}>
   <strong>{item.label}</strong><span>{subjectTypeLabel(item)}</span>{(item.blocked||item.description)&&<small>{item.blocked||item.description}</small>}</button>)}</div>}
 </div>;
}

/** What the question is about: found in its words, and open to change. */
export function AboutMenu({chosen,onRemove,onAdd,initialQuery,openWhen,children}:{chosen:Array<{subject:Subject;note?:ReactNode}>;onRemove(subject:Subject):void;onAdd(subject:Subject):void;initialQuery?:string;openWhen?:number;/** Other records that the reports name. */children?:ReactNode}){
 const label=chosen.length?chosen.map(item=>item.subject.label.replace(/^These? (?=reports$)/,'these ').replace(/^This (?=report$)/,'this ')).join(', '):'';
 return <ChipMenu icon={chosen.length?<Target {...stroke}/>:<GitFork {...stroke}/>} label={label?<>About {label.length>44?`${chosen[0].subject.label}${chosen.length>1?` and ${chosen.length-1} more`:''}`:label}</>:'About'} name={label?`About ${label}`:'What it is about'} panel="is-about" openWhen={openWhen}>{()=><>
  {chosen.map(({subject,note})=><div key={subject.id} className="predictions-subject-chip"><span><strong>{subject.label}</strong>{(subject.kind||subject.subtype)&&<em>{subjectTypeLabel(subject)}</em>}{note}</span><button type="button" className="predictions-icon-button" aria-label={`Remove ${subject.label}`} onClick={()=>onRemove(subject)}><X size={14} strokeWidth={1.5} aria-hidden="true"/></button></div>)}
  {children}
  {chosen.length<4&&<SubjectPicker initialQuery={chosen.length?'':initialQuery} onChoose={onAdd}/>}
  {!chosen.length&&<p className="predictions-note">You can leave this empty. The names in your question are looked up in Memory, and if none is there the reports about the question are used.</p>}</>}</ChipMenu>;
}
