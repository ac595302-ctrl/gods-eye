/**
 * Liquid glass lenses made for each surface's shape (owner, 6 Dec 2026: "Apple-like liquid glass ... I WANT IT DONE SOOOO
 * WELL"; reference: an MIT open-source React glass library, 5 Dec 2026, that bakes each glass shape's edge refraction into
 * a displacement image).
 *
 * Real glass bends light most at its rim and leaves the middle clear. For a surface of a given size and corner radius this
 * module draws a displacement image once: near the edge each point reads the backdrop a little further inside, along the
 * edge's normal (also round at the corners), and the effect falls off fast toward the middle (ratio^8). A filter with that
 * image goes into the surface's own document, and the surface's --ge-lens property names it (liquidGlass.css). The
 * compositor applies it; nothing runs per frame. Sizes round to a few pixels, so a surface that grows makes a new image only
 * every few pixels; images are kept for reuse and a filter is removed when no surface uses it.
 */

const MAX_MAP_SIDE = 320; // Map pixels on the long side; the filter stretches the map over the surface.
const MAX_MAPS = 48;
type LensMap = { href: string; scale: number };
const maps = new Map<string, LensMap | null>();

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const smoothstep = (from: number, to: number, value: number) => {
  const t = clamp((value - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
};

/** The displacement image for a rounded rectangle of this size (CSS pixels), or null where no canvas is available. */
export function lensMap(doc: Document, width: number, height: number, radius: number): LensMap | null {
  const key = `${width}x${height}r${radius}`;
  if (maps.has(key)) return maps.get(key)!;
  const fit = Math.min(1, MAX_MAP_SIDE / Math.max(width, height));
  const columns = Math.max(1, Math.round(width * fit)), rows = Math.max(1, Math.round(height * fit));
  const canvas = doc.createElement('canvas');
  canvas.width = columns; canvas.height = rows;
  const context = canvas.getContext('2d');
  if (!context) { maps.set(key, null); return null; }
  const halfX = width / 2, halfY = height / 2, half = Math.min(halfX, halfY);
  const corner = clamp(radius, 0, half);
  const innerX = halfX - corner, innerY = halfY - corner;
  // The largest bend at the rim, in CSS pixels: about 18 px on large surfaces, less on thin ones.
  const bend = Math.min(18, half * 0.6);
  const offsets = new Float32Array(columns * rows * 2);
  let largest = 0;
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < columns; x += 1) {
      const px = (x + 0.5) / fit - halfX, py = (y + 0.5) / fit - halfY;
      const qx = Math.abs(px) - innerX, qy = Math.abs(py) - innerY;
      // Signed distance to the rounded rectangle's edge (negative inside) and the edge's outward normal.
      let distance: number, normalX: number, normalY: number;
      if (qx > 0 && qy > 0) {
        const length = Math.hypot(qx, qy);
        distance = length - corner; normalX = qx / length; normalY = qy / length;
      } else if (qx > qy) {
        distance = qx - corner; normalX = 1; normalY = 0;
      } else {
        distance = qy - corner; normalX = 0; normalY = 1;
      }
      normalX *= Math.sign(px) || 1; normalY *= Math.sign(py) || 1;
      const rim = clamp(1 - Math.abs(distance) / half, 0, 1);
      const amount = bend * rim ** 8 * smoothstep(1.5, -0.5, distance);
      const index = (y * columns + x) * 2;
      offsets[index] = -normalX * amount; offsets[index + 1] = -normalY * amount;
      largest = Math.max(largest, amount);
    }
  }
  const scale = Math.max(largest * 2, 1);
  const image = context.createImageData(columns, rows);
  for (let pixel = 0; pixel < columns * rows; pixel += 1) {
    image.data[pixel * 4] = Math.round((offsets[pixel * 2] / scale + 0.5) * 255);
    image.data[pixel * 4 + 1] = Math.round((offsets[pixel * 2 + 1] / scale + 0.5) * 255);
    image.data[pixel * 4 + 2] = 128;
    image.data[pixel * 4 + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  const map = { href: canvas.toDataURL('image/png'), scale: Math.round(scale * 10) / 10 };
  if (maps.size >= MAX_MAPS) maps.delete(maps.keys().next().value!);
  maps.set(key, map);
  return map;
}

const SVG = 'http://www.w3.org/2000/svg';
type Filters = { svg: SVGSVGElement; users: Map<string, number> };
const filtersByDocument = new WeakMap<Document, Filters>();

export function filterFor(doc: Document, key: string, map: LensMap): string {
  let filters = filtersByDocument.get(doc);
  if (!filters?.svg.isConnected) {
    const svg = doc.createElementNS(SVG, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
    svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
    doc.body.append(svg);
    filtersByDocument.set(doc, filters = { svg, users: new Map() });
  }
  const id = `ge-lens-${key}`;
  if (!filters.users.has(id)) {
    const filter = doc.createElementNS(SVG, 'filter');
    filter.id = id;
    for (const [name, value] of [['x', '0'], ['y', '0'], ['width', '1'], ['height', '1'], ['color-interpolation-filters', 'sRGB']]) filter.setAttribute(name, value);
    const image = doc.createElementNS(SVG, 'feImage');
    image.setAttribute('href', map.href); image.setAttribute('preserveAspectRatio', 'none'); image.setAttribute('result', 'lens');
    const displace = doc.createElementNS(SVG, 'feDisplacementMap');
    for (const [name, value] of [['in', 'SourceGraphic'], ['in2', 'lens'], ['scale', String(map.scale)], ['xChannelSelector', 'R'], ['yChannelSelector', 'G']]) displace.setAttribute(name, value);
    filter.append(image, displace);
    filters.svg.append(filter);
  }
  filters.users.set(id, (filters.users.get(id) ?? 0) + 1);
  return id;
}

export function releaseFilter(doc: Document, id: string) {
  const filters = filtersByDocument.get(doc);
  if (!filters) return;
  const users = (filters.users.get(id) ?? 1) - 1;
  if (users > 0) { filters.users.set(id, users); return; }
  filters.users.delete(id);
  filters.svg.querySelector(`#${id}`)?.remove();
}

