import { PinOff } from 'lucide-react';
import { cardKey } from '../../contracts/situationCards';
import { CARD_POSITIONS, CORNERS, type CardControls, type SituationCardPin } from '../situationCards';

export function PinTools({ pins, pin, label }: { pins: CardControls; pin: SituationCardPin; label: string }) {
  const id = cardKey(pin);
  return <>
      <div className="map-pin-tools">
        <select aria-label={`Position of ${label}`} value={pin.at} disabled={pins.disabled} onChange={event => {
          const corner = CORNERS.find(at => at === event.currentTarget.value);
          if (corner) pins.set(id, corner);
        }}>
          {CORNERS.map(at => <option key={at} value={at}>{CARD_POSITIONS[at]}
            {pins.cards.some(card => card.at === at && cardKey(card) !== id) ? ' · swap' : ''}</option>)}
        </select>
        <button type="button" aria-label={`Unpin ${label}`} disabled={pins.disabled} onClick={() => pins.set(id, 'remove')}><PinOff size={14}/>Unpin</button>
      </div>
      {pins.notice && <small role="status">{pins.notice}</small>}
  </>;
}
