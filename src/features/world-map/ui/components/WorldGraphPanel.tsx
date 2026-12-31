import {useTemporaryPanel} from '../useTemporaryPanel';
import { graphValidity } from '../../../../shared/graphValidity';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronUp, MapPin, Network, Scan, X } from 'lucide-react';
import type { GraphWitness } from '../../../../shared/graphHandoff';
import type { WorldGraphOverlay } from '../../runtime/worldGraphOverlay';
import type { WorldGraphArrival } from '../useWorldGraphArrival';
import { recordedPlacesCamera } from '../situationCoverage';
import './worldGraphPanel.css';

type Centre = (frame: {lat:number; lng:number; range:number}) => void;
const plural = (count: number, word: string) => count + ' ' + word + (count === 1 ? '' : 's');

function Witness({ value }: { value: GraphWitness }) {
  return <details>
    <summary>{plural(value.sourceIds.length, 'source')} · {plural(value.originals.length, 'original')}</summary>
    {value.sourceIds.map(pin => <p key={pin.sourceId}>Source <bdi>{pin.sourceId}</bdi> · version <code>{pin.version}</code></p>)}
    {value.originals.map(pin => <p key={pin.originalId}>Original <bdi>{pin.originalId}</bdi> · SHA-256 <code>{pin.sha256}</code></p>)}
  </details>;
}

function RecordName({ row }: { row: WorldGraphOverlay['records'][number] }) {
  return <span><span className="world-graph-index">{row.number}</span> <bdi>{row.record.title}</bdi></span>;
}

export function WorldGraphPanel({ state, onCentre }: { state: WorldGraphArrival; onCentre?: Centre }) {
  const { arrival, view, pick, lines } = state;
  const [open, setOpen] = useState(true);
  const [kind, setKind] = useState<'records' | 'connections'>('records');
  const [query, setQuery] = useState('');
  const [site, setSite] = useState<number>();
  const panel = useTemporaryPanel();
  const toggle = useRef<HTMLButtonElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const ready = !!view && !!lines;
  const page = lines?.page ?? 0;
  useEffect(() => {
    // The complete list is installed even without the SDK. Never acknowledge
    // the request, the preview, or a rejected projection.
    if (ready) arrival.acknowledge();
  }, [ready, arrival.acknowledge, view]);
  useLayoutEffect(() => {
    if (!pick) return;
    setSite(pick.index);
    setOpen(true);
    setKind('records');
    setQuery('');
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [pick]);
  const fold = () => {
    setOpen(false);
    if (scroll.current) scroll.current.scrollTop = 0;
    toggle.current?.focus({ preventScroll: true });
  };
  const framePlaces = (points: readonly {lat:number;lng:number}[]) => {
    const pose=recordedPlacesCamera(points);
    if (!pose || !onCentre) return;
    fold();
    onCentre(pose);
  };
  const matches = (...parts: string[]) => parts.some(part => part.toLowerCase().includes(query.trim().toLowerCase()));
  const rows = view?.records.filter(({ record, site: place }) => (site === undefined || place?.index === site)
    && matches(record.objectId, record.title, record.kind, record.reviewStatus)) ?? [];
  const links = view?.links.filter(({ edge, from, to }) => (site === undefined || from.site?.index === site || to.site?.index === site)
    && matches(edge.relationId, edge.relationType, edge.label, edge.status, edge.sourceObjectId, edge.targetObjectId,
      from.record.title, to.record.title)) ?? [];
  const resultCount = kind === 'records' ? rows.length : links.length;
  const drawn = state.scene?.strokes ?? [];
  return <aside aria-label="Temporary Neural Map selection" className="world-map-glass world-graph-panel" ref={panel}
    data-folded={!open} onKeyDown={event => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      if (query) setQuery('');
      else if (open) fold();
      else arrival.remove();
    }}>
    <header>
      <button type="button" ref={toggle} aria-expanded={open} onClick={() => open ? fold() : setOpen(true)}>
        <Network size={16}/> Neural Map · Temporary {open ? <ChevronUp size={15}/> : <ChevronDown size={15}/>}
      </button>
      {arrival.canReturn && <button className="world-graph-return" type="button" onClick={arrival.returnToOrigin}
        aria-label="Return to Neural Map" title="Return to Neural Map"><ArrowLeft size={14}/> Return</button>}
      <button type="button" aria-label="Remove temporary selection" title="Remove temporary selection" onClick={arrival.remove}><X size={16}/></button>
    </header>
    {open && <div className="world-graph-list" ref={scroll}>
      {!arrival.canReturn && <p>The original Neural Map view is unavailable.</p>}
      {!view || !lines ? <p role="status">{arrival.status === 'loading' ? 'Checking this selection…'
        : 'This selection is unavailable. Check it again in Neural Map.'}</p> : <>
        <div className="world-graph-summary">
          <div><strong>{view.placed} of {view.records.length} records located</strong>
            <span>{plural(view.sites.length,'place')}</span>
          </div>
          <div className="world-graph-share" aria-hidden="true">
            <i style={{width:(100*view.placed/view.records.length)+'%'}}/>
          </div>
          {state.scene && view.sites.length>0 && onCentre &&
            <button type="button" onClick={()=>framePlaces(view.sites.map(site=>site.point))}>
              <Scan size={15}/> {view.sites.length===1?'Fit place':'Fit places'}
            </button>}
        </div>
        <p role="status" className="world-graph-line-status">
          {!state.scene ? 'List only while the globe is unavailable.'
            : view.strokes.length ? (drawn.length===view.strokes.length ? plural(drawn.length,'line')+' on the globe'
              : drawn.length+' of '+view.strokes.length+' lines on the globe')+' · '+
              plural(drawn.reduce((sum,line)=>sum+line.count,0),'connection')
            : !view.links.length ? 'No connections in this selection.'
            : view.coincident===view.links.length ? 'All connections share a place.'
            : view.missing===view.links.length ? plural(view.links.length,'connection')+(view.links.length===1?' has':' have')+' missing coordinates.'
            : 'No connections between mapped places.'}
        </p>
        {state.scene && lines.pages > 1 && <button type="button" onClick={() => state.setPage((page + 1) % lines.pages)}>
          Line group {page + 1} of {lines.pages} · Show {page ? 'first' : 'next'} group
        </button>}
        <details>
          <summary>{view.graph.scope === 'investigative' ? 'Investigative' : 'Factual'} · Selection details</summary>
          <p>{plural(view.links.length, 'connection')} · {view.missing} missing a place · {view.coincident} at one place</p>
          <p>Recorded coordinates only. Lines connect places. Read direction and review status below. The map timeline does not change this selection.</p>
          <p>Checked {view.graph.resolvedAt} · graph revision {view.graph.graphRevision}</p>
          {view.graph.expiresAt && <p>Available until {view.graph.expiresAt}</p>}
          <p>Read policy <code>{view.graph.policyFingerprint}</code></p>
          <p>Selection proof <code>{view.graph.proofDigest}</code></p>
        </details>
        {site !== undefined && <button type="button" onClick={() => setSite(undefined)}>Place {site + 1} · Show all places</button>}
        <div className="world-graph-tabs">
          <button type="button" aria-pressed={kind === 'records'} onClick={() => setKind('records')}>Records · {rows.length}</button>
          <button type="button" aria-pressed={kind === 'connections'} onClick={() => setKind('connections')}>Connections · {links.length}</button>
        </div>
        <input type="search" autoComplete="off" spellCheck={false} aria-label="Filter the selection by name, ID or status"
          placeholder="Name, ID or status" value={query} onChange={event => setQuery(event.target.value)}/>
        {!resultCount && <p role="status">{query.trim()?'No matches in this view':'No '+kind+' in this selection.'}</p>}
        {kind === 'records' ? rows.map(row => {
          const { record, site: place } = row, location = record.location;
          return <article key={record.objectId} className="world-graph-record">
            <div className="world-graph-place">
              <strong><RecordName row={row}/></strong>
              <span>{location && place
                ? Math.abs(location.lat).toFixed(3) + (location.lat<0?'° S':'° N') + ', ' + Math.abs(location.lng).toFixed(3) + (location.lng<0?'° W':'° E')
                : 'No recorded place'}</span>
            </div>
            {state.scene && location && onCentre && <button type="button" aria-label="Center here"
              title={'Center on '+record.title} onClick={() => framePlaces([location])}>
              <MapPin size={14}/> Center</button>}
            <details>
              <summary>Evidence · revision {record.revision}</summary>
              <p className="world-graph-meta">{[record.kind,record.reviewStatus,record.epistemicClass].map(label=>label.replaceAll('_',' ')).join(' · ')}</p>
              {place && <p>Place {place.index+1}</p>}
              <p><bdi>{record.objectId}</bdi>{record.subtype && ' · ' + record.subtype}</p>
              {location && <p>Recorded coordinates · {location.lat}, {location.lng}</p>}
              <Witness value={record}/>
            </details>
          </article>;
        }) : links.map(({ edge, from, to, stroke }) => <article key={edge.relationId}>
          <strong><RecordName row={from}/> {edge.direction === 'directed' ? '→' : '↔'} <RecordName row={to}/></strong>
          <p><bdi>{edge.label}</bdi> · {edge.direction} · {edge.status}</p>
          <p>{edge.epistemicStatus} · {edge.validationStatus} · {edge.basis}</p>
          <p>{!stroke ? from.site && to.site ? 'Same place' : 'Missing place'
            : 'Line ' + (stroke.index + 1) + ' · ' + plural(stroke.count, 'connection') +
              (lines.pages > 1 ? ' · group ' + (Math.floor(stroke.index / lines.size) + 1) : '')}</p>
          <details>
            <summary>Evidence · revision {edge.revision}</summary>
            <p><bdi>{edge.relationId}</bdi> · {edge.relationType}{edge.scheme && ' · ' + edge.scheme}</p>
            <p><bdi>{edge.sourceObjectId}</bdi> {edge.direction === 'directed' ? '→' : '↔'} <bdi>{edge.targetObjectId}</bdi></p>
            <p>{graphValidity(edge)}</p>
            <Witness value={edge}/>
          </details>
        </article>)}
      </>}
    </div>}
  </aside>;
}
