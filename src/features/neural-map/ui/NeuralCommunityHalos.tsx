import {useEffect, useRef, useState} from 'react';
import * as THREE from 'three';
import type {NeuralGraphEngineHandle} from './neuralGraphEngine';
import {useNeuralOverlayBounds} from './neuralOverlayBounds';
import {clusterNameBoxes, namedCommunities, wrapWords} from './neuralCommunityNames';

/** One halo per detected community: centred on its members, sized by their spread, coloured by the
 * community's most common record type, and as strong as its measured link density. It is a view of
 * the existing clustering (deriveNeuralClusters), not a new grouping or a claim about the records. */
export type HaloCommunity = {id: string; nodeIds: readonly string[]; density: number; color: string; name?: string};
type Positioned = {id?: unknown; x?: unknown; y?: unknown; z?: unknown};
const VERTEX = `attribute float aRadius;attribute vec3 aColor;attribute float aStrength;uniform float uHeight;
varying vec3 vColor;varying float vStrength;
void main(){vec4 view=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*view;vColor=aColor;vStrength=aStrength;
gl_PointSize=clamp(aRadius*2.6*uHeight/max(.001,-view.z),2.,1024.);}`;
// A soft Gaussian footprint, added onto the scene: dense communities read as brighter clouds.
const FRAGMENT = `precision highp float;varying vec3 vColor;varying float vStrength;
void main(){vec2 p=gl_PointCoord*2.-1.;float r2=dot(p,p);if(r2>1.)discard;float g=exp(-4.2*r2);gl_FragColor=vec4(vColor*g*vStrength,1.);}`;

// A community name sits just above its group at a fixed screen size: the quad is placed in screen space from the
// community centre by the cloud's own projected radius, so it follows orbit and zoom in the same draw as the cloud,
// with no extra frame loop. uBand keeps it between the map's top and bottom overlays (legend, arrangement row,
// camera controls). It fades out when the cloud is too small on screen to name, and hides behind the camera.
const LABEL_VERTEX = `uniform vec3 uCentre;uniform float uRadius;uniform vec2 uSize;uniform vec2 uViewport;uniform float uHeight;uniform vec2 uBand;uniform float uShow;
varying vec2 vUv;varying float vAlpha;
void main(){vec4 view=modelViewMatrix*vec4(uCentre,1.);vec4 clip=projectionMatrix*view;
float rpx=uRadius*1.3*uHeight/max(.001,-view.z);vec2 ndc=clip.xy/max(.0001,clip.w);
float y=(1.-ndc.y)*.5*uViewport.y-(rpx*.8+uSize.y*.5+10.);
float low=uBand.x+uSize.y*.5;y=clamp(y,low,max(low,uBand.y-uSize.y*.5));
vec2 px=vec2((ndc.x+1.)*.5*uViewport.x,y)+position.xy*vec2(uSize.x,-uSize.y);
gl_Position=vec4(px.x/uViewport.x*2.-1.,1.-px.y/uViewport.y*2.,0.,1.);
vUv=uv;vAlpha=view.z<0.?uShow*smoothstep(60.,100.,rpx):0.;}`;
const LABEL_FRAGMENT = `precision highp float;uniform sampler2D uMap;varying vec2 vUv;varying float vAlpha;
void main(){vec4 c=texture2D(uMap,vUv);if(c.a*vAlpha<.01)discard;gl_FragColor=vec4(c.rgb,c.a*vAlpha);}`;
const LABEL_MAX_CSS = 230, LABEL_FONT_PX = 12, LABEL_LINE_PX = 16, LABEL_PAD_X = 9, LABEL_PAD_Y = 5;

/** Draws one name as a navy chip with a thin border, in the sidebar's material. Returns its texture and CSS size. */
function labelTexture(name: string, family: string) {
  const scale = 2, canvas = document.createElement('canvas'), context = canvas.getContext('2d');
  if (!context) return null;
  const split = name.lastIndexOf(' · '), title = split > 0 ? name.slice(0, split) : '', count = split > 0 ? name.slice(split) : name;
  context.font = `600 ${LABEL_FONT_PX}px ${family}`;
  const measure = (value: string) => context.measureText(value).width;
  const lines = wrapWords(title ? `${title}${count}` : count, LABEL_MAX_CSS, measure);
  const width = Math.ceil(Math.max(...lines.map(measure)) + LABEL_PAD_X * 2), height = lines.length * LABEL_LINE_PX + LABEL_PAD_Y * 2;
  canvas.width = width * scale; canvas.height = height * scale;
  context.scale(scale, scale);
  context.beginPath(); context.roundRect(.5, .5, width - 1, height - 1, 7);
  context.fillStyle = 'rgba(8, 18, 31, 0.86)'; context.fill();
  context.strokeStyle = 'rgba(142, 174, 209, 0.28)'; context.lineWidth = 1; context.stroke();
  context.font = `600 ${LABEL_FONT_PX}px ${family}`; context.textBaseline = 'middle';
  // The subject reads in light ink; the member count that follows it is muted.
  let written = 0;
  lines.forEach((line, index) => {
    const y = LABEL_PAD_Y + LABEL_LINE_PX * (index + .5);
    const titleChars = Math.max(0, Math.min(line.length, title.length - written));
    const head = line.slice(0, titleChars), tail = line.slice(titleChars);
    context.fillStyle = '#d7e5f3'; context.fillText(head, LABEL_PAD_X, y);
    context.fillStyle = '#8ea6bf'; context.fillText(tail, LABEL_PAD_X + measure(head), y);
    written += line.length + 1;
  });
  const texture = new THREE.CanvasTexture(canvas);
  // No colour-space conversion: the chip's sRGB values reach the screen unchanged, like the node tokens.
  texture.minFilter = THREE.LinearFilter; texture.generateMipmaps = false;
  return {texture, width, height};
}

/** The rows of the canvas free of the map's overlays, in CSS pixels from its top. Overlays in the top third push the
 * band down; those in the bottom third pull it up. Read with the halo update (at most every 500 ms), not every frame. */
function labelBand(canvas: HTMLCanvasElement) {
  const area = canvas.getBoundingClientRect(), scope = canvas.closest('[data-neural-workspace]') || canvas.parentElement;
  let top = 8, bottom = area.height - 8;
  for (const panel of Array.from(scope?.querySelectorAll<HTMLElement>('[data-neural-occlusion]') || [])) {
    const rect = panel.getBoundingClientRect();
    if (!rect.width || !rect.height || rect.bottom <= area.top || rect.top >= area.bottom) continue;
    if (rect.top - area.top < area.height / 3) top = Math.max(top, rect.bottom - area.top + 8);
    else if (rect.bottom - area.top > area.height * 2 / 3) bottom = Math.min(bottom, rect.top - area.top - 8);
  }
  return {top, bottom: Math.max(top, bottom)};
}

/** Where LABEL_VERTEX draws a name, in drawing-buffer pixels from the top left; null when it is hidden (behind the
 * camera, or its cloud too small on screen to name). Keep in step with the shader. */
function labelBox(halo: {centre: {x: number; y: number; z: number}; radius: number}, camera: THREE.Camera, view: THREE.Vector3, clip: THREE.Vector4,
  width: number, height: number, viewportWidth: number, viewportHeight: number, focal: number, bandTop: number, bandBottom: number) {
  view.set(halo.centre.x, halo.centre.y, halo.centre.z).applyMatrix4(camera.matrixWorldInverse);
  if (view.z >= 0) return null;
  const radiusPx = halo.radius * 1.3 * focal / Math.max(0.001, -view.z);
  if (radiusPx < 60) return null;
  clip.set(view.x, view.y, view.z, 1).applyMatrix4(camera.projectionMatrix);
  const ndcX = clip.x / Math.max(0.0001, clip.w), ndcY = clip.y / Math.max(0.0001, clip.w);
  const low = bandTop + height / 2;
  const y = Math.min(Math.max((1 - ndcY) * 0.5 * viewportHeight - (radiusPx * 0.8 + height / 2 + 10), low), Math.max(low, bandBottom - height / 2));
  const x = (ndcX + 1) * 0.5 * viewportWidth;
  return {x: x - width / 2, y: y - height / 2, width, height};
}

/** Centre, 85th-percentile spread and member count of each community from live node positions. */
export function haloGeometry(communities: readonly HaloCommunity[], nodes: readonly Positioned[]) {
  const byId = new Map<string, Positioned>();
  for (const node of nodes) byId.set(String(node.id), node);
  return communities.flatMap(community => {
    const points = community.nodeIds.map(id => byId.get(id)).filter((node): node is {x: number; y: number; z: number} =>
      !!node && [node.x, node.y, node.z].every(value => typeof value === 'number' && Number.isFinite(value)));
    if (points.length < 3) return [];
    const centre = points.reduce((sum, point) => ({x: sum.x + point.x / points.length, y: sum.y + point.y / points.length, z: sum.z + point.z / points.length}), {x: 0, y: 0, z: 0});
    const spread = points.map(point => Math.hypot(point.x - centre.x, point.y - centre.y, point.z - centre.z)).sort((a, b) => a - b);
    const radius = Math.max(8, spread[Math.floor(spread.length * 0.85)] || 0);
    const strength = 0.1 + 0.32 * Math.min(1, Math.max(0, community.density));
    return [{id: community.id, centre, radius, strength, color: community.color, members: points.length, name: community.name}];
  });
}

/** Follows a layout that moves, at most every `everyMs`, and only while the map draws. The halos asked for an update every
 * 500 ms and each update woke the map for 650 ms, so a map with Clusters on never rested (measured 22 Dec 2026: 60 frames a
 * second with nothing moving). Now a drawn frame asks for the next update, and an update that changes nothing draws nothing. */
export function followDrawnFrames(update: () => void, everyMs = 500) {
  let timer: ReturnType<typeof setTimeout> | undefined, last = -Infinity, stopped = false;
  const run = () => { timer = undefined; last = performance.now(); update(); };
  return {
    drawn() { if (!stopped) timer ??= setTimeout(run, Math.max(16, last + everyMs - performance.now())); },
    now() { clearTimeout(timer); if (!stopped) run(); },
    stop() { stopped = true; clearTimeout(timer); },
  };
}

export default function NeuralCommunityHalos({engine, communities, nodes, visible}: {
  engine: React.MutableRefObject<NeuralGraphEngineHandle | null>; communities: readonly HaloCommunity[]; nodes: readonly Positioned[]; visible: boolean;
}) {
  const [drawn, setDrawn] = useState<{count: number; names: string[]}>({count: 0, names: []});
  // A panel that opens or closes over the map moves the names' band, also while the map is at rest.
  const place = useRef<HTMLSpanElement>(null), panels = useNeuralOverlayBounds(place, false, {enabled: visible && communities.length > 0, lastingOnly: true}), follower = useRef<ReturnType<typeof followDrawnFrames> | null>(null);
  useEffect(() => { follower.current?.now(); }, [panels]);
  useEffect(() => {
    if (!visible || !communities.length) { setDrawn({count: 0, names: []}); return; }
    let points: THREE.Points | undefined, material: THREE.ShaderMaterial | undefined, frame = 0, attempt = 0;
    let follow: ReturnType<typeof followDrawnFrames> | undefined, world: THREE.Scene | undefined, shown = '';
    const geometry = new THREE.BufferGeometry(), quad = new THREE.PlaneGeometry(1, 1);
    const labels = new Map<string, {name: string; mesh: THREE.Mesh; material: THREE.ShaderMaterial; texture: THREE.Texture; width: number; height: number}>();
    const family = getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif';
    const dropLabel = (id: string) => {
      const label = labels.get(id); if (!label) return;
      label.mesh.removeFromParent(); label.material.dispose(); label.texture.dispose(); labels.delete(id);
    };
    const view = new THREE.Vector3(), clip = new THREE.Vector4();
    // The names that show, for the records' names beside them: read for the camera as it is when those are placed.
    let named: Array<{halo: ReturnType<typeof haloGeometry>[number]; width: number; height: number}> = [], nameBand = {top: 0, bottom: 0}, nameCamera: THREE.PerspectiveCamera | undefined;
    const nameBoxes = () => {
      const canvas = engine.current?.canvas?.(), camera = nameCamera; if (!canvas?.clientHeight || !camera) return [];
      const focal = canvas.clientHeight / (2 * Math.tan(camera.fov * Math.PI / 360));
      return named.flatMap(({halo, width, height}) => labelBox(halo, camera, view, clip, width, height, canvas.clientWidth, canvas.clientHeight, focal, nameBand.top, nameBand.bottom) || []);
    };
    const syncLabels = (halos: ReturnType<typeof haloGeometry>, canvas: HTMLCanvasElement | undefined, camera: THREE.PerspectiveCamera | undefined, band: ReturnType<typeof labelBand>) => {
      const fov = camera && 'fov' in camera ? camera.fov : 50;
      const wanted = namedCommunities(halos.filter(halo => halo.name));
      named = []; nameBand = band;
      const keep = new Set(wanted.map(halo => halo.id));
      for (const id of [...labels.keys()]) if (!keep.has(id) || labels.get(id)!.name !== wanted.find(halo => halo.id === id)?.name) dropLabel(id);
      if (!world || !canvas || !canvas.clientHeight) return wanted.map(halo => halo.name!);
      const ratio = canvas.height / canvas.clientHeight, height = canvas.height / (2 * Math.tan(fov * Math.PI / 360));
      const placed: Array<{x: number; y: number; width: number; height: number}> = [];
      for (const halo of wanted) {
        let label = labels.get(halo.id);
        if (!label) {
          const drawnLabel = labelTexture(halo.name!, family); if (!drawnLabel) continue;
          const labelMaterial = new THREE.ShaderMaterial({vertexShader: LABEL_VERTEX, fragmentShader: LABEL_FRAGMENT, transparent: true, depthWrite: false, depthTest: false,
            uniforms: {uMap: {value: drawnLabel.texture}, uCentre: {value: new THREE.Vector3()}, uRadius: {value: 1}, uSize: {value: new THREE.Vector2()}, uViewport: {value: new THREE.Vector2()}, uHeight: {value: 600}, uBand: {value: new THREE.Vector2()}, uShow: {value: 1}}});
          const mesh = new THREE.Mesh(quad, labelMaterial);
          mesh.name = 'neural-community-name'; mesh.frustumCulled = false; mesh.renderOrder = 20;
          world.add(mesh);
          label = {name: halo.name!, mesh, material: labelMaterial, ...drawnLabel};
          labels.set(halo.id, label);
        }
        const uniforms = label.material.uniforms;
        (uniforms.uCentre.value as THREE.Vector3).set(halo.centre.x, halo.centre.y, halo.centre.z);
        uniforms.uRadius.value = halo.radius; uniforms.uHeight.value = height;
        (uniforms.uSize.value as THREE.Vector2).set(label.width * ratio, label.height * ratio);
        (uniforms.uViewport.value as THREE.Vector2).set(canvas.width, canvas.height);
        (uniforms.uBand.value as THREE.Vector2).set(band.top * ratio, band.bottom * ratio);
        // The same placement as LABEL_VERTEX, for the current camera: a larger group's name wins a collision, and the
        // smaller group's name waits until the view separates them (checked again at the next update).
        const box = camera && labelBox(halo, camera, view, clip, label.width * ratio, label.height * ratio, canvas.width, canvas.height, height, band.top * ratio, band.bottom * ratio);
        const gap = 6 * ratio, clear = !box || !placed.some(other => box.x < other.x + other.width + gap && box.x + box.width + gap > other.x && box.y < other.y + other.height + gap && box.y + box.height + gap > other.y);
        uniforms.uShow.value = clear ? 1 : 0;
        if (box && clear) placed.push(box);
        if (clear) named.push({halo, width: label.width, height: label.height});
      }
      return wanted.map(halo => halo.name!);
    };
    const update = () => {
      const handle = engine.current, canvas = handle?.canvas?.(), camera = handle?.camera?.() as THREE.PerspectiveCamera | undefined;
      const halos = haloGeometry(communities, nodes);
      const band = canvas ? labelBand(canvas) : {top: 0, bottom: 0};
      camera?.updateMatrixWorld();
      // The same groups from the same view: what is drawn is right, so the map is not woken.
      const near = (value: number) => Math.round(value * 100);
      const seen = JSON.stringify([halos.map(halo => [halo.id, near(halo.centre.x), near(halo.centre.y), near(halo.centre.z), near(halo.radius), near(halo.strength), halo.color, halo.name]),
        camera?.matrixWorld.elements.map(near), camera?.fov, canvas?.width, canvas?.height, canvas?.clientHeight, band]);
      if (seen === shown) return;
      shown = seen;
      const names = syncLabels(halos, canvas, camera, band);
      if (nameCamera && nameCamera !== camera) clusterNameBoxes.set(nameCamera);
      nameCamera = camera; if (camera) clusterNameBoxes.set(camera, nameBoxes);
      setDrawn(previous => previous.count === halos.length && previous.names.join('\n') === names.join('\n') ? previous : {count: halos.length, names});
      const position = new Float32Array(halos.length * 3), color = new Float32Array(halos.length * 3), radius = new Float32Array(halos.length), strength = new Float32Array(halos.length);
      const tint = new THREE.Color();
      halos.forEach((halo, index) => {
        position.set([halo.centre.x, halo.centre.y, halo.centre.z], index * 3);
        tint.set(halo.color); color.set([tint.r, tint.g, tint.b], index * 3);
        radius[index] = halo.radius; strength[index] = halo.strength;
      });
      geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
      geometry.setAttribute('aColor', new THREE.BufferAttribute(color, 3));
      geometry.setAttribute('aRadius', new THREE.BufferAttribute(radius, 1));
      geometry.setAttribute('aStrength', new THREE.BufferAttribute(strength, 1));
      geometry.computeBoundingSphere();
      if (material && canvas) {
        const fov = camera && 'fov' in camera ? camera.fov : 50;
        material.uniforms.uHeight.value = canvas.clientHeight * (window.devicePixelRatio || 1) / (2 * Math.tan(fov * Math.PI / 360));
      }
      handle?.invalidate?.();
    };
    const attach = () => {
      const handle = engine.current;
      world = handle?.scene?.() as THREE.Scene | undefined;
      if (!world || !handle?.canvas?.()) { if (++attempt < 600) frame = requestAnimationFrame(attach); return; }
      material = new THREE.ShaderMaterial({vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false, depthTest: true,
        blending: THREE.AdditiveBlending, uniforms: {uHeight: {value: 600}}});
      points = new THREE.Points(geometry, material);
      points.name = 'neural-community-halos'; points.frustumCulled = false; points.renderOrder = -1;
      // Layouts settle over a few seconds; follow them at a modest rate rather than every frame.
      follow = follower.current = followDrawnFrames(update);
      points.onBeforeRender = () => follow?.drawn();
      world.add(points);
      update();
    };
    attach();
    return () => {
      cancelAnimationFrame(frame); follow?.stop(); if (follower.current === follow) follower.current = null;
      for (const id of [...labels.keys()]) dropLabel(id);
      if (nameCamera) clusterNameBoxes.set(nameCamera);
      points?.removeFromParent(); geometry.dispose(); quad.dispose(); material?.dispose(); engine.current?.invalidate?.();
    };
  }, [engine, communities, nodes, visible]);
  // Announced for assistive technology: the halos themselves are drawn in the map canvas.
  return <span ref={place} role="status" className="sr-only">{drawn.count ? `${drawn.count} cluster${drawn.count === 1 ? '' : 's'} shown${drawn.names.length ? `. Named: ${drawn.names.join('; ')}` : ''}` : ''}</span>;
}
