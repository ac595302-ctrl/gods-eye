import {noJson} from '../../../../shared/noJson';
import {WindowCache} from '../../../../platform/windowCache';
import {useEffect,useState} from 'react';
import {ArrowUpRight,RotateCw} from 'lucide-react';
import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import type {DirectoryTool} from '../../server/toolDirectory';
import {whenToolsClose} from './session';

interface Answer{total:number;all:number;tools:DirectoryTool[];categories:Array<[string,number]>}
export interface DirectoryFilters{free:boolean;passive:boolean}
/** The last answers of this visit, by request: coming back to the page, or clearing a word, asks nothing again. */
const kept=new WindowCache<Answer>('tool-directory',24,512*1024);
whenToolsClose(()=>kept.clear());
/** Outside tools for what the app does not do itself. Links only. */
export default function Directory({query,free,passive,onFilter}:DirectoryFilters&{query:string;onFilter(next:DirectoryFilters):void}){
 const [category,setCategory]=useState(''),[again,setAgain]=useState(0),[error,setError]=useState('');
 const parameters=new URLSearchParams({...(query.trim()?{q:query.trim()}:{}),...(category?{category}:{}),...(free?{free:'1'}:{}),...(passive?{passive:'1'}:{})}).toString();
 const [answer,setAnswer]=useState<Answer|null>(()=>kept.get(parameters)||null);
 useEffect(()=>{
  const known=kept.get(parameters);
  if(known){setAnswer(known);setError('');return;}
  const owner=new AbortController(),timer=setTimeout(()=>{
   void fetch(`/api/tools/directory?${parameters}`,{credentials:'same-origin',signal:owner.signal}).then(async response=>{const body=await response.json().catch(noJson);if(!response.ok)throw Error(body.error||'The directory is not available.');
    kept.set(parameters,body);setAnswer(body);setError('');}).catch(reason=>{if(!owner.signal.aborted)setError(reason instanceof TypeError?'The directory could not be reached.':(reason as Error).message);});
  },answer?180:0);
  return()=>{clearTimeout(timer);owner.abort();};
 },[parameters,again]);
 return <div className="inv-directory">
  <div className="inv-kinds">{answer&&<div className="inv-cats" role="group" aria-label="Kind of tool"><button type="button" aria-pressed={!category} onClick={()=>setCategory('')}>All <span>{answer.all.toLocaleString('en-US')}</span></button>{answer.categories.map(([name,count])=><button key={name} type="button" aria-pressed={category===name} onClick={()=>setCategory(category===name?'':name)}>{name} <span>{count}</span></button>)}</div>}
   <div className="inv-filters"><label className="inv-check"><input type="checkbox" checked={free} onChange={event=>onFilter({free:event.target.checked,passive})}/>Free only</label><label className="inv-check"><input type="checkbox" checked={passive} onChange={event=>onFilter({free,passive:event.target.checked})}/>Does not contact the subject</label></div></div>
  {error&&<section className="inv-trouble" aria-label="No answer"><p role="alert">{error}</p><div className="inv-actions"><button type="button" className="ge-btn" onClick={()=>{setError('');setAgain(value=>value+1);}}><RotateCw/>Try again</button></div></section>}
  {!answer&&!error&&<LoadingSkeleton label="Opening the directory" shape="rows" count={4} height={84}/>}
  {answer&&!error&&<><p className="inv-note" role="status">{answer.total?<>{answer.total.toLocaleString('en-US')} {answer.total===1?'tool':'tools'}{answer.total>answer.tools.length?`, first ${answer.tools.length} shown`:''}. Each opens in your browser.</>:'No tool fits. Try another word, or fewer filters.'}</p>
  {!answer.total&&(free||passive||category)&&<div className="inv-actions"><button type="button" className="ge-btn" onClick={()=>{setCategory('');onFilter({free:false,passive:false});}}>Show all kinds of tool</button></div>}
  <ul className="inv-tools-grid">{answer.tools.map(tool=><li key={tool.url+tool.path.join()}><a href={tool.url} target="_blank" rel="noopener noreferrer"><strong>{tool.name}<ArrowUpRight size={13} aria-hidden="true"/></strong><small>{tool.path.slice(0,2).join(' › ')}</small><p>{tool.bestFor||tool.description}</p><span className="inv-tool-facts">{[free?'':tool.pricing,tool.account?'needs an account':'',tool.local?'installs on your computer':'',tool.opsec==='active'?'contacts the subject':tool.opsec==='passive'&&!passive?'does not contact the subject':'',tool.status&&tool.status!=='live'?tool.status:''].filter(Boolean).join(' · ')}</span></a></li>)}</ul>
  <footer className="inv-sources"><p>From the OSINT Framework directory (MIT licence). This app sends nothing to these tools.</p></footer></>}
 </div>;
}
