import { graphValidity } from '../../../shared/graphValidity';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, ChevronLeft, ChevronRight, Network, X } from 'lucide-react';
import type { GraphWitness } from '../../../shared/graphHandoff';
import { useGraphConsumer } from '../../unified-memory/runtime/graphConsumerArrival';
import { intelGraphContext, intelGraphRows, type IntelGraph } from './intelGraphSelection';
import './intelGraphContext.css';

type Arrival = NonNullable<ReturnType<typeof useGraphConsumer>>;
const plural = (n: number, word: string) => n + ' ' + word + (n === 1 ? '' : 's');

function Evidence({ item }: { item: GraphWitness }) {
  const [reading, setReading] = useState(false);
  return <details onToggle={event => setReading(event.currentTarget.open)}>
    <summary>Evidence · revision {item.revision} · {plural(item.sourceIds.length, 'source')} · {plural(item.originals.length, 'original')}</summary>
    {reading && <>
      {item.sourceIds.map(pin => <p key={pin.sourceId}>Source <bdi>{pin.sourceId}</bdi> · version <code>{pin.version}</code></p>)}
      {item.originals.map(pin => <p key={pin.originalId}>Original <bdi>{pin.originalId}</bdi> · SHA-256 <code>{pin.sha256}</code></p>)}
    </>}
  </details>;
}

function Entry({ row }: { row: IntelGraph['rows'][number] }) {
  if (row.kind === 'record') {
    const { number, record } = row.item;
    return <article>
      <h3>#{number} <bdi>{record.title}</bdi></h3>
      <p>{record.kind}{record.subtype && ' · ' + record.subtype} · {record.reviewStatus} · {record.epistemicClass}</p>
      <p>Record <bdi>{record.objectId}</bdi></p>
      <Evidence item={record}/>
    </article>;
  }
  const { edge, from, to } = row;
  return <article>
    <h3>#{from.number} <bdi>{from.record.title}</bdi> {edge.direction === 'directed' ? '→' : '↔'} #{to.number} <bdi>{to.record.title}</bdi></h3>
    <p><strong>{edge.label}</strong> · {edge.direction} · {edge.status} · {edge.epistemicStatus} · {edge.validationStatus}</p>
    <p>Connection <bdi>{edge.relationId}</bdi> · {edge.relationType}{edge.scheme && ' · ' + edge.scheme} · {edge.basis}</p>
    <p><bdi>{edge.sourceObjectId}</bdi> {edge.direction === 'directed' ? '→' : '↔'} <bdi>{edge.targetObjectId}</bdi></p>
    {(edge.validFrom || edge.validTo) && <p>{graphValidity(edge)}</p>}
    <Evidence item={edge}/>
  </article>;
}

function Inspector({ view }: { view: IntelGraph }) {
  const [kind, setKind] = useState<'record' | 'connection'>('record');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const { graph } = view;
  const result = useMemo(() => intelGraphRows(view, kind, query, page), [view, kind, query, page]);
  const results = useRef<HTMLDivElement>(null);
  const move = (next: number) => {
    setPage(next);
    if (results.current) results.current.scrollTop = 0;
  };
  return <>
    <div className="intel-graph-tools">
      <button type="button" aria-pressed={kind === 'record'} onClick={() => { setKind('record'); move(0); }}>Records · {graph.items.length}</button>
      <button type="button" aria-pressed={kind === 'connection'} onClick={() => { setKind('connection'); move(0); }}>Connections · {graph.relations.length}</button>
      <input type="search" value={query} autoComplete="off" spellCheck={false} aria-label="Filter Neural Map selection"
        placeholder="Name, source, ID or status" onChange={event => { setQuery(event.target.value); move(0); }}/>
      <span role="status">{result.count ? (result.start + 1) + '–' + (result.start + result.rows.length) + ' of ' + result.count : 'No matches'}</span>
      {result.pages > 1 && <div className="intel-graph-pager">
        <button type="button" aria-label="Previous results" disabled={!result.index} onClick={() => move(result.index - 1)}><ChevronLeft size={16}/></button>
        <button type="button" aria-label="Next results" disabled={result.index + 1 === result.pages} onClick={() => move(result.index + 1)}><ChevronRight size={16}/></button>
      </div>}
    </div>
    <div className="intel-graph-results" ref={results} tabIndex={0} role="region" aria-label="Selection evidence">
      <details>
        <summary>{graph.scope === 'investigative' ? 'Investigative' : 'Factual'} · Checked {graph.resolvedAt}</summary>
        <p>Graph revision {graph.graphRevision}{graph.expiresAt ? ' · access expires ' + graph.expiresAt : ''}</p>
        <p>Read policy <code>{graph.policyFingerprint}</code></p>
        <p>Selection proof <code>{graph.proofDigest}</code></p>
      </details>
      {result.rows.map(row => <Entry key={row.kind === 'record' ? 'r:' + row.item.record.objectId : 'c:' + row.edge.relationId} row={row}/>)}
      {!result.count && <p>{query ? 'Try another name, source or ID.' : 'No connections were selected.'}</p>}
    </div>
  </>;
}

/** A display reader alongside Intel Search. It has no ResearchPanel callbacks. */
export function IntelGraphReader({ arrival }: { arrival: Arrival }) {
  const { graph, status, acknowledge, canReturn, returnToOrigin, remove } = arrival;
  const view = useMemo(() => status === 'ready' && graph ? intelGraphContext(graph, Date.now(), arrival.ephemeral) : null, [status, graph, arrival.ephemeral]);
  const accepted = useRef(false), toggle = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const expanded = !!view && open;
  useEffect(() => {
    if (!view) return;
    acknowledge();
    accepted.current = true;
  }, [view, acknowledge]);
  const close = () => { setOpen(false); toggle.current?.focus({ preventScroll: true }); };
  const hint = view && arrival.ephemeral ? 'Temporary operator assertions. View only. Excluded from chat and AI requests.'
    : view ? 'Accepted for viewing only. Excluded from chat and AI requests.'
    : status === 'loading' ? 'Checking access to the selection…'
    : accepted.current ? 'Selection withdrawn. Check it again in Neural Map.'
    : 'Selection unavailable. Check it again in Neural Map.';
  return <section className="intel-graph-context ge-side-surface" aria-label="Neural Map selection" data-expanded={expanded}
    onKeyDown={event => {
      if (event.key === 'Escape' && expanded) { event.preventDefault(); event.stopPropagation(); close(); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && expanded) {
        event.preventDefault(); event.stopPropagation();
        event.currentTarget.querySelector('input')?.focus();
      }
    }}>
    <header>
      <Network size={18} aria-hidden="true"/>
      <div role="status">
        <strong>Neural Map{view && ' · ' + plural(view.graph.items.length, 'record') + ' · ' + plural(view.graph.relations.length, 'connection')}</strong>
        <p>{hint}</p>
      </div>
      <nav aria-label="Neural Map actions">
        {view && <button type="button" ref={toggle} aria-expanded={expanded} onClick={() => expanded ? close() : setOpen(true)}>
          <BookOpen size={15}/>{expanded ? 'Back to Intel Search' : 'Inspect'}</button>}
        {canReturn && <button type="button" onClick={returnToOrigin}><ArrowLeft size={15}/> Neural Map</button>}
        <button type="button" onClick={remove}><X size={15}/> Remove</button>
      </nav>
    </header>
    {expanded && view && <Inspector key={view.graph.proofDigest} view={view}/>}
  </section>;
}

export default function IntelGraphContext({ ticket }: { ticket: string }) {
  const arrival = useGraphConsumer(ticket, 'intel-search');
  return arrival && <IntelGraphReader arrival={arrival}/>;
}
