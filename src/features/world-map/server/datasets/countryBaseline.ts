import countries from './countryBaseline.json';
import { touches, type Box } from './boxedPieces';

/** Coarse bundled cartography, used only until the higher-detail imported dataset exists. */
export function countryBaseline(view: Box, limits: { features: number; vertices: number }) {
  const features: Array<{id:string; name:string; level:'country'; countryIso3:null; iso3166_2:null; objectId:null; label:null; rings:number[][]}> = [];
  let vertices = 0, truncated = false;
  for (const country of countries) {
    const rings = country.rings.filter(ring => {
      let west = 180, east = -180, south = 90, north = -90;
      for (let i = 0; i < ring.length; i += 2) { west = Math.min(west, ring[i]); east = Math.max(east, ring[i]); south = Math.min(south, ring[i+1]); north = Math.max(north, ring[i+1]); }
      return touches(west, south, east, north, view);
    });
    if (!rings.length) continue;
    const count = rings.reduce((sum, ring) => sum + ring.length / 2, 0);
    if (features.length >= limits.features || vertices + count > limits.vertices) { truncated = true; break; }
    vertices += count;
    features.push({ id: `baseline-${country.id}`, name: country.name, level: 'country', countryIso3: null, iso3166_2: null, objectId: null, label: null, rings });
  }
  return { revision: 'natural-earth-50m-world-atlas-2.0.2-simplified-v1', level: 'country', detail: 'baseline-50m', baseline: true,
    attribution: 'Made with Natural Earth · 1:50m simplified bundled baseline', licence: 'Public domain; world-atlas ISC', vertices, truncated, features };
}
