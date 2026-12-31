import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import type { MemoryRecordType } from '../../../shared/memoryRecordPresentation';
import { themedColour, type ThemeName } from '../../../platform/theme/themeColour';
import { ATLAS, ATLAS_ROW, FIRST_PICTURE_CELL, NeuralTokenAtlas, signCell, type PictureSource } from './neuralTokenAtlas';

/** The map's records as tokens (owner, 30 Nov 2026: the nodes must "look like a professional system", read easily and
 * be "significantly" cheaper). Owner, 12 Dec 2026, second pass: the glowing cores "still look CHEAP"; nodes must match
 * the app (navy surfaces, thin borders, restrained colour), read easily and carry a picture of their record. A token is a
 * navy disc with a thin ring in its type's colour, toned down, and inside it the record's own picture cut to a circle
 * (neuralTokenAtlas.ts) or its type's sign. No glow and no bright fill: the colour is the ring, the picture or sign is
 * the content. A source (the most numerous records) is smaller, so the subjects lead.
 * A token always faces the camera and its size on screen stays between two limits: near records no longer swell across
 * the view and far ones do not vanish; a small map's tokens stay large enough for their picture to read.
 *
 * Owner, 18 Dec 2026: "not in 3d space". Depth is drawn four ways, all from the record's real distance: a nearer token is
 * larger, a farther one smaller, dimmer and softer at its edge, and its name steps back with it (NeuralFocusLabels.tsx).
 * A subject that many records join is larger too, so the map's main subjects lead at every zoom. Still no gloss.
 *
 * All records are one draw call and all connections another. The tokens are not blended: edges use the canvas's own
 * multisampling, so no sorting. */
const endId = (value: unknown) => String(value && typeof value === 'object' ? (value as { id?: unknown }).id : value ?? '');
export const TOKEN_SIZE = { world: 9, smallestPx: 16, largestPx: 34 };
/** The smallest radius on screen for a larger map, where many tokens share the view. A larger map shows type signs
 * only: its tokens are too small for a picture to read, and it loads no pictures (a 5,000-record map must not fetch
 * hundreds of images when it opens; its story panel loads its own). */
const SMALLEST_PX_LARGE = 8, LARGE_MAP = 400;
/** Whether a map of this many records shows pictures in its tokens. */
export const tokenPictures = (count: number) => count <= LARGE_MAP;
/** A subject (person, place, topic, event…) leads; the sources that mention it are smaller, so the shape of the map is
 * its subjects. */
const SOURCE_WEIGHT = 0.68, PICTURED_SOURCE = 0.94;
/** A source with a picture is nearly a subject's size: the picture is what the reader came for. */
export const tokenWeight = (type: MemoryRecordType, pictured = false) => type === 'source' || type === 'other' ? (pictured ? PICTURED_SOURCE : SOURCE_WEIGHT) : 1;
/** How much larger each record is for the records that join it: 1 for two links or fewer, up to 2 for the map's most
 * connected one. Records at 1 are left out. */
const LEAD = 1, LEAD_FROM = 2, LEAD_SPAN = 6;
export function tokenLead(links: readonly unknown[]): Map<string, number> {
  const degree = new Map<string, number>();
  for (const raw of links) {
    const link = raw as { source?: unknown; target?: unknown; isVisualAffinity?: boolean };
    if (link.isVisualAffinity) continue;
    for (const end of [endId(link.source), endId(link.target)]) degree.set(end, (degree.get(end) || 0) + 1);
  }
  let most = 0;
  for (const count of degree.values()) most = Math.max(most, count);
  const span = Math.max(LEAD_SPAN, most - LEAD_FROM), lead = new Map<string, number>();
  for (const [id, count] of degree) if (count > LEAD_FROM) lead.set(id, 1 + LEAD * Math.sqrt(Math.min(1, (count - LEAD_FROM) / span)));
  return lead;
}
/** How a token's size answers its distance, where 1 is the distance of the middle of the map: up to 1.3 nearer, down to
 * 0.64 farther. The shader below computes the same. */
export function tokenDepth(distance: number) {
  const step = (value: number) => { const t = Math.min(1, Math.max(0, value)); return t * t * (3 - 2 * t); };
  return distance < 1 ? 1 + .3 * step((1 - distance) / .32) : 1 - .36 * step((distance - 1) / .5);
}
/** 0 at the middle of the map and nearer, 1 at its far side: how far a name steps back. */
export const tokenFar = (distance: number) => Math.min(1, Math.max(0, (distance - .98) / .55));
/** Each map's distance to the middle of its view, by its camera, as last drawn. */
export const tokenViewDepth = new WeakMap<object, number>();
/** The map's own colours. They are shared uniforms, so a change of look repaints without new materials. */
const PAPER = { back: '#050f1a', fill: '#0e2031', slate: '#99b0c4' } as const;
const BACKGROUND = new THREE.Color(PAPER.back), FILL = new THREE.Color(PAPER.fill), SLATE = new THREE.Color(PAPER.slate);
export const mapBackground = (look: ThemeName) => look === 'dark' ? '#0a0a0b' : PAPER.back;
export function setTokenLook(look: ThemeName) {
  BACKGROUND.set(mapBackground(look));
  FILL.set(look === 'dark' ? '#19191b' : PAPER.fill);
  SLATE.set(themedColour(PAPER.slate, look, 'ink'));
}
const SCRATCH = new THREE.Color(), LINK_TINT = 0.4;
/** The record's type as its sign's cell (kept in each token's data for tools that read it). */
export const tokenIcon = (type: MemoryRecordType) => signCell(type);

const vertex = `attribute vec3 aAt;attribute vec3 aColor;attribute vec4 aKind;uniform vec2 uView;uniform vec2 uPx;uniform float uDepth;
varying vec2 vAt;varying vec3 vColor;varying float vState;varying float vPx;varying float vFar;varying float vWeight;varying vec3 vCell;
void main(){vec4 view=modelViewMatrix*vec4(aAt,1.);vec4 clip=projectionMatrix*view;vColor=aColor;vState=aKind.z;vWeight=aKind.w;
float px=aKind.x*projectionMatrix[1][1]*uView.y*.5/max(.001,clip.w);px=clamp(px*aKind.w,uPx.x*aKind.w,uPx.y*aKind.w)*(vState>1.5?1.12:1.)*step(.001,aKind.x);vPx=px;
float cell=floor(aKind.y+.5);vCell=vec3(mod(cell,${ATLAS_ROW.toFixed(1)}),floor(cell/${ATLAS_ROW.toFixed(1)}),step(${(FIRST_PICTURE_CELL - .5).toFixed(1)},cell));
float away=-view.z/max(1.,uDepth);px*=away<1.?1.+.3*smoothstep(0.,1.,(1.-away)/.32):1.-.36*smoothstep(0.,1.,(away-1.)/.5);vPx=px;
float q=1.2;vAt=position.xy*q;vFar=clamp((away-.98)/.55,0.,1.);clip.xy+=position.xy*q*px*2./uView*clip.w;
/* The chosen record is in front of everything: a nearer token never hides it. */
if(vState>2.5)clip.z=-clip.w*.999;
gl_Position=clip;}`;
/* State: 0 quiet, 1 ordinary, 2 under the pointer, 3 chosen. vPx: the radius in device pixels; uRatio: device pixels
 * per CSS pixel. Below about 7 CSS pixels a token is one dot of its ring's colour (a picture that small does not read). */
const FRAGMENT = `uniform vec3 uBack;uniform vec3 uFill;uniform vec3 uSlate;uniform float uRatio;uniform sampler2D uAtlas;
varying vec2 vAt;varying vec3 vColor;varying float vState;varying float vPx;varying float vFar;varying float vWeight;varying vec3 vCell;
void main(){float r=length(vAt),aa=max(.012,fwidth(r))*(1.+vFar*1.4);
float disc=1.-smoothstep(1.-aa,1.+aa,r);
/* The chosen record also gets a thin outer ring, apart from its own ring by a small gap. */
float halo=vState>2.5?(1.-smoothstep(.028,.028+aa,abs(r-1.12)))*step(9.,vPx):0.;
float alpha=max(disc,halo);if(alpha<.02)discard;
vec2 inCell=vec2(vAt.x,-vAt.y)*.5+.5;
vec4 tex=texture2D(uAtlas,(vCell.xy*${ATLAS.cell.toFixed(1)}+${ATLAS.pad.toFixed(1)}+inCell*${(ATLAS.cell - ATLAS.pad * 2).toFixed(1)})/${ATLAS.size.toFixed(1)});
float css=vPx/uRatio,ringWidth=clamp(1.5/max(css,1.),.05,.2);
float ring=smoothstep(1.-ringWidth-aa,1.-ringWidth+aa*.5,r);
/* The type's colour, toned toward the app's slate so a map of many types stays calm. */
vec3 tone=mix(vColor,uSlate,.3);
/* A sign: light strokes on the navy disc, a touch of the type's colour in them. A picture: itself, a little darker
 * toward its rim so the ring sits on it cleanly. */
vec3 sign=mix(vec3(.84,.9,.95),tone,.22);
/* The disc takes a little light from above, as the app's cards do: the same navy, not a bead. */
vec3 paper=uFill*(1.+.42*clamp(vAt.y*.5+.5,0.,1.));
vec3 face=vCell.z>.5?tex.rgb*(1.-.12*smoothstep(.62,1.,r)):mix(paper,sign,tex.a);
vec3 ringColor=vState>2.5?vec3(.93,.97,1.):vState>1.5?mix(tone,vec3(1.),.45):tone;
vec3 color=mix(face,ringColor,ring);
color=mix(color,tone,1.-smoothstep(5.,7.5,css));
color=mix(color,vec3(.82,.93,1.),halo*(1.-disc));
color=mix(color,uBack,vState<.5?.7:0.);color=mix(color,uBack,vFar*(vState>1.5?.1:.56));gl_FragColor=vec4(color,alpha);
#include <colorspace_fragment>
}`;
function tokenMaterial(atlas: THREE.Texture) {
  return new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: FRAGMENT, alphaToCoverage: true, depthWrite: true,
    uniforms: { uBack: { value: BACKGROUND }, uFill: { value: FILL }, uSlate: { value: SLATE }, uAtlas: { value: atlas }, uRatio: { value: 1 },
      uView: { value: new THREE.Vector2(1, 1) }, uPx: { value: new THREE.Vector2(TOKEN_SIZE.smallestPx, TOKEN_SIZE.largestPx) }, uDepth: { value: 800 } } });
}
/** The smallest radius on screen, in CSS pixels: a small map keeps its pictures readable; a large one lets far tokens
 * shrink so they do not cover each other. */
export const tokenSmallestPx = (count: number) => count <= LARGE_MAP ? TOKEN_SIZE.smallestPx : SMALLEST_PX_LARGE;
/** A crowded view's smallest radius, CSS pixels (owner, 12 Dec 2026: "Spread nodes out more in general"). At Fit, a
 * 98-record news map drew its tokens touching: the smallest radius held them larger than the layout's spacing at that
 * zoom. Now the smallest radius lets three in four tokens keep a gap of at least 0.6 radius to their nearest neighbour on
 * screen, down to CROWDED_SMALLEST_PX; zoomed in, the spacing grows and the tokens grow back. Positions, the layout and
 * the camera do not change. `points`: screen positions (x, y pairs; NaN for a record off the view). */
export const CROWDED_SMALLEST_PX = 9;
/** A large map's crowded floor (18 Dec 2026, owner: "super ugly when expanded out"). Its tokens held 8 px at any zoom,
 * so at Fit 940 records drew as one mass of touching discs and hid their links. Now they shrink to small dots when the
 * view is crowded and grow back as the operator zooms in. */
export const CROWDED_SMALLEST_PX_LARGE = 3;
/** Records measured for crowding at most; a larger map is sampled evenly and the spacing corrected for the sample. */
const CROWD_SAMPLE = 6000;
const CROWD_SPAN = 2.6, CROWD_SHARE = 0.25;
const NEARBY_CELLS = [0, -1, 1];
export function crowdedSmallestPx(points: ArrayLike<number>, count: number, smallest = TOKEN_SIZE.smallestPx, floor = CROWDED_SMALLEST_PX) {
  const stride = Math.max(1, Math.ceil(count / CROWD_SAMPLE));
  const cell = smallest * CROWD_SPAN, grid = new Map<number, number[]>(), key = (x: number, y: number) => (x + 4096) * 8192 + y + 4096;
  const seen: number[] = [];
  for (let index = 0; index < count; index += stride) {
    const x = points[index * 2], y = points[index * 2 + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const at = key(Math.floor(x / cell), Math.floor(y / cell));
    const list = grid.get(at); if (list) list.push(index); else grid.set(at, [index]);
    seen.push(index);
  }
  if (seen.length < 2) return smallest;
  const nearest: number[] = [];
  const quartile = Math.floor(seen.length * CROWD_SHARE);
  const minimum = Math.min(floor, smallest), sampleScale = Math.sqrt(stride);
  let atFloor = 0;
  for (const index of seen) {
    const x = points[index * 2], y = points[index * 2 + 1], cx = Math.floor(x / cell), cy = Math.floor(y / cell);
    let best = cell;
    // Once a neighbor puts this record below the minimum radius, any closer
    // neighbor can only yield the same clamped radius. This also avoids
    // scanning every member of a dense cell during camera motion.
    neighbors: for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const nearby = grid.get(key(cx + NEARBY_CELLS[i], cy + NEARBY_CELLS[j]));
        if (!nearby) continue;
        for (const other of nearby) {
          if (other === index) continue;
          best = Math.min(best, Math.hypot(points[other * 2] - x, points[other * 2 + 1] - y));
          if (best / CROWD_SPAN / sampleScale <= minimum) break neighbors;
        }
      }
    }
    // The zero-based quartile is at the minimum once this many records clamp.
    if (best / CROWD_SPAN / sampleScale <= minimum && ++atFloor > quartile) return minimum;
    nearest.push(best);
  }
  nearest.sort((a, b) => a - b);
  // A sample of one record in `stride` is sparser: its nearest distances shrink by about the square root of the stride.
  return Math.max(minimum, Math.min(smallest, nearest[quartile] / CROWD_SPAN / sampleScale));
}
/** Each map's current smallest radius by its camera, so its names sit under tokens of the size drawn
 * (NeuralFocusLabels.tsx). */
export const crowdedSmallest = new WeakMap<object, number>();
/** A token's radius in the scene. The most connected record is about twice the plainest, not ten times. */
export const tokenRadius = (val: unknown) => TOKEN_SIZE.world * Math.min(2.1, Math.cbrt(Math.max(0.6, Number(val) || 1)) * 1.12);

const PROJECTED = new THREE.Vector3();
/** How far from its centre a token can be pressed, in scene units at its depth. */
function reach(radius: number, depth: number, camera: THREE.PerspectiveCamera | undefined, height: number) {
  if (!camera?.isPerspectiveCamera) return radius;
  const perPixel = 2 * depth * Math.tan(camera.fov * Math.PI / 360) / Math.max(1, height) / (camera.zoom || 1);
  return Math.min(Math.max(radius, (TOKEN_SIZE.smallestPx + 4) * perPixel), (TOKEN_SIZE.largestPx + 2) * perPixel);
}
export function rayMeetsToken(raycaster: THREE.Raycaster, at: THREE.Vector3, radius: number, height: number) {
  const along = PROJECTED.copy(at).sub(raycaster.ray.origin).dot(raycaster.ray.direction);
  if (along <= raycaster.near || along >= raycaster.far) return undefined;
  const size = reach(radius, along, raycaster.camera as THREE.PerspectiveCamera | undefined, height);
  return raycaster.ray.distanceSqToPoint(at) <= size * size ? along : undefined;
}

/** Every record of one map, drawn together. */
export class TokenField extends THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial> {
  declare geometry: any; declare material: any; declare matrixWorld: any; declare frustumCulled: boolean; declare name: string; declare add: (...objects: THREE.Object3D[]) => this;
  readonly at: Float32Array; readonly tint: Float32Array; readonly kind: Float32Array;
  viewHeight = 1;
  private ratio = 1;
  private atAttribute: THREE.InstancedBufferAttribute; private tintAttribute: THREE.InstancedBufferAttribute; private kindAttribute: THREE.InstancedBufferAttribute;
  constructor(readonly capacity: number, atlas: THREE.Texture) {
    const geometry = new THREE.InstancedBufferGeometry(), material = tokenMaterial(atlas);
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    super(geometry, material);
    this.at = new Float32Array(capacity * 3); this.tint = new Float32Array(capacity * 3); this.kind = new Float32Array(capacity * 4);
    geometry.setAttribute('aAt', this.atAttribute = new THREE.InstancedBufferAttribute(this.at, 3));
    geometry.setAttribute('aColor', this.tintAttribute = new THREE.InstancedBufferAttribute(this.tint, 3));
    geometry.setAttribute('aKind', this.kindAttribute = new THREE.InstancedBufferAttribute(this.kind, 4));
    geometry.instanceCount = capacity;
    this.frustumCulled = false;
    this.name = 'neural-tokens';
  }
  set count(value: number) { this.geometry.instanceCount = Math.min(value, this.capacity); }
  get count() { return this.geometry.instanceCount; }
  place(index: number, x: number, y: number, z: number) { this.at[index * 3] = x; this.at[index * 3 + 1] = y; this.at[index * 3 + 2] = z; }
  /** `cell`: the atlas cell the token shows (its picture, or its type's sign). */
  style(index: number, color: THREE.Color, radius: number, cell: number, state: number, weight = 1) {
    color.toArray(this.tint, index * 3);
    this.kind[index * 4] = radius; this.kind[index * 4 + 1] = cell; this.kind[index * 4 + 2] = state; this.kind[index * 4 + 3] = weight;
  }
  moved() { this.atAttribute.needsUpdate = true; }
  styled() { this.tintAttribute.needsUpdate = true; this.kindAttribute.needsUpdate = true; }
  /** Only highlighting changed; keep geometry, tint and radius unchanged. */
  highlight(index: number, state: number) {
    if (this.kind[index * 4 + 2] === state) return;
    this.kind[index * 4 + 2] = state;
    this.kindAttribute.needsUpdate = true;
  }
  /** The view's size in pixels and how far away the middle of the map is. */
  prepare(renderer: THREE.WebGLRenderer, depth: number) {
    const uniforms = this.material.uniforms;
    renderer.getDrawingBufferSize(uniforms.uView.value as THREE.Vector2);
    const ratio = renderer.getPixelRatio();
    (uniforms.uPx.value as THREE.Vector2).set(tokenSmallestPx(this.count) * ratio, TOKEN_SIZE.largestPx * ratio);
    uniforms.uDepth.value = depth; uniforms.uRatio.value = ratio; this.ratio = ratio;
    this.viewHeight = (uniforms.uView.value as THREE.Vector2).y / Math.max(.1, ratio);
  }
  /** This frame's smallest radius on screen, in CSS pixels (after prepare; see crowdedSmallestPx). */
  smallest(px: number) { (this.material.uniforms.uPx.value as THREE.Vector2).x = px * this.ratio; }
  raycast(raycaster: THREE.Raycaster, intersects: THREE.Intersection[]) {
    const point = new THREE.Vector3();
    for (let index = 0; index < this.count; index++) {
      const radius = this.kind[index * 4];
      if (!radius) continue;
      const distance = rayMeetsToken(raycaster, point.fromArray(this.at, index * 3).applyMatrix4(this.matrixWorld), radius, this.viewHeight);
      if (distance !== undefined) intersects.push({ distance, point: point.clone(), object: this, instanceId: index } as THREE.Intersection);
    }
  }
  dispose() { this.geometry.dispose(); this.material.dispose(); }
}

/** One record in the force graph: a place to stand and be pressed. The field draws it. */
export class NeuralNodeProxy extends THREE.Object3D {
  declare visible: boolean; declare position: any; declare getWorldPosition: (into: any) => any;
  radius = TOKEN_SIZE.world; icon = 0; type: MemoryRecordType = 'other';
  /** The record's own picture, if it has one (neuralNodePictures.ts). */
  picture: PictureSource | null = null;
  readonly color = new THREE.Color();
  constructor(readonly nodeId: string, private view: () => number) { super(); }
  raycast(raycaster: THREE.Raycaster, intersects: THREE.Intersection[]) {
    if (!this.visible) return;
    const at = this.getWorldPosition(new THREE.Vector3()), distance = rayMeetsToken(raycaster, at, this.radius, this.view());
    if (distance !== undefined) intersects.push({ distance, point: at, object: this } as THREE.Intersection);
  }
}
/** One connection: its two ends, for drawing and for pressing. */
export class NeuralLinkProxy extends THREE.Object3D {
  declare visible: boolean;
  readonly from = new THREE.Vector3(); readonly to = new THREE.Vector3();
  readonly color = new THREE.Color();
  /** Each end's colour: the link's own colour, leaning toward its record's type colour when the link is an ordinary one. */
  readonly fromTint = new THREE.Color(); readonly toTint = new THREE.Color();
  fromId = ''; toId = ''; alpha = 1; tinted = false;
  lit = false; placed = false;
  constructor(private view: () => number) { super(); }
  raycast(raycaster: THREE.Raycaster, intersects: THREE.Intersection[]) {
    if (!this.visible || !this.placed) return;
    const onRay = new THREE.Vector3(), onLine = new THREE.Vector3(), gap = raycaster.ray.distanceSqToSegment(this.from, this.to, onRay, onLine);
    const distance = raycaster.ray.origin.distanceTo(onRay), camera = raycaster.camera as THREE.PerspectiveCamera | undefined;
    if (distance <= raycaster.near || distance >= raycaster.far || !camera?.isPerspectiveCamera) return;
    const perPixel = 2 * distance * Math.tan(camera.fov * Math.PI / 360) / Math.max(1, this.view());
    if (gap <= (perPixel * 4) ** 2) intersects.push({ distance, point: onLine, object: this } as THREE.Intersection);
  }
}

/** The force graph's records and connections, drawn as one field and two line sets. The graph library keeps owning where
 * things are; this reads that once per drawn frame. */
export class NeuralTokenLayer {
  private nodes = new Map<string, { proxy: NeuralNodeProxy; datum: object }>();
  private links = new Map<object, NeuralLinkProxy>();
  private field?: TokenField;
  /** Signs and pictures for every token; made with the first field, kept while the layer lives. */
  private atlas?: NeuralTokenAtlas;
  /** Called when a picture arrives, so the map draws a frame. */
  onPicture: () => void = () => undefined;
  private ordinary = line(1.15); private chosen = line(2);
  private before: THREE.Scene['onBeforeRender'] | undefined;
  private scene?: THREE.Scene;
  private lineRoom = 0; private styleDirty = true;
  hovered: string | null = null;
  /** Records joined to the chosen one; the rest are quiet. Null: nothing is chosen. */
  private kept: Set<string> | null = null;
  private chosenId: string | null = null;
  /** Each record's size for its place in the map (tokenLead); absent is 1. */
  lead: ReadonlyMap<string, number> = new Map();
  /** Reads where the camera is looking, for depth. */
  target: () => THREE.Vector3 | undefined = () => undefined;
  private height = () => this.field?.viewHeight || 800;
  readonly size = new THREE.Vector2();

  attach(scene: THREE.Scene) {
    if (this.scene === scene) return;
    this.detach();
    this.scene = scene;
    this.before = scene.onBeforeRender;
    const layer = this, before = this.before;
    scene.onBeforeRender = function (renderer, drawn, camera, target) { before.call(this, renderer, drawn, camera, target as never, undefined as never, undefined as never); layer.sync(renderer as THREE.WebGLRenderer, camera); };
    scene.add(this.ordinary, this.chosen);
  }
  node(id: string, datum: object, color: string, val: unknown, type: MemoryRecordType, picture: PictureSource | null = null) {
    const held = this.nodes.get(id);
    const proxy = held?.datum === datum ? held.proxy : new NeuralNodeProxy(id, this.height);
    proxy.color.set(color); proxy.radius = tokenRadius(val); proxy.icon = tokenIcon(type); proxy.type = type; proxy.picture = picture;
    this.nodes.set(id, { proxy, datum }); this.styleDirty = true;
    return proxy;
  }
  link(datum: object) {
    let proxy = this.links.get(datum);
    if (!proxy) { proxy = new NeuralLinkProxy(this.height); this.links.set(datum, proxy); this.styleDirty = true; }
    return proxy;
  }
  styleLink(datum: object, css: string, lit: boolean, tinted = false) {
    const proxy = this.link(datum), match = /rgba?\(([^)]+)\)/.exec(css), ends = datum as { source?: unknown; target?: unknown };
    proxy.alpha = 1;
    if (match) { const [r, g, b, a = 1] = match[1].split(',').map(Number); proxy.alpha = a; proxy.color.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace).lerp(BACKGROUND, 1 - a); } else proxy.color.set(css);
    proxy.fromId = endId(ends.source); proxy.toId = endId(ends.target); proxy.tinted = tinted && !lit;
    proxy.lit = lit; this.styleDirty = true;
  }
  /** An ordinary link's ends lean halfway toward their records' type colours at the link's own strength, so the eye can
   * follow which kinds of record a line joins without the line getting brighter. Lit and quieted links keep one colour. */
  private tintEnds(proxy: NeuralLinkProxy) {
    proxy.fromTint.copy(proxy.color); proxy.toTint.copy(proxy.color);
    if (!proxy.tinted) return;
    const from = this.nodes.get(proxy.fromId)?.proxy.color, to = this.nodes.get(proxy.toId)?.proxy.color;
    if (from) proxy.fromTint.lerp(SCRATCH.copy(from).lerp(BACKGROUND, 1 - proxy.alpha), LINK_TINT);
    if (to) proxy.toTint.lerp(SCRATCH.copy(to).lerp(BACKGROUND, 1 - proxy.alpha), LINK_TINT);
  }
  /** Keeps only what the graph still shows. */
  retain(nodeIds: ReadonlySet<string>, links: ReadonlySet<object>) {
    for (const id of [...this.nodes.keys()]) if (!nodeIds.has(id)) this.nodes.delete(id);
    for (const link of [...this.links.keys()]) if (!links.has(link)) this.links.delete(link);
    this.atlas?.retain(new Set(tokenPictures(this.nodes.size) ? [...this.nodes.values()].map(({ proxy }) => proxy.picture?.key).filter((key): key is string => Boolean(key)) : []));
    this.styleDirty = true;
  }
  choose(id: string | null, kept: Set<string> | null) { this.chosenId = id; this.kept = kept; this.styleDirty = true; }
  hover(id: string | null) { if (this.hovered === id) return false; this.hovered = id; this.styleDirty = true; return true; }

  private sync(renderer: THREE.WebGLRenderer, camera: THREE.Camera) {
    if (!this.scene) return;
    const count = this.nodes.size;
    if (!this.atlas) { this.atlas = new NeuralTokenAtlas(); this.atlas.onChange = () => { this.styleDirty = true; this.onPicture(); }; }
    if (!this.field || this.field.capacity < count) {
      if (this.field) { this.scene.remove(this.field); this.field.dispose(); }
      this.field = new TokenField(Math.max(64, Math.ceil(count * 1.25)), this.atlas.texture);
      this.scene.add(this.field); this.styleDirty = true;
    }
    const field = this.field, target = this.target();
    field.count = count;
    const depth = target ? camera.position.distanceTo(target) : 800;
    field.prepare(renderer, depth); tokenViewDepth.set(camera, depth);
    let index = 0, moved = false, restyled = false;
    const pictures = tokenPictures(count);
    for (const { proxy } of this.nodes.values()) {
      const { x, y, z } = proxy.position, at = index * 3;
      if (field.at[at] !== Math.fround(x) || field.at[at + 1] !== Math.fround(y) || field.at[at + 2] !== Math.fround(z)) { field.place(index, x, y, z); moved = true; }
      const state = proxy.nodeId === this.chosenId ? 3 : proxy.nodeId === this.hovered ? 2 : this.kept && !this.kept.has(proxy.nodeId) ? 0 : 1, radius = proxy.visible ? proxy.radius : 0;
      if (this.styleDirty || field.kind[index * 4] !== Math.fround(radius)) {
        const picture = pictures ? this.atlas.cell(proxy.picture) : undefined;
        field.style(index, proxy.color, radius, picture ?? proxy.icon, state, tokenWeight(proxy.type, picture !== undefined) * (this.lead.get(proxy.nodeId) ?? 1)); field.styled(); restyled = true;
      }
      index++;
    }
    if (moved) field.moved();
    if (moved || this.styleDirty || this.linesMoved()) this.drawLines();
    renderer.getSize(this.size);
    if (count > 1) {
      // Measured again only when the records, the camera or the view changed (a hover draws a frame and moves nothing).
      camera.updateMatrixWorld();
      const view = this.viewKey, matrix = camera.matrixWorld.elements, projection = camera.projectionMatrix.elements;
      const changed = moved || restyled || view[0] !== count || view[1] !== this.size.x || view[2] !== this.size.y || view[3] !== projection[0] || view[4] !== projection[5] || matrix.some((value, index) => view[5 + index] !== value);
      if (changed) {
        view[0] = count; view[1] = this.size.x; view[2] = this.size.y; view[3] = projection[0]; view[4] = projection[5]; view.set(matrix, 5);
        this.smallestPx = this.crowded(camera, field);
      }
      field.smallest(this.smallestPx); crowdedSmallest.set(camera, this.smallestPx);
    } else crowdedSmallest.delete(camera);
    for (const object of [this.ordinary, this.chosen]) (object.material as LineMaterial).resolution.copy(this.size);
    this.styleDirty = false;
  }
  private screen = new Float32Array(0);
  private viewKey = new Float64Array(21); private smallestPx: number = TOKEN_SIZE.smallestPx;
  /** The view's smallest token radius from where the records are on screen. */
  private crowded(camera: THREE.Camera, field: TokenField) {
    const count = field.count, point = new THREE.Vector3();
    if (this.screen.length < count * 2) this.screen = new Float32Array(Math.ceil(count * 1.25) * 2);
    for (let index = 0; index < count; index++) {
      point.fromArray(field.at, index * 3).project(camera);
      const inside = field.kind[index * 4] > 0 && point.z > -1 && point.z < 1 && Math.abs(point.x) <= 1.1 && Math.abs(point.y) <= 1.1;
      this.screen[index * 2] = inside ? (point.x + 1) * this.size.x / 2 : NaN;
      this.screen[index * 2 + 1] = inside ? (1 - point.y) * this.size.y / 2 : NaN;
    }
    return count > LARGE_MAP ? crowdedSmallestPx(this.screen, count, SMALLEST_PX_LARGE, CROWDED_SMALLEST_PX_LARGE) : crowdedSmallestPx(this.screen, count);
  }
  private moves = 0; private drawnMoves = -1;
  /** Called by the graph as it places a connection. */
  placed(proxy: NeuralLinkProxy, from: THREE.Vector3Like, to: THREE.Vector3Like) {
    if (proxy.placed && proxy.from.x === from.x && proxy.from.y === from.y && proxy.from.z === from.z && proxy.to.x === to.x && proxy.to.y === to.y && proxy.to.z === to.z) return;
    proxy.from.set(from.x, from.y, from.z); proxy.to.set(to.x, to.y, to.z); proxy.placed = true; this.moves++;
  }
  private linesMoved() { return this.moves !== this.drawnMoves; }
  private drawLines() {
    this.drawnMoves = this.moves;
    const plain: NeuralLinkProxy[] = [], lit: NeuralLinkProxy[] = [];
    for (const proxy of this.links.values()) if (proxy.placed && proxy.visible) { this.tintEnds(proxy); (proxy.lit ? lit : plain).push(proxy); }
    fill(this.ordinary, plain); fill(this.chosen, lit);
    this.lineRoom = plain.length + lit.length;
  }
  /** For measurement and tests. */
  counts() { return { nodes: this.field?.count || 0, links: this.lineRoom, drawCalls: 1 + (this.ordinary.visible ? 1 : 0) + (this.chosen.visible ? 1 : 0), pictures: this.atlas?.counts() }; }
  detach() {
    if (this.scene) {
      if (this.before) this.scene.onBeforeRender = this.before;
      this.scene.remove(this.ordinary, this.chosen);
      if (this.field) this.scene.remove(this.field);
    }
    this.field?.dispose(); this.field = undefined; this.scene = undefined;
  }
  dispose() {
    this.detach();
    this.atlas?.dispose(); this.atlas = undefined;
    for (const object of [this.ordinary, this.chosen]) { object.geometry.dispose(); (object.material as THREE.Material).dispose(); }
  }
}
function line(width: number) {
  const object = new LineSegments2(new LineSegmentsGeometry(), new LineMaterial({ linewidth: width, vertexColors: true, worldUnits: false, alphaToCoverage: false, depthWrite: false }));
  object.frustumCulled = false; object.visible = false; object.renderOrder = -1; object.raycast = () => undefined; object.name = 'neural-links';
  return object;
}
/** Positions and colours of one line set. Buffers are kept and reused; they grow when they must. */
function fill(object: LineSegments2, links: NeuralLinkProxy[]) {
  object.visible = links.length > 0;
  if (!links.length) return;
  const held = object.userData as { room?: number; at?: Float32Array; tint?: Float32Array };
  if (!held.room || held.room < links.length) {
    held.room = Math.ceil(links.length * 1.25); held.at = new Float32Array(held.room * 6); held.tint = new Float32Array(held.room * 6);
    object.geometry.dispose();
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(held.at); geometry.setColors(held.tint);
    object.geometry = geometry;
  }
  links.forEach((link, index) => { link.from.toArray(held.at!, index * 6); link.to.toArray(held.at!, index * 6 + 3); link.fromTint.toArray(held.tint!, index * 6); link.toTint.toArray(held.tint!, index * 6 + 3); });
  object.geometry.instanceCount = links.length;
  // Two attributes share one interleaved buffer each.
  for (const name of ['instanceStart', 'instanceColorStart']) ((object.geometry.attributes[name] as THREE.InterleavedBufferAttribute).data as THREE.InstancedInterleavedBuffer).needsUpdate = true;
}
