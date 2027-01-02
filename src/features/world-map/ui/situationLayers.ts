import { ADSB_ATTRIBUTION, sampleArea } from '../contracts/aircraftObservation';
import { inSituationArea, type SituationArea, type SituationWatch } from './situation';
import { watchPlaces } from '../contracts/situationPlace';
import { watchCamera } from './situationCoverage';
import { areaCamera } from './situationAreaDraft';
import { MAP_LAYERS, publicCameraScope, type MapLayerHealth } from './layerRegistry';

type Point = { lat: number; lng: number };
type Camera = { latitude: number; longitude: number };
export type SituationLayerCount = { id: string; count: number; first: Point };
export type SituationLayerCoverage = {
  id: string; label: string; count: number; first?: Point;
  state: MapLayerHealth['state']; status: string; detail: string;
};

const cameras = new Set(MAP_LAYERS.filter(row => row.kind === 'camera').map(row => row.id));

/** Keep the full source inventory in Layers. A camera network only belongs
 * in the regional briefing when it has a loaded location in that region. */
export function briefingLayers(rows: readonly SituationLayerCoverage[]) {
  return rows.filter(row => row.count > 0 || !cameras.has(row.id));
}

const pointLayers = ['aviation', 'milAviation', 'earthquakes', 'firms', 'threats', 'cctv'] as const;
const observationLayers = MAP_LAYERS.filter(layer => layer.kind === 'camera' || pointLayers.some(id => id === layer.id));

/** Inputs are this globe's time-filtered observations, before the drawing budget or clustering.
 * Deliberately exclude private pins, stories, estimates, country-level centroids and official area alerts (a boundary marker cannot establish whether the situation intersects an alert area). */
type Observations = {
  aviation?: readonly Point[];
  milAviation?: readonly Point[];
  earthquakes?: readonly Point[];
  firms?: readonly Point[];
  threats?: readonly Point[];
  cctv?: readonly Point[];
  txdot?: readonly Camera[];
  austinMobilityCams?: readonly Camera[];
  publicTrafficCams?: readonly (Camera & { provider: string })[];
};

/** Count loaded records once under their enabled switch. Keep only a coordinate for navigation.
 * The catch-all public camera switch can overlap a named group, which takes precedence. */
export function situationLayerCounts(
  area: (SituationArea & {additionalPlaces?: {area: SituationArea}[]}) | null | undefined,
  active: Readonly<Record<string, boolean>>,
  observations: Observations,
  publicScope?: ReadonlyMap<string, string>,
): SituationLayerCount[] {
  if (!area) return [];
  const counts = new Map<string, SituationLayerCount>();
  const add = (id: string, point: Point) => {
    if (!inSituationArea(point, area) && !area.additionalPlaces?.some(place => inSituationArea(point, place.area))) return;
    const held = counts.get(id);
    if (held) held.count++;
    else counts.set(id, { id, count: 1, first: { lat: point.lat, lng: point.lng } });
  };

  for (const id of pointLayers) {
    if (active[id]) for (const row of observations[id] ?? []) add(id, row);
  }
  for (const id of ['txdot', 'austinMobilityCams'] as const) {
    if (active[id]) for (const row of observations[id] ?? []) add(id, { lat: row.latitude, lng: row.longitude });
  }
  if (observations.publicTrafficCams?.length) {
    const switches = publicScope ?? publicCameraScope(active);
    for (const camera of observations.publicTrafficCams) {
      const id = switches.get(camera.provider);
      if (id) add(id, { lat: camera.latitude, lng: camera.longitude });
    }
  }
  return [...counts.values()];
}

/** A moving observation row describes coverage of the whole monitored area, not an individual aircraft.
 * Frame that area instead of arbitrarily diving to one transient, possibly offshore ground position. */
export function situationLayerFocus(watch: SituationWatch, row: SituationLayerCoverage | undefined) {
  if (!row || !row.first || !row.count) return;
  const point = row.first;
  if (!inSituationArea(point, watch.area) && !watch.additionalPlaces?.some(place => inSituationArea(point, place.area))) return;
  if (row.id === 'aviation' || row.id === 'milAviation') {
    const places = watchPlaces(watch);
    return { ...(places.length ? watchCamera(places) : areaCamera(watch.area)), fitPlace: true };
  }
  return { ...point, range: 35_000, fitPlace: true };
}

/** Avoid rendering the whole map again when a refresh has no effect on the watched area. */
export function sameSituationLayers(a: readonly SituationLayerCount[], b: readonly SituationLayerCount[]) {
  return a.length === b.length && a.every((row, i) => row.id === b[i].id && row.count === b[i].count
    && row.first.lat === b[i].first.lat && row.first.lng === b[i].first.lng);
}

function coverageStatus(state: MapLayerHealth['state'], count: number): string {
  switch (state) {
    case 'ready': return count ? 'Loaded' : 'No observations loaded in area';
    case 'empty': return 'Source returned no records';
    case 'partial': return count ? 'Partial · may include older records' : 'Partial coverage';
    case 'loading': return count ? 'Refreshing · saved records' : 'Loading';
    case 'error': return count ? 'Refresh failed · saved records' : 'Load failed';
    case 'credentials': return 'Access required';
    case 'unavailable': return 'Unavailable';
    case 'idle': return count ? 'Paused · saved records' : 'Waiting';
  }
}

/** Only fixed copy and numeric times are suitable for the brief. Provider error messages can
 * include request details. Distinguish an empty view, an empty source and a missing answer. */
export function situationLayerCoverage(
  counts: readonly SituationLayerCount[],
  active: Readonly<Record<string, boolean>>,
  health: Readonly<Record<string, MapLayerHealth | undefined>>,
  mapTime: Date | null,
): SituationLayerCoverage[] {
  const result: SituationLayerCoverage[] = [];
  const lite = active.performanceMode !== false;
  for (const { id, label, kind, provider } of observationLayers) {
    if (!active[id]) continue;
    if (id === 'publicTrafficCams' && ![...publicCameraScope(active).values()].includes(id)) continue;
    const row = counts.find(item => item.id === id), count = row?.count ?? 0;
    const receipt = health[id], state = receipt?.state ?? 'idle';
    const status = mapTime && kind !== 'camera' && count && state === 'empty'
      ? 'Replay · current feed empty'
      : (mapTime ? kind === 'camera' ? 'Current locations · ' : 'Replay · ' : '') + coverageStatus(state, count);
    const notes: string[] = [];
    const sample = receipt?.aircraftSample;
    const regional = id === 'aviation' && Boolean(sample?.region);
    const earlier = sample?.earlier || receipt?.retained || state === 'error' || state === 'idle';
    if (kind === 'camera') {
      notes.push('Locations only. Images and operating status can differ.');
      if (mapTime) notes.push('The map time does not apply to these locations.');
      if (id === 'austinMobilityCams') notes.push(`Request limit of ${lite ? 260 : 500} locations.`);
      else if (id !== 'txdot' && id !== 'cctv') notes.push(`Request limit of ${lite ? 160 : 300} per provider.`);
      if (id === 'publicTrafficCams') notes.push('Individually enabled groups are counted separately.');
    } else {
      notes.push(regional && sample?.region ? `${ADSB_ATTRIBUTION} · ${sampleArea(sample.region)}. Flagged military aircraft excluded. Other watched places may lie outside the sample.` : (sample?.provider === 'ADSB.lol' ? ADSB_ATTRIBUTION : sample?.provider || provider) + '.');
      if (sample && !sample.fetchedAt) notes.push('Provider retrieval time unknown.');
      if (id === 'aviation' || id === 'milAviation') {
        notes.push('Coverage varies. The same aircraft may appear in both feeds.');
        if (mapTime) notes.push('Up to 600 tracks per feed and 240 positions per track. Includes loaded earlier snapshots. Last recorded position within five minutes of map time.');
      }
      if (id === 'firms') notes.push('Up to 250 thermal detections. Several may belong to the same fire.');
      if (id === 'threats') notes.push('Up to 100 open events. An area report is represented by a point near its centre.');
      if (id === 'earthquakes') notes.push('Reports from the daily feed.');
    }
    if (receipt?.updatedAt && Number.isFinite(receipt.updatedAt)) {
      notes.push(`Last response ${new Date(receipt.updatedAt).toLocaleString()}.`);
    }
    if ((state === 'partial' && !regional) || state === 'error') notes.push('Some sources could not be read. Saved records can predate the last response.');
    result.push({ id, label, count, ...(row && { first: row.first }), state, status: regional && !mapTime ? (earlier ? 'Regional · earlier' : 'ADSB.lol · regional') : status, detail: notes.join(' ') });
  }
  return result;
}
