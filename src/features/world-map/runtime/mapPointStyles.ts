import { powerPlantModelCategory } from './categoryModels';

/** Above this camera range the full model spans only a few pixels. Closer
 * than this the map keeps its original models, terrain markers and atlas. */
export const POINT_DETAIL_RANGE = 600_000;

/** One byte per point, shared with the shader in compactMapPoints.ts.
 * 0–5 news counts, 6–9 measured values, 10–13 sites, 14–17 orbits,
 * 18 unknown flight heading, 19–255 reported bearings. */
export const newsPointSymbol = (count = 1) => Math.min(5, Math.ceil(Math.log2(Math.max(1, count))));
export const measuredPointSymbol = (tone: number) => 6 + Math.max(0, Math.min(3, Math.floor((tone + 1) * 2)));
export const flightPointSymbol = (heading: number | null) => heading === null || !Number.isFinite(heading)
  ? 18 : 19 + Math.round((((heading % 360) + 360) % 360) * 237 / 360) % 237;

const fuelTint: Record<string, string> = {
  power_nuclear: '#ff9981', power_coal: '#c9baff', power_gas: '#ffd39b',
  power_wind: '#91e8d8', power_hydro: '#8ac9f5', power_solar: '#ffdf95',
};
export function sitePointStyle(layer: 'airports' | 'power-plants', kind: string, size: number | null) {
  if (layer === 'airports') return kind === 'large_airport'
    ? { symbol: 11, color: '#91e8d8' } : { symbol: 10, color: '#8ac9f5' };
  return { symbol: size !== null && size > 1500 ? 13 : 12, color: fuelTint[powerPlantModelCategory(kind)] ?? '#d9deee' };
}

/** Keep every existing click target and operator edit. Add representatives of
 * less prominent sites in open cells, at their actual locations. This does
 * not aggregate values or change the records in the inspection table. */
export function distantSites<T extends { lat: number; lng: number; edit?: unknown }>(
  rows: T[], range: number, priority: number,
) {
  const step = Math.pow(2, Math.round(Math.log2(Math.max(1, range) / 5_000_000)));
  const occupied = new Set<number>();
  return rows.filter((row, index) => {
    const y = Math.floor((row.lat + 90) / step);
    const midLatitude = (y + .5) * step - 90;
    const x = Math.floor((row.lng + 180) * Math.cos(midLatitude * Math.PI / 180) / step);
    const cell = y * 65536 + x;
    if (index >= priority && !row.edit && occupied.has(cell)) return false;
    occupied.add(cell);
    return true;
  });
}
