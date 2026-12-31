import { ShaderMaterial } from 'three';
import { NEIGHBOUR_DIAMETER, SELECTED_DIAMETER } from './neuralAreaProjection';

/** Keep the corpus in a single draw call. Drawing every point as a filled ball
 * hid both the cloud's shape and the selected record on large maps. */
export function neuralCorpusMaterial() {
  return new ShaderMaterial({
    vertexColors: true, transparent: true, depthWrite: true,
    uniforms: { ratio: { value: 1 }, crowded: { value: 1 }, chosen: { value: -1 }, under: { value: -1 } },
    vertexShader: `
      attribute float visible;
      uniform float ratio, crowded;
      uniform int chosen, under;
      varying vec3 tint;
      varying float opacity, focus;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.);
        gl_Position = projectionMatrix * mv;
        float size = 1300. / max(1., -mv.z);
        focus = gl_VertexID == chosen ? 2. : gl_VertexID == under ? 1. : visible > 1.5 ? .5 : 0.;
        float px = mix(clamp(3. * size, 3., 18.), clamp(size, 2.1, 4.), crowded);
        if (focus > 0. && gl_Position.w > 0. && abs(gl_Position.z) <= gl_Position.w) {
          gl_Position.z = (focus > 1. ? -.999 : -.998) * gl_Position.w;
          px = focus > 1. ? ${SELECTED_DIAMETER.toFixed(1)} : ${NEIGHBOUR_DIAMETER.toFixed(1)};
        }
        gl_PointSize = px * ratio;
        opacity = min(1., visible) * (focus > 0. ? 1. : mix(.88, clamp(.5 + size * .08, .56, .82), crowded));
        tint = color;
      }
    `,
    fragmentShader: `
      varying vec3 tint;
      varying float opacity, focus;
      void main() {
        float r = length(gl_PointCoord * 2. - 1.);
        if (r > 1. || opacity < .01) discard;
        vec3 ink = tint;
        if (focus > 0.) {
          float rim = focus > 1. ? .85 : .72;
          ink = r > rim ? (focus >= 1. ? vec3(.92) : tint) : r > .54 ? vec3(.004,.012,.024) : tint;
        }
        gl_FragColor = vec4(ink, opacity);
        #include <colorspace_fragment>
      }
    `,
  });
}
