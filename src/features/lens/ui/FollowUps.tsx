import {useEffect,useState} from 'react';
import {ArrowUpRight,Building2,Globe2,HandHeart,History,Landmark,Plane,RotateCw,Search,Server,ShieldAlert,UserRound,Wallet} from 'lucide-react';
import {readableDates,readableValue} from '../../tactical-tools/runtime/readableDates';
import {answerLine,sectionOrder,worthChecking} from '../../tactical-tools/ui/investigate/answer';
import {detectLookup} from '../../tactical-tools/ui/investigate/detectLookup';
import {retryRun,stopRun} from '../../tactical-tools/ui/investigate/session';
import {excludeLookups,keepAnswers,LEAD_WORDS,leadRun,openInTools,startLead,useLeadRuns,type LeadTool,type LensLead} from './recordLeads';
import {openRecord} from './lensActions';
import {useLens} from './lensSession';

const ICONS:Record<LeadTool,typeof Globe2>={domain:Globe2,host:Server,history:History,username:UserRound,company:Building2,wallet:Wallet,spending:Landmark,nonprofit:HandHeart,aircraft:Plane,flaw:ShieldAlert};
/** Look-ups in public records that begin at something in this picture. `field`: one more can be typed. */
export default function FollowUps({leads,title,field}:{leads:LensLead[];title:string;field?:boolean}){
 const runs=useLeadRuns(),saving=useLens(state=>state.saving),kept=useLens(state=>state.followUps),[typed,setTyped]=useState(''),[note,setNote]=useState(''),[own,setOwn]=useState<LensLead[]>([]);
 useEffect(()=>keepAnswers(runs),[runs]);
 const known=(item:{tool:string;subject:string})=>(lead:{tool:string;subject:string})=>lead.tool===item.tool&&lead.subject.toLowerCase()===item.subject.toLowerCase();
 // What was typed earlier, or came back with a saved finding, stays in the list with the field.
 const rows=[...leads,...own.filter(item=>!leads.some(known(item)))];
 if(field)for(const item of kept)if(!rows.some(known(item))&&item.tool in ICONS&&item.tool!=='history')rows.push({tool:item.tool as LeadTool,subject:item.subject,from:'Looked up for this picture'});
 if(!rows.length&&!field)return null;
 const ask=(event:React.FormEvent)=>{
  event.preventDefault();const guess=detectLookup(typed);
  if(!guess||guess.tool==='mail'||guess.tool==='shadow'||guess.tool==='directory')return setNote('Enter a website, a user name with @, a company, or an address.');
  const lead:LensLead={tool:guess.tool,subject:guess.subject,from:'You typed it',...(guess.options?{options:guess.options as Record<string,string>}:{})};
  setNote(guess.note||'');setOwn(items=>[...items.filter(item=>!known(lead)(item)),lead]);setTyped('');startLead(lead);
 };
 return <section className="lens-follow"><h3>{title}</h3>
  {rows.length>0&&<ul>{rows.map(lead=>{
   const run=leadRun(runs,lead),before=kept.find(known(lead)),Icon=ICONS[lead.tool],result=run?.result,facts=result?sectionOrder(result).first.flatMap(section=>section.facts||[]).slice(0,4):[],worth=result?worthChecking(result).slice(0,3):[];
   return <li key={`${lead.tool}:${lead.subject}`}>
    <Icon size={16} strokeWidth={1.6} aria-hidden="true"/>
    <div><strong>{lead.subject}</strong><small>{lead.from}</small>
     {run?.state==='running'&&<p role="status">{run.progress?`Checked ${run.progress.checked} of ${run.progress.total} sites`:'Asking the public records'}</p>}
     {run?.state==='failed'&&<p className="lens-error" role="alert">{run.error}</p>}
     {run?.saveError&&before&&!before.recordId&&<p className="lens-error" role="alert">{run.saveError}</p>}
     {result?<><p className="lens-follow-answer">{readableDates(answerLine(result))}</p>{worth.length>0&&<p>Worth checking: {readableDates(worth.join('; '))}.</p>}
      {facts.length>0&&<dl className="lens-facts">{facts.map((fact,index)=><div key={index}><dt>{fact.label}</dt><dd>{readableValue(fact.value)}</dd></div>)}</dl>}</>
      :!run&&before?<p className="lens-follow-answer">{readableDates(before.answer)}</p>:null}
     {before&&!before.recordId?<button type="button" className="lens-link" aria-label={`Leave ${lead.subject} out of this finding`} disabled={saving} onClick={()=>excludeLookups(before)}>Leave out of finding</button>
      :result&&!before?<small>This answer stays in Tactical Tools.</small>:null}
    </div>
    {run?.state==='running'?<button type="button" className="ge-btn ge-btn-small" onClick={()=>stopRun(run.id)}>Stop</button>
     :result?<button type="button" className="ge-btn ge-btn-small" onClick={()=>openInTools(lead.tool)}>All details<ArrowUpRight/></button>
     :run?.state==='failed'?<button type="button" className="ge-btn ge-btn-small" onClick={()=>retryRun(run)}><RotateCw/>Try again</button>
     :before?.recordId?<button type="button" className="ge-btn ge-btn-small" onClick={()=>openRecord(before.recordId!)}>Open record</button>
     :<button type="button" className="ge-btn ge-btn-small" aria-label={`${LEAD_WORDS[lead.tool]}: ${lead.subject}`} onClick={()=>startLead(lead)}>{LEAD_WORDS[lead.tool]}</button>}
   </li>;})}</ul>}
  {field&&<form className="lens-phrase" onSubmit={ask}><input aria-label="Look up a website, name, company or address" value={typed} onChange={event=>{setTyped(event.target.value);setNote('');}} placeholder="A website, @name, company or address"/><button type="submit" className="ge-btn" disabled={!typed.trim()}><Search/>Look up</button></form>}
  {note&&<p className="lens-note" role="status">{note}</p>}
  <p className="lens-note">Only that name or address is sent, to public registers. The picture is not.</p>
 </section>;
}
