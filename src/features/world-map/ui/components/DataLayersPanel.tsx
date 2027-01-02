import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import { Suspense, useMemo, useState, type ReactNode } from 'react';
import { lazy } from '../../../../platform/lazyView';
// Loaded with the first world dataset layer turned on (not with the map's first view).
const LayerEditControls = lazy(() => import('./LayerEditControls'));
import { ChevronDown, Search, X, CircleAlert, Database, Network, Table2 } from 'lucide-react';
import type {MemoryMapLayer} from '../../../../shared/memoryMapLayer';
import { canPinLayer, CARD_POSITIONS, type CardControls } from '../situationCards';
import { Pin, PinOff } from 'lucide-react';
import { mapLayerSymbol, type MapLayerSymbol } from '../mapLayerSymbol';
import MapLayerGlyph from './MapLayerGlyph';
import { MAP_LAYERS, MAP_LAYER_GROUPS, layersNeedingAttention, type MapLayerGroup, type MapLayerHealth } from '../layerRegistry';
import SatelliteFinder from './SatelliteBrowser';
import LayerInsightView, { LayerInsightToggle } from './LayerInsightView';
import type { InsightItem } from '../../runtime/layerInsights';
import type {SatelliteRowsStore} from '../satelliteRowsStore';
import './worldMapPanels.css';
import '../worldMapMaterial.css';

// Typed by group, so a new group without an icon fails the type check instead of the panel (27 Nov 2026).
const groupIcon: Record<MapLayerGroup, [MapLayerSymbol, string]> = {
  news: ['news', '#90c2ff'], world: ['elevation', '#73dbca'], transport: ['camera', '#ade0f3'],
  environment: ['weather', '#ffc67a'], aviation: ['aircraft', '#8db6ff'], settings: ['settings', '#b3c1d7'],
};
/** Layers made in Neural Map ("To World Map") and kept in Unified Memory. Turning one on draws its
 * placed records and the recorded relations between them; nothing is fetched from elsewhere. */
export type YourMapLayers = { layers: MemoryMapLayer[]; shown: ReadonlySet<string>; status: string; loading?: boolean; canRetry?: boolean; onRetry?(): void; onToggle(id: string): void; onFocus(layer: MemoryMapLayer): void };
const placedSummary = (layer: MemoryMapLayer) => {
  const approximate = layer.placements.filter(item => item.approximate).length;
  return `${layer.placements.length.toLocaleString()} of ${layer.records.toLocaleString()} placed${approximate ? ` (${approximate.toLocaleString()} region level)` : ''}${layer.unplaced ? ` · ${layer.unplaced.toLocaleString()} without a location` : ''}${layer.notChecked ? ` · ${layer.notChecked.toLocaleString()} not checked` : ''} · ${layer.relations.length.toLocaleString()} relation${layer.relations.length === 1 ? '' : 's'} · made in Neural Map ${new Date(layer.createdAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
};
const healthLabel: Record<MapLayerHealth['state'], string> = { idle: 'Not loaded', loading: 'Loading', ready: 'Loaded', empty: 'No current records', partial: 'Partial coverage', error: 'Unavailable', credentials: 'Credentials needed', unavailable: 'Not connected' };
export default function DataLayersPanel({ pins, active, onToggle, health = {}, counts = {}, children, yourLayers, satelliteFinder, attentionOnly = false, onShowAll, onInsightItem, heading, onOpenComputed, onOpenCoverage }: {
  active: Record<string, boolean>; onToggle(id: string): void; health?: Record<string, MapLayerHealth>;
  pins?: CardControls;
  counts?: Record<string, number>; children?: ReactNode;
  /** The left panel's Layers / Feed switch, in place of the title (news program pass 2). */
  heading?: ReactNode;
  yourLayers?: YourMapLayers;
  /** Satellites drawn on the globe: found and inspected inside Aviation & satellite. */
  satelliteFinder?: {store:SatelliteRowsStore;onInspect(detail:any):void};
  /** Show only the layers that need attention (opened from the map's layer bar), until Show all. */
  attentionOnly?: boolean; onShowAll?: () => void;
  /** A table of the operator's own, and the sources behind this map (were buttons in the map's bar). */
  onOpenComputed?: () => void; onOpenCoverage?: () => void;
  /** An item in a layer's view was chosen: open it as its marker would. */
  onInsightItem?: (layerId: string, item: InsightItem) => void;
}) {
  const [sourceScope,setSourceScope]=useState<'all'|'app'|'external'|'yours'>('all');
  const [yoursOpen,setYoursOpen]=useState(false);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Partial<Record<MapLayerGroup, boolean>>>({});
  const [savedSearches, setSavedSearches] = useState(false);
  // A layer turned on here opens its own view (owner, 29 Nov 2026); layers already on keep a Details toggle, so the
  // many default layers do not flood the list.
  const [openInsights, setOpenInsights] = useState<ReadonlySet<string>>(() => new Set());
  const [revealInsight, setRevealInsight] = useState<string | null>(null);
  const toggleLayer = (id: string) => {
    const turningOn = !active[id];
    setOpenInsights(previous => { const next = new Set(previous); if (turningOn) next.add(id); else next.delete(id); return next; });
    setRevealInsight(turningOn ? id : null);
    onToggle(id);
  };
  const toggleInsight = (id: string) => setOpenInsights(previous => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const matches = useMemo(() => sourceScope==='yours' ? [] : MAP_LAYERS.filter(layer => (sourceScope==='all'||layer.kind==='setting'||(sourceScope==='app')===(layer.kind==='news'||layer.kind==='private-evidence')) && `${layer.label} ${layer.provider} ${layer.description}`.toLowerCase().includes(query.trim().toLowerCase())), [query,sourceScope]);
  const needing = useMemo(() => new Set(layersNeedingAttention(active, health).map(layer => layer.id)), [active, health]);
  const attentionView = attentionOnly && needing.size > 0;
  const shown = attentionView ? matches.filter(layer => needing.has(layer.id)) : matches;
  const ownLayers = (yourLayers?.layers || []).filter(layer => layer.name.toLowerCase().includes(query.trim().toLowerCase()));
  // Keep the group in place while its retained layers load so later controls do
  // not move under a pointer. A search filters the displayed groups explicitly.
  const showYours = Boolean(yourLayers) && sourceScope !== 'external' && (sourceScope === 'yours' || !query.trim() || ownLayers.length > 0);
  const scopes: Array<[typeof sourceScope, string]> = [['all','All'],['app','App data'],['external','External'],...(yourLayers ? [['yours','Yours'] as [typeof sourceScope, string]] : [])];
  const enabled = MAP_LAYERS.filter(layer => layer.kind !== 'setting' && active[layer.id]).length + (yourLayers?.shown.size || 0);
  return <section className="world-map-glass map-layer-panel" aria-label="Data layers">
    <header className="map-panel-heading" data-compact>
      {heading ?? <div className="map-panel-title"><h3>Data layers</h3></div>}
      <div className="map-panel-header-actions"><span className="map-panel-count" title="Enabled data layers; display settings have their own switches">{enabled} layers on</span></div>
    </header>
    <div className="map-layer-expanded">
    <nav className="map-layer-scopes ge-tabs" aria-label="Layer sources">{scopes.map(([id,label])=><button key={id} type="button" className="ge-tab" aria-pressed={sourceScope===id} onClick={()=>setSourceScope(id)}>{label}</button>)}</nav>
    <div className="map-layer-search"><Search size={14}/><input aria-label="Find a data layer" spellCheck={false} value={query} onChange={event => setQuery(event.target.value)} placeholder="Find a layer or source…"/>{query && <button aria-label="Clear layer search" onClick={() => setQuery('')}><X size={13}/></button>}</div>
    <div className="map-layer-scroll custom-scrollbar">
      {showYours && yourLayers && (() => {
        const open = sourceScope === 'yours' || Boolean(query.trim()) || yoursOpen;
        const shownCount = yourLayers.layers.filter(layer => yourLayers.shown.has(layer.id)).length;
        const counts = yourLayers.loading ? '…' : `${shownCount}/${yourLayers.layers.length}`;
        return <section className="map-layer-group map-your-layers">
          {sourceScope === 'yours'
            ? <h4 className="map-layer-group-heading"><Network size={14}/><span>Your layers</span><small>{counts}</small></h4>
            : <button className="map-layer-group-heading" aria-expanded={open} aria-controls="map-layer-group-yours" onClick={() => setYoursOpen(!open)}>
              <Network size={14}/><span>Your layers</span><small>{counts}</small><ChevronDown size={13} data-open={open}/>
            </button>}
          {open && <div id="map-layer-group-yours" className="map-layer-rows">
            {yourLayers.loading && <LoadingSkeleton label="Reading saved layers" count={3} height={30} />}
            {yourLayers.status && <p className="map-your-layers-note">{yourLayers.status}</p>}
            {yourLayers.canRetry && yourLayers.onRetry && <button type="button" className="ge-btn ge-btn-small" onClick={yourLayers.onRetry}>Retry saved layers</button>}
            {ownLayers.map(layer => <div key={layer.id} className="map-layer-entry" data-layer-id={layer.id} data-active={yourLayers.shown.has(layer.id)}>
              <button type="button" role="switch" aria-checked={yourLayers.shown.has(layer.id)} aria-label={layer.name} aria-describedby={`your-layer-${layer.id}`} className="map-layer-toggle" onClick={() => yourLayers.onToggle(layer.id)}>
                <i className="map-your-layer-color" style={{ background: layer.color }} aria-hidden="true"/><span className="map-layer-copy"><strong>{layer.name}</strong></span>
                <span className="map-layer-count" title="Records placed on the map">{layer.placements.length.toLocaleString()}</span>
                <span className="map-layer-switch" aria-hidden="true"/>
              </button>
              <div id={`your-layer-${layer.id}`} className="map-layer-health"><span>{placedSummary(layer)}</span>
                <button type="button" className="map-your-layer-goto" disabled={!layer.placements.length} onClick={() => yourLayers.onFocus(layer)} aria-label={`Go to ${layer.name}`}>Go to</button></div>
            </div>)}
            {!yourLayers.loading && !yourLayers.layers.length && !yourLayers.status && <p className="map-panel-empty">No layers yet. In Neural Map, use To World Map to place the records in view here.</p>}
            {yourLayers.layers.length > 0 && <p className="map-your-layers-note">A record is placed where its source records a location, or for news, at the place its article names (a mention, not proof of where an event happened). Lines are recorded relations between placed records, not routes.</p>}
          </div>}
        </section>;
      })()}
      {attentionView && <div className="map-layer-attention-note" role="status"><CircleAlert size={12}/><span>{needing.size} layer{needing.size === 1 ? '' : 's'} on need{needing.size === 1 ? 's' : ''} attention</span>{onShowAll && <button type="button" onClick={onShowAll}>Show all</button>}</div>}
      {MAP_LAYER_GROUPS.map(group => {
        const rows = shown.filter(layer => layer.group === group.id);
        if (!rows.length) return null;
        const open = Boolean(query.trim() || expanded[group.id] || attentionView);
        const [preview, color] = groupIcon[group.id];
        const enabled = rows.filter(layer => active[layer.id]).length;
        const attention = rows.filter(layer => needing.has(layer.id)).length;
        return <section key={group.id} className="map-layer-group">
          <button className="map-layer-group-heading" aria-expanded={open} aria-controls={`map-layer-group-${group.id}`} onClick={() => setExpanded(value => ({ ...value, [group.id]: !open }))}>
            <span className="map-group-preview" aria-hidden="true">
              <MapLayerGlyph kind={rows.length === 1 ? mapLayerSymbol(rows[0]) : preview} color={color} label={group.label}/>
            </span>
            <span>{group.label}</span>{attention > 0 && <CircleAlert size={11} aria-label={`${attention} layer(s) need attention`}/>}<small data-active={enabled > 0}>{enabled}/{rows.length}</small><ChevronDown size={13} data-open={open}/>
          </button>
          {open && <div id={`map-layer-group-${group.id}`} className="map-layer-rows">
            {rows.map(layer => {
              const pinned = pins?.cards.find(pin => pin.layer === layer.id);
              const expanded = !!active[layer.id] && openInsights.has(layer.id) && layer.kind !== 'setting';
              const symbol = mapLayerSymbol(layer);
              const isOn = Boolean(active[layer.id]);
              const isSetting = layer.kind === 'setting';
              const status: MapLayerHealth | undefined = layer.unavailableReason ? { state: 'unavailable', message: layer.unavailableReason } : health[layer.id];
              const count = counts[layer.id] ?? status?.count;
              const blocked = status && ['error', 'credentials', 'unavailable'].includes(status.state);
              const warning = Boolean((isOn || layer.unavailableReason) && (blocked || status?.state === 'partial'));
              const retained = Boolean(status?.retained || (blocked && typeof status?.count === 'number' && status.count > 0 && typeof status.updatedAt === 'number'));
              const showCount = isOn && !isSetting && typeof count === 'number' && (!blocked || (retained && count > 0));
              const label = !isOn && !layer.unavailableReason ? 'Off' : status ? healthLabel[status.state] : layer.kind === 'news' && typeof count === 'number' ? 'Located news snapshot' : 'Not loaded yet';
              const message = layer.unavailableReason || (isOn ? status?.message : undefined);
              const updated = isOn && typeof status?.updatedAt === 'number' ? new Date(status.updatedAt) : undefined;
              return <div key={layer.id} className="map-layer-entry" data-layer-id={layer.id} data-active={Boolean(active[layer.id])} data-health={status?.state || 'idle'}>
                <button type="button" role="switch" aria-checked={isOn} aria-label={layer.label} aria-describedby={`layer-description-${layer.id}`} className="map-layer-toggle" onClick={() => toggleLayer(layer.id)} title={layer.description}>
                  <span className="map-layer-model" aria-hidden="true"><MapLayerGlyph kind={symbol} color="currentColor" label={layer.label}/></span><span className="map-layer-copy"><strong>{layer.label}</strong>{!isSetting && layer.provider !== layer.label && <span>{layer.provider}</span>}</span>
                  {showCount && <span className="map-layer-count" title={retained ? 'Retained records' : 'Loaded records in this layer'}>{count.toLocaleString()}</span>}
                  <span className="map-layer-switch" aria-hidden="true"/>
                </button>
                <div id={`layer-description-${layer.id}`} className="map-layer-health map-layer-health-detail" data-warning={warning}>
                  {isSetting ? <span className="map-layer-health-message">{layer.description}</span> : <>
                    <span className="map-layer-health-state" data-state={isOn || layer.unavailableReason ? status?.state || 'idle' : 'off'}>
                      {warning && <CircleAlert size={12} aria-hidden="true"/>}{label}
                    </span>
                    {isOn && retained && <span className="map-layer-retained">Retained records</span>}
                    {updated && Number.isFinite(updated.getTime()) && <time dateTime={updated.toISOString()} title={updated.toLocaleString()}>{updated.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</time>}
                    {isOn && <LayerInsightToggle id={layer.id} open={openInsights.has(layer.id)} onToggle={() => toggleInsight(layer.id)}/>}
                    {message && message !== label && <span className="map-layer-health-message">{message}</span>}
                  </>}
                </div>
                {expanded && <LayerInsightView id={layer.id} onItem={onInsightItem} reveal={revealInsight === layer.id} fallback={layer.description} count={showCount ? count : undefined}/>}
                {pins && (expanded || pinned) && canPinLayer(layer) && <div className="map-layer-pin-row">
                  <button type="button" className="map-layer-pin" aria-label={`${pinned ? 'Unpin' : 'Pin'} ${layer.label} ${pinned ? 'from' : 'to'} ${pins.name}`}
                    disabled={pins.disabled || (!pinned && pins.cards.length >= 4)} onClick={() => pins.set(layer.id, pinned ? 'remove' : 'add')}>
                    {pinned ? <PinOff size={14}/> : <Pin size={14}/>}
                    {pinned ? 'Unpin' : 'Pin to ' + pins.name}
                  </button>
                  {pinned ? <span>{CARD_POSITIONS[pinned.at]}</span> : pins.cards.length >= 4 ? <span>Unpin a card first</span> : null}
                  {!!pins.notice && <small role="status">{pins.notice}</small>}
                </div>}
                {active[layer.id] && group.id === 'world' && <Suspense fallback={null}><LayerEditControls switchId={layer.id}/></Suspense>}
              </div>;
            })}
            {group.id==='aviation'&&satelliteFinder&&<SatelliteFinder store={satelliteFinder.store} onInspect={satelliteFinder.onInspect}/>}
          </div>}
        </section>;
      })}
      {!matches.length && sourceScope !== 'yours' && !(showYours && ownLayers.length) && <p className="map-panel-empty">No matching layer. Try a source or location name.</p>}
      {children && !query && sourceScope!=='external' && sourceScope!=='yours' && <section className="map-layer-group map-saved-searches"><button className="map-layer-group-heading" aria-expanded={savedSearches} onClick={() => setSavedSearches(value => !value)}><Search size={14}/><span>Saved news searches</span><ChevronDown size={13} data-open={savedSearches}/></button>{savedSearches && <div className="map-saved-search-form">{children}</div>}</section>}
    </div>
    <footer className="map-layer-footer">
      {(onOpenComputed || onOpenCoverage) && <div className="map-layer-footer-actions">
        {onOpenComputed && <button type="button" className="ge-btn ge-btn-small" onClick={onOpenComputed} title="Map a table of your own"><Table2 size={14} aria-hidden="true"/>Your data</button>}
        {onOpenCoverage && <button type="button" className="ge-btn ge-btn-small" onClick={onOpenCoverage} title="The sources behind this map, in Unified Memory"><Database size={14} aria-hidden="true"/>Coverage &amp; evidence</button>}
      </div>}
      <p>Location evidence determines what can be mapped.<br/>City name index: <a href="https://www.geonames.org/" target="_blank" rel="noreferrer">GeoNames</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a></p></footer>
    </div>
  </section>;
}
