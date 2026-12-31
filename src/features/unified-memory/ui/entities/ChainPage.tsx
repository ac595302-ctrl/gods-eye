import React, { useEffect, useMemo, useRef, useState } from 'react';
import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import { memoryRecordType, MEMORY_RECORD_TYPES } from '../../../../shared/memoryRecordPresentation';
import type { MemoryRecord } from '../../../../platform/memory/server/recordDetail';
import { addStep, findEvents, readEvent, readEventDates, removeStep, setStep, type LinkedRecord } from './chainClient';
import { ArrowLeft, CalendarDays, Check, ChevronDown, ChevronUp, Layers } from 'lucide-react';
import { spanWords, type ChainPicture, type ChainUnit } from './chainGroups';
import { chainFindings, dateWords, plainDates, REVIEW_TEXT, REVIEW_WORD, STATEMENTS, statedRelation, STEP_BACK, STEP_TEXT, STEP_WORD, whenWords, type Chain, type ChainEdge, type ChainNode } from './chainModel';

/** What the page beside the drawing is about: an event, a step, a path, or (empty) the whole chain. */
export type ChainPlace = { node?: string; edge?: string; path?: number; group?: string; adding?: boolean };
/** What a person does with groups, and the events they pick for a new one (null: not picking). */
export type Grouping = { open: ReadonlySet<string>; toggle: (id: string) => void; picked: string[] | null; pick: (id: string) => void; make: (label: string) => void; stop: () => void; takeOut: (group: string, id: string) => void; undo: (group: string) => void };
type Shared = { picture: ChainPicture; grouping: Grouping; chain: Chain; nodes: Map<string, ChainNode>; place: ChainPlace; choose: (place: ChainPlace) => void; centre: (id: string) => void; openRecord: (id: string) => void; changed: () => Promise<void> };
type Notice = { text: string; undo?: () => Promise<unknown> };
const count = (value: number, one: string, many = one + 's') => `${value} ${value === 1 ? one : many}`;

export default function ChainPage(props: Shared) {
  const { chain, nodes, place, changed, choose } = props;
  const [notice, setNotice] = useState<Notice | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const edge = place.edge ? chain.edges.find(item => item.id === place.edge) : undefined, node = place.node ? nodes.get(place.node) : undefined;
  // The message belongs to the place it was given at; the next choice of the person ends it.
  const follows = useRef(false);
  useEffect(() => { setError(''); if (follows.current) follows.current = false; else setNotice(null); }, [place]);
  const go = (next: ChainPlace) => { follows.current = true; choose(next); };
  const run = async (work: () => Promise<unknown>, done: Notice | null) => {
    setBusy(true); setError('');
    try { await work(); setNotice(done); await changed(); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Nothing was changed.'); } finally { setBusy(false); }
  };
  return <>
    {(notice || error) && <p className="ec-notice" role={error ? 'alert' : 'status'}>{error || notice!.text}{!error && notice?.undo && <button type="button" className="ec-link" disabled={busy} onClick={() => void run(notice.undo!, { text: 'Taken back.' })}>Undo</button>}</p>}
    {place.adding && node ? <AddStep {...props} node={node} busy={busy} run={run} go={go} />
      : edge ? <StepPage {...props} key={edge.id} edge={edge} busy={busy} run={run} leave={() => go({})} />
      : <><ChainList {...props} /><WholeChain {...props} /></>}
  </>;
}

const WHY = { 'part-of': 'Together because their records say that they are parts of one larger event.', 'place-week': 'Together because they share the place and the week.', own: 'You put these events together.' };
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** One recorded step as a row: what it says from this side, how sure it is, and the other event. */
function StepRows({ edges, side, nodes, choose }: { edges: ChainEdge[]; side: (id: string) => boolean; nodes: Map<string, ChainNode>; choose: (place: ChainPlace) => void }) {
  if (!edges.length) return null;
  return <ul className="ec-rows ec-stepped">{edges.map(edge => { const out = side(edge.from), both = out && side(edge.to), word = out ? STEP_WORD[edge.relationType] || edge.relationType.replace(/_/g, ' ') : STEP_BACK[edge.relationType] || 'from';
    return <li key={edge.id}><button type="button" onClick={() => choose({ edge: edge.id })}><span>{capital(word)}, {REVIEW_WORD[edge.review]}</span><strong>{both ? `${nodes.get(edge.from)?.label} → ${nodes.get(edge.to)?.label}` : nodes.get(out ? edge.to : edge.from)?.label || 'An event'}</strong></button></li>; })}</ul>;
}

/** Every event of the chain in the order of time. The chosen one opens where it stands, and the drawing shows its lines. */
function ChainList(props: Shared) {
  const { picture, grouping, chain, place, choose } = props, { open, picked } = grouping, root = useRef<HTMLElement>(null), [name, setName] = useState('');
  // The chosen row comes into view in its own scroller; the drawing never moves away for it.
  useEffect(() => {
    const row = root.current?.querySelector<HTMLElement>('[data-chosen] > .ec-row'), side = root.current?.closest<HTMLElement>('.ec-page'); if (!row || !side || side.scrollHeight <= side.clientHeight + 1) return;
    const at = row.getBoundingClientRect(), view = side.getBoundingClientRect(); if (at.top < view.top + 24) side.scrollTop += at.top - view.top - 24; else if (at.bottom > view.bottom - 90) side.scrollTop += at.top - view.top - 90;
  }, [place.node, place.group]);
  const eventRow = (node: ChainNode, inside = false) => { const on = place.node === node.id, mark = picked?.includes(node.id), fixed = Boolean(picked) && node.id === chain.subject.id;
    return <li key={node.id} data-chosen={on || undefined}><button type="button" className="ec-row" data-inside={inside || undefined} disabled={fixed} aria-pressed={picked ? mark : undefined} aria-expanded={picked ? undefined : on} onClick={() => picked ? grouping.pick(node.id) : choose(on ? {} : { node: node.id })}>
      {picked ? <i className="ec-pick" data-on={mark || undefined}>{mark && <Check size={12} aria-hidden="true" />}</i> : inside ? <i /> : <CalendarDays size={16} aria-hidden="true" />}<span><strong>{node.label}</strong><small>{whenWords(node)}{fixed ? ', the centre stands alone' : ''}</small></span></button>
      {on && !picked && <div className="ec-in"><EventPage {...props} key={node.id} node={node} /></div>}</li>; };
  const groupRow = (unit: ChainUnit) => { const on = place.group === unit.id, shown = open.has(unit.id) || unit.nodes.some(node => node.id === place.node);
    return <li key={unit.id} data-chosen={on || undefined}><button type="button" className="ec-row" aria-expanded={on} onClick={() => choose(on ? {} : { group: unit.id })}><Layers size={16} aria-hidden="true" /><span><strong>{unit.group!.label}</strong><small>{spanWords(unit.nodes)}, {count(unit.nodes.length, 'event')}</small></span>{on ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}</button>
      {on && <div className="ec-in"><GroupPage {...props} unit={unit} /></div>}
      {!on && shown && <ul className="ec-list">{unit.nodes.map(node => eventRow(node, true))}</ul>}</li>; };
  return <section ref={root} aria-label="Events in order of time">
    {picked ? <form className="ec-making" aria-label="Group events" onSubmit={event => { event.preventDefault(); if (picked.length > 1) { grouping.make(name); setName(''); } }}><h3>Choose the events that belong together</h3>
      <label><span>Name of the group</span><span className="ge-field"><input value={name} maxLength={80} onChange={event => setName(event.target.value)} placeholder={picked.length ? props.nodes.get(picked[0])?.label : ''} /></span></label>
      <div className="ec-buttons"><button type="submit" className="ge-btn ge-btn-primary" disabled={picked.length < 2}>{picked.length > 1 ? `Group ${picked.length} events` : 'Choose two or more'}</button><button type="button" className="ge-btn" onClick={grouping.stop}>Cancel</button></div></form>
      : <h3>In order of time</h3>}
    <ul className="ec-list">{picked ? picture.units.flatMap(unit => unit.nodes).map(node => eventRow(node)) : picture.units.map(unit => unit.group ? groupRow(unit) : eventRow(unit.nodes[0]))}</ul>
  </section>;
}

function GroupPage({ unit, picture, nodes, choose, grouping, chain }: Shared & { unit: ChainUnit }) {
  const [taking, setTaking] = useState(false), ids = new Set(unit.nodes.map(node => node.id)), open = grouping.open.has(unit.id), outside = chain.edges.filter(edge => ids.has(edge.from) !== ids.has(edge.to)), inside = picture.inside.get(unit.id) || [];
  return <section aria-label="Group">
    <ul className="ec-names">{unit.nodes.map(node => <li key={node.id}><button type="button" aria-label={taking ? `Take “${node.label}” out of the group` : node.label} onClick={() => taking ? grouping.takeOut(unit.id, node.id) : choose({ node: node.id })}><strong>{node.label}</strong><span>{taking ? 'Take out' : whenWords(node)}</span></button></li>)}</ul>
    <p className="ec-quiet">{WHY[unit.group!.why]} A group changes this picture only; every event stays its own record.</p>
    <div className="ec-buttons"><button type="button" className="ge-btn ge-btn-small" onClick={() => grouping.toggle(unit.id)}>{open ? 'Close in the drawing' : 'Open in the drawing'}</button>
      <button type="button" className="ge-btn ge-btn-small" aria-pressed={taking} onClick={() => setTaking(value => !value)}>{taking ? 'Done' : 'Take one out'}</button><button type="button" className="ge-btn ge-btn-small" onClick={() => grouping.undo(unit.id)}>Undo the group</button></div>
    {outside.length > 0 && <><h4>Steps</h4><StepRows edges={outside} side={id => ids.has(id)} nodes={nodes} choose={choose} /></>}
    {inside.length > 0 && <><h4>Steps inside the group</h4><StepRows edges={inside} side={id => ids.has(id)} nodes={nodes} choose={choose} /></>}
  </section>;
}

/** What does not fit, then the ways through the chain. */
function WholeChain({ chain, nodes, place, choose }: Shared) {
  const findings = useMemo(() => chainFindings(chain), [chain]);
  const names = (ids: string[]) => ids.map(id => nodes.get(id)?.label || 'An event').join(' → ');
  return <>
    {findings.length > 0 && <section aria-label="What does not fit"><h3>What does not fit</h3>
      <ul className="ec-rows">{findings.map((item, index) => <li key={index}><button type="button" data-kind={item.kind} onClick={() => choose(item.edge ? { edge: item.edge } : { node: item.node })}><strong>{item.title}</strong><span>{item.text}</span></button></li>)}</ul>
    </section>}
    {chain.paths.length > 0 && <section aria-label="Paths"><h3>Paths</h3>
      <ul className="ec-rows">{chain.paths.slice(0, 12).map((path, index) => <li key={path.edgeIds.join()}><button type="button" aria-pressed={place.path === index} onClick={() => choose(place.path === index ? {} : { path: index })}>
        <strong>{names(path.nodeIds)}</strong><span>{path.edgeIds.length > 1 ? `${path.edgeIds.length} steps, the weakest one is a ` : ''}{path.edgeIds.length > 1 ? ({ reviewed: 'confirmed step', reported: 'reported step', inferred: 'inference', hypothesized: 'hypothesis', disputed: 'disputed step' })[path.weakest] : REVIEW_TEXT[path.weakest]}</span></button></li>)}</ul>
      <p className="ec-quiet">A path is as certain as its weakest step.</p>
    </section>}
    {(chain.truncated.nodes || chain.truncated.edges) && <p className="ec-quiet">More steps are recorded than this view reads. Centre the chain on an event to continue from there.</p>}
  </>;
}

function StepPage({ chain, nodes, edge, busy, run, leave, choose }: Shared & { edge: ChainEdge; busy: boolean; run: (work: () => Promise<unknown>, done: Notice | null) => Promise<void>; leave: () => void }) {
  const from = nodes.get(edge.from), to = nodes.get(edge.to), before = { status: edge.status || 'draft', epistemicStatus: edge.epistemicStatus || 'provisional' };
  const wrong = chain.gaps.filter(gap => gap.edgeId === edge.id && ['time-conflict', 'missing-step'].includes(gap.kind));
  const decide = (state: { status?: string; epistemicStatus?: string }, decision: string, text: string) => run(() => setStep(edge.id, state, decision), { text, undo: () => setStep(edge.id, before, 'taken back') });
  return <section aria-label="Step">
    <button type="button" className="ec-back" onClick={() => choose({})}><ArrowLeft size={14} aria-hidden="true" />All events</button>
    <p className="ec-kind">{{ causal: 'Cause', dependency: 'Dependency', sequence: 'Order in time' }[edge.edgeClass]} · {REVIEW_TEXT[edge.review]}</p>
    <h3><button type="button" onClick={() => choose({ node: edge.from })}>{from?.label || 'An event'}</button> <span>{STEP_TEXT[edge.relationType] || edge.relationType.replace(/_/g, ' ')}</span> <button type="button" onClick={() => choose({ node: edge.to })}>{to?.label || 'An event'}</button></h3>
    <div className="ec-buttons">
      {edge.review !== 'reviewed' && <button type="button" className="ge-btn" disabled={busy} onClick={() => void decide({ status: 'verified', epistemicStatus: 'operator_confirmed' }, 'confirmed', 'Confirmed.')}>Confirm</button>}
      {edge.review !== 'disputed' && <button type="button" className="ge-btn" disabled={busy} onClick={() => void decide({ epistemicStatus: 'disputed' }, 'disputed', 'Marked as disputed.')}>Dispute</button>}
      <button type="button" className="ge-btn" disabled={busy} onClick={() => { void decide({ status: 'rejected' }, 'removed', 'Taken out of the chain.').then(leave); }}>Remove</button>
    </div>
    {wrong.map((gap, index) => <p key={index} className="ec-wrong">{plainDates(gap.text)}</p>)}
    {edge.edgeClass === 'causal' && <><h4>How</h4><p>{edge.mechanism || 'No source says how this happened.'}</p></>}
    {edge.namedAlternatives.length > 0 && <><h4>Other explanations the source names</h4><p>{edge.namedAlternatives.join('; ')}</p></>}
    <h4>Evidence</h4>
    {edge.sources.length ? edge.sources.map(source => <figure key={source.sourceId}><blockquote>{source.excerpts[0] || 'No passage was kept.'}</blockquote><figcaption>{source.title}</figcaption></figure>) : <p>No kept source supports this step.</p>}
    {(edge.sources.length > 1 || edge.withdrawnSources > 0) && <p className="ec-quiet">{count(edge.sources.length, 'source')}{edge.independentSources < edge.sources.length ? `, ${edge.independentSources} independent` : ''}{edge.withdrawnSources ? `, ${edge.withdrawnSources} withdrawn and not shown` : ''}</p>}
  </section>;
}

function EventPage({ chain, nodes, node, choose, centre, openRecord }: Shared & { node: ChainNode }) {
  const [record, setRecord] = useState<MemoryRecord | null | 'failed'>(null), [dates, setDates] = useState<Record<string, string>>({}), [datesFailed, setDatesFailed] = useState(false);
  useEffect(() => { const owner = new AbortController(); readEvent(node.id, owner.signal).then(setRecord).catch(() => { if (!owner.signal.aborted) setRecord('failed'); }); return () => owner.abort(); }, [node.id]);
  const read = record && record !== 'failed' ? record : null, links = read?.hierarchy;
  const inside = useMemo(() => (links?.children.links || []).map(link => ({ id: link.childId, label: link.childLabel })), [links]);
  const parents = (links?.parents.links || []).map(link => ({ id: link.parentId, label: link.parentLabel }));
  useEffect(() => { if (!inside.length) return; const owner = new AbortController(); readEventDates(inside.map(item => item.id), owner.signal).then(value => { setDates(value); setDatesFailed(false); }).catch(() => { if (!owner.signal.aborted) setDatesFailed(true); }); return () => owner.abort(); }, [inside]);
  const ordered = [...inside].sort((a, b) => (dates[a.id] || '~').localeCompare(dates[b.id] || '~') || a.label.localeCompare(b.label));
  const rivals = chain.explanations.find(item => item.effectId === node.id)?.edgeIds.map(id => chain.edges.find(edge => edge.id === id)!).filter(Boolean) || [], steps = chain.edges.filter(edge => (edge.from === node.id || edge.to === node.id) && !rivals.includes(edge));
  // Who and where: the people, organisations and places the record itself is linked to.
  const who = (read?.neighbours || []).filter(item => item.id !== node.id && ['person', 'organization', 'place'].includes(memoryRecordType(item)) && !nodes.has(item.id)).slice(0, 8);
  return <section aria-label="Event">
    {node.time.basis === 'publication' && <p className="ec-kind">The date is the day of the report.</p>}
    {steps.length > 0 && <StepRows edges={steps} side={id => id === node.id} nodes={nodes} choose={choose} />}
    <div className="ec-buttons">
      {node.id !== chain.subject.id && <button type="button" className="ge-btn" onClick={() => centre(node.id)}>Centre the chain here</button>}
      <button type="button" className="ge-btn" onClick={() => choose({ node: node.id, adding: true })}>Add a step</button>
      <button type="button" className="ge-btn" onClick={() => openRecord(node.id)}>Open record and sources</button>
    </div>
    {node.challenges.length > 0 && <p className="ec-wrong">Challenged by {node.challenges.map(item => item.otherLabel).join('; ')}</p>}
    {rivals.length > 0 && <><h4>{count(rivals.length, 'explanation')}{rivals.some(edge => edge.review === 'reviewed') ? '' : ', none of them confirmed'}</h4>
      <ul className="ec-rows">{rivals.map(edge => { const cause = nodes.get(edge.from), late = chain.gaps.some(gap => gap.edgeId === edge.id && gap.kind === 'time-conflict');
        return <li key={edge.id}><button type="button" onClick={() => choose({ edge: edge.id })}><strong>{cause?.label || 'An event'}</strong><span>{[REVIEW_WORD[edge.review], count(edge.sources.length, 'source'), edge.mechanism ? 'the source says how' : 'nobody says how', late ? 'dated after this event' : whenWords(cause)].join(', ')}</span></button></li>; })}</ul></>}
    {!record && <LoadingSkeleton label="Reading the event" shape="lines" />}
    {read?.object.description && read.object.description !== node.label && <p>{read.object.description}</p>}
    {ordered.length > 0 && <><h4>Inside this event</h4>{datesFailed && <p className="ec-quiet" role="status">The dates could not be read, so these are in name order.</p>}<Names items={ordered} word={id => dateWords(dates[id]?.slice(0, 10))} pick={id => nodes.has(id) ? choose({ node: id }) : centre(id)} /></>}
    {parents.length > 0 && <><h4>Part of</h4><Names items={parents} pick={id => nodes.has(id) ? choose({ node: id }) : centre(id)} /></>}
    {who.length > 0 && <><h4>People and places</h4><Names items={who.map(item => ({ id: item.id, label: item.displayLabel }))} word={id => MEMORY_RECORD_TYPES[memoryRecordType(who.find(item => item.id === id)!)].label} pick={openRecord} /></>}
  </section>;
}
const Names = ({ items, word, pick }: { items: LinkedRecord[]; word?: (id: string) => string; pick: (id: string) => void }) =>
  <ul className="ec-names">{items.map(item => <li key={item.id}><button type="button" onClick={() => pick(item.id)}><strong>{item.label}</strong>{word?.(item.id) ? <span>{word(item.id)}</span> : null}</button></li>)}</ul>;

/** A person states a step: the open event, how it stands to another one, and that event from Memory. */
function AddStep({ node, nodes, chain, busy, run, go, choose }: Shared & { node: ChainNode; busy: boolean; go: (place: ChainPlace) => void; run: (work: () => Promise<unknown>, done: Notice | null) => Promise<void> }) {
  const [statement, setStatement] = useState(0), [query, setQuery] = useState(''), [other, setOther] = useState<LinkedRecord | null>(null), [how, setHow] = useState('');
  const [found, setFound] = useState<LinkedRecord[] | null>(null), [failed, setFailed] = useState('');
  useEffect(() => {
    const words = query.trim(); if (words.length < 2 || other) { setFound(null); return; }
    const owner = new AbortController(), timer = window.setTimeout(() => findEvents(words, owner.signal).then(value => { setFound(value.filter(item => item.id !== node.id)); setFailed(''); }).catch(() => { if (!owner.signal.aborted) setFailed('The search did not answer.'); }), 220);
    return () => { window.clearTimeout(timer); owner.abort(); };
  }, [query, other, node.id]);
  const near = [...nodes.values()].filter(item => item.id !== node.id).slice(0, 6), choices = found || (query.trim().length < 2 ? near.map(item => ({ id: item.id, label: item.label })) : []);
  const chosen = STATEMENTS[statement], causal = !['precedes', 'depends_on'].includes(chosen.value);
  const relation = other && statedRelation(node.id, other.id, chosen);
  const known = relation && chain.edges.some(edge => edge.relationType === relation.relationType && [edge.from, edge.to].includes(node.id) && [edge.from, edge.to].includes(other!.id) && edge.from === (chosen.other === 'from' ? other!.id : node.id));
  const add = async () => { let id = ''; await run(async () => { id = await addStep(relation!, causal ? how.trim() : ''); }, { text: 'Step added.', undo: () => removeStep(id) }); if (id) go({ edge: id }); };
  return <form className="ec-add" aria-label="Add a step" onSubmit={event => { event.preventDefault(); if (relation && !known) void add(); }}>
    <h3>{node.label}</h3>
    <label><span>How it stands to the other event</span><select value={statement} onChange={event => setStatement(Number(event.target.value))}>{STATEMENTS.map((item, index) => <option key={index} value={index}>{item.label}</option>)}</select></label>
    {other ? <div className="ec-chosen"><strong>{other.label}</strong><button type="button" className="ec-link" onClick={() => setOther(null)}>Change</button></div>
      : <><label><span>The other event</span><span className="ge-field"><input autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder="Search the events in Memory" /></span></label>
        {choices.length > 0 ? <Names items={choices} pick={id => setOther(choices.find(item => item.id === id)!)} /> : query.trim().length > 1 && (found || failed) ? <p className="ec-quiet">{failed || 'No event in Memory has these words.'}</p> : null}</>}
    {other && causal && <label><span>How it happened, if you know</span><span className="ge-field"><textarea rows={3} value={how} onChange={event => setHow(event.target.value)} /></span></label>}
    {known && <p className="ec-quiet">This step is already in the chain.</p>}
    <div className="ec-buttons"><button type="submit" className="ge-btn ge-btn-primary" disabled={!relation || known || busy}>Add step</button><button type="button" className="ge-btn" onClick={() => choose({ node: node.id })}>Cancel</button></div>
  </form>;
}
