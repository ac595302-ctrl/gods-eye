/** Component sizes describe just this visible graph. A link is traversable in
 * either direction for placement. Its recorded direction and status stay intact. */
export const COMPONENT_BANDS = ['No neighbors', 'Linked pairs', 'Groups of 3–12', 'Groups of 13–100', 'Over 100 connected'] as const;
export type CorpusStructure = { bands: Uint8Array; groups: Uint32Array; draftMask: number };
/** A draft warning belongs only on the band containing that edge. */
export function componentDraftMask(bands: Uint8Array, edges: Uint32Array,
  links: readonly {connection?: {status?: string}}[]) {
  let mask = 0;
  for (let i = 0; i < links.length; i++) {
    if (links[i].connection?.status === 'draft' && edges[i*2] !== edges[i*2+1])
      mask |= 1 << bands[edges[i*2]];
  }
  return mask;
}
const bandFor = (size: number) => size <= 2 ? size - 1 : size <= 12 ? 2 : size <= 100 ? 3 : 4;

type Region = { band: number; count: number; components: number; x: number; y: number; rx: number; ry: number };

/** There are at most five size classes. Leave the small ones room for one
 * legible target each. The annotated count (never the area) conveys quantity. */
function place(regions: Region[], x: number, y: number, w: number, h: number) {
  if (regions.length === 1) {
    const r = regions[0];
    r.x = x + w / 2;
    r.y = y + h / 2;
    r.rx = .46 * Math.min(w, h * 1.38);
    r.ry = .46 * Math.min(h, w * 1.18);
    return;
  }
  const n = Math.floor(regions.length / 2);
  const weight = (items: Region[]) => items.reduce((sum, r) => sum + Math.sqrt(r.count), 0);
  const large = regions.slice(0, n), small = regions.slice(n);
  const split = Math.max(.36, Math.min(.64, weight(large) / weight(regions)));
  if (w >= h) {
    place(large, x, y, w * split, h);
    place(small, x + w * split, y, w * (1 - split), h);
  } else {
    place(large, x, y + h * (1 - split), w, h * split);
    place(small, x, y, w, h * (1 - split));
  }
}

// Deterministic sub-pixel jitter keeps successive records from looking like
// links along a radial grid. No new records, edges or similarity scores.
const unit = (index: number) => {
  let x = Math.imul(index ^ (index >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
};

/** Worker only. Union by size with path halving, bounded typed storage and
 * one placement per original index. No all-pairs search or community inference.
 * Called after layoutNeuralOverview has validated the count and endpoints. */
export function layoutComponents(count: number, edges: Uint32Array) {
  if (count <= 5000 || !edges.length) return;
  const parent = new Int32Array(count).fill(-1);
  function root(i: number) {
    while (parent[i] >= 0) {
      if (parent[parent[i]] >= 0) parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  }
  for (let i = 0; i < edges.length; i += 2) {
    let a = root(edges[i]), b = root(edges[i+1]);
    if (a === b) continue;
    if (parent[b] < parent[a]) { const swap = a; a = b; b = swap; }
    parent[a] += parent[b];
    parent[b] = a;
  }
  const byBand: Region[] = COMPONENT_BANDS.map((_, band) =>
    ({ band, count:0, components:0, x:0, y:0, rx:0, ry:0 }));
  const bands = new Uint8Array(count), groups = new Uint32Array(byBand.length);
  for (let i = 0; i < count; i++) if (parent[i] < 0) {
    const region = byBand[bandFor(-parent[i])];
    region.count -= parent[i];
    groups[region.band]++;
  }
  const regions = byBand.filter(r => r.count).sort((a,b) => b.count - a.count);
  // Preserve the ordinary layout when this classification would explain nothing.
  if (regions.length < 2) return;
  const scale = Math.cbrt(count / 50000);
  place(regions, -1360 * scale, -660 * scale, 2720 * scale, 1320 * scale);

  const positions = new Float32Array(count * 3), turns = new Uint32Array(count);
  const golden = Math.PI * (3 - Math.sqrt(5));
  // Give each component a stable centre, with compact offsets for its
  // members. A pair is far enough apart to inspect after zooming in.
  const centers = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const id = root(i), size = -parent[id], band = bandFor(size);
    bands[i] = band;
    const region = byBand[band], ordinal = turns[id]++, k = id * 3;
    const local = size === 1 ? 0 : Math.min(1, .88 * Math.sqrt(size / region.count));
    if (!ordinal) {
      const j = region.components++;
      const radius = groups[band] === 1 ? 0 : Math.sqrt((j + unit(id + 23)) / groups[band]) * (1 - local);
      const angle = j * golden + unit(id + 57) * .13;
      centers[k] = radius * Math.cos(angle);
      centers[k+1] = radius * Math.sin(angle);
      centers[k+2] = (unit(id + 29) - .5) * .55 * Math.sqrt(1 - radius * radius);
    }
    const theta = (size === 2 ? ordinal * Math.PI : ordinal * golden) + unit(id + 91) * Math.PI * 2;
    const offset = size < 3 ? local : local * Math.sqrt((ordinal + .5) / size);
    const x = centers[k] + Math.cos(theta) * offset;
    const y = centers[k+1] + Math.sin(theta) * offset;
    positions[i*3] = region.x + x * region.rx;
    positions[i*3+1] = region.y + y * region.ry;
    positions[i*3+2] = (centers[k+2] + local * (unit(i + 73) - .5) * .38) * Math.min(region.rx, region.ry);
  }
  return { positions, structure:{ bands, groups, draftMask:0 } };
}
