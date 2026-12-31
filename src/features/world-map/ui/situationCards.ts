import { cardKey, CORNERS, isCardSource, type SituationCardPin } from '../contracts/situationCards';
export { CORNERS, situationCardsSchema, type SituationCardPin } from '../contracts/situationCards';
import type { SituationWatch } from './situation';
import type { MapLayerDescriptor } from './layerRegistry';

/** Positions are relative to the free map, never display pixels. These are preferences on the
 * canonical situation. No readings, media, private addresses or refresh jobs belong here. */
export type Corner = typeof CORNERS[number];
export const CARD_POSITIONS: Record<Corner, string> = {
  nw: 'Top left', ne: 'Top right', sw: 'Bottom left', se: 'Bottom right',
};
export type CardControls = {
  sceneId: string; name: string; cards: readonly SituationCardPin[];
  disabled: boolean; notice: string;
  detail: string | null;
  setDetail(key: string | null): void;
  set(layer: string, placement: Corner | 'add' | 'remove'): void;
};
export const canPinLayer = (layer: MapLayerDescriptor) => layer.kind !== 'setting' && layer.kind !== 'private-evidence';

/** Idempotent commands. Dropping onto an occupied corner swaps the cards without evicting either. */
export function positionLayerCard(watch: SituationWatch, layer: string, placement: Corner | 'add' | 'remove'): SituationWatch {
  const { cards = [], ...rest } = watch;
  const previous = cards.find(pin => cardKey(pin) === layer);
  if (placement === 'remove') {
    if (!previous) return watch;
    const remaining = cards.filter(pin => cardKey(pin) !== layer);
    return remaining.length ? { ...rest, cards: remaining } : rest;
  }
  if (placement === 'add') {
    if (previous) return watch;
    const order: readonly Corner[] = layer.startsWith('radio:') ? ['sw','se','nw','ne'] : CORNERS;
    const at = order.find(corner => !cards.some(pin => pin.at === corner));
    if (!at) throw Error('Unpin a card to make room for another.');
    const pin = isCardSource(layer) ? { source: layer, at } : { layer, at };
    return { ...rest, cards: [...cards, pin] };
  }
  if (!previous || previous.at === placement) return watch;
  return { ...rest, cards: cards.map(pin => pin === previous ? { ...pin, at: placement }
    : pin.at === placement ? { ...pin, at: previous.at } : pin) };
}
