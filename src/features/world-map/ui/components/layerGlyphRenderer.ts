import * as THREE from 'three';
import { compactMapPoints } from './compactMapPoints';
import { mapOverlay, OVERLAY_ORDER, type MapOverlay } from './mapOverlay';
import { orbitalPoint, syncCameraToMap } from './orbitalModelRenderer';
import { GLYPH_DOT_RANGE, glyphDotSize, glyphSymbolSize, groundUnder } from '../../runtime/layerGlyphs';
import type { LayerGlyphRow } from '../../runtime/layerGlyphs';
export { mapOverlay };

/** The layers' record symbols over the globe in one draw (owner, 29 Nov 2026: "all maps are super performance
 * intensive"). As markers of the map library, 631 of them took about 3 W of CPU while the globe moved: more than half of
 * what a pan cost. Each is a point here: a dot from far away, the layer's own symbol from an atlas when closer. A record
 * over the horizon is not drawn. Clicks and the hover label are decided by the same positions (useLayerMarkers). */
const CELL = 64, COLUMNS = 16, ATLAS = CELL * COLUMNS;
const vertexShader = `
attribute vec3 tint;
attribute vec2 cell;
attribute vec3 style; // count, heading (radians), stands on the ground
uniform float uDot, uSymbol, uRatio, uGround, uDots;
varying vec3 vTint;
varying vec2 vCell;
varying vec2 vTurn;
varying float vAlpha, vAsDot, vSize;
void main() {
  vec3 up = normalize(position), world = position + up * uGround * style.z;
  vec3 away = cameraPosition - world;
  float facing = dot(away, up) / max(1.0, length(away));
  vAsDot = cell.x < 0.0 ? 1.0 : uDots;
  float size = vAsDot > 0.5 ? uDot + min(5.0, log2(max(1.0, style.x))) : uSymbol;
  vTint = tint; vCell = cell; vTurn = vec2(cos(style.y), sin(style.y));
  vAlpha = smoothstep(0.0, 0.07, facing);
  vSize = size * uRatio;
  gl_Position = facing > 0.0 && size > 0.5 ? projectionMatrix * viewMatrix * vec4(world, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
  gl_PointSize = vSize;
}`;
const fragmentShader = `
uniform sampler2D atlas;
varying vec3 vTint;
varying vec2 vCell;
varying vec2 vTurn;
varying float vAlpha, vAsDot, vSize;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  vec4 colour;
  if (vAsDot > 0.5) {
    float d = length(p) * 2.0, soft = 2.0 / vSize;
    float body = 1.0 - smoothstep(1.0 - soft, 1.0, d), core = 1.0 - smoothstep(0.66 - soft, 0.66, d);
    colour = vec4(mix(vec3(0.02, 0.07, 0.12) * 0.82, vTint, core) * body, body * mix(0.82, 1.0, core));
  } else {
    vec2 turned = vec2(p.x * vTurn.x + p.y * vTurn.y, p.y * vTurn.x - p.x * vTurn.y) + 0.5;
    if (turned.x < 0.0 || turned.y < 0.0 || turned.x > 1.0 || turned.y > 1.0) discard;
    colour = texture2D(atlas, (vCell + turned) / ${COLUMNS.toFixed(1)});
  }
  colour *= vAlpha;
  if (colour.a < 0.01) discard;
  gl_FragColor = colour;
}`;

export function createLayerGlyphScene(overlay: MapOverlay) {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(35, 1, 10, 150_000_000);
  const sheet = document.createElement('canvas'); sheet.width = sheet.height = 1;
  const paint = sheet.getContext('2d');
  if (!paint) throw Error('The symbol sheet could not be made.');
  const atlas = new THREE.CanvasTexture(sheet);
  atlas.flipY = false; atlas.premultiplyAlpha = true; atlas.generateMipmaps = true; atlas.minFilter = THREE.LinearMipmapLinearFilter; atlas.magFilter = THREE.LinearFilter;
  const material = new THREE.ShaderMaterial({ vertexShader, fragmentShader, transparent: true, depthTest: false, depthWrite: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: { atlas: { value: atlas }, uDot: { value: 8 }, uSymbol: { value: 26 }, uRatio: { value: 1 }, uGround: { value: 0 }, uDots: { value: 1 } } });
  let geometry = new THREE.BufferGeometry();
  const points = new THREE.Points(geometry, material); points.frustumCulled = false; scene.add(points);
  const cells = new Map<string, { x: number; y: number; ready: boolean }>();
  let rows: readonly LayerGlyphRow[] = [], dotsShown = true, disposed = false;
  // Derived from the current rows only. When an SVG finishes, update its cell indices in the
  // existing geometry instead of rebuilding every record for every symbol image.
  let pendingCells = new Map<string, number[]>();
  const colour = new THREE.Color(), compact = compactMapPoints();
  const build = () => {
    const symbols = rows.filter(row => row.symbol !== undefined);
    compact.update(symbols, (row, target) => orbitalPoint(row.lat, row.lng, row.altitude, target), row => row.color, row => row.symbol!);
    const regular = symbols.length ? rows.filter(row => row.symbol === undefined) : rows;
    const n = regular.length, position = new Float32Array(n * 3), tint = new Float32Array(n * 3), cell = new Float32Array(n * 2), style = new Float32Array(n * 3);
    const pending = new Map<string, number[]>();
    regular.forEach((row, index) => {
      const at = orbitalPoint(row.lat, row.lng, row.altitude), held = cells.get(row.key);
      position.set([at.x, at.y, at.z], index * 3);
      colour.set(row.color).convertLinearToSRGB(); tint.set([colour.r, colour.g, colour.b], index * 3);
      cell.set(held?.ready ? [held.x, held.y] : [-1, -1], index * 2);
      if (!held?.ready) {
        const indices = pending.get(row.key);
        if (indices) indices.push(index); else pending.set(row.key, [index]);
      }
      style.set([row.count ?? 1, (row.heading ?? 0) * Math.PI / 180, row.ground ? 1 : 0], index * 3);
    });
    const next = new THREE.BufferGeometry();
    for (const [name, array, size] of [['position', position, 3], ['tint', tint, 3], ['cell', cell, 2], ['style', style, 3]] as const) next.setAttribute(name, new THREE.BufferAttribute(array, size));
    points.geometry = next; geometry.dispose(); geometry = next; pendingCells = pending; overlay.schedule();
  };
  const removePass = overlay.add({ order: OVERLAY_ORDER.glyphs, draw({ renderer, width, height, view }) {
    if (!rows.length || !syncCameraToMap(camera, view, width, height)) return;
    const range = view.range || 20_000_000, uniforms = material.uniforms, far = range > GLYPH_DOT_RANGE;
    uniforms.uDots.value = far ? 1 : 0; uniforms.uDot.value = far && !dotsShown ? 0 : glyphDotSize(range); uniforms.uSymbol.value = glyphSymbolSize(range);
    uniforms.uRatio.value = renderer.getPixelRatio(); uniforms.uGround.value = groundUnder(view);
    if (dotsShown) compact.draw(renderer, camera);
    if (geometry.getAttribute('position')?.count) renderer.render(scene, camera);
  } });
  return {
    update(next: readonly LayerGlyphRow[]) { if (disposed || rows === next) return; rows = next; build(); },
    /** Far-away dots can be left to another pass that already draws these records (the Construct surface). */
    showDots(shown: boolean) { if (disposed || shown === dotsShown) return; dotsShown = shown; overlay.schedule(); },
    /** Draws symbols not yet on the sheet; a record whose symbol has no room stays a dot. */
    symbols(list: ReadonlyArray<{ key: string; svg: SVGSVGElement }>) {
      if (disposed) return;
      // Point-only layers never need a full-size icon atlas.
      if (list.length && sheet.width !== ATLAS) sheet.width = sheet.height = ATLAS;
      for (const { key, svg } of list) {
        if (cells.has(key) || cells.size >= COLUMNS * COLUMNS) continue;
        const held = { x: cells.size % COLUMNS, y: Math.floor(cells.size / COLUMNS), ready: false }; cells.set(key, held);
        const copy = svg.cloneNode(true) as SVGSVGElement; copy.setAttribute('width', String(CELL)); copy.setAttribute('height', String(CELL)); copy.setAttribute('font-family', 'system-ui, sans-serif');
        const picture = new Image();
        picture.onload = () => {
          if (disposed) return;
          paint.drawImage(picture, held.x * CELL, held.y * CELL, CELL, CELL);
          held.ready = true; atlas.needsUpdate = true;
          const indices = pendingCells.get(key);
          if (indices) {
            const attribute = geometry.getAttribute('cell') as THREE.BufferAttribute;
            for (const index of indices) attribute.setXY(index, held.x, held.y);
            attribute.needsUpdate = true;
            pendingCells.delete(key);
          }
          overlay.schedule();
        };
        picture.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(copy));
      }
    },
    dispose() { if (disposed) return; disposed = true; rows = []; pendingCells.clear(); cells.clear(); removePass(); compact.dispose(); geometry.dispose(); material.dispose(); atlas.dispose(); overlay.schedule(); },
  };
}
