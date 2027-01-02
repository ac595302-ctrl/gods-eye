import type { MapLayerDescriptor } from '../ui/layerRegistry';
import type { GeoLayerSnapshot } from './geoLayerMemory';
import type { WeatherSeries } from '../../../shared/worldView';

type Snapshot = Omit<GeoLayerSnapshot,'id'>;

/** One source of truth for the layer detail and the searchable data directory.
 * The directory is never a claim that a feed is enabled or a receipt exists. */
export function retentionFor(layer: MapLayerDescriptor): string {
  if (layer.unavailableReason) return 'Directory only. ' + layer.unavailableReason;
  if (layer.kind === 'private-evidence') return 'Private grants stay with the original record. No public copy.';
  if (layer.kind === 'camera') return 'Camera listings and hourly inspection receipts. Pictures stay in the local viewer.';
  if (layer.kind === 'news') return 'Original reports in Global Feed. Map filters do not create extra copies.';
  if (layer.kind === 'notice') return 'Published notices and source references, subject to provider coverage.';
  if (layer.id === 'cityModels') return 'Project references by city and edition. Model files stay with their publishers.';
  if (layer.id.startsWith('satellites')) return 'Element set summaries by group and epoch. Positions are calculated on demand.';
  if (layer.id.startsWith('tomtom')) return 'Directory only. Selected roads and licensed traffic geometry stay in the viewer.';
  if (layer.id === 'weatherTimeline') return 'Weather model values for the selected area. Location is rounded and kept internal.';
  if (layer.id === 'austinPublicSafetyAlerts') return 'Historical layer only. Expired areas do not generate observations.';
  if (layer.id === 'aviation' || layer.id === 'milAviation') return 'Hourly ADSB.lol reception counts. OpenSky stays in the viewer.';
  if (layer.id === 'gpsInterference') return 'Daily yellow, red and purple cell outlines, aircraft counts, publication time and masked regions.';
  if (layer.id === 'worldElevation') return 'Directory only. Contour tiles render on demand.';
  if (layer.group === 'world') return 'World dataset references and indexed places. Rendering does not create new observations.';
  if (layer.kind === 'setting') return 'Display setting only.';
  return 'New and changed provider records from each successful read.';
}

export function directorySnapshot(layers: readonly MapLayerDescriptor[]): Snapshot {
  const records = layers.filter(layer => layer.kind !== 'setting').map(layer => ({
    id: layer.id, name: layer.label, group: layer.group, provider: layer.provider, description: layer.description,
    retention: retentionFor(layer), ...(layer.providers?.length ? { providers: layer.providers } : {}),
  }));
  return { title:'World Map · Data sources and retention',datasetId:'world-map-layer-directory',
    tags:['world-map','sources','coverage'], labels:['Layer directory'], records,
    metadata:{coverage:'Catalogue only. No user selections, health claims, or observations.',layerCount:records.length} };
}

export function orbitalSummary(layer: string, packet: {
  group: string; attribution:string; fetchedAt:string; elements: readonly { EPOCH:string|number }[];
}): Snapshot | null {
  if (!packet.elements.length) return null;
  let start = '', end = '';
  for (const row of packet.elements) {
    const epoch = String(row.EPOCH);
    if (!start || epoch < start) start = epoch;
    if (epoch > end) end = epoch;
  }
  return {title:'CelesTrak · ' + packet.group + ' · Element set',datasetId:'world-map-'+layer,
    tags:['satellites',layer],labels:['Orbital element set'],
    records:[{id:packet.group, count:packet.elements.length, earliestEpochUtc:start, latestEpochUtc:end}],
    metadata:{coverage:'Orbital elements only. Calculated positions are not live imagery.',provider:packet.attribution,retrievedAt:packet.fetchedAt}};
}

export function weatherSnapshot(data: WeatherSeries): Snapshot | null {
  if (!data.frames.length) return null;
  const lat = +data.location.lat.toFixed(1), lng = +data.location.lng.toFixed(1);
  const id = [lat,lng,data.mode,data.model].join('/');
  return {title:'Open-Meteo · '+data.mode+' · '+lat+', '+lng, datasetId:'world-map-weather',
    sensitivity:'internal', tags:['weather',data.mode], labels:['Weather model'],
    records:data.frames.map(frame=>({ ...frame,id:id+'/'+frame.validAt,runAt:data.runAt })),
    metadata:{lat,lng,model:data.model,mode:data.mode,provider:data.attribution,retrievedAt:data.fetchedAt,
      coverage:'Model output. Approximate area to 0.1 degrees. Times refer to model validity.'}};
}
