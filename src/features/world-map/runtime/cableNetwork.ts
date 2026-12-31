/** Submarine cable network rules for World Map (owner, 28 Nov 2026: cable flow, outages, "what if this fails").
 * Pure and deterministic: which cable a click is on, how a cable ranks by length, which cables cross a chokepoint, and
 * which landing stations a cut leaves without any listed cable. A scenario is a model over the publisher's listing: it
 * knows routes and landings, not capacity, routing policy, land links or measured traffic, and says so. */

export type CableLine = { id: string; name: string; lengthKm: number | null; rfsYear: number | null; planned: boolean | null; owners: string | null; landingIds: string[]; parts: number[][]; objectId: string; color?: string; url?: string | null; lengthText?: string | null; rfs?: string | null };
export type CableLanding = { id: string; name: string; country: string | null; lat: number; lng: number; cableIds: string[]; objectId: string };

const RAD = Math.PI / 180;
export function kmBetween(lat1: number, lng1: number, lat2: number, lng2: number) {
  const a = Math.sin((lat2 - lat1) * RAD / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin((lng2 - lng1) * RAD / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Distance (km) from a point to a segment, on a local flat projection: fine at the scale of a click. */
function kmToSegment(lat: number, lng: number, aLng: number, aLat: number, bLng: number, bLat: number) {
  const k = Math.cos(lat * RAD);
  let dx = bLng - aLng; if (dx > 180) dx -= 360; if (dx < -180) dx += 360;
  let px = lng - aLng; if (px > 180) px -= 360; if (px < -180) px += 360;
  const ax = 0, ay = aLat, bx = dx * k, by = bLat, x = px * k, y = lat;
  const lengthSq = (bx - ax) ** 2 + (by - ay) ** 2;
  const t = lengthSq ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / lengthSq)) : 0;
  return Math.hypot(x - (ax + t * (bx - ax)), y - (ay + t * (by - ay))) * 111.32;
}

/** The cable nearest a clicked point, if one passes within `maxKm`. */
export function nearestCable<T extends CableLine>(cables: readonly T[], lat: number, lng: number, maxKm: number): { cable: T; km: number } | null {
  let best: { cable: T; km: number } | null = null;
  for (const cable of cables) for (const part of cable.parts) for (let i = 0; i + 3 < part.length; i += 2) {
    // Cheap reject: both ends far in latitude.
    if (Math.min(Math.abs(part[i + 1] - lat), Math.abs(part[i + 3] - lat)) * 111 > maxKm + 600) continue;
    const km = kmToSegment(lat, lng, part[i], part[i + 1], part[i + 2], part[i + 3]);
    if (km <= maxKm && (!best || km < best.km)) best = { cable, km };
  }
  return best;
}

/** Rank by listed length among cables with a length: 1 is the longest. */
export function cableLengthRank(cables: readonly CableLine[], id: string) {
  const known = cables.filter(cable => typeof cable.lengthKm === 'number').sort((a, b) => (b.lengthKm || 0) - (a.lengthKm || 0));
  const index = known.findIndex(cable => cable.id === id);
  if (index < 0) return null;
  return { rank: index + 1, of: known.length, percentile: Math.round((1 - index / Math.max(1, known.length - 1)) * 100), shortest: known.at(-1)!.lengthKm!, longest: known[0].lengthKm!,
    lengths: known.map(cable => cable.lengthKm!) };
}

/** Approximate areas drawn for scenarios (lng, lat rings). Not legal or hydrographic boundaries. */
export const CHOKEPOINTS: ReadonlyArray<{ id: string; name: string; note: string; ring: number[] }> = [
  { id: 'red-sea', name: 'Red Sea and Bab-el-Mandeb', note: 'The sea from Suez to the Gulf of Aden: most Europe–Asia cables pass here.',
    ring: [32.0, 30.4, 35.4, 28.9, 40.0, 20.6, 43.9, 12.9, 45.2, 12.2, 43.1, 11.0, 41.4, 13.4, 37.0, 18.6, 33.4, 25.1, 31.6, 28.6] },
  { id: 'egypt-crossing', name: 'Egypt land crossing', note: 'Where cables cross from the Mediterranean to the Red Sea.',
    ring: [29.0, 31.8, 32.8, 31.8, 33.2, 29.4, 31.6, 29.4, 29.0, 30.6] },
  { id: 'malacca', name: 'Strait of Malacca and Singapore', note: 'Between Sumatra and the Malay Peninsula.',
    ring: [95.0, 6.8, 100.6, 6.8, 104.6, 1.8, 104.2, 0.6, 100.0, 1.2, 95.0, 4.6] },
  { id: 'luzon', name: 'Luzon Strait', note: 'Between Taiwan and the Philippines.', ring: [119.4, 22.6, 122.6, 22.6, 122.6, 18.6, 119.4, 18.6] },
  { id: 'english-channel', name: 'English Channel', note: 'Between Great Britain and France.', ring: [-6.2, 50.4, -1.0, 51.0, 1.9, 51.4, 2.2, 50.6, -1.6, 49.3, -6.2, 48.3] },
  { id: 'gibraltar', name: 'Strait of Gibraltar', note: 'Between Spain and Morocco.', ring: [-6.4, 36.4, -5.0, 36.4, -5.0, 35.6, -6.4, 35.6] },
  { id: 'hormuz', name: 'Strait of Hormuz', note: 'Between Iran and Oman.', ring: [55.5, 27.3, 57.3, 27.3, 57.3, 25.5, 55.5, 25.5] },
];

/** A ring's bounding box, kept per ring: nearly every route vertex and segment is far from every chokepoint, so the
 * box rules them out before the polygon tests (a scenario click stays well under the 100 ms goal). */
const boxes = new WeakMap<readonly number[], { west: number; east: number; south: number; north: number }>();
function box(ring: readonly number[]) {
  let held = boxes.get(ring);
  if (!held) {
    held = { west: Infinity, east: -Infinity, south: Infinity, north: -Infinity };
    for (let i = 0; i + 1 < ring.length; i += 2) { held.west = Math.min(held.west, ring[i]); held.east = Math.max(held.east, ring[i]); held.south = Math.min(held.south, ring[i + 1]); held.north = Math.max(held.north, ring[i + 1]); }
    boxes.set(ring, held);
  }
  return held;
}
function segmentNearRing(ax: number, ay: number, bx: number, by: number, ring: readonly number[]) {
  const b = box(ring);
  return Math.max(ax, bx) >= b.west && Math.min(ax, bx) <= b.east && Math.max(ay, by) >= b.south && Math.min(ay, by) <= b.north;
}
function inside(lng: number, lat: number, ring: readonly number[]) {
  const b = box(ring);
  if (lng < b.west || lng > b.east || lat < b.south || lat > b.north) return false;
  let hit = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i], yi = ring[i + 1], xj = ring[j], yj = ring[j + 1];
    if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
function crosses(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number) {
  const d = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
  if (!d) return false;
  const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / d, u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / d;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}
/** Whether any part of the cable's route enters the ring (a vertex inside, or a segment crossing its edge). */
export function cableCrosses(cable: Pick<CableLine, 'parts'>, ring: readonly number[]) {
  for (const part of cable.parts) for (let i = 0; i + 1 < part.length; i += 2) {
    if (inside(part[i], part[i + 1], ring)) return true;
    if (i + 3 < part.length && Math.abs(part[i + 2] - part[i]) < 180 && segmentNearRing(part[i], part[i + 1], part[i + 2], part[i + 3], ring))
      for (let j = 0, k = ring.length - 2; j < ring.length; k = j, j += 2) if (crosses(part[i], part[i + 1], part[i + 2], part[i + 3], ring[k], ring[k + 1], ring[j], ring[j + 1])) return true;
  }
  return false;
}

export type CableScenario = { ids: string[]; cut: Set<string>; landingsCut: number; isolated: CableLanding[]; countriesLeft: string[];
  perCountry: Array<{ country: string; before: number; after: number }>;
  /** Cut cables that still join two or more stations on one side of the cut. */
  partlyKept: number };

/** Which of a cable's landings still reach another of its landings once the route is cut inside the rings. The route's
 * vertices inside a ring are lost, and so is a segment entering one; the rest joins up along each part and where parts
 * meet (vertices within about 2 km, across the antimeridian too). A landing sits on its nearest route vertex; it keeps
 * the cable while that vertex survives and its piece holds another of the cable's landings. */
export function landingsKeptAfterCut(cable: Pick<CableLine, 'parts'>, landings: readonly Pick<CableLanding, 'id' | 'lat' | 'lng'>[], rings: readonly (readonly number[])[]): Set<string> {
  const lng: number[] = [], lat: number[] = [], lost: boolean[] = [];
  const parent: number[] = [];
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const join = (a: number, b: number) => { const x = find(a), y = find(b); if (x !== y) parent[x] = y; };
  const wrap = (value: number) => ((value + 180) % 360 + 360) % 360 - 180;
  const ends: number[] = [];
  for (const part of cable.parts) {
    const start = lng.length;
    if (part.length >= 2) ends.push(start, start + Math.floor(part.length / 2) - 1);
    for (let i = 0; i + 1 < part.length; i += 2) {
      const index = lng.length; lng.push(part[i]); lat.push(part[i + 1]); parent.push(index);
      lost.push(rings.some(ring => inside(part[i], part[i + 1], ring)));
      if (index > start && !lost[index] && !lost[index - 1]) {
        const ax = lng[index - 1], ay = lat[index - 1], bx = lng[index], by = lat[index];
        const enters = Math.abs(bx - ax) < 180 && rings.some(ring => { if (!segmentNearRing(ax, ay, bx, by, ring)) return false; for (let j = 0, k = ring.length - 2; j < ring.length; k = j, j += 2) if (crosses(ax, ay, bx, by, ring[k], ring[k + 1], ring[j], ring[j + 1])) return true; return false; });
        if (!enters) join(index - 1, index);
      }
    }
  }
  // Parts meet at their ends (a branch ends on the trunk): each part's end is joined to any route vertex within about
  // 2 km, found through a grid of about 2 km cells (numeric keys; longitude wrapped so 180 and -180 meet).
  const cellKey = (cx: number, cy: number) => (cx + 9_100) * 20_000 + (cy + 4_600);
  const grid = new Map<number, number[]>();
  for (let i = 0; i < lng.length; i++) if (!lost[i]) { const key = cellKey(Math.floor(wrap(lng[i]) / .02), Math.floor(lat[i] / .02)); const list = grid.get(key); if (list) list.push(i); else grid.set(key, [i]); }
  for (const end of ends) {
    if (lost[end]) continue;
    const cx = Math.floor(wrap(lng[end]) / .02), cy = Math.floor(lat[end] / .02);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const j of grid.get(cellKey(cx + dx, cy + dy)) || [])
      if (j !== end && kmBetween(lat[end], lng[end], lat[j], lng[j]) <= 2) join(end, j);
  }
  const piece = new Map<string, number>();
  for (const landing of landings) {
    // Nearest vertex on a local flat projection (enough to pick the vertex; no distance is reported).
    let best = -1, bestSq = Infinity; const k = Math.cos(landing.lat * RAD);
    for (let i = 0; i < lng.length; i++) {
      let dx = lng[i] - landing.lng; if (dx > 180) dx -= 360; else if (dx < -180) dx += 360;
      dx *= k; const dy = lat[i] - landing.lat, sq = dx * dx + dy * dy; if (sq < bestSq) { bestSq = sq; best = i; }
    }
    if (best >= 0 && !lost[best]) piece.set(landing.id, find(best));
  }
  const counts = new Map<number, number>();
  for (const root of piece.values()) counts.set(root, (counts.get(root) || 0) + 1);
  return new Set([...piece].filter(([, root]) => (counts.get(root) || 0) > 1).map(([id]) => id));
}

let lastScenario: { cables: readonly CableLine[]; landings: readonly CableLanding[]; key: string; result: CableScenario } | null = null;
/** Cuts every cable that crosses the chosen chokepoints, plus any cut by hand (the whole cable). A cable cut at a
 * chokepoint is split there: a station keeps it while it still reaches another station on its side. A station is
 * isolated when it keeps none of its listed cables; a country is listed when all its stations are isolated. Land links,
 * capacity, routing and traffic are not in the data. */
export function runCableScenario(cables: readonly CableLine[], landings: readonly CableLanding[], chokepointIds: readonly string[], cutByHand: readonly string[] = []): CableScenario {
  // The map's line colours and the open card ask for the same scenario on one click: the last answer is reused.
  const key = `${chokepointIds.join(',')}|${cutByHand.join(',')}`;
  if (lastScenario && lastScenario.cables === cables && lastScenario.landings === landings && lastScenario.key === key) return lastScenario.result;
  const result = computeCableScenario(cables, landings, chokepointIds, cutByHand);
  lastScenario = { cables, landings, key, result };
  return result;
}
function computeCableScenario(cables: readonly CableLine[], landings: readonly CableLanding[], chokepointIds: readonly string[], cutByHand: readonly string[]): CableScenario {
  const rings = CHOKEPOINTS.filter(point => chokepointIds.includes(point.id)).map(point => point.ring);
  const cut = new Set(cutByHand), byId = new Map(landings.map(landing => [landing.id, landing]));
  // For each cut cable, the landings that still have it.
  const kept = new Map<string, Set<string>>();
  for (const cable of cables) {
    if (cut.has(cable.id)) { kept.set(cable.id, new Set()); continue; }
    if (!rings.some(ring => cableCrosses(cable, ring))) continue;
    cut.add(cable.id);
    const onCable = cable.landingIds.map(id => byId.get(id)).filter((landing): landing is CableLanding => Boolean(landing));
    kept.set(cable.id, landingsKeptAfterCut(cable, onCable, rings));
  }
  const has = (landing: CableLanding, cableId: string) => !cut.has(cableId) || Boolean(kept.get(cableId)?.has(landing.id));
  const isolated = landings.filter(landing => landing.cableIds.length > 0 && landing.cableIds.every(id => !has(landing, id)));
  const byCountry = new Map<string, { before: number; after: number }>();
  for (const landing of landings) {
    if (!landing.country || !landing.cableIds.length) continue;
    const row = byCountry.get(landing.country) || { before: 0, after: 0 };
    row.before += landing.cableIds.length; row.after += landing.cableIds.filter(id => has(landing, id)).length;
    byCountry.set(landing.country, row);
  }
  const perCountry = [...byCountry].map(([country, row]) => ({ country, ...row })).filter(row => row.after < row.before).sort((a, b) => (a.after / a.before) - (b.after / b.before) || b.before - a.before);
  const countriesLeft = perCountry.filter(row => row.after === 0).map(row => row.country);
  return { ids: [...chokepointIds], cut, landingsCut: landings.filter(landing => landing.cableIds.some(id => !has(landing, id))).length, isolated, countriesLeft, perCountry,
    partlyKept: [...kept.values()].filter(set => set.size > 1).length };
}
