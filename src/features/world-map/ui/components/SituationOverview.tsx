import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { History, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Layers, LocateFixed, Minus, Radar } from 'lucide-react';
import { selectSituationReports, type SituationReport, type SituationReportKind } from '../situationReports';
import type { NewsGeoPoint } from '../../runtime/geographic-data/newsGeoExtraction';
import { useMapObstruction } from '../mapLane';
import { briefingLayers } from '../situationLayers';
import { MAP_LAYERS } from '../layerRegistry';
import { mapLayerSymbol } from '../mapLayerSymbol';
import type { SituationContext } from '../useSituationCoverage';
import type { SituationTracking, WatchedScene } from './Situation';
import MapLayerGlyph from './MapLayerGlyph';
import { geoFeedImage } from '../newsPresentation';
import type { SituationDisplay } from '../useSituationDisplay';
import './situationOverview.css';
import { watchPlaces } from '../../contracts/situationPlace';
import { noticeLayers } from '../../contracts/restrictions';
import { noticeKey } from '../activity/noticeMap';
import { useNotices } from '../activity/useNoticeLayers';
import SituationReports from './SituationReports';

type Props = {
  display?: SituationDisplay;
  pinsBeside: boolean;
  scene: WatchedScene | null;
  rows: readonly NewsGeoPoint[];
  context?: SituationContext;
  tracking?: SituationTracking;
  onStory(point: NewsGeoPoint): void;
  onLocate?(point: NewsGeoPoint): void;
  onLayers(): void;
};
const layerById = new Map(MAP_LAYERS.map(layer => [layer.id, layer]));
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** A view of the confirmed watch only. Never promote a news mention to an observed
 * position, or use a global layer count for the area on screen. */
export default function SituationOverview({ pinsBeside, scene, rows, context, display, tracking, onStory, onLocate, onLayers }: Props) {
  const notices = useNotices();
  const [compact, setCompact] = useState(false);
  const [latest, setLatest] = useState(false);
  const [topic, setTopic] = useState<SituationReportKind>();
  const ref = useRef<HTMLElement>(null);
  useMapObstruction(ref, 'left', !compact);
  const [tick, setTick] = useState(0);
  const selection = useMemo(() => selectSituationReports(compact ? [] : rows), [rows, compact, tick]);
  const { timeline, nextExpiryAt } = selection;
  useEffect(() => {
    if (nextExpiryAt === undefined) return;
    // A local clock ages the bars without polling any provider or changing the watch.
    const timer = setTimeout(() => setTick(value => value + 1), Math.max(10_000, Math.min(60_000, nextExpiryAt - Date.now())));
    return () => clearTimeout(timer);
  }, [nextExpiryAt, tick]);
  if (!scene) return <aside ref={ref} className="map-sitrep" aria-label="Situation pending"
    data-map-obstruction="left" data-visible={!compact} data-compact={compact || undefined}>
    <div className="map-sitrep-top ge-side-surface">
      <button type="button" className="map-sitrep-toggle" aria-expanded={!compact} onClick={() => setCompact(value => !value)}>
        <Radar size={15}/><span>Briefing</span>{compact ? <ChevronRight size={15}/> : <Minus size={15}/>}
      </button>
      {!compact && <p>Waiting for the saved situation.</p>}
    </div>
  </aside>;
  const pins = scene.watch.cards || [];
  const headline = scene.watch.question || scene.name;
  const expandLatest = latest && !compact;
  return <aside ref={ref} className="map-sitrep" aria-label="Situation overview" data-map-obstruction="left"
    data-visible={!compact} data-latest={expandLatest || undefined} data-compact={compact || undefined} data-bottom-card={!pinsBeside && pins.some(card => card.at === 'sw') || undefined}>
    <div className="map-sitrep-top ge-side-surface">
      <button type="button" className="map-sitrep-toggle" aria-expanded={!compact && !latest}
        onClick={() => latest ? setLatest(false) : setCompact(value => !value)}
        aria-label={compact || latest ? 'Expand situation overview' : 'Minimize situation overview'}>
        <Radar size={15}/><span title={headline}>{compact ? 'Briefing' : headline}</span>{compact || latest ? <ChevronRight size={15}/> : <Minus size={15}/>}
      </button>
      {!compact && !latest && <>
        <LayerSignal tracking={tracking} onLayers={onLayers}/>
        {notices?.live && noticeLayers.map(id=>{
          const layer = notices[id];
          if (!layer.enabled) return null;
          const { view, record } = layer;
          const first = view.local.find(row=>view.mapped.has(row.id)) || view.local[0];
          const title = first?.title || (id==='airRestrictions' ? 'Airspace restrictions' : 'Maritime restrictions');
          const state = !record ? layer.pending ? 'Checking…' : 'Source unavailable'
            : !view.fresh ? 'Saved reading · outlines paused'
            : view.mapped.size ? view.mapped.size+' mapped · limited coverage'
            : view.local.length ? view.local.length+' local · text only' : 'No matching outline · partial coverage';
          return <div className="wm-situation-notice" key={id}>
            <i style={{background:first ? noticeKey[first.kind].color : undefined}}/>
            <span><b>{title}</b><small>{state}</small></span>
            {first && <a href={first.url} title="Read issuing notice" aria-label={'Read '+title} target="_blank" rel="noreferrer">↗</a>}
          </div>;
        })}
        <div className="map-sitrep-options">
        {display && <button type="button" className="map-sitrep-zone" aria-pressed={display.zone}
          title="Show the saved search bounds. This is a monitoring area only." onClick={display.toggleZone}>
          <i aria-hidden="true"/>Watch perimeter{display.zone && <Check size={14}/>}
        </button>}
        {tracking?.history && <button type="button" className="map-sitrep-history" aria-label="Replay conflict history for this situation"
          title="Replay conflict history for this situation" onClick={tracking.history}><History size={16}/></button>}
        <button type="button" className="map-sitrep-layers" onClick={onLayers} aria-label="Explore data layers"
          title={display?.auto ? 'Selected for this area · ' + display.auto.split(',').map(id => layerById.get(id)?.label).join(' · ') : undefined}><Layers size={15}/>
          <span>Data layers</span><ChevronRight size={14}/>
        </button>
        </div>
        <SituationReports embedded ukraine={watchPlaces(scene.watch).some(place => place.countryCode === 'UA')}
          initialKind={topic} onKindChange={setTopic} onLocate={onLocate} selection={selection} onStory={onStory} loading={context?.loading} partial={context?.partial}/>
      </>}
    </div>
    {!compact && <AreaTimeline expanded={latest} onExpand={() => setLatest(value => !value)} timeline={timeline} loading={context?.loading} onStory={onStory} onLocate={onLocate}/>}
  </aside>;
}

/** Keep the selected observation in one slot through loading, empty and failed reads.
 * A refresh must not change the active target or make the reports below it move. */
function LayerSignal({tracking, onLayers}: Pick<Props, 'tracking' | 'onLayers'>) {
  const [chosen, setChosen] = useState('');
  const layers = briefingLayers(tracking?.layers || []);
  const row = layers.find(item => item.id === chosen) || layers.find(item => item.first && item.count && item.state === 'ready')
    || layers.find(item => item.count > 0) || layers.find(item => item.state === 'ready') || layers[0];
  const layer = row && layerById.get(row.id);
  const available = row?.first && row.count > 0 && !['credentials', 'unavailable'].includes(row.state);
  return <div className="map-sitrep-signal">
    {row && layer ? <button type="button" disabled={!available} title={row.status + ' · ' + row.detail}
        aria-label={available ? 'Locate ' + row.label + ' in the watched area' : row.label + ' · ' + row.status}
        onClick={() => tracking?.show(row.id)}>
        <span aria-hidden="true"><MapLayerGlyph kind={mapLayerSymbol(layer)} label={row.label}/></span>
        <span className="map-signal-copy"><strong>{row.label}</strong><small>{row.status}</small></span>
        <b>{available || row.state === 'ready' ? row.count.toLocaleString() : '—'}</b>
        {available && <LocateFixed size={15}/>}
      </button>
      : <button type="button" onClick={onLayers}><Layers size={15}/>Choose a layer to track<ChevronRight size={14}/></button>}
      {layers.length > (row ? 1 : 0) && <label className="map-signal-picker" title="Choose a tracked layer">
        <ChevronDown size={15} aria-hidden="true"/>
        <select aria-label="Choose a tracked layer" value={row?.id || ''} onChange={event => setChosen(event.target.value)}>
          {!row && <option value="" disabled>Tracked layers</option>}
          {layers.map(item => <option key={item.id} value={item.id}>{item.label} · {item.count || item.state === 'ready' ? item.count : item.status}</option>)}
        </select>
      </label>}
  </div>;
}

function AreaTimeline({ timeline, loading, onStory, onLocate, expanded, onExpand }: Pick<Props, 'onStory' | 'onLocate'> & {
  timeline: SituationReport[]; loading?: boolean; expanded: boolean; onExpand(): void;
}) {
  const body = useRef<HTMLOListElement>(null);
  const [size, setSize] = useState(1);
  const [anchor, setAnchor] = useState('');
  const start = anchor ? Math.max(0, timeline.findIndex(item => item.point.id === anchor)) : 0;
  // Keep whole entries together. If one item is unusually long it gets the page to
  // itself and the card can scroll. No headline, source or place is shortened.
  useLayoutEffect(() => {
    const list = body.current;
    if (!list) return;
    const resize = () => setSize(Math.max(1, Math.floor(list.clientHeight / 80)));
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(list);
    return () => observer.disconnect();
  }, [start]);
  useLayoutEffect(() => {
    const list = body.current;
    if (!list || size < 2 || list.scrollHeight <= list.clientHeight + 1) return;
    const end = list.getBoundingClientRect().bottom;
    const fits = [...list.children].filter(child => child.getBoundingClientRect().bottom <= end + 1).length;
    setSize(Math.max(1, fits));
  }, [timeline, start, size]);
  const [history, setHistory] = useState<string[]>([]);
  const older = () => {
    const next = timeline[start + size];
    if (!next) return;
    setHistory(prior => [...prior, anchor].slice(-48));
    setAnchor(next.point.id);
  };
  const newer = () => {
    setAnchor(history.at(-1) || '');
    setHistory(prior => prior.slice(0, -1));
  };
  return <section className="map-sitrep-news ge-side-surface" aria-label="Latest in this area">
    <header>
      <h3><button type="button" onClick={onExpand} aria-expanded={expanded}
        aria-label={expanded ? 'Restore briefing above latest reports' : 'Expand latest reports'}
        title={expanded ? 'Restore briefing' : 'Expand latest reports'}>
        {expanded ? <ChevronDown size={14}/> : <ChevronUp size={14}/>}Latest in this area
      </button></h3>
      <div className="map-time-pager">
        {timeline.length > 0 && <small>{start + 1}{size > 1 && timeline.length > start + 1 ? '–' + Math.min(timeline.length, start + size) : ''} / {timeline.length}</small>}
        <button type="button" aria-label="Newer local reports" disabled={!start} onClick={newer}><ChevronLeft size={14}/></button>
        <button type="button" aria-label="Older local reports" disabled={start + size >= timeline.length} onClick={older}><ChevronRight size={14}/></button>
      </div>
    </header>
    <ol ref={body} aria-label="Local reports by publication time">
      {timeline.slice(start, start + size).map(({point, publishedAt, source}) => <li key={point.id}>
        <button type="button" onClick={() => onStory(point)} title={point.title}
          aria-label={'Inspect local report · ' + point.locationName + ' · ' + point.title}>
          <span className="map-time-copy">
            <span><time dateTime={publishedAt}>{dateFormat.format(new Date(publishedAt))}</time><b>{point.locationName}</b></span>
            <strong>{point.title}</strong>
            <small>{source}</small>
          </span>
          <LocalPhoto src={geoFeedImage(point.image)}/>
        </button>
        {onLocate && <button type="button" aria-label={'Show reported place on map · ' + point.locationName + ' · ' + point.title}
          title={'Show reported place · ' + point.locationName} onClick={() => onLocate(point)}><LocateFixed size={14}/></button>}
      </li>)}
      {!timeline.length && <li><p>{loading ? 'Checking dated reports…' : 'No reports with a place and publication time in the past day.'}</p></li>}
    </ol>
  </section>;
}

function LocalPhoto({ src }: { src: string | null }) {
  const [failed, setFailed] = useState('');
  return src && src !== failed ? <img src={src} alt="" width={40} height={40} loading="lazy" decoding="async"
    referrerPolicy="no-referrer" onError={() => setFailed(src)}/> : null;
}
