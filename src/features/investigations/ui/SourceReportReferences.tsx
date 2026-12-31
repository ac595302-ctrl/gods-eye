import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, FileText } from 'lucide-react';
import {capturedSourceReferences} from '../../report-studio/runtime/reportSourceImpact';
import type { InvestigationContext } from '../../../shared/investigationContext';
import type {LocalSourceReference} from './localSourceReferences';
import { useAppStore } from '../../../store/useAppStore';

export default function SourceReportReferences({ context, observedVersion,label='Saved source references' }: { context: InvestigationContext; observedVersion?: string;label?:string }) {
  const [result, setResult] = useState<{ reports: LocalSourceReference[]; total: number; notes:number; files:number;reportsAvailable:boolean } | null>(null);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const owner = useRef(0), openWindow = useAppStore(state => state.openWindow);
  useEffect(() => { owner.current++; setResult(null); setPage(0); setError(''); setBusy(false); return () => { owner.current++; }; }, [context]);
  const load = async () => {
    const request = ++owner.current; setBusy(true); setError('');
    try {
      const [{ useReportStudioStore }, { reportsReferencingSource },{useNotepadStore},{noteAndFileReferences}] = await Promise.all([import('../../report-studio/runtime/reportStore'), import('../../report-studio/runtime/reportSourceImpact'),import('../../../store/useNotepadStore'),import('./localSourceReferences')]);
      if (request !== owner.current) return;
      let reports:ReturnType<typeof useReportStudioStore.getState>['reports']=[],reportsAvailable=true;try{reports=useReportStudioStore.getState().refresh();}catch(reason){reportsAvailable=false;setError((reason instanceof Error?reason.message:'Report library unavailable.')+' Notes and file copies are checked independently.');}
      const notes=useNotepadStore.getState().notes,files=useAppStore.getState().storage.files||[];
      const investigations:LocalSourceReference[]=[];if(label==='Used by'){try{const {conversationClient}=await import('../../ask-ai/ui/research/conversationClient');const {references}=await conversationClient.references(context);if(request!==owner.current)return;for(const chat of references)investigations.push({kind:'investigation',reportId:chat.id,title:chat.title+(chat.archived?' · archived':''),updatedAt:Date.parse(chat.updatedAt),references:chat.references,citationOnly:false});}catch{if(request===owner.current)setError('Saved investigations could not be read. Local reports, notes and Files are checked separately.');}}if(request!==owner.current)return;
      setResult({ reports: [...investigations,...reportsReferencingSource(reports, context).map(row=>({...row,kind:'report' as const})),...noteAndFileReferences(notes,files,context)], total: reports.length,notes:notes.length,files:files.length,reportsAvailable }); setPage(0);
    } catch (reason) { if (request === owner.current) { setResult(null); setError(reason instanceof Error ? reason.message : 'Saved reports could not be read.'); } }
    finally { if (request === owner.current) setBusy(false); }
  };
  const open = async (reference:LocalSourceReference) => {
    try {
      if(reference.kind==='investigation'){openWindow('intel-search','Intel Search',{conversationId:reference.reportId});return;}
      if(reference.kind==='note'){const {useNotepadStore}=await import('../../../store/useNotepadStore');if(!useNotepadStore.getState().notes.some(note=>note.id===reference.reportId))throw Error('This note is unavailable. Refresh references.');openWindow('notepad','Notepad',{noteId:reference.reportId});return;}
      if(reference.kind==='file'){const file=(useAppStore.getState().storage.files||[]).find(item=>item.id===reference.reportId);if(!file)throw Error('This file is unavailable or in Trash. Refresh references.');const name=String(file.content?.name||file.content?.title||reference.title||'').slice(0,200);openWindow('files','Unified Files',{fileId:reference.reportId,...(name?{query:name}:{})});return;}
      const id=reference.reportId;
      const request = owner.current;
      const { useReportStudioStore } = await import('../../report-studio/runtime/reportStore');
      if (request !== owner.current) return;
      const reports = useReportStudioStore.getState().refresh();
      if (!reports.some(report => report.id === id)) throw Error('This report is no longer in the saved library. Refresh references.');
      openWindow('report-studio', 'Report Studio', { reportId: id });
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'This saved report could not be opened.'); }
  };
  return <details className="investigation-report-references" onToggle={event => { if (event.currentTarget.open && !result && !busy) void load(); }}>
    <summary>{label}{result ? ' · ' + result.reports.length : ''}</summary>
    <p>Recorded references in this device’s saved reports, current notes and files{label==='Used by'?' and saved investigations':''}. Review each conclusion in its source context.</p>
    {busy && <p role="status" className="ge-late">Checking the local report library…</p>}
    {error && <p role="alert">{error}</p>}
    {result && <><p>{result.reports.length ? 'Saved items containing this source.' : 'No matching references found.'} {result.reportsAvailable?<>Checked {result.total} saved {result.total === 1 ? 'report' : 'reports'}.</>:'Report library unavailable.'} Also checked {result.notes} current notes and {result.files} files.</p>
      <ul>{result.reports.slice(page * 5, page * 5 + 5).map(report => <li key={report.kind+report.reportId}><FileText size={14}/><div><button type="button" onClick={() => void open(report)}>{report.title}<ArrowUpRight size={12}/></button><small>{report.kind==='investigation'?'Investigation':report.kind==='report'?'Report':report.kind==='note'?'Note':'File copy'} · Saved {new Date(report.updatedAt).toLocaleString()}{report.capturedAt ? ' · Evidence captured ' + new Date(report.capturedAt).toLocaleString() : ''}</small>
        {report.citationOnly ? <small>{report.citationKind === 'canonical-memory-id' ? 'Exact canonical Memory ID cited' : 'Exact publisher URL cited'} · version not captured</small> : report.references.map((reference, index) => <small key={index} title={reference.version}>{reference.viaArtifact?'Via '+reference.viaArtifact+' · ':''}{reference.location === 'same-location' ? 'Same pinned location' : 'Same file · different passage or whole file'}{reference.version ? ' · captured ' + reference.version.slice(0, 8) + (reference.version.endsWith(':withdrawn') ? ' · withdrawn' : reference.version.endsWith(':active') ? ' · active' : '') : ' · version not captured'}{observedVersion && reference.version ? reference.version === observedVersion ? ' · matches this source check' : ' · differs from this source check' : ''}</small>)}
      </div></li>)}</ul>{result.reports.length > 5 && <nav aria-label="Matching report pages"><button type="button" disabled={!page} onClick={() => setPage(value => value - 1)}>Previous</button><span>{page * 5 + 1}–{Math.min(page * 5 + 5, result.reports.length)} of {result.reports.length}</span><button type="button" disabled={(page + 1) * 5 >= result.reports.length} onClick={() => setPage(value => value + 1)}>Next</button></nav>}</>}
    {result && <small>Matches retained source IDs or exact publisher URLs. Legacy prose and items without typed source references cannot be traced here.</small>}
    <button type="button" disabled={busy} onClick={() => void load()}>{result ? 'Refresh references' : error ? 'Retry references' : 'Check saved reports'}</button>
  </details>;
}
