import React, { useEffect, useRef, useState } from 'react';
import {startVisibilityOwnedInterval} from '../../../utils/visibilityScheduler';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import ReaderResearchControl from './ReaderResearchControl';
import { Switch } from '../../../shared/ui/hubParts';
import {DEFAULT_BACKGROUND_READER} from '../../../shared/backgroundReader';
import { keepAnalysisDraft, keptAnalysisDraft, onAnalysisDraftSaved, publisherList, requestReaderAnalysis as request } from './analysisDraft';
import type { BackgroundReaderStatus, BackgroundReaderSettings as Settings } from '../../../shared/backgroundReader';

/** Spending levels a person can choose without knowing what a batch is. Each sets the four existing limits. */
const LEVELS = [
  {id:'light',label:'Light',detail:'Up to 100 articles a day',values:{batchSize:8,dailyArticles:100,dailyCalls:13,windowCalls:6}},
  {id:'standard',label:'Standard',detail:'Up to 400 articles a day',values:{batchSize:8,dailyArticles:400,dailyCalls:50,windowCalls:50}},
  {id:'heavy',label:'Heavy',detail:'Up to 1,500 articles a day',values:{batchSize:8,dailyArticles:1500,dailyCalls:190,windowCalls:100}},
] as const;
type LimitKey='batchSize'|'dailyArticles'|'dailyCalls'|'windowCalls';
const levelOf=(settings:Settings)=>LEVELS.find(level=>(Object.keys(level.values) as LimitKey[]).every(key=>(settings[key]??DEFAULT_BACKGROUND_READER[key])===level.values[key]))?.id||'custom';
const TOPICS=[['WORLD','World'],['TECH','Tech'],['FINANCE','Finance'],['SPORTS','Sports'],['CYBER','Cyber']] as const;
const AGES=[[24,'1 day'],[72,'3 days'],[168,'7 days'],[720,'30 days']] as const;
/** Job states in words. Completed and cached are both analyzed; the rest say what happens next. */
const STATE_WORDS:Record<string,string>={completed:'Analyzed',cached:'Analyzed earlier',queued:'Waiting',running:'Analyzing now',failed:'Failed',interrupted:'Interrupted',
  'projection-pending':'Analyzed, not yet saved to Memory',excluded:'Skipped'};
const words=(state:string)=>STATE_WORDS[state]||state.replace(/-/g,' ');
/** The next daily reset (midnight UTC), in the operator's own time. */
const nextReset=()=>{const now=new Date(),next=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()+1));return next.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});};
const ago=(iso:string)=>{const minutes=Math.round((Date.now()-Date.parse(iso))/60000);if(!Number.isFinite(minutes))return '';if(minutes<1)return 'just now';if(minutes<60)return `${minutes} min ago`;const hours=Math.round(minutes/60);return hours<24?`${hours} h ago`:`${Math.round(hours/24)} d ago`;};

/** What the service is doing, as a headline and one plain sentence. Known service notes are reworded; others are shown as they are. */
function describe(status:BackgroundReaderStatus):{tone:'off'|'ok'|'busy'|'held'|'error';headline:string;detail:string}{
  const note=status.note||'';
  switch(status.state){
    case 'paused':return {tone:'off',headline:'Off',detail:'No new analysis runs. Saved results stay available.'};
    case 'running':return {tone:'busy',headline:'Analyzing articles now',detail:'Results appear in Reader and Neural Map as each request finishes.'};
    // Just switched on: the first check has not run yet (it finds articles within about a minute).
    case 'idle':if(!note&&!status.coverage?.discovered)return {tone:'busy',headline:'Starting',detail:'Looking for articles to analyze. The first request starts within about a minute.'};
      // After a request whose articles all failed, "Up to date" would hide the failure (native check, 16 Nov).
      {const latest=status.recent[0];if(latest&&(latest.state==='failed'||latest.state==='interrupted')){const failed=status.recent.filter(item=>item.updatedAt===latest.updatedAt||Math.abs(Date.parse(item.updatedAt)-Date.parse(latest.updatedAt))<120000).filter(item=>item.state==='failed'||item.state==='interrupted').length;
        return {tone:'error',headline:'The last request did not succeed',detail:`${failed} article${failed===1?'':'s'} could not be analyzed. Open Recent articles below to see why; Retry failed articles tries them again (it uses your allowance).`};}}
      return {tone:'ok',headline:'Up to date',detail:/covered/i.test(note)?'Every article that matches your choices is analyzed. New articles are picked up within five minutes. To analyze more, widen the article choices below.':'Waiting for new articles. New articles are picked up within five minutes.'};
    case 'waiting':return {tone:'held',headline:'Paused for a moment',detail:/interactive/i.test(note)?'Your own research runs first. Analysis continues when it finishes.':/disk/i.test(note)?'Waiting for free disk space or a quieter moment. It continues by itself.':note||'It continues by itself.'};
    case 'budget':return {tone:'held',headline:/five-hour/i.test(note)?'Five-hour limit reached':'Daily limit reached',detail:/five-hour/i.test(note)?'It continues by itself when the five-hour limit allows. Articles already analyzed stay available.':`It continues at ${nextReset()} (midnight UTC). Articles already analyzed stay available.`};
    case 'blocked':return {tone:'error',headline:'Stopped after an error',detail:`${note||'The last request failed.'} It tries again in about 30 minutes, or you can retry now.`};
    default:return {tone:'ok',headline:status.state,detail:note};
  }
}

export default function BackgroundReaderSettings() {
  const [status,setStatus]=useState<BackgroundReaderStatus|null>(null),[draft,setDraft]=useState<Settings|null>(null),[publishers,setPublishers]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [customLimits,setCustomLimits]=useState(false);
  const statusRead=useRef<AbortController|null>(null);
  const adopt=(value:BackgroundReaderStatus)=>{setStatus(value);setDraft(value.settings);setPublishers(value.settings.publishers?.join(', ')||'');setCustomLimits(levelOf(value.settings)==='custom');};
  // A form left unsaved (another tab, a minimized window) comes back over the saved values.
  const restore=(value:BackgroundReaderStatus)=>{const left=keptAnalysisDraft();adopt(value);if(left){setDraft({...left.settings,enabled:value.settings.enabled});setPublishers(left.publishers);setCustomLimits(left.customLimits);}};
  useEffect(()=>{const owner=new AbortController();void request('/status',owner.signal).then(restore).catch(reason=>{if(!owner.signal.aborted)setError(reason.message);});return()=>owner.abort();},[]);
  useEffect(()=>onAnalysisDraftSaved(adopt),[]);
  // While the panel is open and work is starting or running, the status updates by itself (a status read, never a model run).
  const live=Boolean(status&&status.settings.enabled&&['idle','running','waiting'].includes(status.state)&&(status.state!=='idle'||!status.note||!status.coverage?.discovered));
  const ownerWindow=useOwnerWindow();
  useEffect(()=>{
    if(!live||busy)return;
    const polling=startVisibilityOwnedInterval(async()=>{
      const owner=new AbortController();
      statusRead.current=owner;
      try {
        const value=await request('/status',AbortSignal.any([owner.signal,AbortSignal.timeout(15000)]));
        if(!owner.signal.aborted)setStatus(value);
      } catch { /* The next visible poll or an explicit refresh can retry. */ }
      finally { if(statusRead.current===owner)statusRead.current=null; }
    },5000,{ownerWindow});
    return()=>{polling.stop();statusRead.current?.abort();};
  },[live,busy]);
  const update=async(path:string,body?:unknown,method?:string,keepDraft=false)=>{
    if(busy)return;statusRead.current?.abort();setBusy(true);setError('');
    try{const value=await request(path,AbortSignal.timeout(15000),body,method);if(!draft||path==='/settings'&&!keepDraft)adopt(value);else setStatus(value);return value;}
    catch(reason){setError(reason instanceof Error?reason.message:'Background analysis is unavailable.');}
    finally{setBusy(false);}
  };
  const field=<K extends keyof Settings>(key:K,value:Settings[K])=>setDraft(current=>current?{...current,[key]:value}:current);
  const changed=Boolean(status&&draft&&(JSON.stringify({...draft,enabled:status.settings.enabled})!==JSON.stringify(status.settings)||publishers!==(status.settings.publishers?.join(', ')||'')));
  // Only the panel that holds the changes may drop the kept copy: the form also shows in Global Feed settings.
  const holds=useRef(false);
  useEffect(()=>{
    if(!draft)return;
    if(changed){holds.current=true;keepAnalysisDraft({settings:draft,publishers,customLimits});}
    else if(holds.current){holds.current=false;keepAnalysisDraft(null);}
  },[changed,draft,publishers,customLimits]);
  // The switch applies at once (saved settings plus the new on/off), so a person never has to find a Save button to stop spending.
  const toggle=async(enabled:boolean)=>{if(!status)return;const value=await update('/settings',{...status.settings,enabled},'PUT',true);if(value)setDraft(current=>current?{...current,enabled:value.settings.enabled}:current);};
  const number=(key:LimitKey|'maxAgeHours',label:string,hint:string,min:number,max:number)=><label>{label}<input aria-label={label} type="number" min={min} max={max} required value={draft?.[key]??''} onChange={event=>field(key,event.target.value===''?undefined:Number(event.target.value))}/><small>{hint}</small></label>;
  const view=status?describe(status):null,level=draft?levelOf(draft):'standard';
  const counts=status?.counts||{},count=(...states:string[])=>states.reduce((sum,state)=>sum+(counts[state]||0),0);
  const age=draft?.maxAgeHours??168;
  const finished=[`${count('completed','cached').toLocaleString()} analyzed`,count('queued','running','projection-pending')&&`${count('queued','running','projection-pending').toLocaleString()} waiting`,count('failed','interrupted')&&`${count('failed','interrupted').toLocaleString()} did not finish`].filter(Boolean).join(', ');
  return <section className="bg-analysis" aria-label="Automatic news analysis">
    <header className="bg-head">
      <div><h3>Automatic news analysis</h3><p>Finds the people, places, events and connections in new articles, for the Reader and the maps.</p></div>
      {status&&<Switch checked={status.settings.enabled} label="Automatic news analysis" disabled={busy} onChange={enabled=>void toggle(enabled)}/>}
    </header>
    {status&&view&&<div className="bg-status" data-tone={view.tone} role="status">
      <p><strong>{view.headline}.</strong> {view.detail}</p>
      <p>{(status.today.articles||0).toLocaleString()} of {(status.settings.dailyArticles||400).toLocaleString()} articles read today. In all: {finished}.</p>
    </div>}
    {status&&draft&&<form onSubmit={event=>{event.preventDefault();void update('/settings',{...draft,enabled:status.settings.enabled,publishers:publisherList(publishers)},'PUT');}}>
      <fieldset className="bg-levels"><legend>How much it may analyze</legend>
        <div role="radiogroup" aria-label="How much it may analyze" className="ge-tabs">
          {LEVELS.map(item=><button key={item.id} type="button" role="radio" className="ge-tab" title={item.detail} aria-checked={!customLimits&&level===item.id} onClick={()=>{setCustomLimits(false);setDraft(current=>current?{...current,...item.values}:current);}}>{item.label}</button>)}
          <button type="button" role="radio" className="ge-tab" title="Set each limit" aria-checked={customLimits||level==='custom'} onClick={()=>setCustomLimits(true)}>Custom</button>
        </div>
        <p>{customLimits||level==='custom'?'Your own limits.':`${LEVELS.find(item=>item.id===level)?.detail}.`} It uses your signed-in Codex plan and stops for the day at the limit.</p>
        {(customLimits||level==='custom')&&<div className="reader-background-grid">
          {number('dailyArticles','Articles per day','Most articles analyzed in one day',1,4000)}
          {number('batchSize','Articles per request','1 to 8 articles share one model request',1,8)}
          {number('dailyCalls','Requests per day','Most model requests in one day',1,500)}
          {number('windowCalls','Requests per 5 hours','Most model requests in any five hours',1,500)}
        </div>}
      </fieldset>
      <div className="reader-summary-model-setting"><span>Model</span><ReaderResearchControl budgetSelection={{model:'gpt-6-luna',efforts:['low','medium']}} initialSelection={{version:1,engine:'codex',model:draft.model,effort:draft.effort}} onSelection={choice=>{if(choice)setDraft(current=>current?{...current,model:choice.model,effort:choice.effort}:current);}}/></div>
      <div className="bg-more"><details className="bg-scope"><summary>Which articles</summary>
        <div className="bg-topics"><span>Topics</span><div role="group" aria-label="Topics" className="ge-tabs">
          {TOPICS.map(([value,label])=>{const on=(draft.topics||[]).includes(value);return <button key={value} type="button" className="ge-tab" aria-pressed={on} onClick={()=>field('topics',on?(draft.topics||[]).filter(topic=>topic!==value):[...(draft.topics||[]),value])}>{label}</button>;})}
        </div><small>{draft.topics?.length?'Only the selected topics.':'All topics. Select topics to narrow it.'}</small></div>
        <div className="reader-background-grid">
          <label>Only from the last<select aria-label="Only from the last" value={AGES.some(([hours])=>hours===age)?age:'custom'} onChange={event=>{if(event.target.value!=='custom')field('maxAgeHours',Number(event.target.value));}}>{AGES.map(([hours,label])=><option key={hours} value={hours}>{label}</option>)}{!AGES.some(([hours])=>hours===age)&&<option value="custom">{Math.round(age)} hours</option>}</select></label>
          <label>Order<select aria-label="Order" value={draft.priority||'balanced'} onChange={event=>field('priority',event.target.value as Settings['priority'])}><option value="balanced">Newest first, mixing publishers</option><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label>
          <label>Publishers<input aria-label="Publishers" placeholder="All publishers" value={publishers} onChange={event=>setPublishers(event.target.value)}/><small>Separate names with commas.</small></label>
          <label>Words<input aria-label="Words" placeholder="Any words" maxLength={300} value={draft.keywords||''} onChange={event=>field('keywords',event.target.value)}/><small>Only articles that contain all of these words.</small></label>
        </div>
      </details></div>
      {changed&&<div className="bg-savebar" role="group" aria-label="Unsaved changes"><span>You have unsaved changes.</span><button type="button" className="ge-btn ge-btn-small" disabled={busy} onClick={()=>{if(status){keepAnalysisDraft(null);adopt(status);}}}>Discard</button><button type="submit" className="ge-btn ge-btn-primary ge-btn-small" disabled={busy}>{busy?'Saving…':'Save changes'}</button></div>}
    </form>}
    {status&&<>
      <div className="bg-more">{!!status.recent.length&&<details className="bg-recent"><summary>Recent articles</summary><ul>{status.recent.map(item=><li key={item.id}><span>{item.title}</span><small>{words(item.state)}{item.updatedAt?' · '+ago(item.updatedAt):''}{item.error?' · '+item.error:''}</small></li>)}</ul></details>}
      <details className="bg-privacy"><summary>Cost and privacy</summary><ul>
        <li>Uses your signed-in Codex plan. Nothing is spent while it is off.</li>
        <li>It pauses by itself at your limits, while you run your own research, when disk space is low, and in the last 5% of your allowance. A request already running can finish just past a limit.</li>
        <li>Each request reads up to 8 articles, up to 6,000 characters of each. Articles with only a short or blocked preview are skipped.</li>
        <li>Only public news you have added to Memory is sent. Results are kept in Unified Memory with a link to the original article; opening the article in Reader reuses them.</li>
        <li>Daily limits reset at {nextReset()} (midnight UTC). A failed request still counts, and retrying it can spend again.</li>
        {!!status.today.measuredBatches&&<li>Today, {status.today.measuredBatches} finished requests reported {status.today.inputTokens?.toLocaleString()} input tokens ({status.today.cachedInputTokens?.toLocaleString()} cached) and {status.today.outputTokens?.toLocaleString()} output tokens.</li>}
      </ul></details></div>
      <div className="reader-background-actions"><button type="button" className="ge-btn ge-btn-small" disabled={busy} onClick={()=>void update('/status')}>Refresh</button><button type="button" className="ge-btn ge-btn-small" disabled={busy||!(status.counts.failed||status.counts.interrupted||status.counts['projection-pending'])} onClick={()=>void update('/retry',{})}>Retry failed articles</button></div>
    </>}
    {error&&<p role="alert" className="bg-error">{error}</p>}
    {error&&!status&&<div><button type="button" className="ge-btn ge-btn-small" disabled={busy} onClick={()=>void update('/status')}>Try again</button></div>}
  </section>;
}
