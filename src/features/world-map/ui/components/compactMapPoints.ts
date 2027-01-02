import * as THREE from 'three';

/** A retained GL point per site, report, measurement or vehicle. Procedural
 * silhouettes need no second outline pass, atlas upload, lights or timers.
 * RGB is already in display space. Style codes live in mapPointStyles.ts. */
const vertexShader = `
attribute vec4 ink;
uniform float ratio;
varying vec3 tint;
varying float code, pixels;
varying vec2 forward;
void main(){
  tint = ink.rgb / 255.0;
  code = ink.a;
  vec3 up = normalize(position);
  vec3 ray = position - cameraPosition;
  forward = vec2(0.,1.);
  bool visible = dot(ray,up) < 0.;
  if(code >= 14.) {
    // A satellite above the limb may be visible although its ground point
    // is not. Match the Earth intersection used by the model hit test.
    float t = clamp(-dot(cameraPosition,ray)/max(1.,dot(ray,ray)),0.,1.);
    visible = t <= 0. || t >= 1. || length(cameraPosition+t*ray) > 6365380.7;
  }
  if(code < 6.) pixels = 12.+2.*code;
  else if(code < 10.) pixels = 10.+2.*(code-6.);
  else if(code < 14.) pixels = code==10. ? 15. : code==11. ? 21. : code==12. ? 9. : 18.;
  else if(code < 18.) pixels = code==17. ? 16. : 21.;
  else {
    pixels = 24.;
    if(code > 18.) {
      float angle = (code-19.) * (6.28318530718/237.);
      vec3 east = vec3(-up.y,up.x,0.);
      east = length(east)>0.00001 ? normalize(east) : vec3(0.,1.,0.);
      vec3 dir = cross(up,east)*cos(angle)+east*sin(angle);
      vec2 bearing = (viewMatrix*vec4(dir,0.)).xy;
      if(length(bearing)>0.00001) forward = normalize(bearing);
    }
  }
  pixels *= ratio;
  gl_PointSize = pixels;
  gl_Position = visible ? projectionMatrix * viewMatrix * vec4(position,1.) : vec4(2.,2.,2.,1.);
}`;
const fragmentShader = `
varying vec3 tint;
varying float code, pixels;
varying vec2 forward;
float box(vec2 p, vec2 halfSize){vec2 q=abs(p)-halfSize;return max(q.x,q.y);}
void main(){
  vec2 p = vec2(gl_PointCoord.x-.5,.5-gl_PointCoord.y)*2.;
  vec3 fill = tint;
  float d;
  if(code < 10. || code == 12.) {
    d = length(p)-.69;
    if(code < 6. && d > -.18) fill=vec3(.90,.97,1.);
  } else if(code == 13.) {
    // A lightning bolt, with a dark edge on both light and dark terrain.
    float y = p.y, x = p.x-.50*y;
    d=min(box(vec2(x+.135,y-.34),vec2(.19,.43)),box(vec2(x-.135,y+.34),vec2(.19,.43)));
  } else if(code >= 14. && code < 18.) {
    vec2 q = vec2(.866*p.x+.5*p.y,.866*p.y-.5*p.x);
    float body = box(q,vec2(.16,.32));
    float panel = box(vec2(abs(q.x)-.54,q.y),vec2(.24,code==17.?.14:.23));
    d = min(min(body,panel),box(q,vec2(.6,.056)));
    if(body <= 0.) fill=vec3(.96,.98,1.);
  } else if(code == 18.) {
    d = (abs(p.x)+abs(p.y)-.65)*.707;
  } else {
    // Upright airport symbol, or an aircraft turned by its actual bearing.
    vec2 q = vec2(abs(dot(p,vec2(forward.y,-forward.x))),dot(p,forward));
    float fuselage = box(q,vec2(.104,.75));
    float wing = box(vec2(q.x,q.y-.12+.37*q.x),vec2(.76,.135));
    float tail = box(vec2(q.x,q.y+.53+.3*q.x),vec2(.32,.09));
    d = min(fuselage,min(wing,tail));
  }
  float px = 2./pixels;
  float alpha = 1.-smoothstep(.13,.13+px,d);
  if(alpha < .01) discard;
  vec3 rgb = mix(fill,vec3(.025,.065,.12),smoothstep(-.5*px,.5*px,d));
  gl_FragColor = vec4(rgb*alpha,alpha);
}`;

export function compactMapPoints() {
  const material = new THREE.ShaderMaterial({ vertexShader, fragmentShader, transparent:true, depthTest:false, depthWrite:false,
    blending:THREE.CustomBlending, blendSrc:THREE.OneFactor, blendDst:THREE.OneMinusSrcAlphaFactor, uniforms:{ratio:{value:1}} });
  const scene = new THREE.Scene();
  const points = new THREE.Points(new THREE.BufferGeometry(), material);
  points.frustumCulled = false;
  scene.add(points);
  const position = new THREE.Vector3(), color = new THREE.Color();
  let capacity = 0, count = 0;
  let xyz: THREE.BufferAttribute, ink: THREE.BufferAttribute;
  return {
    update<T>(rows: readonly T[], locate: (row:T, target:THREE.Vector3)=>void, tint: (row:T)=>string, symbol:(row:T)=>number) {
      count = rows.length;
      if (!count) return;
      if (count > capacity) {
        capacity = count;
        points.geometry.dispose();
        points.geometry = new THREE.BufferGeometry();
        xyz = new THREE.BufferAttribute(new Float32Array(capacity*3),3).setUsage(THREE.DynamicDrawUsage);
        ink = new THREE.BufferAttribute(new Uint8Array(capacity*4),4).setUsage(THREE.DynamicDrawUsage);
        points.geometry.setAttribute('position',xyz);
        points.geometry.setAttribute('ink',ink);
      }
      let last = '';
      for(let i=0;i<count;i++){
        const row=rows[i], key=tint(row);
        locate(row,position);
        xyz.setXYZ(i,position.x,position.y,position.z);
        if(key!==last){ color.setStyle(key,THREE.LinearSRGBColorSpace); last=key; }
        ink.setXYZW(i,Math.round(color.r*255),Math.round(color.g*255),Math.round(color.b*255),symbol(row));
      }
      points.geometry.setDrawRange(0,count);
      xyz.needsUpdate = ink.needsUpdate = true;
    },
    draw(renderer:THREE.WebGLRenderer,camera:THREE.PerspectiveCamera) {
      if(!count) return;
      material.uniforms.ratio.value = renderer.getPixelRatio();
      renderer.render(scene,camera);
    },
    dispose() { points.geometry.dispose();material.dispose();count=0; },
  };
}
