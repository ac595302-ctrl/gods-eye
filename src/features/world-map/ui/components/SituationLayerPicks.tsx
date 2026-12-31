import { useMemo } from 'react';
import { Pin, PinOff } from 'lucide-react';
import type { NewsGeoPoint } from '../../runtime/geographic-data/newsGeoExtraction';
import { MAP_LAYERS } from '../layerRegistry';
import { mapLayerSymbol } from '../mapLayerSymbol';
import type { SituationWatch } from '../situation';
import { CORNERS, type CardControls } from '../situationCards';
import { pickSituationLayers } from '../situationLayerPicks';
import MapLayerGlyph from './MapLayerGlyph';
import './situationLayerPicks.css';

type Props = {
  watch: SituationWatch;
  rows: readonly NewsGeoPoint[];
  pins: CardControls;
  active: Readonly<Record<string, boolean>>;
  onToggle(id: string): void;
};

export default function SituationLayerPicks({ watch, rows, pins, active, onToggle }: Props) {
  const choices = useMemo(() => pickSituationLayers(watch, rows).flatMap(choice => {
    const layer = MAP_LAYERS.find(item => item.id === choice.id);
    return layer && !layer.unavailableReason ? [{ ...choice, layer }] : [];
  }), [watch, rows]);
  if (!choices.length) return null;
  return <section className="map-layer-picks" aria-label="Suggested layers">
    <h4>Suggested layers</h4>
    {choices.map(({ id, layer, reports }) => {
      const pinned = pins.cards.some(card => card.layer === id);
      const full = !pinned && pins.cards.length >= CORNERS.length;
      const pinText = full ? 'Unpin a card to make room' : (pinned ? 'Unpin ' : 'Pin ') + layer.label;
      return <div key={id}>
        <span aria-hidden="true"><MapLayerGlyph kind={mapLayerSymbol(layer)} label={layer.label}/></span>
        <div><strong>{layer.label}</strong>
          <small>{reports ? `From ${reports} recent ${reports === 1 ? 'story' : 'stories'}` : 'From your watch terms'}</small>
        </div>
        <button type="button" aria-label={`Show ${layer.label}`} aria-pressed={!!active[id]} title={layer.description}
          onClick={() => onToggle(id)}>{active[id] ? 'On' : 'Show'}</button>
        <button type="button" aria-label={pinText} title={pinText} aria-pressed={pinned} disabled={pins.disabled || full}
          onClick={() => pins.set(id, pinned ? 'remove' : 'add')}>{pinned ? <PinOff size={14}/> : <Pin size={14}/>}</button>
      </div>;
    })}
  </section>;
}
