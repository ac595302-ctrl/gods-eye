import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, MapPin, Newspaper, X } from 'lucide-react';
import { cameraCardFromSelection, type PinnedCamera } from '../cameraCard';
import { mapCardLabel, type KeptCard } from '../keptCards';
import { useCameraRecorder } from './CameraCard';
import './cameraCard.css';

function CameraTile({ camera }: { camera: PinnedCamera }) {
  // Pinned cameras are recorded while the map is open, so they can be looked back at.
  const [frame, setFrame] = useState<Blob | null>(null);
  const [source, setSource] = useState('');
  useCameraRecorder(camera, undefined, setFrame);
  useEffect(() => {
    if (!frame) return;
    const url = URL.createObjectURL(frame);
    setSource(url);
    return () => URL.revokeObjectURL(url);
  }, [frame]);
  return source ? <img src={source} alt="" decoding="async"/> : null;
}
function CardTile({ info }: { info: any }) {
  const [failed, setFailed] = useState(false), image = info?.newsGeoPoint?.image || info?.image;
  if (image && !failed) return <img src={image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)}/>;
  return <i className="camera-tile-icon" aria-hidden="true">{info?.newsGeoPoint ? <Newspaper size={18}/> : <MapPin size={18}/>}</i>;
}

/** Pinned cards that are folded: a slim strip of pictures under the search. Opening one shows its card where it was. */
export default function CameraTray({ aside = false, cards, onRemove, onOpen }: { aside?: boolean; cards: KeptCard[]; onRemove(id: string): void; onOpen(id: string): void }) {
  const [folded, setFolded] = useState(false), tiles = cards.filter(card => !card.open);
  if (!tiles.length) return null;
  return <section className="world-map-glass world-camera-tray" aria-label="Pinned cards" data-folded={folded} data-aside={aside} inert={aside}>
    <ul hidden={folded}>{tiles.map(card => { const camera = cameraCardFromSelection(card.info), label = mapCardLabel(card.info); return <li key={card.id}>
      <button type="button" className="camera-tile" title={label} onClick={() => onOpen(card.id)}>{camera ? <CameraTile key={camera.id} camera={camera}/> : <CardTile info={card.info}/>}<span>{label}</span></button>
      <button type="button" className="camera-tile-remove" aria-label={`Unpin ${label}`} title="Unpin" onClick={() => onRemove(card.id)}><X size={12}/></button>
    </li>; })}</ul>
    <button type="button" className="camera-tray-fold" aria-expanded={!folded} aria-label={folded ? 'Show pinned cards' : 'Hide pinned cards'} title={folded ? 'Show pinned cards' : 'Hide pinned cards'} onClick={() => setFolded(value => !value)}>{folded ? <><span>{tiles.length} pinned</span><ChevronDown size={14}/></> : <ChevronUp size={14}/>}</button>
  </section>;
}
