import {useEffect,useState} from 'react';
import {ChevronRight,FileText} from 'lucide-react';
import {useReportStudioStore} from '../runtime/reportStore';
import {listenForMemoryChanges,invalidatedSources} from '../../unified-memory/runtime/worldMemoryInvalidation';
type Page={items:{id:string;title:string}[];next:number|null;limited:boolean;blocked:boolean;expiresAt:number|null};

/** An operator-selected page. The title opens the latest accessible edition
 * of that ID via the same owner as an explicit deep link. No bodies here. */
export default function MemoryReports({open,disabled}:{open:(id:string)=>void;disabled?:boolean}){
 const [offset,move]=useState(0),[revision,retry]=useState(0),[page,show]=useState<Page>(),[failed,fail]=useState(false);
 const reports=useReportStudioStore(state=>state.reports);
 useEffect(()=>{
  const release=listenForMemoryChanges(),abort=new AbortController();
  let expiry:ReturnType<typeof setTimeout>|undefined;
  const clear=()=>{abort.abort();show(undefined);fail(true);};
  const changed=(event:Event)=>{
   const ids=invalidatedSources(event);
   if(!ids||ids.some(id=>id.startsWith('wm_app_data_files_report-studio-')))clear();
  };
  window.addEventListener('world-memory:invalidated',changed);
  show(undefined);fail(false);
  void (async()=>{
   try{
    const result=await fetch('/api/world-memory/studio/list',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({offset}),signal:AbortSignal.any([abort.signal,AbortSignal.timeout(15_000)])});
    if(!result.ok)throw Error();
    const rows:Page=await result.json();
    if(abort.signal.aborted)return;
    if(rows.expiresAt!==null){
      const ms=rows.expiresAt-Date.now();
      if(!(ms>0))throw Error();
      expiry=setTimeout(clear,Math.min(ms,2_147_483_647));
    }
    show(rows);
   }catch{if(!abort.signal.aborted)fail(true);}
  })();
  return ()=>{abort.abort();release();clearTimeout(expiry);window.removeEventListener('world-memory:invalidated',changed);};
 },[offset,revision]);
 const missing=page?.items.filter(item=>!reports.some(held=>held.id===item.id));
 return <>
  <h3>Unified Memory</h3>
  {failed?<><p role="status">Check access to saved reports in Unified Files.</p>
    <button type="button" onClick={()=>retry(n=>n+1)}>Check reports again</button></>:!page?<p role="status">Checking saved reports…</p>:<>
    {missing?.map(item=><button key={item.id} type="button" disabled={disabled} onClick={()=>open(item.id)}>
      <FileText size={15}/><span><strong>{item.title}</strong><small>Open latest saved edition</small></span><ChevronRight size={13}/></button>)}
    {!!page.items.length&&missing?.length!==page.items.length&&<p>Some reports are already in this library. Compare device copies with the saved records in Unified Files before editing.</p>}
    {!page.items.length&&!page.blocked&&<p>No additional reports on this page.</p>}
    {page.blocked&&<p>Some reports need access to their saved sources. Review permissions in Unified Files.</p>}
    {page.limited&&<p>More reports may be available in Unified Files.</p>}
    {offset>0&&<button type="button" onClick={()=>move(Math.max(0,offset-12))}>Previous reports</button>}
    {page.next!==null&&<button type="button" onClick={()=>move(page.next!)}>More reports</button>}
  </>}
 </>;
}
