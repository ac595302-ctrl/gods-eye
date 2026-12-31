import { useEffect, useMemo, useRef, useState } from 'react';
import type { IntelInvestigation, IntelContextSearchResult } from '../../../shared/intelInvestigation';
import { intelContextSearchResultSchema } from '../../../shared/intelInvestigation';
import type { ResearchCitation } from '../../../shared/externalResearch';
import UniversalHandoffMenu from '../../unified-memory/ui/UniversalHandoffMenuLazy';

export default function InvestigationMemory({ investigation, question, retained, disabled, onSave, onOpen }: {
  investigation: IntelInvestigation; question: string; retained: Array<{id:string;title:string}>; disabled: boolean;
  onSave(value: IntelInvestigation): Promise<boolean | undefined>; onOpen(citation: ResearchCitation): void;
}) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState(question.slice(0, 200));
  const [page, setPage] = useState<IntelContextSearchResult | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  const previousQuestion = useRef(question.slice(0,200));
  useEffect(() => { const next=question.slice(0,200); const previous=previousQuestion.current; if(previous!==next) { controller.current?.abort(); setBusy(false); setPage(null); setQuery(current=>current===previous?next:current); previousQuestion.current=next; } }, [question]);
  const pins = investigation.annotations.filter(item => item.context?.kind === 'memory');
  const selected = pins.filter(item => item.useForResearch).length;
  const handoffRecords = useMemo(() => [...new Map(pins.flatMap(item => item.context?.kind === 'memory' ? [[item.context.objectId, { id: item.context.objectId, displayLabel: item.context.title }] as const] : [])).values()].slice(0, 60), [investigation.annotations]);
  useEffect(() => () => controller.current?.abort(), []);
  const inspect = (id: string, title: string) => onOpen({ id, remoteId: id, title, provider: 'memory' });
  const search = async (cursor?: string | null) => {
    controller.current?.abort(); const owner = controller.current = new AbortController();
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/connectors/research/intel/context-search', { method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'memory', query: query.trim(), ...(cursor ? { cursor } : {}) }), signal: AbortSignal.any([owner.signal, AbortSignal.timeout(10000)]) });
      if (!response.ok) throw Error(response.status === 409 ? 'Memory changed. Search again to refresh the results.' : 'Shared Memory could not be searched.');
      const result = intelContextSearchResultSchema.parse(await response.json());
      if (!owner.signal.aborted) setPage(result);
    } catch (reason) { if (!owner.signal.aborted) setError(reason instanceof Error ? reason.message : 'Memory search unavailable.'); }
    finally { if (controller.current === owner) setBusy(false); }
  };
  const pin = async (id: string, title: string) => {
    controller.current?.abort(); const owner = controller.current = new AbortController(); setBusy(true); setError('');
    try {
      const response = await fetch('/api/connectors/research/memory/read', { method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, scope: {}, textOffset: 0 }), signal: AbortSignal.any([owner.signal, AbortSignal.timeout(10000)]) });
      if (!response.ok) throw Error('This record can no longer be read.');
      const current = await response.json();
      if (current.object?.id !== id || !/^[a-f0-9]{64}$/.test(current.textPage?.revision)) throw Error('This version of the record could not be kept. Try again.');
      if (owner.signal.aborted) return;
      await onSave({ ...investigation, annotations: [...investigation.annotations, { id: crypto.randomUUID(), kind: 'note', text: title, evidence: [],
        context: { kind: 'memory', objectId: id, title, textRevision: current.textPage.revision }, useForResearch: true }] });
    } catch (reason) { if (!owner.signal.aborted) setError(reason instanceof Error ? reason.message : 'The record was not selected.'); }
    finally { if (controller.current === owner) setBusy(false); }
  };
  return <section className="intel-investigation-memory" aria-label="Shared investigation Memory">
    <header><h4>Shared Memory</h4><small>{selected}/8 selected for research</small></header>
    <div className="intel-memory-cards">{pins.map(item => { const context = item.context!; if (context.kind !== 'memory') return null; return <article className="intel-state-card" key={item.id}>
      <button type="button" className="intel-evidence-title" onClick={() => inspect(context.objectId, context.title)}><strong>{context.title}</strong></button>
      <label className="intel-memory-choice"><input type="checkbox" checked={Boolean(item.useForResearch)} aria-label={`Use ${context.title} in research`} disabled={disabled || busy || !item.useForResearch && selected >= 8} onChange={event => void onSave({ ...investigation, annotations: investigation.annotations.map(pin => pin.id === item.id ? { ...pin, useForResearch: event.target.checked } : pin) })}/>Use in research</label>
    </article>; })}
    {retained.filter(row => !pins.some(pin => pin.context?.kind === 'memory' && pin.context.objectId === row.id)).map(row => <article className="intel-state-card" key={row.id}>
      <small>Retained analysis · unreviewed model output</small><button type="button" className="intel-evidence-title" onClick={() => inspect(row.id, row.title)}><strong>{row.title}</strong></button>
      <button type="button" className="ge-btn ge-btn-small" disabled={disabled || busy || selected >= 8 || investigation.annotations.length >= 1000} onClick={() => void pin(row.id, row.title)}>Use in this investigation</button>
    </article>)}
    </div>
    {/* The pinned records hand on through the same Open in / Send to menu as every other feature. */}
    {handoffRecords.length > 0 && <UniversalHandoffMenu origin="intel-search" className="ge-btn ge-btn-small" records={handoffRecords} />}
    <button type="button" className="ge-btn ge-btn-small" aria-expanded={open} onClick={() => setOpen(value => !value)}>Find shared Memory</button>
    {open && <form onSubmit={event => { event.preventDefault(); void search(); }}>
      <label>Related evidence<input aria-label="Search shared investigation Memory" maxLength={200} value={query} onChange={event => { controller.current?.abort(); setBusy(false); setPage(null); setError(''); setQuery(event.target.value); }}/></label>
      <button type="submit" className="ge-btn ge-btn-small" disabled={busy || query.trim().length < 2}>{busy ? 'Working…' : 'Search Memory'}</button>
      {page?.sources.map(source => <article className="intel-state-card" key={source.id}><button type="button" className="intel-evidence-title" onClick={() => inspect(source.remoteId, source.title)}><strong>{source.title}</strong></button><p>{source.excerpt}</p>
        <button type="button" className="ge-btn ge-btn-small" disabled={disabled || busy || selected >= 8 || investigation.annotations.length >= 1000 || pins.some(pin => pin.context?.kind === 'memory' && pin.context.objectId === source.remoteId)} onClick={() => void pin(source.remoteId, source.title)}>{pins.some(pin => pin.context?.kind === 'memory' && pin.context.objectId === source.remoteId) ? 'Already pinned' : 'Use in this investigation'}</button></article>)}
      {page && !page.sources.length && <p>No record matches. Try a name or another word.</p>}
      {page?.nextCursor && <button type="button" className="ge-btn ge-btn-small" disabled={busy} onClick={() => void search(page.nextCursor)}>More Memory results</button>}
    </form>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
