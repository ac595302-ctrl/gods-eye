import {findingFocus} from '../../contracts/mapFinding';
import {useEffect,useState} from 'react';
import {AlertTriangle,ArrowUpRight,RotateCw} from 'lucide-react';
import {useAppStore} from '../../../../store/useAppStore';
import {useOwnerWindow} from '../../../../platform/windows/ownerWindow';
import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import UniversalHandoffMenuLazy from '../../../unified-memory/ui/UniversalHandoffMenuLazy';
import {investigationText,type ToolId,type ToolResult} from '../../contracts/investigate';
import {canLookUpAddress} from '../../runtime/mailHeaders';
import {momentText,readableDates} from '../../runtime/readableDates';
import {answerLine,emptyAdvice,sectionOrder,startsClosed,worthChecking} from './answer';
import {SectionView,SourcesView} from './ResultView';
import {lookUp,retryRun,saveRun,type ToolRun} from './session';
import {AircraftPhoto,YearColumns} from './MoneyVisuals';
import {INVESTIGATE_TOOLS} from './tools';
import {ArchiveYears,CompanyVisual,DomainShots,HistoryVisual,HostVisual,MailVisual,ShadowVisual,UsernameVisual,WalletTimeline,WalletVisual} from './visuals';

/** The page of a source for the same subject, for when the source does not answer the app. */
const SOURCE_PAGE:Partial<Record<ToolRun['tool'],(subject:string)=>string>>={
 history:subject=>`https://web.archive.org/web/*/${encodeURI(subject)}`,
 company:()=>'https://search.gleif.org/',
 spending:()=>'https://www.usaspending.gov/recipient',
 nonprofit:subject=>`https://projects.propublica.org/nonprofits/search?q=${encodeURIComponent(subject)}`,
 aircraft:()=>'https://www.adsbdb.com/',
 flaw:subject=>/^CVE-/i.test(subject)?`https://www.cve.org/CVERecord?id=${encodeURIComponent(subject)}`:`https://nvd.nist.gov/vuln/search/results?query=${encodeURIComponent(subject)}`,
 wallet:subject=>/^0x/i.test(subject)?`https://eth.blockscout.com/address/${encodeURIComponent(subject)}`:`https://mempool.space/address/${encodeURIComponent(subject)}`,
};
/** Says what is happening from the first moment. No made-up progress: only what is being asked, and that a long wait is
 * expected. One timer, gone with the wait. */
function Waiting({run}:{run:ToolRun}){
 const [long,setLong]=useState(false),asks=INVESTIGATE_TOOLS.find(tool=>tool.id===run.tool)?.asks;
 useEffect(()=>{const timer=setTimeout(()=>setLong(true),9000);return()=>clearTimeout(timer);},[]);
 return <div className="inv-waiting"><p role="status"><strong>{run.fromMemory?`Opening the saved finding for ${run.subject}`:`Reading public records for ${run.subject}`}</strong>{!run.fromMemory&&asks&&<span>Asking {asks}.{long?' Still waiting: a busy source can take half a minute. You can use the rest of the app meanwhile.':''}</span>}</p><LoadingSkeleton label="" decorative shape="rows" count={3} height={64}/></div>;
}
function Trouble({run}:{run:ToolRun}){
 const page=SOURCE_PAGE[run.tool],offline=run.trouble==='offline';
 return <section className="inv-trouble" aria-label="No answer">
  <p role="alert">{run.error}</p>
  {run.fromMemory&&<div className="inv-actions"><button type="button" className="ge-btn" onClick={()=>retryRun(run)}><RotateCw/>Retry saved record</button></div>}
  {!run.fromMemory&&run.trouble!=='asked'&&<div className="inv-actions"><button type="button" className="ge-btn" onClick={()=>retryRun(run)}><RotateCw/>Try again</button>
   {page&&!offline&&run.trouble!=='stopped'&&<a className="ge-btn" href={page(run.subject)} target="_blank" rel="noopener noreferrer">Open it at the source<ArrowUpRight/></a>}</div>}
 </section>;
}
/** Every destination of the app for this result. A result that is not saved is saved first, because the destinations read
 * it from Unified Memory. */
function SendTo({run,title}:{run:ToolRun;title:string}){
 const [wanted,setWanted]=useState(false);
 if(run.saved)return <UniversalHandoffMenuLazy records={[{id:run.saved.recordId,kind:'evidence',subtype:'investigation_finding',displayLabel:title}]} origin="tools" label="Send to" className="ge-btn" startOpen={wanted}/>;
 return <button type="button" className="ge-btn" disabled={run.saving} title="Saves the result, then lets you choose where it goes" onClick={()=>{setWanted(true);void saveRun(run);}}>Send to</button>;
}
/** The app's own sentence, with its dates readable and each on one line. */
const wholeDates=(text:string)=>readableDates(text).split(/(\d{1,2} [A-Z][a-z]{2} \d{4})/).map((part,index)=>index%2?<span key={index} className="inv-date">{part}</span>:part);
const question=(result:ToolResult)=>({createdAt:Date.now(),title:result.title,question:`What do these public records show about ${result.title}, what is missing, and what should be checked next?`,
 context:{label:`Investigation: ${result.title}`,text:[result.summary,...result.sections.flatMap(section=>[section.title,...(section.facts||[]).map(fact=>`${fact.label}: ${fact.value}`),...(section.table?.rows||[]).slice(0,12).map(row=>row.cells.join(' · '))])].join('\n').slice(0,2900)}});

export default function Outcome({run,onHost,onTool}:{run:ToolRun;onHost(address:string):void;onTool(tool:ToolId):void}){
 const result=run.result,openWindow=useAppStore(state=>state.openWindow),view=useOwnerWindow(),[copied,setCopied]=useState('');
 if(run.state==='running'&&(run.tool!=='username'||run.fromMemory))return <Waiting run={run}/>;
 if(run.state==='running')return <div className="inv-sheet ge-card"><UsernameVisual found={run.found} progress={run.progress} running/></div>;
 if(run.state==='failed')return <><Trouble run={run}/>{run.found.length>0&&<div className="inv-sheet ge-card"><UsernameVisual found={run.found} running={false}/></div>}</>;
 if(!result)return null;
 const mapFocus=findingFocus(result);
 const {first,rest}=sectionOrder(result),worth=worthChecking(result),advice=emptyAdvice(result),front=result.subject.split('/')[0],extra=result.extra;
 const show=(sections:typeof first)=>sections.length>0&&<div className="inv-sections">{sections.map(section=><SectionView key={section.id} section={section} closed={startsClosed(result.tool,section)} onLook={(tool,subject)=>{if(tool==='mail'||tool==='shadow')return;onTool(tool);lookUp(tool,subject);}}>{result.tool==='domain'&&section.id==='archive'&&section.facts!.length>1&&<><ArchiveYears extra={extra}/><button type="button" className="ge-btn" onClick={()=>{onTool('history');lookUp('history',result.subject);}}>See how the page changed</button></>}</SectionView>)}</div>;
 const copy=()=>void view.navigator.clipboard.writeText(investigationText(result)).then(()=>setCopied('The result and its sources are copied as text.'),()=>setCopied('The text could not be copied.'));
 const onMap=async()=>{const id=await saveRun(run);if(id)openWindow('neural-map','Neural Map',{initialObjectIds:[id],initialEntityLabel:result.title,initialIncludeNeighbours:true},{width:1240,height:820});};
 return <article className="inv-result">
  <header>
   {/* The field above holds the same words, so the name of the result is only shown when it says something else. A message's subject
       stands with its other lines. */}
   <h2 className={result.tool==='mail'||result.title.replace(/^@/,'')===run.subject?'sr-only':undefined}>{result.tool==='shadow'?readableDates(result.title):result.title}</h2>
   <p className="inv-answer">{wholeDates(answerLine(result))}</p>
   {worth.length>0&&<p className="inv-worth"><AlertTriangle size={14} aria-hidden="true"/><span><b>Worth checking</b> {readableDates(worth.slice(0,4).join('; '))}{worth.length>4?`; and ${worth.length-4} more below`:''}.</span></p>}
   {advice&&<p className="inv-advice">{advice}</p>}
   <div className="inv-actions">
    {run.saved?<button type="button" className="ge-btn" onClick={()=>openWindow('files','Unified Files',{objectId:run.saved!.recordId})}>Open saved record</button>:<button type="button" className={advice?'ge-btn':'ge-btn ge-btn-primary'} disabled={run.saving} onClick={()=>void saveRun(run)}>{run.saving?'Saving…':'Save to Memory'}</button>}
    {advice&&result.tool==='history'&&front!==result.subject&&<button type="button" className="ge-btn ge-btn-primary" onClick={()=>{onTool('history');lookUp('history',front);}}>Try {front}</button>}
    {result.tool==='domain'&&<button type="button" className="ge-btn" onClick={()=>onHost(result.subject)}>Check its server</button>}
    {result.tool==='mail'&&canLookUpAddress(extra?.originIp||'')&&<button type="button" className="ge-btn" onClick={()=>onHost(extra.originIp)}>Check {extra.originIp}</button>}
    {mapFocus&&<button type="button" className="ge-btn" onClick={()=>openWindow('world-map','World Map',{focus:mapFocus},{width:1240,height:820})}>Show on World Map</button>}
    <button type="button" className="ge-btn" onClick={()=>openWindow('intel-search','Intel Search',question(result),{width:1180,height:760})}>Ask Intel Search</button>
    <button type="button" className="ge-btn" disabled={run.saving} title={run.saved?undefined:'Saves the result, then shows it on the map'} onClick={()=>void onMap()}>Neural Map</button>
    <SendTo run={run} title={result.title}/>
    <button type="button" className="ge-btn" onClick={copy}>Copy text</button>
   </div>
   {copied&&<p className="inv-note" role="status">{copied}</p>}
   {run.saveError&&<p className="inv-error" role="alert">{run.saveError}</p>}
   {run.fromMemory&&<p className="inv-note">Opened from Unified Memory as it was saved. These records were read {momentText(Date.parse(result.retrievedAt))}; run the look-up again for what they show now.</p>}
  </header>
  <div className="inv-sheet ge-card">
  {result.tool==='company'&&extra&&<CompanyVisual extra={extra} onPick={(lei,name)=>lookUp('company',name,{lei})}/>}
  {result.tool==='host'&&<HostVisual ports={result.sections.find(section=>section.id==='ports')}/>}
  {result.tool==='username'&&<UsernameVisual found={run.found.length?run.found:extra?.hits?.filter((hit:any)=>hit.state==='found')||[]} hits={extra?.hits} running={false}/>}
  {result.tool==='history'&&extra&&<HistoryVisual key={run.id} run={run}/>}
  {result.tool==='shadow'&&extra&&<ShadowVisual extra={extra}/>}
  {result.tool==='aircraft'&&extra?.photo?<div className="inv-beside"><AircraftPhoto extra={extra} title={result.title}/>{show(first)}</div>:show(first)}
  {(result.tool==='spending'||result.tool==='nonprofit')&&extra?.years&&<YearColumns years={extra.years} stacked={result.tool==='spending'}/>}
  {result.tool==='domain'&&extra&&<DomainShots extra={extra}/>}
  {result.tool==='wallet'&&extra&&<><WalletVisual extra={extra} title={result.title}/><WalletTimeline extra={extra}/></>}
  {result.tool==='mail'&&extra&&<MailVisual extra={extra}/>}
  {show(rest)}
  </div>
  <SourcesView result={result}/>
 </article>;
}
