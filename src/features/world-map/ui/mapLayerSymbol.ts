import { MAP_LAYERS, type MapLayerDescriptor } from './layerRegistry';

export type MapLayerSymbol =
  | 'news' | 'camera' | 'weather' | 'traffic' | 'quake' | 'event' | 'fire' | 'ship' | 'aircraft'
  | 'military' | 'satellite' | 'mail' | 'records' | 'settings' | 'cable' | 'landing' | 'plates'
  | 'outage' | 'elevation' | 'border' | 'division' | 'power' | 'people' | 'city' | 'cyber' | 'siren'
  | 'storm' | 'incident' | 'airNotice' | 'seaNotice' | 'gps' | 'orbitWeather' | 'constellation'
  | 'speed' | 'labels' | 'hybrid' | 'cards' | 'interference' | 'mission' | 'oil';

// One silhouette follows a layer from the picker to pins and saved map results.
const symbols = new Map<string, MapLayerSymbol>([
  ['worldCountryBorders','border'], ['worldRegionBorders','division'], ['worldPowerPlants','power'],
  ['worldPopulation','people'], ['cityModels','city'], ['cyberC2','cyber'], ['civilianAlerts','siren'],
  ['stormAlerts','storm'], ['tomtomIncidents','incident'], ['airRestrictions','airNotice'],
  ['oilPassages','oil'], ['seaRestrictions','seaNotice'], ['satellitesMilitary','mission'], ['satellitesGps','gps'],
  ['satellitesWeather','orbitWeather'], ['satellitesStarlink','constellation'], ['performanceMode','speed'],
  ['labels','labels'], ['hybrid','hybrid'], ['newsCards','cards'], ['weatherTimeline','weather'],
  ['tomtomFlow','traffic'], ['earthquakes','quake'], ['threats','event'], ['firms','fire'],
  ['austinPublicSafetyAlerts','event'], ['aviation','aircraft'], ['milAviation','military'],
  ['satellites','satellite'], ['liveuamap','event'], ['acled','event'], ['worldAirports','aircraft'],
  ['worldConflictEvents','event'], ['worldCables','cable'], ['worldTectonicPlates','plates'],
  ['worldOutages','outage'], ['worldElevation','elevation'], ['gpsInterference','interference'],
]);
const families: Partial<Record<MapLayerDescriptor['kind'], MapLayerSymbol>> = {
  news:'news', camera:'camera', setting:'settings', 'private-evidence':'mail',
};

export function mapLayerSymbol(layer: Pick<MapLayerDescriptor,'id'|'kind'>): MapLayerSymbol {
  return symbols.get(layer.id) ?? families[layer.kind] ?? 'records';
}

/** A pinned place can have no known layer. */
export function layerSymbolOf(layerId: string): MapLayerSymbol | undefined {
  const layer = MAP_LAYERS.find(item => item.id === layerId);
  return layer ? mapLayerSymbol(layer) : layerId.startsWith('news') ? 'news' : undefined;
}
