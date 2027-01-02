import { useEffect, useMemo } from 'react';
import { GPS_DATA, GPS_LICENSE, GPS_PATH, GPS_REFRESH_MS, GPS_SOURCE, GPS_URL, type GpsCell, type GpsDay } from '../contracts/gpsInterference';
import type { LayerInsight } from '../runtime/layerInsights';
import { queueGeoLayerWorldMemory } from '../runtime/geoLayerMemory';
import type { OverlayLineLayer } from './components/categoryModelRenderer';
import { publishLayerInsights } from './layerInsightStore';
import { fetchLayerJson } from './layerAdapters';
import type { MapLayerHealth } from './layerRegistry';
import { recallMapLayerSnapshot, useMapLayerRequest } from './useMapLayerRequest';

const id = 'gpsInterference';
const colours = { yellow:'#ffd748', red:'#ff524a', purple:'#be7aff' };
const bands = Object.keys(colours) as GpsCell['colour'][];
const coverage = 'Aircraft reported reduced GPS accuracy. Cause unknown. Green cells are hidden. Blank areas may lack coverage.';
const empty: OverlayLineLayer[] = [];
const masked = (day: GpsDay) => day.masked_regions.join(', ') || 'None listed';
const receipt = (day: GpsDay) => ({updatedAt:day.fetchedAt, message:day.date+' UTC · Daily report · Masked regions '+masked(day)});

export function gpsProjection(day: GpsDay) {
  const groups: Record<GpsCell['colour'], number[][]> = { yellow:[], red:[], purple:[] };
  for (const cell of day.cells) groups[cell.colour].push(cell.ring);
  const lines: OverlayLineLayer[] = bands.filter(band => groups[band].length).map(band => ({
    key:'gps-'+band, color:colours[band], rings:groups[band], opacity:.96, altitude:1200,
  }));
  const insight: LayerInsight = {
    figures:[{label:'Outlined cells',value:day.cells.length.toLocaleString()},{label:'Green hidden',value:day.green.toLocaleString()}],
    facts:[{label:'Reported day',value:day.date+' UTC'},{label:'Published',value:day.updated.slice(0,16).replace('T',' ')+' UTC'},
      {label:'Masked regions',value:masked(day)}],
    legend:bands.map(band => ({color:colours[band],label:band[0].toUpperCase()+band.slice(1)+' · '+groups[band].length.toLocaleString()})),
    note:coverage+' Yellow, red and purple indicate increasing levels on the provider’s scale.',
  };
  return { lines, insight };
}

export function gpsMemory(day: GpsDay) {
  return {
    title:'GPSInterference.com · Aircraft GPS accuracy · '+day.date+' UTC', datasetId:'world-map-gps-interference',
    records:day.cells, idOf:(row: GpsCell) => row.date+'/'+row.cell,
    tags:['world-map','aviation','gps','geo-layer'], labels:['Aircraft GPS accuracy'],
    metadata:{provider:'GPSInterference.com', sourceUrl:GPS_SOURCE, endpoint:GPS_URL, layer:id, date:day.date, updated:day.updated,
      attribution:'Source GPSInterference.com ('+GPS_SOURCE+'). Contains data from adsb.lol ('+GPS_DATA+'). ODbL v1.0.', license:GPS_LICENSE,
      masked_regions:day.masked_regions, greenHidden:day.green, coverage, geometry:'Closed polygon rings in longitude, latitude degrees. Last point joins first.'},
  };
}

export function gpsAtTime(day: GpsDay|null, time: Date|null) {
  if (!day || !time) return day;
  return Date.parse(day.updated) <= time.getTime() && day.date === time.toISOString().slice(0,10) ? day : null;
}

export function useGpsInterference(enabled: boolean, time: Date|null, onHealth?: (id:string,health:MapLayerHealth)=>void, opening = false) {
  const answer = useMapLayerRequest<GpsDay>({
    id, enabled:enabled && !time, onHealth, deferFirstRead:opening, deferredStartDelayMs:800,
    refreshMs:GPS_REFRESH_MS, retryBaseMs:15*60_000, receiptOf:receipt,
    load:signal => fetchLayerJson(GPS_PATH,signal), count:day => day.cells.length,
    onData(day, _health, origin) { if (origin === 'request') queueGeoLayerWorldMemory(id,gpsMemory(day)); },
  });
  const replay = Boolean(time);
  const retained = enabled && replay ? recallMapLayerSnapshot(id+'\u0000',Date.now(),GPS_REFRESH_MS)?.value as GpsDay|undefined : null;
  const day = gpsAtTime(retained || answer,time);
  const projection = useMemo(() => day ? gpsProjection(day) : null, [day]);
  useEffect(() => {
    if (!replay || !enabled) return;
    onHealth?.(id, day ? {...receipt(day),state:'ready',count:day.cells.length} :
      {state:'idle',message:'Hidden in replay. No matching published daily report is available here.'});
  }, [replay, enabled, day, onHealth]);
  useEffect(() => {
    if (!projection) return;
    publishLayerInsights({[id]:{kind:'built',insight:projection.insight}});
    return () => publishLayerInsights({[id]:null});
  }, [projection]);
  return { lines: projection?.lines || empty, day };
}
