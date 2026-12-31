import { queryPointLayer, type PointColumns } from './pointLayers';

/** What the World data layers hold around a point (owner, 28 Nov 2026: data layers usable by Weather, Live and Ask Map):
 * people (Kontur hexagons whose centre lies within the radius, approximate), power plants (count and capacity by fuel),
 * airports by type, and organised violence events in the publisher's last three years. Counted from the publishers'
 * rows; nothing estimated beyond the population sum the hexagons already are. */
export type PointExposure = { lat: number; lng: number; radiusKm: number;
  people: { value: number; hexagons: number; approximate: true } | null;
  plants: { count: number; capacityMw: number; byFuel: Array<{ fuel: string; count: number; capacityMw: number }> } | null;
  airports: { count: number; byType: Array<{ type: string; count: number }> } | null;
  conflict: { events: number; deaths: number; years: { from: number; to: number } | null } | null };

const R = 6371;
const distanceKm = (a: number, b: number, c: number, d: number) => { const p = Math.PI / 180, x = Math.sin((c - a) * p / 2) ** 2 + Math.cos(a * p) * Math.cos(c * p) * Math.sin((d - b) * p / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };

export function pointExposure(lat: number, lng: number, radiusKm: number, layers: Partial<Record<'population' | 'power-plants' | 'airports' | 'conflict-events', PointColumns | null>>): PointExposure {
  const radius = Math.max(1, Math.min(250, radiusKm)), dLat = radius / 111.32, dLng = radius / (111.32 * Math.max(.05, Math.cos(lat * Math.PI / 180)));
  const box = { west: Math.max(-180, lng - dLng), east: Math.min(180, lng + dLng), south: Math.max(-90, lat - dLat), north: Math.min(90, lat + dLat) };
  const near = (layer: PointColumns, options: { yearFrom?: number; yearTo?: number } = {}) => queryPointLayer(layer, box, { limit: 100_000, ...options }).rows.filter(index => distanceKm(lat, lng, layer.lat[index], layer.lng[index]) <= radius);
  const out: PointExposure = { lat, lng, radiusKm: radius, people: null, plants: null, airports: null, conflict: null };
  if (layers.population) { const rows = near(layers.population); out.people = { value: Math.round(rows.reduce((sum, index) => sum + (Number.isNaN(layers.population!.size[index]) ? 0 : layers.population!.size[index]), 0)), hexagons: rows.length, approximate: true }; }
  if (layers['power-plants']) {
    const layer = layers['power-plants'], rows = near(layer), byFuel = new Map<string, { count: number; capacityMw: number }>();
    for (const index of rows) { const fuel = layer.kinds[layer.kind[index]] || 'Other', held = byFuel.get(fuel) || { count: 0, capacityMw: 0 }; held.count += 1; held.capacityMw += Number.isNaN(layer.size[index]) ? 0 : layer.size[index]; byFuel.set(fuel, held); }
    out.plants = { count: rows.length, capacityMw: Math.round([...byFuel.values()].reduce((sum, item) => sum + item.capacityMw, 0)), byFuel: [...byFuel].map(([fuel, item]) => ({ fuel, count: item.count, capacityMw: Math.round(item.capacityMw) })).sort((a, b) => b.capacityMw - a.capacityMw) };
  }
  if (layers.airports) {
    const layer = layers.airports, byType = new Map<string, number>();
    for (const index of near(layer)) { const type = layer.kinds[layer.kind[index]] || 'other'; byType.set(type, (byType.get(type) || 0) + 1); }
    out.airports = { count: [...byType.values()].reduce((a, b) => a + b, 0), byType: [...byType].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count) };
  }
  if (layers['conflict-events']) {
    const layer = layers['conflict-events']; let last = 0;
    for (let index = 0; index < layer.count; index++) if (layer.year[index] > last) last = layer.year[index];
    const rows = near(layer, last ? { yearFrom: last - 2, yearTo: last } : {});
    out.conflict = { events: rows.length, deaths: Math.round(rows.reduce((sum, index) => sum + (Number.isNaN(layer.size[index]) ? 0 : layer.size[index]), 0)), years: last ? { from: last - 2, to: last } : null };
  }
  return out;
}
