import {Suspense,useMemo,useState} from 'react';
import { lazy } from '../../../platform/lazyView';
import {Download, MoreHorizontal, Undo2, Trash2} from 'lucide-react';
import type {IntakeSource} from '../contracts/intake';
const SourceReferences=lazy(()=>import('../../investigations/ui/SourceReportReferences'));
export default function SourceManagement({source,busy,onAction}:{source:IntakeSource;busy:boolean;onAction(action:'withdraw'|'remove'|'restore'):Promise<void>}) {
 const [confirm,setConfirm]=useState<'withdraw'|'remove'|'restore'|null>(null);
 const context=useMemo(()=>({kind:'analytics' as const,title:source.name,sourceId:source.id,sourceRevision:source.sourceRevision,withdrawn:Boolean(source.admission?.withdrawnAt)}),[source.id,source.name,source.sourceRevision,source.admission?.withdrawnAt]);
 const [open,setOpen]=useState(false);
 const live=Boolean(source.admission&&!source.admission.withdrawnAt);
 return <details className="analytics-source-management" onToggle={event=>setOpen(event.currentTarget.open)}><summary aria-label="Manage source"><MoreHorizontal size={18}/></summary><div>
  <a href={'/api/analytics/sources/'+encodeURIComponent(source.id)+'/original?download=1'} download><Download size={14}/>Download original</a>
  <button disabled={busy} onClick={()=>setConfirm(live?'withdraw':'remove')}>{live?<Undo2 size={14}/>:<Trash2 size={14}/ >}{live?'Withdraw from Memory':'Remove source'}</button>
  {source.admission?.withdrawnAt&&<button disabled={busy} onClick={()=>setConfirm('restore')}><Undo2 size={14}/>Restore Memory contribution</button>}
  <p>Removing the source deletes the file, its passages and its review history here. What Memory already holds from it, and the copies that you exported, stay.</p>
  {open&&<Suspense fallback={<p>Reading what uses this source…</p>}><SourceReferences context={context}/></Suspense>}
  {confirm&&<section role="alertdialog" aria-label={confirm==='restore'?'Restore contribution':confirm==='withdraw'?'Withdraw source':'Remove source'}><h3>{confirm==='restore'?'Restore this contribution?':confirm==='withdraw'?'Withdraw this import?':'Remove the original?'}</h3><p>{confirm==='restore'?'Brings back only what this source added before, with the same review decisions. Records that you removed one by one stay removed.':confirm==='withdraw'?'Takes what this source added out of Memory. Records that other sources also support stay. The file and its review history stay here.':'Deletes the file, its passages, its calculations and its review history. This cannot be undone. What Memory already holds from it, and the copies that you exported, stay. Download the original first if you need a copy.'}</p><button disabled={busy} onClick={()=>void onAction(confirm).then(()=>setConfirm(null))}>{confirm==='restore'?'Restore contribution':confirm==='withdraw'?'Withdraw source':'Remove source'}</button><button onClick={()=>setConfirm(null)}>Cancel</button></section>}
 </div></details>;
}
