/** Cast shadows from the key light, computed from the construct's own nodes.
 *
 * Where shadows are on, the key light is fixed to the construct, like a studio light on a model (it is the engine's
 * usual upper-left key as seen from the construct's own front view). The shadow map lives in "light coordinates":
 * the nodes' space turned so that +z points at the light, measured from the construct's centre in units of its
 * bounding radius. Turning, panning or zooming the camera changes only uniforms (the light's direction in view space
 * and the centre); the map is drawn again only when the nodes themselves change, never for camera motion or an idle
 * frame. (Measured, 25 Nov 2026: a map redrawn on every orbit frame cost about 4 ms for the extra pass alone.)
 *
 * The casters are the same surfels as the colour pass (same position, radius, facing and level of detail), drawn as
 * depth-only oriented discs. The colour pass reads the map with hardware-filtered comparisons (PCF) whose spread
 * follows the node radius, and the bias follows the node radius and the slope to the light, so curved skin neither
 * speckles nor loses its contact shadows. Only the direct key term is shadowed; sky, fill and baked occlusion stay. */

/** The key light in view space where no construct light is set (the standalone canvas, record layouts, shadows off). */
export const KEY_LIGHT=[-.45,.72,.62] as const;
/** The key direction for a fragment shader: the construct's light (define KEY_VIEW and set uKeyView) or the fixed one. */
export const KEY_DIR_GLSL=`#ifdef KEY_VIEW
uniform vec3 uKeyView;
#define KEY_DIR uKeyView
#else
#define KEY_DIR normalize(vec3(${KEY_LIGHT.join(',')}))
#endif
`;
/** View space to light coordinates (a rotation, set by KeyShadow). */
export const KEY_LIGHT_GLSL=`uniform mat3 uToLight;vec3 toLight(vec3 v){return uToLight*v;}
`;

/** Uniforms and the filtered lookup, for both the vertex stage (small dots: one value per node) and the fragment stage.
 * `l`: light coordinates relative to the construct centre, in bounding radii. `nl`: the surface normal in light
 * coordinates. `rr`: the node radius in bounding radii. Returns 1 lit … 0 shadowed. */
export const KEY_SHADOW_LOOKUP_GLSL=`uniform highp sampler2DShadow uShadowMap;uniform vec3 uShadowC;uniform float uShadowR;uniform float uShadowTexel;uniform float uShadowOn;
${KEY_LIGHT_GLSL}
vec4 keyShadowRef(vec3 l,vec3 nl,float rr){
 float ndl=clamp(nl.z,-1.,1.),slope=min(sqrt(max(1.-ndl*ndl,0.))/max(abs(ndl),.2),3.);
 // Lift the lookup off the surface along its normal and toward the light: by a fraction of the node radius (discs of a
 // curved surface do not lie exactly on it) plus the map's own resolution, both growing with the slope to the light.
 l+=nl*rr*.4;float bias=rr*(.16+.3*slope)+uShadowTexel*(2.+2.*slope);
 return vec4(l.xy*.5+.5,.5-(l.z+bias)*.5,max(uShadowTexel*1.5,rr*.45));
}
float keyShadowWide(vec3 l,vec3 nl,float rr){
 vec4 q=keyShadowRef(l,nl,rr);if(q.x<0.||q.y<0.||q.x>1.||q.y>1.)return 1.;float w=q.w;
 float s=texture(uShadowMap,q.xyz)*2.;
 s+=texture(uShadowMap,vec3(q.xy+vec2(.92,.38)*w,q.z))+texture(uShadowMap,vec3(q.xy+vec2(-.38,.92)*w,q.z))+texture(uShadowMap,vec3(q.xy+vec2(-.92,-.38)*w,q.z))+texture(uShadowMap,vec3(q.xy+vec2(.38,-.92)*w,q.z));
 s+=texture(uShadowMap,vec3(q.xy+vec2(.21,.5)*w,q.z))+texture(uShadowMap,vec3(q.xy+vec2(-.5,.21)*w,q.z))+texture(uShadowMap,vec3(q.xy+vec2(-.21,-.5)*w,q.z))+texture(uShadowMap,vec3(q.xy+vec2(.5,-.21)*w,q.z));
 return s*.1;
}
// One value for a whole small dot: the same lookup over a wider footprint, so neighbouring dots at a shadow's edge step
// through grey levels instead of flipping between lit and dark.
float keyShadowNode(vec3 l,vec3 nl,float rr){return keyShadowWide(l,nl,rr*1.6);}
// Per pixel: five hardware-filtered comparisons (each already averages four texels). Every overlapping disc shades its
// pixels before the depth test (the discs write their own depth), so each comparison here is paid several times over.
float keyShadowPixel(vec3 l,vec3 nl,float rr){
 vec4 q=keyShadowRef(l,nl,rr);if(q.x<0.||q.y<0.||q.x>1.||q.y>1.)return 1.;float w=q.w*.8;
 return (texture(uShadowMap,q.xyz)*2.+texture(uShadowMap,vec3(q.xy+vec2(.92,.38)*w,q.z))+texture(uShadowMap,vec3(q.xy+vec2(-.38,.92)*w,q.z))+texture(uShadowMap,vec3(q.xy+vec2(-.92,-.38)*w,q.z))+texture(uShadowMap,vec3(q.xy+vec2(.38,-.92)*w,q.z)))/6.;
}
`;

/** Dots drawn smaller than this (px) take one shadow value per node from the vertex stage; larger discs look the map
 * up per pixel. A large scene seen whole has millions of small dots: per-pixel lookups there would cost fill for
 * detail no one can see. */
export const KEY_SHADOW_NODE_PX=5;

/** Declarations for a colour-pass vertex shader (needs KEY_SHADOW defined). */
export const KEY_SHADOW_VERTEX_DECL=`#ifdef KEY_SHADOW
${KEY_SHADOW_LOOKUP_GLSL}varying vec3 vShadowL;varying float vShadowRad;varying float vShadowV;
#endif
`;
/** Sets the shadow varyings from the node's view-space centre, its view-space normal and its drawn radius. */
export const keyShadowVertex=(view:string,normal:string,radius:string)=>`
#ifdef KEY_SHADOW
vShadowL=(toLight(${view})-uShadowC)/uShadowR;vShadowRad=${radius}/uShadowR;vShadowV=-1.;
if(uShadowOn>.5&&gl_PointSize<${KEY_SHADOW_NODE_PX}.)vShadowV=keyShadowNode(vShadowL,toLight(${normal}),vShadowRad);
#endif
`;

/** The depth-only caster disc: the same ellipse as the colour pass, seen from the light, with the depth of its plane. */
// CAST_BOUNDS (optional define): the host's vertex shader gives each disc its part's bounds (relative to the node, in
// the nodes' own space) and uCastToLocal (light coordinates in bounding radii to that space), and the disc is trimmed
// to them as in the colour pass. Without it a disc at a box edge overhangs the next face and shadows a strip of it.
export const KEY_SHADOW_CASTER_FRAGMENT=`precision highp float;varying vec3 vCastN;varying float vCastZ;varying float vCastR;
#ifdef CAST_BOUNDS
flat varying vec3 vCastLow;flat varying vec3 vCastHigh;flat varying float vCastClip;uniform mat3 uCastToLocal;
#endif
void main(){vec2 p=gl_PointCoord*2.-1.;p.y=-p.y;vec3 n=vCastN;
 vec2 axis=length(n.xy)>.001?normalize(n.xy):vec2(1.,0.);float squash=max(abs(n.z),.3);
 float a=dot(p,axis)/squash,b=dot(p,vec2(-axis.y,axis.x));if(a*a+b*b>1.)discard;
 float nz=n.z>=0.?max(n.z,.3):min(n.z,-.3);float lift=clamp(-(n.x*p.x+n.y*p.y)/nz,-2.,2.);
#ifdef CAST_BOUNDS
 if(vCastClip>.5){vec3 offset=uCastToLocal*(vec3(p,lift)*vCastR);if(any(lessThan(offset,vCastLow))||any(greaterThan(offset,vCastHigh)))discard;}
#endif
 gl_FragDepthEXT=clamp(.5-(vCastZ+lift*vCastR)*.5,0.,1.);gl_FragColor=vec4(1.);}`;
/** Caster vertex tail: from the node's view-space centre, view-space normal and radius (all GLSL expressions). */
export const keyShadowCasterVertex=(view:string,normal:string,radius:string)=>`
{vec3 l=(toLight(${view})-uShadowC)/uShadowR;vCastN=toLight(${normal});vCastZ=l.z;vCastR=${radius}/uShadowR;
gl_Position=vec4(l.xy,-l.z,1.);gl_PointSize=clamp(vCastR*uCastPx,1.,256.);}`;
export const KEY_SHADOW_CASTER_DECL=`uniform vec3 uShadowC;uniform float uShadowR;uniform float uCastPx;varying vec3 vCastN;varying float vCastZ;varying float vCastR;
${KEY_LIGHT_GLSL}`;

