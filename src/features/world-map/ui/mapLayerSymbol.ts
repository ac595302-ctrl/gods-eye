import {MAP_LAYERS,type MapLayerDescriptor} from './layerRegistry';
export type MapLayerSymbol='news'|'camera'|'weather'|'traffic'|'quake'|'event'|'fire'|'ship'|'aircraft'|'military'|'satellite'|'mail'|'records'|'settings'|'cable'|'landing'|'plates'|'outage'|'elevation';
export function mapLayerSymbol(layer:Pick<MapLayerDescriptor,'id'|'kind'>):MapLayerSymbol{
 if(layer.kind==='news')return 'news';if(layer.kind==='camera')return 'camera';if(layer.kind==='setting')return 'settings';if(layer.kind==='private-evidence')return 'mail';
 return ({weatherTimeline:'weather',stormAlerts:'event',civilianAlerts:'event',tomtomFlow:'traffic',tomtomIncidents:'traffic',earthquakes:'quake',cyberC2:'event',threats:'event',firms:'fire',austinPublicSafetyAlerts:'event',aviation:'aircraft',airRestrictions:'aircraft',seaRestrictions:'ship',milAviation:'military',satellites:'satellite',satellitesGps:'satellite',satellitesWeather:'satellite',satellitesStarlink:'satellite',liveuamap:'event',acled:'event',worldAirports:'aircraft',worldConflictEvents:'event',worldCables:'cable',worldTectonicPlates:'plates',worldOutages:'outage',worldElevation:'elevation'} as Record<string,MapLayerSymbol>)[layer.id]||'records';
}
/** The symbol of the layer a captured record is on; undefined for a record on no known layer (a pinned place). */
export function layerSymbolOf(layerId:string):MapLayerSymbol|undefined{
 if(layerId.startsWith('news'))return 'news';
 const layer=MAP_LAYERS.find(item=>item.id===layerId);return layer?mapLayerSymbol(layer):undefined;
}
