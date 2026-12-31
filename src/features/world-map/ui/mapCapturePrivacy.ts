import { newsPointLayerIds, type NewsGeoPoint } from '../runtime/geographic-data/newsGeoExtraction';
import { isOpenSkyObservation } from '../contracts/aircraftObservation';

export const BUILDING_FRAME_RESTRICTION = 'Close the temporary building view before taking a picture.';
export const GRAPH_FRAME_RESTRICTION = 'Remove the temporary Neural Map selection before taking a picture.';
export const OPENSKY_FRAME_RESTRICTION = 'Hide the OpenSky observations before taking a picture. Saving them requires separate data permission.';

type Card = { objectId?: string; newsGeoPoint?: NewsGeoPoint; newsCluster?: readonly NewsGeoPoint[]; aircraft?: unknown; source?: string; layerId?: string; id?: string };
const privateCard = (card: Card | undefined) => Boolean(card?.newsGeoPoint?.privateSourceType
  || card?.newsGeoPoint?.clusterMembers?.some(point => point.privateSourceType)
  || (Array.isArray(card?.newsCluster) && card.newsCluster.some(point => point.privateSourceType)));

/** Check again at capture time. A pinned email can outlive the layer that produced it. */
export function mapPictureRestrictions(input: {
  privateLayers: string[]; privatePins?: boolean; temporaryGraph?: boolean; temporaryBuilding?: boolean; openSkyLayer?: boolean;
  memory: boolean; connections: boolean; table: boolean;
  points: readonly NewsGeoPoint[]; active: Record<string, boolean>; emailInFeed: boolean;
  selection?: Card; cards: readonly { info: Card }[];
}) {
  // Even a folded or hidden panel leaves the selected markers and lines
  // inside the provider surface. Display permission does not cover pictures.
  if (input.temporaryBuilding) return BUILDING_FRAME_RESTRICTION;
  if (input.temporaryGraph) return GRAPH_FRAME_RESTRICTION;
  if (input.openSkyLayer || isOpenSkyObservation(input.selection) || input.cards.some(card => isOpenSkyObservation(card.info))) return OPENSKY_FRAME_RESTRICTION;
  const blocked = [...input.privateLayers];
  // The map itself draws the location of the selected record, even with
  // every panel hidden. Do not turn this into a new, exportable marker.
  if (input.selection?.objectId && !input.selection.newsGeoPoint) blocked.push('the selected record');
  if (input.memory) blocked.push('your Memory layers');
  if (input.connections) blocked.push('record connections');
  if (input.table) blocked.push('your data layer');
  if (input.privatePins || input.emailInFeed || privateCard(input.selection) || input.cards.some(card => privateCard(card.info))
      || input.points.some(point => point.privateSourceType && newsPointLayerIds(point).some(id => input.active[id]))) {
    blocked.push('private email stories');
  }
  return blocked.length ? `Hide ${blocked.join(', ')} before taking a picture. It would save private details with the map.` : undefined;
}
