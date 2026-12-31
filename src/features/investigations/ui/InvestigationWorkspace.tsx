import RemovedItemLine from './RemovedItemLine';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { lazy } from '../../../platform/lazyView';
import { Archive, ArrowLeft, ArrowUpRight, FolderSearch, History, Plus, Scan, Search, X } from 'lucide-react';
import { INVESTIGATION_SCOPE_PREFIX, groupInvestigationItems, INVESTIGATION_STATUSES, investigationItemLaunch, type InvestigationItem, type InvestigationSummary, type KeptInvestigationItem } from '../../../shared/investigationRecord';
import { useAppStore } from '../../../store/useAppStore';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import { investigations, useCurrentSubjects, useInvestigations } from '../runtime/investigationsClient';
import { selectInvestigation, useActiveInvestigationId } from './investigationSelection';
import InvestigationItemRow from './InvestigationItemRow';
import { thesisTimeline } from '../../../shared/investigationThesis';
import { LNG_OUTAGE_SAMPLE_ID } from '../shared/thesisSampleIds';
import './investigationThesis.css';
import './investigationWorkspace.css';
import './investigations.css';

const ScopePanel = lazy(() => import('./InvestigationScopePanel'));
const STATUS_LABELS = { open: 'Open', paused: 'Paused', closed: 'Closed' };
const KIND_WORDS: Array<[InvestigationItem['kind'], string, string]> = [['story', 'story', 'stories'], ['record', 'record', 'records'], ['chat', 'search', 'searches'], ['picture', 'picture', 'pictures'], ['place', 'place', 'places'], ['market', 'asset', 'assets'], ['source', 'other item', 'other items']];
export const investigationContents = (item: Pick<InvestigationSummary, 'kinds' | 'count' | 'views'>) => item.count || item.views ? [...(item.views ? [`${item.views} view${item.views === 1 ? '' : 's'}`] : []), ...KIND_WORDS.flatMap(([kind, one, many]) => item.kinds[kind] ? [`${item.kinds[kind]} ${item.kinds[kind] === 1 ? one : many}`] : [])].slice(0, 3).join(' · ') : 'Empty';
const when = (at: string) => { const time = Date.parse(at), days = Math.floor((Date.now() - time) / 86_400_000); return !Number.isFinite(time) ? '' : days < 1 ? new Date(time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : days < 7 ? new Date(time).toLocaleDateString(undefined, { weekday: 'short' }) : new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); };

/** Where the panel was left: it opens there again. */
let lastTab: 'collected' | 'scope' = 'collected', lastOpen = '';
export default function InvestigationWorkspace({ onClose }: { onClose(): void }) {
  const [tab, chooseTab] = useState(lastTab), [openId, chooseOpen] = useState(lastOpen);
  const setTab = (next: typeof lastTab) => { lastTab = next; chooseTab(next); }, setOpenId = (next: string) => { lastOpen = next; chooseOpen(next); };
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => { close.current?.focus({ preventScroll: true }); }, []);
  const ownerWindow = useOwnerWindow();
  useEffect(() => { const dismiss = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); onClose(); } }; ownerWindow.addEventListener('keydown', dismiss); return () => ownerWindow.removeEventListener('keydown', dismiss); }, [onClose, ownerWindow]);
  return <section className="investigation-workspace" aria-label="Investigation workspace">
    <header className="investigation-workspace-heading inv-heading">
      {openId && tab === 'collected' ? <button type="button" className="inv-icon" aria-label="All investigations" title="All investigations" onClick={() => setOpenId('')}><ArrowLeft size={17}/></button> : <FolderSearch size={19} aria-hidden="true"/>}
      <h2>Investigations</h2>
      <nav className="inv-tabs" aria-label="Investigation views"><button type="button" aria-pressed={tab === 'collected'} onClick={() => setTab('collected')}>Collected</button><button type="button" aria-pressed={tab === 'scope'} onClick={() => setTab('scope')}>Scope</button></nav>
      <button ref={close} type="button" aria-label="Close investigation workspace" onClick={onClose}><X size={18}/></button>
    </header>
    {tab === 'scope' ? <Suspense fallback={<div className="investigation-workspace-body"/>}><ScopePanel/></Suspense>
      : openId ? <InvestigationDetailView id={openId} onGone={() => setOpenId('')} onLeave={onClose}/> : <InvestigationList onOpen={setOpenId} onLeave={onClose}/>}
  </section>;
}

const FILES_SIZE = { width: 1180, height: 780 };
/** What opens from here takes the place of the panel, which returns to the same investigation. */
function InvestigationList({ onOpen, onLeave }: { onOpen(id: string): void; onLeave(): void }) {
  const { list, state, error } = useInvestigations(), subjects = useCurrentSubjects(), openWindow = useAppStore(store => store.openWindow);
  const [name, setName] = useState(''), [query, setQuery] = useState(''), [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  useEffect(() => { void investigations.load(); }, []);
  const words = query.trim().toLocaleLowerCase(), shown = list.filter(item => !words || item.name.toLocaleLowerCase().includes(words));
  const create = async () => {
    if (!name.trim() || busy) return;
    setBusy(true); setProblem('');
    try { const made = await investigations.create(name.trim()); setName(''); onOpen(made.id); }
    catch (reason) { setProblem(reason instanceof Error ? reason.message : 'It was not created.'); }
    finally { setBusy(false); }
  };
  const openSample = async () => {
    if (busy) return;
    setBusy(true); setProblem('');
    try { onOpen((await investigations.openSample(LNG_OUTAGE_SAMPLE_ID)).id); }
    catch (reason) { setProblem(reason instanceof Error ? reason.message : 'The sample could not be opened.'); }
    finally { setBusy(false); }
  };
  return <>
    <div className="investigation-workspace-body inv-body">
      <form className="inv-new" onSubmit={event => { event.preventDefault(); void create(); }}><Plus size={15} aria-hidden="true"/><input aria-label="Name a new investigation" placeholder="Name a new investigation" maxLength={120} value={name} disabled={busy} onChange={event => setName(event.target.value)}/>{name.trim() && <button type="submit" disabled={busy}>Create</button>}</form>
      {list.length > 6 && <label className="inv-find"><Search size={14} aria-hidden="true"/><input type="search" aria-label="Find an investigation" placeholder="Find" value={query} onChange={event => setQuery(event.target.value)}/></label>}
      {problem && <p className="inv-problem" role="alert">{problem}</p>}
      {state === 'failed' && <p className="inv-problem" role="alert">{error} <button type="button" onClick={() => void investigations.load()}>Retry</button></p>}
      <ul className="inv-list" aria-label="Investigations">{shown.map(item => <li key={item.id}><button type="button" data-status={item.status} onClick={() => onOpen(item.id)}><span><strong>{item.name}</strong><small>{item.status === 'open' ? '' : STATUS_LABELS[item.status] + ' · '}{investigationContents(item)}</small></span><time dateTime={item.updatedAt}>{when(item.updatedAt)}</time></button></li>)}</ul>
      {!shown.length && state !== 'loading' && <div className="inv-empty"><h3>{words ? 'No investigation has that name' : 'No investigations yet'}</h3>{!words && <p>Name one. Then use Add to investigation on a story, a finding, a place, an asset or any record.</p>}{!words && <button type="button" className="ge-btn ge-btn-small" disabled={busy} onClick={() => void openSample()}><History size={14} aria-hidden="true"/>Open the sample replay (public data)</button>}</div>}
    </div>
    {subjects.length > 0 && !list.length && <footer className="inv-foot"><small>Open now: {subjects.at(-1)!.items[0].title}</small></footer>}
    {list.length > 0 && <footer className="inv-foot"><button type="button" className="ge-btn ge-btn-small" onClick={() => { openWindow('files', 'Unified Files', { collection: 'investigations' }, FILES_SIZE); onLeave(); }}>Organize in Unified Files <ArrowUpRight size={13} aria-hidden="true"/></button></footer>}
  </>;
}

function InvestigationDetailView({ id, onGone, onLeave }: { id: string; onGone(): void; onLeave(): void }) {
  const { details, list } = useInvestigations(), subjects = useCurrentSubjects(), openWindow = useAppStore(store => store.openWindow);
  const detail = details[id], summary = detail || list.find(item => item.id === id);
  const [name, setName] = useState(summary?.name || ''), [brief, setBrief] = useState(detail?.brief || ''), [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), [armed, setArmed] = useState(false);
  useEffect(() => { const owner = new AbortController(); void investigations.open(id, owner.signal).then(value => { setName(value.name); setBrief(value.brief); }).catch(reason => { if (!owner.signal.aborted) setProblem(reason instanceof Error ? reason.message : 'This investigation could not be read.'); }); return () => owner.abort(); }, [id]);
  // The last item taken out, with one press to have it back; another investigation or another removal ends it.
  const [gone, setGone] = useState<{ kept: KeptInvestigationItem; from: string } | null>(null);
  const act = async (work: () => Promise<unknown>) => { if (busy) return; setBusy(true); setProblem(''); try { await work(); } catch (reason) { setProblem(reason instanceof Error ? reason.message : 'It was not saved.'); } finally { setBusy(false); } };
  const groups = useMemo(() => groupInvestigationItems(detail?.items || []), [detail]);
  const offers = subjects.filter(subject => !investigations.holds(id, subject.items)).slice(-2).reverse();
  const scopeId = INVESTIGATION_SCOPE_PREFIX + id, scoped = useActiveInvestigationId() === scopeId;
  const canScope = Boolean(detail?.items.some(({ item }) => item.kind === 'story' || (item.kind === 'record' && ['person', 'organization', 'topic', 'instrument', 'event', 'place'].includes(item.recordType || ''))));
  const openItem = (kept: KeptInvestigationItem) => { const launch = investigationItemLaunch(kept.item); openWindow(launch.type, launch.title, launch.data); onLeave(); };
  const timeline = useMemo(() => thesisTimeline(detail?.thesis), [detail]), latestView = timeline.at(-1), views = timeline.length;
  const openTimeline = () => { openWindow('files', 'Unified Files', { collection: 'investigations', investigationId: id }, FILES_SIZE); onLeave(); };
  return <>
    <div className="investigation-workspace-body inv-body">
      <div className="inv-title"><textarea rows={1} aria-label="Investigation name" maxLength={120} value={name} onChange={event => setName(event.target.value.replace(/\n/g, ' '))} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } if (event.key === 'Escape') { event.stopPropagation(); setName(summary?.name || ''); event.currentTarget.blur(); } }} onBlur={() => { const next = name.trim(); if (!next) setName(summary?.name || ''); else if (next !== summary?.name) void act(() => investigations.update(id, { name: next })); }}/>
        <select aria-label="Investigation status" value={summary?.status || 'open'} disabled={busy} onChange={event => void act(() => investigations.update(id, { status: event.target.value }))}>{INVESTIGATION_STATUSES.map(status => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}</select></div>
      <textarea className="inv-brief" aria-label="What this investigation asks" placeholder="What are you trying to find out?" rows={2} maxLength={4000} value={brief} onChange={event => setBrief(event.target.value)} onBlur={() => { if (detail && brief.trim() !== detail.brief) void act(() => investigations.update(id, { brief: brief.trim() })); }}/>
      {latestView && <div className="inv-view-glance"><small>Latest view · <strong>{new Date(latestView.asOf).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', ...(new Date(latestView.asOf).getUTCHours() === 23 ? { timeZone: 'UTC' } : {}) })}</strong>{views > 1 ? ` · ${views} views` : ''}</small><p>{latestView.view}</p><button type="button" onClick={openTimeline}>Open the timeline</button></div>}
      {(canScope || scoped) && <button type="button" className="inv-scope" aria-pressed={scoped} title="The Feed, World Map news and the timeline show what matches these subjects and stories" onClick={() => selectInvestigation(scoped ? '' : scopeId)}><Scan size={14} aria-hidden="true"/><span>{scoped ? 'Showing across apps' : 'Show across apps'}</span></button>}
      {offers.map(offer => <button key={offer.source} type="button" className="inv-offer" disabled={busy} onClick={() => void act(() => investigations.add(id, offer.items))}><Plus size={14} aria-hidden="true"/><span><small>{offer.label}</small>{offer.items[0].title}</span></button>)}
      {problem && <p className="inv-problem" role="alert">{problem}</p>}
      <RemovedItemLine kept={gone?.from === id ? gone.kept : null} onUndo={() => void act(async () => { await investigations.add(id, [gone!.kept.item]); setGone(null); })}/>
      {groups.map(group => <section key={group.id} className="inv-group" aria-label={group.label}><h3>{group.label}<small>{group.items.length}</small></h3><ul>{group.items.map(kept => <InvestigationItemRow key={kept.key} kept={kept} busy={busy} onOpen={() => openItem(kept)} onRemove={() => void act(async () => { await investigations.remove(id, [kept.key]); setGone({ kept, from: id }); })} onNote={note => void act(() => investigations.note(id, kept.key, note))}/>)}</ul></section>)}
      {detail && !groups.length && <div className="inv-empty"><h3>Nothing collected yet</h3><p>Use Add to investigation on a story, a finding, a place, an asset or any record.</p></div>}
    </div>
    <footer className="inv-foot">
      <button type="button" className="ge-btn ge-btn-small" onClick={() => { openWindow('files', 'Unified Files', { collection: 'investigations', investigationId: id }, FILES_SIZE); onLeave(); }}>Organize in Unified Files <ArrowUpRight size={13} aria-hidden="true"/></button>
      <button type="button" className="inv-archive" data-armed={armed} disabled={busy} onBlur={() => setArmed(false)} onClick={() => armed ? void act(async () => { await investigations.archive(id); onGone(); }) : setArmed(true)}><Archive size={13} aria-hidden="true"/>{armed ? 'Archive this investigation' : 'Archive'}</button>
    </footer>
  </>;
}
