import { cameraCardFromSelection, selectionFromCamera, type PinnedCamera } from './cameraCard';
import { framesCross, type CardFrame } from './mapCardFrames';
import { isOpenSkyObservation } from '../contracts/aircraftObservation';

/** Cards the person pinned to the World Map. This is window state, not a research store: a card shows a record the map
 * already holds. Cameras, public news and place records are written to this device so they come back after a restart;
 * anything else stays for the session. */
export type KeptCard = { id: string; info: any; frame: CardFrame; open: boolean };
/** Pinned cards in all, open at once, and open cameras (each reads its picture every minute). The least recently used card
 * beyond a limit folds into the strip under the search: its content is released and it opens again where it was. */
export const KEPT_CARD_LIMIT = 16, OPEN_CARD_LIMIT = 6, OPEN_CAMERA_LIMIT = 4;
const KEY = 'world-map-kept-cards-v1', STORED_CARD_BYTES = 12_000;

export function keptCardId(info: any): string {
  const camera = cameraCardFromSelection(info);
  if (camera) return `camera:${camera.id}`;
  if (info?.newsGeoPoint?.id) return `news:${info.newsGeoPoint.id}`;
  if (info?.placeObjectId) return `place:${info.placeObjectId}`;
  if (info?.infrastructure) return `infrastructure:${info.infrastructure.kind}:${info.infrastructure.id}`;
  return `at:${Number(info?.lat).toFixed(5)}:${Number(info?.lng).toFixed(5)}:${String(info?.name || '').slice(0, 80)}`;
}
/** What the card's bar says; a place card's photo carries its name. */
export function mapCardTitle(info: any): string {
  if (info?.newsGeoPoint) return `News · ${info.newsGeoPoint.source}`;
  if (info?.placeObjectId) return 'Place';
  if (info?.infrastructure) return info.infrastructure.kind === 'cable' ? 'Submarine cable' : 'Landing station';
  return String(info?.name || 'Location');
}
export const mapCardLabel = (info: any): string => String(info?.newsGeoPoint?.title || info?.name || 'Pinned card');
export const isCameraCard = (card: Pick<KeptCard, 'id'>) => card.id.startsWith('camera:');

/** The list is in order of use: the last card is the one used last and is drawn on top. */
function withinLimits(cards: KeptCard[]): KeptCard[] {
  const bounded = cards.slice(-KEPT_CARD_LIMIT);
  let open = 0, cameras = 0;
  for (let index = bounded.length - 1; index >= 0; index--) {
    const card = bounded[index];
    if (!card.open) continue;
    open += 1; if (isCameraCard(card)) cameras += 1;
    if (open > OPEN_CARD_LIMIT || (isCameraCard(card) && cameras > OPEN_CAMERA_LIMIT)) { bounded[index] = { ...card, open: false }; open -= 1; if (isCameraCard(card)) cameras -= 1; }
  }
  return bounded;
}
export function keepCard(cards: readonly KeptCard[], info: any, frame: CardFrame): KeptCard[] {
  if (isOpenSkyObservation(info)) return cards as KeptCard[];
  const id = keptCardId(info);
  return withinLimits([...cards.filter(card => card.id !== id), { id, info, frame, open: true }]);
}
export function raiseCard(cards: readonly KeptCard[], id: string): KeptCard[] {
  const card = cards.find(item => item.id === id);
  if (!card) return cards as KeptCard[];
  if (card.open && cards[cards.length - 1] === card) return cards as KeptCard[];
  return withinLimits([...cards.filter(item => item.id !== id), { ...card, open: true }]);
}
export const foldCard = (cards: readonly KeptCard[], id: string): KeptCard[] => cards.map(card => card.id === id ? { ...card, open: false } : card);
export const closeCard = (cards: readonly KeptCard[], id: string): KeptCard[] => cards.filter(card => card.id !== id);
export const moveCard = (cards: readonly KeptCard[], id: string, frame: CardFrame): KeptCard[] => cards.map(card => card.id === id ? { ...card, frame } : card);
/** A card pinned where others are: the ones it would cover stay where they show now, beside it. */
export const settleCards = (cards: readonly KeptCard[], taken: CardFrame, shown: ReadonlyMap<string, CardFrame>): KeptCard[] =>
  cards.map(card => card.open && shown.has(card.id) && framesCross(card.frame, taken) ? { ...card, frame: shown.get(card.id)! } : card);
/** A pinned camera card steps to another camera in place; stepping onto an already pinned one shows that one instead. */
export function replaceCard(cards: readonly KeptCard[], id: string, info: any): KeptCard[] {
  if (isOpenSkyObservation(info)) return cards as KeptCard[];
  const next = keptCardId(info), current = cards.find(card => card.id === id);
  if (!current || next === id) return cards as KeptCard[];
  if (cards.some(card => card.id === next)) return raiseCard(cards, next);
  return cards.map(card => card.id === id ? { ...card, id: next, info } : card);
}
export const keptCameras = (cards: readonly KeptCard[]): PinnedCamera[] => cards.flatMap(card => isCameraCard(card) ? cameraCardFromSelection(card.info) ?? [] : []);
/** A card that has no place yet: it takes a free one when it opens. */
export const UNPLACED = 100_000;
const FOLDED_FRAME: CardFrame = { x: UNPLACED, y: 12, width: 460, height: 560 };
/** Saved views and earlier versions name cameras only: they arrive folded, and open in a free place. */
export function withCameras(cards: readonly KeptCard[], cameras: readonly PinnedCamera[]): KeptCard[] {
  const known = new Set(cameras.map(camera => `camera:${camera.id}`));
  const kept = cards.filter(card => !isCameraCard(card) || known.has(card.id)), held = new Set(kept.map(card => card.id));
  return withinLimits([...cameras.filter(camera => !held.has(`camera:${camera.id}`)).map(camera => ({ id: `camera:${camera.id}`, info: selectionFromCamera(camera), frame: FOLDED_FRAME, open: false })), ...kept]);
}

const storable = (card: KeptCard) => isCameraCard(card) || card.id.startsWith('place:') || card.id.startsWith('infrastructure:') || (card.id.startsWith('news:') && /^https:\/\//i.test(String(card.info?.newsGeoPoint?.url || card.info?.url || '')));
const validFrame = (frame: any): frame is CardFrame => ['x', 'y', 'width', 'height'].every(key => Number.isFinite(frame?.[key]));
export function writeKeptCards(cards: readonly KeptCard[], storage: Pick<Storage, 'setItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage) {
  try {
    const stored = cards.filter(storable).flatMap(card => {
      // A camera is stored by its own details; a news card without the other stories of its place.
      const camera = cameraCardFromSelection(card.info), { newsCluster: _cluster, ...info } = card.info || {};
      const text = JSON.stringify({ id: card.id, frame: card.frame, open: card.open, info: camera ? selectionFromCamera(camera) : info.newsGeoPoint ? { ...info, newsGeoPoint: { ...info.newsGeoPoint, clusterMembers: undefined } } : info });
      return text.length <= STORED_CARD_BYTES ? [JSON.parse(text)] : [];
    });
    storage?.setItem(KEY, JSON.stringify(stored));
  } catch { /* the cards still work for this session */ }
}
export function readKeptCards(storage: Pick<Storage, 'getItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage, cameras: readonly PinnedCamera[] = []): KeptCard[] {
  let cards: KeptCard[] = [];
  try {
    const value = JSON.parse(storage?.getItem(KEY) || '[]');
    cards = (Array.isArray(value) ? value : []).filter((card: any) => card?.info && Number.isFinite(card.info.lat) && Number.isFinite(card.info.lng) && validFrame(card.frame) && card.id === keptCardId(card.info))
      .map((card: any) => ({ id: card.id, info: card.info, frame: card.frame, open: card.open === true }));
  } catch { cards = []; }
  // Cameras pinned by an earlier version are kept too.
  const held = new Set(cards.map(card => card.id)), missing = cameras.filter(camera => !held.has(`camera:${camera.id}`));
  return withinLimits([...missing.map(camera => ({ id: `camera:${camera.id}`, info: selectionFromCamera(camera), frame: FOLDED_FRAME, open: false })), ...cards]);
}
