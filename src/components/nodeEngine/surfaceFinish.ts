/** Smart surface finish for a group: roughness and metalness, edge wear (convex edges rubbed through to lighter,
 * more metallic, smoother metal) and grime (cavities and occluded corners darker and rougher). Wear and grime are
 * driven per node by what the engine already knows about each node: its curvature (the shape operator the builder
 * computes, or the renderer estimates) and its baked occlusion (surfaceOcclusion.ts). Nothing is painted on: a
 * group without any finish field draws exactly as before (its nodes carry finish bytes 0 and skip all of this). */

export type FinishFields={material?:string;roughness?:number;metalness?:number;wear?:number;grime?:number};

/** Roughness and metalness a material implies when a group sets a finish but not these two. */
const MATERIAL_DEFAULTS:Record<string,[number,number]>={plastic:[.5,0],matte:[.85,0],metal:[.3,1]};

/** Four bytes per node: x roughness stored 1..255 (0 = no finish), y metalness, z wear, w grime (0..255).
 * null when the group has no finish field, or a material the finish does not shade (glass, skin, emissive, soft,
 * screen keep their own looks). */
export function finishBytes(group:FinishFields):[number,number,number,number]|null{
 const set=group.roughness!==undefined||group.metalness!==undefined||group.wear!==undefined||group.grime!==undefined;
 const material=group.material||'plastic',defaults=MATERIAL_DEFAULTS[material];
 if(!set||!defaults)return null;
 const unit=(value:number)=>Math.max(0,Math.min(1,value));
 const rough=unit(group.roughness??defaults[0]),metal=unit(group.metalness??defaults[1]);
 return [1+Math.round(rough*254),Math.round(metal*255),Math.round(unit(group.wear??0)*255),Math.round(unit(group.grime??0)*255)];
}

/** Vertex-stage finish (GLSL ES 3 / three.js ShaderMaterial). trace: κ1 + κ2 of the node's view-space shape operator
 * times its disc radius (+ convex, − concave; about 1 on an edge one node wide, so an edge reads as an edge at any
 * scale or node count). occ: baked occlusion (1 open). vary: smooth noise in 0..1 over the surface (finishNoise of the
 * node's position in node spacings), so wear comes in coherent chips, not per-node speckle. f: aFinish.
 * Adjusts the tint and returns (roughness + 1, metalness) for the fragment stage; (0, 0) means no finish. */
export const FINISH_VERTEX_GLSL=`
float finishHash(vec3 p){return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453);}
float finishNoise(vec3 p){vec3 i=floor(p),f=fract(p),u=f*f*(3.-2.*f);
 return mix(mix(mix(finishHash(i),finishHash(i+vec3(1.,0.,0.)),u.x),mix(finishHash(i+vec3(0.,1.,0.)),finishHash(i+vec3(1.,1.,0.)),u.x),u.y),
  mix(mix(finishHash(i+vec3(0.,0.,1.)),finishHash(i+vec3(1.,0.,1.)),u.x),mix(finishHash(i+vec3(0.,1.,1.)),finishHash(i+vec3(1.,1.,1.)),u.x),u.y),u.z);}
vec2 surfaceFinish(inout vec3 tint,float trace,float occ,float vary,vec4 f){
 if(f.x<=0.)return vec2(0.);
 float rough=(f.x*255.-1.)/254.,metal=f.y,convex=max(trace,0.),concave=max(-trace,0.);
 // Edge wear: paint rubbed through on convex edges shows bare, lighter, smoother metal. Smooth noise breaks the band
 // into chips (it can never reach the threshold on a flat surface: at most 0.3 below 0.35).
 float worn=f.z*smoothstep(.35,1.1,convex+(vary-.5)*.6);
 // Grime gathers in cavities (concave curvature) and in occluded corners.
 float dirt=f.w*clamp(smoothstep(.3,1.,concave)*.6+(1.-smoothstep(.55,.92,occ))*.8,0.,1.);
 tint=mix(tint,mix(vec3(.62,.62,.6),tint,.2),worn);
 tint=tint*(1.-.62*dirt)*mix(vec3(1.),vec3(.95,.9,.8),dirt);
 return vec2(1.+mix(mix(rough,.22,worn),.92,dirt),mix(max(metal,.95*worn),.6*metal,dirt));
}`;

/** Fragment-stage finish: a small procedural studio (dark floor, grey walls, a large key softbox, a tall strip, a top
 * light and a back rim strip) reflected along the surface's reflection vector, blurred by roughness, with a normalised
 * key-light highlight and Schlick Fresnel. View space, like the app's glass studio. */
export const FINISH_FRAGMENT_GLSL=`
float finishPanel(vec2 at,vec2 centre,vec2 size,float blur){vec2 d=abs(at-centre)-size;return (1.-smoothstep(-blur,blur,d.x))*(1.-smoothstep(-blur,blur,d.y));}
vec3 finishStudio(vec3 r,float rough){
 float blur=.03+.6*rough*rough,az=atan(r.x,r.z),el=asin(clamp(r.y,-1.,1.)),spread=1./(1.+3.*rough);
 vec2 at=vec2(az,el);
 vec3 col=mix(vec3(.02,.021,.024),vec3(.26,.28,.31),smoothstep(-.3-blur,.3+blur,el));
 col+=vec3(2.6,2.5,2.35)*spread*finishPanel(at,vec2(-.75,.5),vec2(.38,.22),blur);
 col+=vec3(1.2,1.25,1.35)*spread*finishPanel(at,vec2(1.05,.12),vec2(.07,.55),blur);
 col+=vec3(.7)*spread*finishPanel(at,vec2(0.,1.25),vec2(.9,.2),blur);
 col+=vec3(.9,.95,1.05)*spread*finishPanel(at,vec2(2.6,.2),vec2(.06,.5),blur);
 return col;
}
vec3 finishShade(vec3 tint,vec2 finish,vec3 n,vec3 viewRay,vec3 h,float ndl,float wrap,float soft,vec3 sky,float occ,float lit){
 float rough=clamp(finish.x-1.,0.,1.),metal=clamp(finish.y,0.,1.);
 vec3 f0=mix(vec3(.04),tint,metal),diffuse=tint*(1.-metal);
 float nv=clamp(-dot(n,viewRay),0.,1.);
 vec3 fresnel=f0+(max(vec3(1.-rough),f0)-f0)*pow(1.-nv,5.);
 float shine=exp2(mix(11.,3.,rough)),highlight=pow(max(dot(n,h),0.),shine)*(shine+8.)/25.13*max(ndl,0.)*lit;
 vec3 spec=fresnel*(finishStudio(reflect(viewRay,n),rough)*mix(.3,1.,occ)+vec3(highlight));
 return diffuse*(sky*.55*occ+.95*wrap*mix(.55,1.,occ)+.22*soft)+spec;
}`;
