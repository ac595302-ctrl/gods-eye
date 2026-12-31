import RemovedItemLine from './RemovedItemLine';
import { useEffect, useMemo, useState } from 'react';
import { Archive, History, LayoutGrid, List, Network, Plus, Search } from 'lucide-react';
import { groupInvestigationItems, INVESTIGATION_STATUSES, investigationItemLaunch, keptItemRecord, type InvestigationItem, type KeptInvestigationItem } from '../../../shared/investigationRecord';
import { useAppStore } from '../../../store/useAppStore';
import { investigations, useInvestigations } from '../runtime/investigationsClient';
import UniversalHandoffMenu from '../../unified-memory/ui/UniversalHandoffMenuLazy';
import InvestigationItemRow, { itemDetail } from './InvestigationItemRow';
import { investigationContents } from './InvestigationWorkspace';
import InvestigationThesis from './InvestigationThesis';
import InvestigationWatch from './InvestigationWatch';
import { itemsKnownBy, thesisTimeline } from '../../../shared/investigationThesis';
import { LNG_OUTAGE_SAMPLE_ID } from '../shared/thesisSampleIds';
import './investigations.css';

const STATUS_LABELS = { open: 'Open', paused: 'Paused', closed: 'Closed' };
/** Words a news alert can start from: collected symbols, then the names of collected people, organizations and places.
 * The operator edits them before anything is saved. */
export function watchTerms(items: readonly KeptInvestigationItem[]) {
  const words: string[] = [], add = (value?: string) => { const word = value?.trim(); if (word && word.length <= 60 && !words.some(kept => kept.toLowerCase() === word.toLowerCase())) words.push(word); };
  const symbol = (item: InvestigationItem) => item.kind === 'market' ? item.symbol : item.kind === 'source' && item.context.kind === 'market' ? item.context.symbol : undefined;
  for (const { item } of items) add(symbol(item));
  for (const { item } of items) if (item.kind === 'record' && ['person', 'organization', 'instrument', 'place'].includes(item.recordType || '')) add(item.title);
  return words.slice(0, 6);
}
/** Unified Files' view of investigations: each one's collected work, organized by what it is. */
export default function InvestigationFiles({ initialId }: { initialId?: string }) {
  const { list, details, state, error } = useInvestigations(), openWindow = useAppStore(store => store.openWindow);
  const [id, setId] = useState(initialId || ''), [name, setName] = useState(''), [query, setQuery] = useState(''), [view, setView] = useState<'grid' | 'list'>('grid'), [group, setGroup] = useState('all'), [find, setFind] = useState('');
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), [title, setTitle] = useState(''), [brief, setBrief] = useState(''), [armed, setArmed] = useState(false), [stage, setStage] = useState('');
  useEffect(() => { void investigations.load(); }, []);
  useEffect(() => { if (initialId) setId(initialId); }, [initialId]);
  const chosen = id || list[0]?.id || '', detail = details[chosen], summary = detail || list.find(item => item.id === chosen);
  useEffect(() => {
    if (!chosen) return;
    const owner = new AbortController(); setGroup('all'); setFind(''); setArmed(false); setProblem(''); setStage('');
    void investigations.open(chosen, owner.signal).then(value => { setTitle(value.name); setBrief(value.brief); }).catch(reason => { if (!owner.signal.aborted) setProblem(reason instanceof Error ? reason.message : 'This investigation could not be read.'); });
    return () => owner.abort();
  }, [chosen]);
  // The last item taken out, with one press to have it back; another investigation or another removal ends it.
  const [gone, setGone] = useState<{ kept: KeptInvestigationItem; from: string } | null>(null);
  const act = async (work: () => Promise<unknown>) => { if (busy) return; setBusy(true); setProblem(''); try { await work(); } catch (reason) { setProblem(reason instanceof Error ? reason.message : 'It was not saved.'); } finally { setBusy(false); } };
  /** A view other than the latest shows the investigation as of its date: later items are hidden, not removed. */
  const stageView = stage ? thesisTimeline(detail?.thesis).find(view => view.id === stage) : undefined;
  const asOf = useMemo(() => stageView ? itemsKnownBy(detail?.items || [], stageView.asOf) : undefined, [stageView, detail]);
  const groups = useMemo(() => groupInvestigationItems(asOf ? asOf.known : detail?.items || []), [detail, asOf]);
  const openSample = () => void act(async () => { const made = await investigations.openSample(LNG_OUTAGE_SAMPLE_ID); setId(made.id); });
  const words = find.trim().toLocaleLowerCase(), listWords = query.trim().toLocaleLowerCase();
  const shown = groups.filter(entry => group === 'all' || entry.id === group).map(entry => ({ ...entry, items: entry.items.filter(kept => !words || `${kept.item.title} ${kept.item.note || ''} ${itemDetail(kept)}`.toLocaleLowerCase().includes(words)) })).filter(entry => entry.items.length);
  const records = (detail?.items || []).flatMap(kept => { const objectId = keptItemRecord(kept); return objectId && kept.state !== 'unavailable' ? [{ id: objectId, displayLabel: kept.item.title }] : []; }).slice(0, 60);
  const openItem = (kept: KeptInvestigationItem) => { const launch = investigationItemLaunch(kept.item); openWindow(launch.type, launch.title, launch.data); };
  return <div className="inv-files" data-testid="investigation-files" data-empty={!summary && state !== 'loading' ? '' : undefined}>
    <aside aria-label="Investigations">
      <form className="inv-new" onSubmit={event => { event.preventDefault(); if (name.trim()) void act(async () => { const made = await investigations.create(name.trim()); setName(''); setId(made.id); }); }}><Plus size={15} aria-hidden="true"/><input aria-label="Name a new investigation" placeholder="Name a new investigation" maxLength={120} value={name} disabled={busy} onChange={event => setName(event.target.value)}/>{name.trim() && <button type="submit" disabled={busy}>Create</button>}</form>
      {list.length > 8 && <label className="inv-find"><Search size={14} aria-hidden="true"/><input type="search" aria-label="Find an investigation" placeholder="Find" value={query} onChange={event => setQuery(event.target.value)}/></label>}
      <ul className="inv-list">{list.filter(item => !listWords || item.name.toLocaleLowerCase().includes(listWords)).map(item => <li key={item.id} aria-current={item.id === chosen}><button type="button" data-status={item.status} onClick={() => setId(item.id)}><span><strong>{item.name}</strong><small>{investigationContents(item)}</small></span></button></li>)}</ul>
      {state === 'failed' && <p className="inv-problem" role="alert">{error} <button type="button" onClick={() => void investigations.load()}>Retry</button></p>}
      {list.length > 0 && <button type="button" className="ge-btn ge-btn-small" disabled={busy} onClick={openSample}><History size={14} aria-hidden="true"/>Open the sample replay (public data)</button>}
    </aside>
    <section aria-label={summary ? summary.name : 'Investigation'}>
      {summary ? <>
        <div className="inv-files-head">
          <div className="inv-title"><textarea rows={1} aria-label="Investigation name" maxLength={120} value={title} onChange={event => setTitle(event.target.value.replace(/\n/g, ' '))} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} onBlur={() => { const next = title.trim(); if (!next) setTitle(summary.name); else if (next !== summary.name) void act(() => investigations.update(chosen, { name: next })); }}/>
            <select aria-label="Investigation status" value={summary.status} disabled={busy} onChange={event => void act(() => investigations.update(chosen, { status: event.target.value }))}>{INVESTIGATION_STATUSES.map(status => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}</select></div>
          <div className="inv-files-tools">
            <button type="button" className="ge-btn ge-btn-small" disabled={!records.length} title={records.length ? undefined : 'Nothing collected here is a Unified Memory record yet'} onClick={() => openWindow('neural-map', 'Neural Map', { initialObjectIds: records.map(record => record.id), initialEntityLabel: summary.name, initialIncludeNeighbours: true }, { width: 1200, height: 800 })}><Network size={14} aria-hidden="true"/>Show in Neural Map</button>
            {records.length > 0 && <UniversalHandoffMenu origin="investigations" className="ge-btn ge-btn-small" label="Send records" records={records}/>}
            {/* Watch: a drafted Global Feed keyword alert, or follow the collected records (tester run, 7 Dec 2026). */}
            <InvestigationWatch name={summary.name} keywords={watchTerms(detail?.items || [])} records={records}/>
            <div className="inv-tabs" role="group" aria-label="Show items as"><button type="button" aria-label="Cards" title="Cards" aria-pressed={view === 'grid'} onClick={() => setView('grid')}><LayoutGrid size={14}/></button><button type="button" aria-label="List" title="List" aria-pressed={view === 'list'} onClick={() => setView('list')}><List size={14}/></button></div>
          </div>
        </div>
        <textarea className="inv-brief" aria-label="What this investigation asks" placeholder="What are you trying to find out?" rows={2} maxLength={4000} value={brief} onChange={event => setBrief(event.target.value)} onBlur={() => { if (detail && brief.trim() !== detail.brief) void act(() => investigations.update(chosen, { brief: brief.trim() })); }}/>
        {problem && <p className="inv-problem" role="alert">{problem}</p>}
      <RemovedItemLine kept={gone?.from === chosen ? gone.kept : null} onUndo={() => void act(async () => { await investigations.add(chosen, [gone!.kept.item]); setGone(null); })}/>
        {detail && <InvestigationThesis key={detail.id} detail={detail} stageId={stage} onStage={setStage} onOpenItem={openItem}/>}
        {asOf && stageView && <p className="inv-asof-note" role="status">Showing the {asOf.known.length} item{asOf.known.length === 1 ? '' : 's'} public by this view's date. {asOf.later.length} later item{asOf.later.length === 1 ? ' is' : 's are'} hidden. <button type="button" onClick={() => setStage('')}>Show everything</button></p>}
        {groups.length > 0 && <div className="inv-filter" role="group" aria-label="Kinds of items"><button type="button" aria-pressed={group === 'all'} onClick={() => setGroup('all')}>Everything<small>{asOf ? asOf.known.length : summary.count}</small></button>{groups.map(entry => <button key={entry.id} type="button" aria-pressed={group === entry.id} onClick={() => setGroup(entry.id)}>{entry.label}<small>{entry.items.length}</small></button>)}{summary.count > 8 && <label className="inv-find"><Search size={14} aria-hidden="true"/><input type="search" aria-label="Find in this investigation" placeholder="Find" value={find} onChange={event => setFind(event.target.value)}/></label>}</div>}
        {shown.map(entry => <div key={entry.id} className="inv-group"><h3>{entry.label}<small>{entry.items.length}</small></h3>{view === 'list'
          ? <ul>{entry.items.map(kept => <InvestigationItemRow key={kept.key} kept={kept} busy={busy} onOpen={() => openItem(kept)} onRemove={() => void act(async () => { await investigations.remove(chosen, [kept.key]); setGone({ kept, from: chosen }); })} onNote={note => void act(() => investigations.note(chosen, kept.key, note))}/>)}</ul>
          : <ul className="inv-cards">{entry.items.map(kept => <ItemCard key={kept.key} kept={kept} onOpen={() => openItem(kept)}/>)}</ul>}</div>)}
        {detail && !groups.length && <div className="inv-empty"><h3>Nothing collected yet</h3><p>Use Add to investigation on a story, a finding, a place, an asset or any record.</p></div>}
        {detail && groups.length > 0 && !shown.length && <div className="inv-empty"><h3>No items match</h3></div>}
        <footer className="inv-foot"><button type="button" className="inv-archive" data-armed={armed} disabled={busy} onBlur={() => setArmed(false)} onClick={() => armed ? void act(async () => { await investigations.archive(chosen); setId(''); }) : setArmed(true)}><Archive size={13} aria-hidden="true"/>{armed ? 'Archive this investigation' : 'Archive'}</button></footer>
      </> : <div className="ge-start">{state === 'loading' ? <p role="status">Reading investigations…</p> : <><h3>No investigations yet</h3><p>Name one to keep its stories, findings, places and records together.</p><div className="ge-start-actions"><button type="button" className="ge-btn" disabled={busy} onClick={openSample}><History size={14} aria-hidden="true"/>Open the sample replay</button></div></>}</div>}
    </section>
  </div>;
}
function ItemCard({ kept, onOpen }: { kept: KeptInvestigationItem; onOpen(): void }) {
  const [failed, setFailed] = useState(false);
  return <li className="inv-card"><button type="button" aria-label={`Open ${kept.item.title}`} onClick={onOpen}>
    {kept.item.thumb && !failed && <span className="inv-card-media"><img src={kept.item.thumb} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)}/></span>}
    <span className="inv-card-text"><strong>{kept.item.title}</strong><small>{kept.state === 'unavailable' ? 'No longer available' : itemDetail(kept)}</small>{kept.item.note && <small>{kept.item.note}</small>}</span>
  </button></li>;
}
