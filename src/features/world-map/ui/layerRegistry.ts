import { populationColumnScale } from '../runtime/populationColumns';
import { NEWS_CATEGORY_META, NEWS_CATEGORY_LAYER_IDS, NEWS_REGION_LABELS, NEWS_REGION_LAYER_IDS } from '../runtime/geographic-data/newsGeoExtraction';

export type MapLayerGroup = 'news' | 'world' | 'transport' | 'environment' | 'aviation' | 'settings';
export type MapLayerDescriptor = {
  id: string; label: string; group: MapLayerGroup; provider: string; description: string;
  defaultEnabled: boolean; kind: 'news' | 'camera' | 'point' | 'notice' | 'setting' | 'conditions' | 'private-evidence';
  providers?: readonly string[]; unavailableReason?: string;
};
export type MapLayerHealth = {
  state: 'idle' | 'loading' | 'ready' | 'empty' | 'partial' | 'error' | 'credentials' | 'unavailable';
  count?: number; updatedAt?: number; message?: string;
  aircraftSample?: import('../contracts/aircraftObservation').AircraftSample;
  retained?: boolean;
};
const camera = (id: string, label: string, providers: string[], defaultEnabled = false): MapLayerDescriptor => ({
  id, label, providers, defaultEnabled, group: 'transport', provider: label, kind: 'camera',
  description: 'Official camera locations. Open a pin to inspect available images or video; provider coverage can be partial.',
});
export const MAP_LAYER_GROUPS: { id: MapLayerGroup; label: string }[] = [
  { id: 'news', label: 'News & saved searches' }, { id: 'world', label: 'World data' }, { id: 'transport', label: 'Cameras & transport' },
  { id: 'environment', label: 'Environment & alerts' }, { id: 'aviation', label: 'Aviation & satellite' },
  { id: 'settings', label: 'Map display' },
];
export const MAP_LAYERS: readonly MapLayerDescriptor[] = [
  { id: 'newsBreaking', label: 'Breaking news', group: 'news', provider: 'Flash Wire / Global Feed', description: 'Located breaking and high-priority reports. Approximate placements are labeled.', defaultEnabled: true, kind: 'news' },
  ...Object.entries(NEWS_CATEGORY_LAYER_IDS).map(([category, id]) => ({
    id, label: NEWS_CATEGORY_META[category as keyof typeof NEWS_CATEGORY_META].label, group: 'news' as const,
    provider: 'Global Feed', description: 'Topic projection of loaded news, with original article and location evidence.', defaultEnabled: true, kind: 'news' as const,
  })),
  ...Object.entries(NEWS_REGION_LAYER_IDS).map(([region, id]) => ({
    id, label: NEWS_REGION_LABELS[region as keyof typeof NEWS_REGION_LABELS], group: 'news' as const,
    provider: 'Global Feed', description: 'Regional projection of loaded news; a region is not an exact incident location.', defaultEnabled: true, kind: 'news' as const,
  })),
  { id: 'newsCustomLayers', label: 'Saved news searches', group: 'news', provider: 'Your saved searches', description: 'Keep existing pinned queries, edit their locations or create a new news layer.', defaultEnabled: true, kind: 'news' },
  { id: 'gmailEvidence', label: 'Gmail · granted saved evidence', group: 'news', provider: 'Private local evidence', description: 'Only individually saved/reviewed and map-granted messages. Revoke per message; reconnect invalidates grants. Not sent to Ask Map or AI.', defaultEnabled: false, kind: 'private-evidence' },
  // World datasets (owner approval 27 Nov 2026), drawn from retained publisher files; every place figure is in Unified Memory.
  { id: 'worldCountryBorders', label: 'Country borders', group: 'world', provider: 'Natural Earth (public domain)', description: 'Natural Earth de facto outlines. The bundled 1:50m overview may omit small territories. The 1:10m layer replaces it when available. Neither marks alert zones.', defaultEnabled: true, kind: 'point' },
  { id: 'worldRegionBorders', label: 'State and province borders', group: 'world', provider: 'Natural Earth (public domain)', description: 'First-level divisions (states, provinces, regions) from a continental zoom in.', defaultEnabled: false, kind: 'point' },
  { id: 'worldAirports', label: 'Airports', group: 'world', provider: 'OurAirports', description: 'Airports, airfields and heliports that are not closed; the largest in view come first. Positions as the publisher lists them.', defaultEnabled: false, kind: 'point' },
  { id: 'cityModels', label: '3D & 4D city models', group: 'world', provider: 'Geoscope', description: 'Find city models, urban datasets and simulations by city. Project locations are city references. Check the listed source for licence and update time.', defaultEnabled: false, kind: 'point' },
  { id: 'worldCables', label: 'Submarine cables', group: 'world', provider: 'TeleGeography Submarine Cable Map', description: 'Every listed submarine cable and landing station, kept in Unified Memory, with a light pulse along each route. The pulse is a visual, not measured traffic. Click a cable or station for its card; cut cables in a scenario to see which stations lose every listed cable.', defaultEnabled: false, kind: 'point' },
  { id: 'worldTectonicPlates', label: 'Tectonic plates', group: 'world', provider: 'PB2002 (Bird 2003; ODC-By)', description: '52 plates and the boundaries between them; subduction zones in a warmer colour. Plates are kept in Unified Memory with the plates they border.', defaultEnabled: false, kind: 'point' },
  { id: 'worldElevation', label: 'Elevation and depth contours', group: 'world', provider: 'Terrain tiles (AWS Open Data, Mapzen/Tilezen)', description: 'Contour lines from the terrain under the view, from a regional zoom in: heights drawn at their own height (every fifth brighter) and ocean depths on the sea surface. The interval is chosen from the view\'s range of heights or depths.', defaultEnabled: false, kind: 'point' },
  { id: 'worldPowerPlants', label: 'Power plants', group: 'world', provider: 'WRI Global Power Plant Database (CC BY 4.0)', description: 'About 35,000 plants with fuel and capacity, as of 2021: newer plants are missing. The largest in view come first.', defaultEnabled: false, kind: 'point' },
  { id: 'worldPopulation', label: 'Population columns', group: 'world', provider: 'Kontur Population (CC BY 4.0)', description: 'Kontur estimates per hexagon (2023). ' + populationColumnScale + ' The largest populations appear first.', defaultEnabled: false, kind: 'point' },
  { id: 'worldConflictEvents', label: 'Conflict events', group: 'world', provider: 'UCDP GED 26.1 (CC BY 4.0)', description: 'Organised violence events with fatality estimates, from the publisher\'s last three years (or the map year). Some positions are only country- or region-level; each record says which.', defaultEnabled: false, kind: 'point' },
  camera('austinMobilityCams', 'Austin Mobility', ['austin-mobility'], true),
  camera('cctv', 'London · TfL', [], true), camera('txdot', 'Texas · TxDOT', []),
  ...['Manhattan', 'Brooklyn', 'Queens', 'Bronx', 'StatenIsland'].map(area => camera(`trafficNyc${area}`, `New York · ${area === 'StatenIsland' ? 'Staten Island' : area}`, [`nyc-${area === 'StatenIsland' ? 'staten-island' : area.toLowerCase()}`], true)),
  ...['North', 'Central', 'South', 'West', 'East'].map(area => camera(`trafficSeattle${area}`, `Seattle · ${area}`, [`seattle-${area.toLowerCase()}`], true)),
  camera('trafficFlorida511', 'Florida · FL511', ['fl511']), { ...camera('trafficOntario511', 'Ontario · 511', ['on511']), description: 'Official camera locations. Requires a server-side ONTARIO_511_API_KEY; obtain access through Ontario 511.' },
  camera('trafficCaliforniaCams', 'California · Caltrans', ['ca-d1', 'ca-d2', 'ca-d3', 'ca-d4', 'ca-d5', 'ca-d6', 'ca-d7', 'ca-d8', 'ca-d9', 'ca-d10', 'ca-d11', 'ca-d12']),
  { ...camera('trafficHongKongCams', 'Hong Kong · Transport Department', ['hk-island', 'hk-kowloon', 'hk-new-territories']), description: 'Official traffic snapshot images, courtesy of the Hong Kong Government Transport Department. Updated every two minutes; outages may show a No Service image.' },
  { ...camera('trafficFinlandCams', 'Finland · Fintraffic / Digitraffic', ['finland-digitraffic']), description: 'One published road weather camera view per station. Fintraffic / Digitraffic, CC BY 4.0. Images update approximately every ten minutes.' },
  { ...camera('trafficSingaporeCams', 'Singapore · LTA / data.gov.sg', ['singapore-lta']), description: 'Latest published traffic imagery with source capture times. Land Transport Authority, Singapore Open Data Licence; source coverage varies.' },
  camera('trafficKeyed511', 'Regional 511 network', ['ny511', 'ga511', 'wi511', 'ak511', 'az511', 'id511', 'nv511', 'ut511', 'la511']),
  camera('publicTrafficCams', 'All public DOT / 511', []),
  { id: 'tomtomFlow', label: 'TomTom · road flow', group: 'transport', provider: 'TomTom Traffic', description: 'Nearest-road live speed geometry at the selected point. Server key and monthly ceiling; no tracked vehicles or historical replay.', defaultEnabled: false, kind: 'conditions' },
  { id: 'tomtomIncidents', label: 'TomTom · local incidents', group: 'transport', provider: 'TomTom Orbis v2', description: 'Present incidents around your selected city-scale location. Server key and monthly ceiling; not global coverage.', defaultEnabled: false, kind: 'conditions' },
  { id: 'weatherTimeline', label: 'Weather · forecast & history', group: 'environment', provider: 'Open-Meteo', description: 'Seven-day hourly point forecast and selectable ERA5 historical dates. Model estimates/reanalysis, not direct observations. Personal non-commercial public API.', defaultEnabled: false, kind: 'conditions' },
  { id: 'earthquakes', label: 'Earthquakes', group: 'environment', provider: 'USGS', description: 'Earthquakes reported in the past day. Magnitude is not a threat classification.', defaultEnabled: false, kind: 'point' },
  { id: 'worldOutages', label: 'Internet outages', group: 'environment', provider: 'Cloudflare Radar (token) · IODA', description: 'Country-level internet outages from the last 7 days, with their reported cause (for example a cable cut) where Cloudflare Radar gives one. Each marker sits at the country\'s population centre; the sources give the country, not the place. Kept in Unified Memory.', defaultEnabled: false, kind: 'point' },
  { id: 'cyberC2', label: 'Cyber · botnet C2 servers', group: 'environment', provider: 'Feodo Tracker (abuse.ch, CC0)', description: 'Botnet command-and-control servers by hosting country: a listing, not an observed attack. The data gives only the country, so each marker sits at the country\'s population centre.', defaultEnabled: false, kind: 'point' },
  { id: 'civilianAlerts', label: 'Civilian alerts', group: 'environment', provider: 'Public agencies, IFRC and GDACS', description: 'Published warnings and separately labelled GDACS hazard assessments. Filter loaded reports by country, place or source. Coverage varies by authority. Israel Home Front Command has a portal link only. Always check local authorities.', defaultEnabled: false, kind: 'point' },
  { id: 'stormAlerts', label: 'Storm watches & warnings · US', group: 'environment', provider: 'US National Weather Service', description: 'Current official NWS storm-related watches and warnings. Amber watches and red warnings use published outlines only; named zones without geometry remain in the list. United States and territories. Live snapshots only.', defaultEnabled: false, kind: 'point' },
  { id: 'threats', label: 'Natural events', group: 'environment', provider: 'NASA EONET', description: 'NASA EONET open events, including severe storms. Historic lines connect reported point observations. Official watches and warnings are provided separately.', defaultEnabled: false, kind: 'point' },
  { id: 'firms', label: 'Active fires', group: 'environment', provider: 'NASA FIRMS', description: 'Satellite thermal detections. Requires a server-side FIRMS MAP_KEY.', defaultEnabled: false, kind: 'point' },
  { id: 'austinPublicSafetyAlerts', label: 'Austin safety alerts', group: 'environment', provider: 'City of Austin', description: 'Retains the existing historical alert feature, without presenting expired fixtures as current alerts.', defaultEnabled: true, kind: 'point', unavailableReason: 'No live alert adapter is connected; historical alerts have expired.' },
  { id: 'airRestrictions', label: 'Airspace restrictions', group: 'aviation', provider: 'FAA · EASA', description: 'Flight prohibitions and advisories for specified operators. Some no-fly zones have no published outline here.', defaultEnabled: false, kind: 'notice' },
  { id: 'oilPassages', label: 'Oil chokepoints', group: 'transport', provider: 'EIA · World Oil Transit Chokepoints', description: 'Historical throughput for major oil routes, in million barrels per day. Compare annual estimates and the first half of 2025 in Activity → Oil routes.', defaultEnabled: false, kind: 'point' },
  { id: 'seaRestrictions', label: 'Maritime restrictions', group: 'transport', provider: 'NAVAREA · maritime warnings', description: 'Exclusion areas, blockades and warnings where published. A warning alone does not establish a blockade.', defaultEnabled: false, kind: 'notice' },
  { id: 'gpsInterference', label: 'GPS interference · daily', group: 'aviation', provider: 'GPSInterference.com · adsb.lol (ODbL v1.0)', description: 'Published areas of degraded aircraft GPS accuracy. Data are delayed, coverage is incomplete and the cause is unknown. Green cells are hidden.', defaultEnabled: false, kind: 'point' },
  { id: 'milAviation', label: 'Military aviation', group: 'aviation', provider: 'ADSB.lol', description: 'Aircraft reported by ADSB.lol contributors (ODbL 1.0). Coverage is incomplete.', defaultEnabled: false, kind: 'point' },
  { id: 'aviation', label: 'Civil aviation', group: 'aviation', provider: 'ADSB.lol / OpenSky when licensed', description: 'ADSB.lol contributors (ODbL 1.0) cover 250 nm around the rounded watch or map center. OpenSky needs a written operational license. Military flags and receiver coverage are incomplete.', defaultEnabled: false, kind: 'point' },
  // Satellites: SGP4 positions computed in the app from CelesTrak element sets (the 'satellites' id keeps saved preferences).
  { id: 'satellites', label: 'Satellites · stations & brightest', group: 'aviation', provider: 'CelesTrak elements', description: 'The ISS, other crewed stations and the brightest objects in orbit, moving in real time. Positions are computed in the app from public orbital elements; accuracy falls as elements age. Not imagery.', defaultEnabled: false, kind: 'point' },
  { id: 'satellitesGps', label: 'Satellites · GPS', group: 'aviation', provider: 'CelesTrak elements', description: 'Operational GPS satellites in medium Earth orbit (about 20,200 km), computed in the app.', defaultEnabled: false, kind: 'point' },
  { id: 'satellitesWeather', label: 'Satellites · weather', group: 'aviation', provider: 'CelesTrak elements', description: 'Weather satellites, including geostationary ones that hold one spot over the equator.', defaultEnabled: false, kind: 'point' },
  { id: 'satellitesStarlink', label: 'Satellites · Starlink', group: 'aviation', provider: 'CelesTrak elements', description: 'An even sample of the Starlink constellation (thousands of satellites); the layer says how many are shown of the total.', defaultEnabled: false, kind: 'point' },
  { id: 'satellitesMilitary', label: 'Satellites · public military missions', group: 'aviation', provider: 'CelesTrak elements', description: 'Public Military GP catalogue. Mission colours reflect documented programme purposes joined by NORAD and international designator. Unmatched spacecraft remain unknown. Coverage is limited to published elements and does not establish current operation or tasking.', defaultEnabled: false, kind: 'point' },
  { id: 'liveuamap', label: 'Liveuamap conflicts', group: 'aviation', provider: 'Liveuamap', description: 'Existing layer preference retained. A licensed adapter must be configured before data can appear.', defaultEnabled: false, kind: 'point', unavailableReason: 'Provider adapter and access are not connected.' },
  { id: 'acled', label: 'ACLED events', group: 'aviation', provider: 'ACLED', description: 'Existing layer preference retained. Requires an authorized ACLED adapter; no fabricated events.', defaultEnabled: false, kind: 'point', unavailableReason: 'Provider adapter and access are not connected.' },
  ...[{ id: 'performanceMode', label: 'Lite rendering', description: 'Reduce concurrent globe markers; original records and research remain accessible.' }, { id: 'labels', label: 'Geographic labels', description: 'Show or hide native globe place labels.' }, { id: 'hybrid', label: 'Street overlay', description: 'Switch between native hybrid and satellite display.' }, { id: 'newsCards', label: 'News cards when zoomed out', description: 'Show the most important located stories as small cards on the whole-globe view, spread so they do not overlap.' }].map(row => ({ ...row, group: 'settings' as const, provider: 'Map display', defaultEnabled: true, kind: 'setting' as const })),
];
/** Point layers served by the orbit adapter (CelesTrak elements → SGP4 in SatelliteLayer), not MAP_POINT_ADAPTERS. */
export const ORBIT_LAYER_IDS=['satellites','satellitesGps','satellitesWeather','satellitesStarlink','satellitesMilitary'] as const;
/** Point layers served by their own scenes rather than MAP_POINT_ADAPTERS: the dataset scene (useWorldDatasetScene),
 * daily GPS polygons (useGpsInterference), the infrastructure scene (InfrastructureScene), outage request (GlobeView, adapter key `outages`) and the official NWS area scene (`useStormAlerts`). */
export const SCENE_LAYER_IDS = ['oilPassages', 'gpsInterference', 'cityModels', 'worldCountryBorders', 'worldRegionBorders', 'worldAirports', 'worldPowerPlants', 'worldPopulation', 'worldConflictEvents', 'worldCables', 'worldTectonicPlates', 'worldOutages', 'worldElevation', 'stormAlerts', 'civilianAlerts'] as const;
export const MAP_LAYER_DEFAULTS = Object.fromEntries(MAP_LAYERS.map(layer => [layer.id, layer.defaultEnabled]));
export const PUBLIC_CAMERA_GROUPS = MAP_LAYERS.filter(layer => layer.providers?.length);
const DEFAULT_PUBLIC_PROVIDERS = PUBLIC_CAMERA_GROUPS.filter(layer => layer.id.startsWith('trafficNyc') || layer.id.startsWith('trafficSeattle')).flatMap(layer => [...layer.providers!]);
/** Layers that are on but need the operator's hand: unavailable in this host, failing, missing credentials or only partly
 * loaded. The map's layer bar counts them and Data layers can show only these (owner, 29 Nov 2026). */
export function layersNeedingAttention(active: Readonly<Record<string, boolean>>, health: Readonly<Record<string, MapLayerHealth | undefined>>) {
  return MAP_LAYERS.filter(layer => active[layer.id] && Boolean(layer.unavailableReason || ['error', 'credentials', 'partial'].includes(health[layer.id]?.state || '')));
}
/** One switch per requested provider. A named group takes precedence over the aggregate
 * switch so a retained response is projected consistently while a new request is in flight. */
export function publicCameraScope(active: Readonly<Record<string, boolean>>, lite = active.performanceMode !== false) {
  const providers = new Map<string, string>();
  if (active.publicTrafficCams) {
    DEFAULT_PUBLIC_PROVIDERS.forEach(id => providers.set(id, 'publicTrafficCams'));
    if (!lite) MAP_LAYERS.find(layer => layer.id === 'trafficKeyed511')?.providers?.forEach(id => providers.set(id, 'publicTrafficCams'));
  }
  for (const group of PUBLIC_CAMERA_GROUPS) {
    if (!active[group.id] || group.id === 'austinMobilityCams') continue;
    for (const id of group.providers!) providers.set(id, group.id);
  }
  return providers;
}
export function activePublicCameraProviders(active: Record<string, boolean>, lite: boolean) {
  return [...publicCameraScope(active, lite).keys()].sort();
}
export function publicCameraIsVisible(provider: string, active: Record<string, boolean>) {
  return publicCameraScope(active).has(provider);
}
export function summarizeCameraHealth(providerIds: readonly string[], results: readonly { id: string; status: string; count: number; error?: string; stale?: boolean }[], updatedAt = Date.now()): MapLayerHealth {
  const rows = providerIds.map(id => results.find(row => row.id === id));
  const successes = rows.filter(row => row?.status === 'ok');
  const count = rows.reduce((total, row) => total + (row?.status === 'ok' || row?.stale ? row.count || 0 : 0), 0);
  const missing = rows.filter(row => row?.status === 'missing-key').length;
  const failed = rows.length - successes.length - missing;
  const stale = rows.filter(row => row?.stale).length;
  const message = [missing ? `${missing} provider(s) need credentials` : '', failed ? `${failed} provider(s) unavailable` : '', stale ? `${stale} showing last successful snapshot` : ''].filter(Boolean).join(' · ');
  return { state: successes.length === rows.length && rows.length ? (count ? 'ready' : 'empty') : successes.length ? 'partial' : missing && !failed ? 'credentials' : 'error', count, updatedAt, message: message || undefined };
}
/** Request state is shared, but a provider group must never inherit the
 * aggregate camera count during loading, failure or hidden-tab pause. */
export function cameraGroupRequestHealth(providerIds: readonly string[], results: readonly { id: string; status: string; count: number }[], request: MapLayerHealth): MapLayerHealth {
  const hasSnapshot = providerIds.some(id => results.some(row => row.id === id));
  return { ...request, count: hasSnapshot ? summarizeCameraHealth(providerIds, results).count : undefined };
}
