import {Suspense,useEffect,useMemo,useRef,useState} from 'react';
import { lazy } from '../../../../platform/lazyView';
import {Search} from 'lucide-react';
import {readMailHeaders} from '../../runtime/mailHeaders';
import {addLocal,handOver,lookUp,runTool,setDraft,stopRun,useInvestigations,whenToolsClose} from './session';
import {fitLookup} from './detectLookup';
import {EXAMPLE_HEADERS,INVESTIGATE_TOOLS,type InvestigatePane} from './tools';
import './investigate.css';
import Expects from './Expects';
import Outcome from './Outcome';
import Recent from './Recent';
import ToolRow from './ToolRow';

const Directory=lazy(()=>import('./Directory'));
const ShadowForm=lazy(()=>import('./ShadowForm'));
type Kinds={total:number;categories:Array<[string,number]>};
/** The kinds of site do not change while the app is open, so they are asked for once. */
let knownKinds:Kinds|null=null;
whenToolsClose(()=>{knownKinds=null;});

/** `strip`: the sidebar is too narrow to list the tools, so they are listed above the form. */
export default function Investigate({pane,onPane,strip}:{pane:InvestigatePane;onPane(pane:InvestigatePane):void;strip:boolean}){
 const [visit,setVisit]=useState(false),[error,setError]=useState(''),[categories,setCategories]=useState<Kinds|null>(knownKinds),[kinds,setKinds]=useState<string[]>([]),[filters,setFilters]=useState({free:true,passive:false});
 const tool=INVESTIGATE_TOOLS.find(item=>item.id===pane)!,draft=useInvestigations(state=>state.drafts[pane]),note=useInvestigations(state=>state.note?.pane===pane?state.note.text:''),run=useInvestigations(state=>pane==='directory'?undefined:state.runs.find(item=>item.id===state.open[pane]));
 const field=useRef<HTMLInputElement&HTMLTextAreaElement>(null),main=useRef<HTMLDivElement>(null);
 // The field keeps the value that was looked up, also when the look-up began on the Overview or in another tool.
 const subject=draft??(pane==='mail'?'':run?.subject)??'',busy=run?.state==='running'&&!run.fromMemory,same=Boolean(run)&&subject.trim()===run!.subject&&pane!=='mail';
 useEffect(()=>setError(''),[pane]);
 // A value that arrived from elsewhere waits for one press: Enter is enough.
 useEffect(()=>{if(note)field.current?.focus();},[note]);
 useEffect(()=>{main.current?.scrollTo?.({top:0});},[pane,run?.id]);
 useEffect(()=>{
  if(pane!=='username'||categories)return;
  const owner=new AbortController();
  void fetch('/api/tools/investigate/username/categories',{credentials:'same-origin',signal:owner.signal}).then(response=>response.ok?response.json():null).then(value=>{if(value&&!owner.signal.aborted)setCategories(knownKinds=value);},()=>{});
  return()=>owner.abort();
 },[pane,categories]);
 /** Another tool takes this kind of value: it opens with the value filled in, and nothing is sent until Look up. */
 const moved=(text:string)=>{
  const fit=fitLookup(pane,text);
  if(!fit?.moved)return false;
  handOver(fit.tool,fit.tool==='mail'?text:fit.subject,fit.note||`${INVESTIGATE_TOOLS.find(item=>item.id===fit.tool)!.name} takes this kind of value, so it is open with your text in the field.`);
  onPane(fit.tool);
  return true;
 };
 const paste=(event:React.ClipboardEvent<HTMLInputElement|HTMLTextAreaElement>)=>{
  const text=event.clipboardData.getData('text/plain'),target=event.currentTarget,whole=!subject.trim()||(target.selectionStart===0&&target.selectionEnd===target.value.length);
  if(whole&&text.trim()&&moved(text))event.preventDefault();
 };
 const submit=(event:React.FormEvent)=>{
  event.preventDefault();setError('');
  const value=subject.trim();
  if(!value||pane==='directory'||pane==='shadow')return;
  if(pane==='mail'){const result=readMailHeaders(subject);if(result)addLocal(result);else if(!moved(value))setError('No message headers were found. Copy the full source or headers from your mail app.');return;}
  if(moved(value))return;
  const fit=fitLookup(pane,value);
  void runTool(pane,fit?.subject||value,{...(pane==='domain'?{visit}:pane==='username'&&kinds.length?{categories:kinds}:{}),...(fit?.options||(pane==='company'&&same?run!.options:{}))});
 };
 const toHost=(address:string)=>{onPane('host');lookUp('host',address);};
 const fill=()=>{setDraft(pane,pane==='mail'?EXAMPLE_HEADERS:tool.example);field.current?.focus();};
 const shared={ref:field,'aria-label':tool.name,value:subject,onPaste:paste,placeholder:pane==='mail'&&run?'Paste the headers of another message here':tool.placeholder,spellCheck:false} as const;
 // Under a message that was read, the field for the next one is a single line until something is in it.
 const compact=Boolean(run),tall=pane==='mail'&&!(run&&!subject);
 return <div className="inv-page">
  {strip&&<ToolRow pane={pane} onPane={onPane}/>}
  <div className="inv-main" ref={main}>
   <section className="inv-ask" aria-label={tool.name} aria-description={tool.purpose} data-compact={compact||undefined}>
   <h1 className={compact?'sr-only':undefined}>{tool.ask}</h1>
   {pane==='directory'?<div className="inv-input ge-composer ge-composer-line"><input type="search" aria-label="Search outside tools" value={subject} onChange={event=>setDraft('directory',event.target.value)} placeholder={tool.placeholder}/></div>
    :pane==='shadow'?<Suspense fallback={<div className="inv-form-wait"/>}><ShadowForm onError={setError} answered={Boolean(run)}/></Suspense>
    :<form className={`inv-input ge-composer${tall?'':' ge-composer-line'}`} data-tall={tall||undefined} onSubmit={submit}>
     {pane==='mail'?<textarea {...shared} rows={tall?6:1} onChange={event=>setDraft(pane,event.target.value)}/>:<input {...shared} onChange={event=>setDraft(pane,event.target.value)} autoCapitalize="off" autoCorrect="off"/>}
     {/* Separate keys: one reused node turned into the submit button during Stop's own click and looked up again. */}
     {busy?<button key="stop" type="button" className="ge-btn" onClick={()=>stopRun(run!.id)}>Stop</button>:<button key="go" type="submit" className={same&&run!.state==='done'?'ge-btn':'ge-btn ge-btn-primary'} disabled={!subject.trim()}><Search/><span>{pane==='mail'?'Read headers':same&&run!.state==='done'?'Look up again':'Look up'}</span></button>}
    </form>}
   {!run&&pane!=='directory'&&<p className="inv-note inv-where" data-form={pane==='shadow'||undefined}>{!subject&&(tool.example||pane==='mail')&&<button type="button" className="inv-example" onClick={fill}>{pane==='mail'?'Try an example':`Try ${tool.example}`}</button>}{tool.sends}</p>}
   {pane==='domain'&&(!run||draft!==undefined)&&<label className="inv-check"><input type="checkbox" checked={visit} onChange={event=>setVisit(event.target.checked)}/>Also read its home page (the site sees one visit from you)</label>}
   {note&&<p className="inv-note" role="status">{note}</p>}
   {pane==='username'&&categories&&(!run||draft!==undefined||kinds.length>0)&&<div className="inv-cats" role="group" aria-label="Kinds of site"><button type="button" aria-pressed={!kinds.length} onClick={()=>setKinds([])}>All <span>{categories.total}</span></button>{categories.categories.map(([name,count])=><button key={name} type="button" aria-pressed={kinds.includes(name)} onClick={()=>setKinds(current=>current.includes(name)?current.filter(item=>item!==name):[...current,name])}>{name} <span>{count}</span></button>)}</div>}
   {error&&<p className="inv-error" role="alert">{error}</p>}
   </section>
   {pane==='directory'?<Suspense fallback={null}><Directory query={subject} {...filters} onFilter={setFilters}/></Suspense>
    :<Recent tool={pane} openId={run?.id||''}/>}
   {run?<Outcome key={run.id} run={run} onHost={toHost} onTool={onPane}/>:<Expects pane={pane}/>}
  </div>
 </div>;
}
