import { DeskCitation } from './DeskCitation';
import { isDeskCitation } from './deskCitationFrame';
import React, { useEffect, useRef, useState } from 'react';
import { lazy } from '../../../../platform/lazyView';
import { RotateCw, X } from 'lucide-react';
import { useAppStore } from '../../../../store/useAppStore';
import { researchOutputUrl } from '../../../../shared/researchOutputUrl';
import './memoryCitation.css';
import type { ResearchCitation } from '../../../../shared/externalResearch';
import { isHTMLElement } from '../../../../platform/dom/realmSafe';

const InvestigationPin = lazy(() => import('../../../investigations/ui/InvestigationPin'));

/** Re-read through the canonical policy boundary; never pretend a graph node was focused. */
export default function MemoryCitation({ citation, onClose }: { citation: ResearchCitation; onClose(): void }) {
  return isDeskCitation(citation) ? <DeskCitation citation={citation} onClose={onClose} />
    : <MemoryRecord citation={citation} onClose={onClose} />;
}

function MemoryRecord({ citation, onClose }: { citation: ResearchCitation; onClose(): void }) {
  const [path, setPath] = useState([citation]);
  const current = path.at(-1)!;
  const [record, setRecord] = useState<{ description: string; reviewStatus: string; epistemicClass: string; neighbors: number; peers: Array<{id:string;displayLabel:string}>; revision: number; sourceUrl?: string; textPage?: { offset: number; end: number; total: number; nextOffset: number | null; revision?: string } } | null>(null);
  const openWindow = useAppStore(state => state.openWindow);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [offset, setOffset] = useState(0);
  const expectedRevision = useRef<number | null>(null);
  const expectedTextRevision = useRef<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = (closeRef.current?.ownerDocument ?? document).activeElement;
    closeRef.current?.focus();
    return () => { if (isHTMLElement(previous) && previous.isConnected) previous.focus(); };
  }, []);
  useEffect(() => {
    setRecord(null); setError('');
    // Paging replaces the focused button; retain a reachable focus target in
    // the dialog throughout loading/failure, including its Escape handler.
    closeRef.current?.focus();
    const controller = new AbortController();
    const timeout = window.setTimeout(() => { controller.abort(); setError('Memory read timed out. Retry this source; your investigation is unchanged.'); }, 10000);
    void fetch('/api/connectors/research/memory/read', {
      method: 'POST', credentials: 'same-origin', signal: controller.signal,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: current.remoteId, scope: {}, textOffset: offset, ...(expectedTextRevision.current ? {expectedTextRevision:expectedTextRevision.current} : expectedRevision.current !== null ? { expectedRevision: expectedRevision.current } : {}) }),
    }).then(async response => {
      if (!response.ok) throw new Error(response.status === 409 ? 'Memory changed between pages. Restart the read to see its current text.' : 'Memory record is unavailable in this investigation scope.');
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (data?.deskExcerpt || data?.object?.id!==current.remoteId || !Array.isArray(data.peers) || !Number.isFinite(data.graphRevision)) throw new Error('The memory record response was invalid.');
      const text = (value: unknown) => typeof value === 'string' ? value : '';
      if (data.textPage && (!Number.isSafeInteger(data.textPage.offset) || data.textPage.offset !== offset || !Number.isSafeInteger(data.textPage.end) || !Number.isSafeInteger(data.textPage.total) || data.textPage.end < offset || data.textPage.total < data.textPage.end || data.textPage.end - offset !== text(data.object.description).length || (data.textPage.nextOffset !== null && data.textPage.nextOffset !== data.textPage.end) || (data.textPage.end < data.textPage.total) !== (data.textPage.nextOffset !== null) || (data.textPage.revision !== undefined && !/^[a-f0-9]{64}$/.test(data.textPage.revision)))) throw new Error('Memory text continuation was invalid. Restart the read.');
      expectedRevision.current = data.graphRevision;
      expectedTextRevision.current = data.textPage?.revision || null;
      const peers = data.peers.filter((item:unknown):item is {id:string;displayLabel:string} => Boolean(item && typeof item==='object' && typeof (item as any).id==='string' && typeof (item as any).displayLabel==='string' && (item as any).id!==current.remoteId)).slice(0,8);
      setRecord({ sourceUrl: researchOutputUrl(data.object.sourceUrl) || undefined, description: text(data.object.description), reviewStatus: text(data.object.reviewStatus), epistemicClass: text(data.object.epistemicClass), neighbors: Math.max(0, data.peers.length - 1), peers, revision: data.graphRevision, ...(data.textPage ? { textPage: data.textPage } : {}) });
    }).catch(failure => { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Could not read this memory record.'); })
      .finally(() => window.clearTimeout(timeout));
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [current.remoteId, retry, offset]);
  const resetPage = () => { expectedRevision.current=null;expectedTextRevision.current=null;setOffset(0); };
  return <aside className="research-memory-citation" role="dialog" aria-label="Memory citation" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}>
    <header><strong>{current.title}</strong><button ref={closeRef} type="button" aria-label="Close memory citation" onClick={onClose}><X size={16} /></button></header>
    {path.length>1&&<button type="button" className="research-memory-action" onClick={()=>{resetPage();setPath(items=>items.slice(0,-1));}}>Back to cited record</button>}
    <code>{current.remoteId}</code>
    {record && <React.Suspense fallback={null}><InvestigationPin key={current.remoteId} context={{kind:'memory',objectId:current.remoteId,title:current.title,...(record.textPage?.revision?{textRevision:record.textPage.revision}:{})}}/></React.Suspense>}
    {record&&<button type="button" className="research-memory-action" onClick={()=>openWindow('files','Unified Files',{objectId:current.remoteId})}>Inspect existing record in Unified Files</button>}
    {record?.sourceUrl && <button type="button" className="research-memory-action" onClick={() => openWindow('reader', 'Article Reader', {link:record.sourceUrl,title:current.title,source:current.author||'Retained source',retainedReaderRecord:{recordId:current.remoteId},readerAccess:'retained-display/v1'})}>Open original source</button>}
    {record ? <><p>{record.description || 'No description recorded.'}</p><small>{record.reviewStatus} · {record.epistemicClass} · {record.neighbors} eligible neighbors · current revision {record.revision}</small>{record.textPage && record.textPage.total > 2500 && <nav className="research-memory-text-pages" aria-label="Memory description pages"><small>Characters {record.textPage.offset + 1}–{record.textPage.end} of {record.textPage.total}. Full text is accessible in pages.</small><div><button type="button" className="research-memory-action" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 2500))}>Previous text</button><button type="button" className="research-memory-action" disabled={record.textPage.nextOffset === null} onClick={() => setOffset(record.textPage!.nextOffset!)}>Next text</button></div></nav>}</> : <p role={error ? 'alert' : 'status'}>{error || 'Reading canonical record…'}</p>}
    {error && <button type="button" className="research-memory-action" onClick={() => { closeRef.current?.focus(); setError(''); expectedRevision.current = null; expectedTextRevision.current = null; setOffset(0); setRetry(value => value + 1); }}><RotateCw size={14} />Retry memory read</button>}
    {!!record?.peers.length&&<nav className="research-memory-records" aria-label="Recorded connections"><strong>Recorded connections</strong>{record.peers.map(peer=><button type="button" key={peer.id} className="research-memory-action" onClick={()=>{resetPage();setPath(items=>[...items,{id:peer.id,provider:'memory' as const,remoteId:peer.id,title:peer.displayLabel}].slice(-8));}}>{peer.displayLabel}</button>)}</nav>}
    <p>This is a current policy-eligible read, not a claim that the cited snapshot or displayed graph is unchanged. Ask Research to inspect recorded relations and evidence.</p>
  </aside>;
}
