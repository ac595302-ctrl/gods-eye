import { safeWorldMediaUrl } from '../../../shared/worldView';
import type { InsightItem, LayerInsightInput } from './layerInsights';

export const cityCatalogUrl = 'https://asturksever.github.io/Geoscope/data/geoscope-data.json';
type Project = { id: string; name: string; url: string; maker: string; rights: string; summary: string; sources: string[] };
export type ModelCity = { id: string; city: string; country: string; lat: number; lng: number; projects: Project[]; edition: string };
const clean = (text: unknown, length = 120) => typeof text === 'string' ? text.trim().replace(/[\u0000-\u001f]/g, ' ').slice(0,length) : '';
export function projectUrl(input: unknown) {
  const href = safeWorldMediaUrl(input);
  if (!href?.startsWith('https://') || href.length > 1200) return null;
  const host = new URL(href).hostname;
  if (!/\.[a-z]{2,}$/i.test(host) || /\.(local|internal|localhost)$/i.test(host)) return null;
  return href;
}

/** The city hub is an index point, never a building footprint or camera position. */
export function readCityDirectory(data: any) {
  if (!Array.isArray(data?.hubs) || !Array.isArray(data?.entries) || data.entries.length > 6000 || data.hubs.length > 2500)
    throw Error('Unexpected city directory');
  const edition = clean(data.meta?.generated_on, 10);
  const hubs = new Map<string,ModelCity>(), ids = new Set<string>();
  let skipped = 0;
  for (const hub of data.hubs) {
    if (!clean(hub?.id) || !clean(hub.name) || !Number.isFinite(hub.lat) || !Number.isFinite(hub.lng) || Math.abs(hub.lat)>90 || Math.abs(hub.lng)>180) continue;
    hubs.set(clean(hub.id),{id:clean(hub.id),city:clean(hub.name),country:clean(hub.country),lat:hub.lat,lng:hub.lng,projects:[],edition});
  }
  for (const item of data.entries) {
    if (item?.type !== 'place_project') continue;
    const hub = hubs.get(clean(item.hub_id)), url = projectUrl(item.url), id = clean(item.id);
    if (!hub || !url || !id || !clean(item.name) || ids.has(id)) { skipped++; continue; }
    ids.add(id);
    hub.projects.push({id, url, name:clean(item.name), maker:clean(item.maker), summary:clean(item.summary,240),
      rights:clean(item.license_data), sources:Array.isArray(item.data_sources) ? item.data_sources.slice(0,6).map((s:unknown)=>clean(s)).filter(Boolean) : []});
  }
  const cities = [...hubs.values()].filter(c => c.projects.length).sort((a,b) => b.projects.length-a.projects.length || a.city.localeCompare(b.city));
  if (!cities.length) throw Error('No mapped HTTPS projects in the directory');
  return {cities, edition, count:ids.size, skipped};
}
export function cityItem(city: ModelCity): InsightItem {
  return {id:city.id, title:city.city, detail:[city.country,city.projects.length + (city.projects.length === 1 ? ' model' : ' models')].join(' · '),
    info:{name:city.city, lat:city.lat, lng:city.lng, range:36000, layerId:'cityModels', cityModels:city, summary:'3D and 4D city projects · Geoscope'}};
}
export function cityInsight(data: ReturnType<typeof readCityDirectory>): LayerInsightInput {
  return {kind:'built',insight:{cities:data.cities,figures:[{label:'Cities',value:String(data.cities.length)},{label:'Projects',value:String(data.count)}],
    itemsTitle:'Most projects', items:data.cities.slice(0,5).map(cityItem),
    note:`Geoscope · ${data.edition || 'Edition unknown'} · ${data.skipped} listings omitted. Models can be simulations. Open a city to check each source.`}};
}
