import * as THREE from 'three';
import { mapOverlay, overlayPixelRatio } from './mapOverlay';
import { syncCameraToMap, type MapCamera } from './orbitalModelRenderer';

// One triangle in the existing overlay, behind all symbols and the atmosphere.
// Intersect rays with the ellipsoid so the theme remains untouched on the ground.
const SPACE_VERTEX = 'varying vec2 vNdc; void main(){ vNdc = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const SPACE_FRAGMENT = `uniform mat4 unproject; uniform vec3 eye; uniform vec2 notch; varying vec2 vNdc;
void main(){
  vec3 radii = vec3(6378137.0, 6378137.0, 6356752.0);
  vec4 far = unproject * vec4(vNdc, 0.5, 1.0);
  vec3 dir = normalize((far.xyz / far.w - eye) / radii), from = eye / radii;
  float b = dot(from, dir), miss = dot(from, from) - b * b;
  float outside = b > 0.0 ? 1.0 : smoothstep(1.0001, 1.004, miss);
  vec2 clear = smoothstep(notch * 0.82, notch * 1.18, gl_FragCoord.xy);
  gl_FragColor = vec4(0.0, 0.0, 0.0, outside * max(clear.x, clear.y));
}`;

export function addMapSpace(map: MapCamera) {
  const overlay = mapOverlay(map);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(35, 1, 1000, 80_000_000);
  const ratio = overlayPixelRatio();
  // Always leave the provider attribution visible.
  const notch = { value: new THREE.Vector2(210 * ratio, 44 * ratio) };
  const unproject = { value: new THREE.Matrix4() }, eye = { value: new THREE.Vector3() };
  const space = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)),
    new THREE.ShaderMaterial({ uniforms: { unproject, eye, notch }, vertexShader: SPACE_VERTEX, fragmentShader: SPACE_FRAGMENT, transparent: true, depthTest: false, depthWrite: false }));
  space.frustumCulled = false; space.renderOrder = -2;
  scene.add(space);
  const remove = overlay.add({ order: -1, draw({ view, renderer, width, height }) {
    // A close overhead view contains only ground. Skip even the draw call there.
    if (view.range < 400_000 && view.tilt < 24 && width / height <= 2 && (view.fov ?? 35) <= 40) return;
    if (!syncCameraToMap(camera, view, width, height)) return;
    camera.updateMatrixWorld();
    unproject.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
    eye.value.setFromMatrixPosition(camera.matrixWorld);
    renderer.render(scene, camera);
  } });
  return () => { remove(); space.geometry.dispose(); space.material.dispose(); };
}
