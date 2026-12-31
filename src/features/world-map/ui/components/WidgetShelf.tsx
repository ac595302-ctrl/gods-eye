import { useState } from 'react';
import { ChevronDown, PanelsTopLeft } from 'lucide-react';
import { cardKey, sourceKind, widgetLabels } from '../../contracts/situationCards';
import type { PinnedMedium } from '../../contracts/situationCoverage';
import type { NewsGeoPoint } from '../../runtime/geographic-data/newsGeoExtraction';
import { MAP_LAYERS } from '../layerRegistry';
import type { CardControls } from '../situationCards';
import { PinTools } from './PinTools';
import './situationLayerCards.css';

/** The wide feed and compact windows can cover the map. Every position stays editable here. */
export function WidgetShelf({ pins, points, media }: {
  pins: CardControls; points: readonly NewsGeoPoint[]; media?: PinnedMedium[];
}) {
  const [open, setOpen] = useState(false);
  return <div className="map-widget-shelf">
    <button type="button" aria-expanded={open} className="map-situation-disclosure"
      onClick={() => setOpen(value => !value)}>
      <PanelsTopLeft size={14} aria-hidden="true"/>Widgets<span>{pins.cards.length} / 4</span><ChevronDown size={14} aria-hidden="true"/>
    </button>
    {open && <div className="map-widget-list">
      {!pins.cards.length && <p>Pin a story, station, video, post or data layer to keep it with this situation.</p>}
      {pins.cards.map(pin => {
        const label = pin.source ? widgetLabels[sourceKind(pin.source)] : MAP_LAYERS.find(layer => layer.id === pin.layer)?.label || 'Layer';
        const title = pin.source && (media?.find(item => item.key === pin.source)?.title ||
          points.find(point => point.canonicalArticleId === pin.source)?.title);
        return <div key={cardKey(pin)}>
          <strong>{label}{title && ' · ' + title}</strong>
          <PinTools pins={pins} pin={pin} label={label}/>
        </div>;
      })}
    </div>}
  </div>;
}
