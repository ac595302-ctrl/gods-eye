import { useMemo, useRef } from 'react';
import { ChevronDown, LocateFixed } from 'lucide-react';
import { newsPointLayerIds, type NewsGeoPoint } from '../../runtime/geographic-data/newsGeoExtraction';
import { buildLayerInsight, newsInsight, type InsightItem } from '../../runtime/layerInsights';
import { geoFeedImage } from '../newsPresentation';
import { useLayerInsightInput } from '../layerInsightStore';
import { MAP_LAYERS, type MapLayerDescriptor, type MapLayerHealth } from '../layerRegistry';
import { isNoticeLayer } from '../../contracts/restrictions';
import NoticeDetail from '../activity/NoticeDetail';
import { cardKey } from '../../contracts/situationCards';
import { PinTools } from './PinTools';
import { SituationWidget } from './SituationWidget';
import type { SituationContext } from '../useSituationCoverage';
import type { CardControls, SituationCardPin } from '../situationCards';
import { mapLayerSymbol } from '../mapLayerSymbol';
import MapLayerGlyph from './MapLayerGlyph';
import { InsightBody } from './LayerInsightView';
import type { SituationTracking } from './Situation';
import './worldMapPanels.css';
import './situationLayerCards.css';

type BoardProps = {
  pins: CardControls;
  context?: SituationContext;
  onStory(point: NewsGeoPoint): void;
  active: Readonly<Record<string, boolean>>;
  health: Readonly<Record<string, MapLayerHealth>>;
  stories: readonly NewsGeoPoint[];
  tracking?: SituationTracking;
  onToggle(id: string): void;
  onItem(id: string, item: InsightItem): void;
};
const byId = new Map(MAP_LAYERS.map(layer => [layer.id, layer]));
const states: Record<MapLayerHealth['state'], string> = {
  idle: 'Waiting for data', loading: 'Loading', ready: 'Loaded', empty: 'No records returned',
  partial: 'Partial coverage', credentials: 'Sign-in needed', error: 'Unavailable', unavailable: 'Not connected',
};

/** Only mounted for the active, confirmed scene. All readings use the globe's existing
 * observations. Build the more expensive breakdown only when the operator opens it. */
export default function SituationLayerCards(props: BoardProps) {
  const { pins, stories } = props;
  const { detail, setDetail } = pins;
  const groups = useMemo(() => {
    const selected = new Map<string, NewsGeoPoint[]>();
    for (const { layer } of pins.cards) if (layer && byId.get(layer)?.kind === 'news') selected.set(layer, []);
    if (selected.size) for (const story of stories)
      for (const id of newsPointLayerIds(story)) selected.get(id)?.push(story);
    return selected;
  }, [stories, pins.cards]);
  const current = pins.cards.find(card => cardKey(card) === detail);
  const watching = !!current?.source?.startsWith('video:');
  return <div className="map-situation-cards" data-viewing={watching || undefined} role="group" aria-label={`Pinned layers for ${pins.name}`}>
    {pins.cards.map(pin => {
      if (pin.source) {
        const source = pin.source;
        return <SituationWidget key={source} pins={pins} pin={pin} source={source} context={props.context}
          story={stories.find(item => item.canonicalArticleId === source || item.canonicalArticleIds?.includes(source))}
          onStory={props.onStory} expanded={current === pin} hidden={!watching && !!current && current !== pin}
          toggle={() => setDetail(current === pin ? null : source)}/>;
      }
      const layer = pin.layer && byId.get(pin.layer);
      if (!layer) return null;
      return <Card {...props} key={pin.layer} layer={layer} pin={pin} local={groups.get(layer.id)}
        expanded={current === pin} hidden={!watching && !!current && current !== pin}
        toggle={() => setDetail(current === pin ? null : layer.id)}/>;
    })}
  </div>;
}

function Card({ pins, active, health, tracking, onItem, onToggle, layer, pin, local, expanded, hidden, toggle }: BoardProps & {
  layer: MapLayerDescriptor; pin: SituationCardPin; local?: NewsGeoPoint[];
  expanded: boolean; hidden: boolean; toggle(): void;
}) {
  const { id, label } = layer;
  const button = useRef<HTMLButtonElement>(null);
  const enabled = !!active[id], receipt = health[id];
  const input = useLayerInsightInput(id);
  const reading = tracking?.layers.find(row => row.id === id);
  const status = layer.unavailableReason ? 'Not connected' : !enabled ? 'Layer off' : reading?.status
    || (receipt ? states[receipt.state] : local ? 'On map' : states.idle);
  const updated = enabled && receipt?.updatedAt && Number.isFinite(receipt.updatedAt)
    ? new Date(receipt.updatedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '';
  const available = enabled && !layer.unavailableReason && (!receipt || ['ready', 'partial', 'empty'].includes(receipt.state));
  const count = !available ? undefined : local?.length ?? reading?.count ?? receipt?.count;
  const scope = isNoticeLayer(id) ? 'notices in area' : local || reading ? 'in situation' : 'on map';
  const data = useMemo(() => {
    if (!expanded || !enabled || layer.unavailableReason) return null;
    if (local) return local.length ? newsInsight(local, geoFeedImage) : null;
    return input ? buildLayerInsight(input) : null;
  }, [expanded, enabled, layer, local, input]);
  const symbol = mapLayerSymbol(layer);
  return <section className="map-situation-card ge-side-surface" data-at={pin.at} data-open={expanded || undefined}
    hidden={hidden} aria-label={label} onKeyDown={event => {
      if (expanded && event.key === 'Escape') { event.stopPropagation(); toggle(); button.current?.focus(); }
    }}>
    <button type="button" ref={button} aria-label={`${expanded ? 'Collapse' : 'Open'} ${label} card`} aria-expanded={expanded} className="map-pin-summary" onClick={toggle}>
      <span><MapLayerGlyph kind={symbol} color="currentColor" label={label}/><strong>{label}</strong><ChevronDown size={14} aria-hidden="true"/></span>
      <span className="map-pin-measure">{typeof count === 'number' ? <><b>{count.toLocaleString()}</b>{scope}</> : status}
        {typeof count === 'number' && !!receipt && receipt.state === 'partial' && <small>Partial</small>}
        {updated && <time title="Last layer update">{updated}</time>}
      </span>
    </button>
    {expanded && <div className="map-pin-body">
      <PinTools pins={pins} pin={pin} label={label}/>
      <p>{layer.provider}{enabled ? ' · ' + status : ''}</p>
      {layer.unavailableReason ? <p>{layer.unavailableReason}</p> : !enabled
        ? <button type="button" className="map-pin-enable" onClick={() => onToggle(id)}>Turn on {label}</button>
        : <>
          {reading && <p>{reading.detail}</p>}
          {reading?.first && tracking && <button type="button" className="map-pin-enable" onClick={() => tracking.show(id)}><LocateFixed size={14}/>Show in area</button>}
          {isNoticeLayer(id) ? <NoticeDetail id={id}/> : data ? <>
            {!local && <strong className="map-pin-scope">Across the loaded map</strong>}
            <div className="layer-insight"><InsightBody insight={data} id={id} onItem={onItem}/></div>
          </> : <p>{local && available ? 'No matching stories on this map.' : layer.description}</p>}
        </>}
    </div>}
  </section>;
}
