/** Shared completed/live particle lighting and glyphs. */
// Smooth quality (uSmooth=1): a round node on a surface becomes an oriented surface disc (a surfel):
// an ellipse foreshortened by its normal, shaded with the surface normal instead of a per-point ball.
// Overlapping surfels read as one continuous surface, the cheap core of surface/Gaussian splatting.
// vOcc carries baked ambient occlusion (1 = open). Vertex shaders must declare vOcc, vMat, vShapeA and vShapeB.
// THREE.Color supplies Linear-sRGB. ShaderMaterial must encode its output itself; otherwise dark
// pigments are crushed. Use Three's destination-aware function, before premultiplying soft alpha.
import {KEY_DIR_GLSL,KEY_SHADOW_LOOKUP_GLSL} from './keyShadowGlsl';
import {FINISH_FRAGMENT_GLSL} from './surfaceFinish';
// SURFACE_FINISH (optional define): groups with a smart finish (surfaceFinish.ts). The vertex shader must then also
// declare vFinish (vec2: roughness + 1, metalness; 0 = no finish) and fold wear and grime into vTint.
// KEY_SHADOW (optional define): cast shadows from the key light, read from the construct's own shadow map (keyShadow.ts).
// The vertex shader must then also declare vShadowL, vShadowRad and vShadowV (see keyShadowVertex).
export const NODE_POINT_FRAGMENT=`precision highp float;varying float vGlyph;varying vec3 vTint;varying vec3 vFacing;varying float vFade;varying float vDim;varying float vHot;varying float vHas;varying float vOcc;varying float vMat;varying vec3 vShapeA;varying vec3 vShapeB;uniform float uSmooth;uniform float uGlassPass;
#ifdef SOFT_DEPTH
varying float vDepth;varying float vRadius;varying float vDetail;uniform mat4 projectionMatrix;
#endif
#if defined(PART_BOUNDS) && defined(SOFT_DEPTH)
flat varying vec3 vClipLow;flat varying vec3 vClipHigh;flat varying float vClipBounds;flat varying vec3 vCenter;uniform mat3 uViewToLocal;
flat varying vec3 vBoxC;flat varying vec3 vBoxH;flat varying float vRound;flat varying vec3 vRadii;
#endif
${KEY_DIR_GLSL}#ifdef KEY_SHADOW
${KEY_SHADOW_LOOKUP_GLSL}varying vec3 vShadowL;varying float vShadowRad;varying float vShadowV;
#endif
#ifdef SURFACE_FINISH
varying vec2 vFinish;${FINISH_FRAGMENT_GLSL}
#endif
vec3 tone(vec3 c){return clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),0.,1.);}
void main(){vec2 p=gl_PointCoord*2.-1.;p.y=-p.y;float r2=dot(p,p);
#ifdef SOFT_DEPTH
gl_FragDepthEXT=gl_FragCoord.z;
#endif
if(uSmooth>.5&&vHas>.5&&vGlyph<.5){vec3 n=normalize(vFacing);vec2 axis=length(n.xy)>.001?normalize(n.xy):vec2(1.,0.);float squash=max(abs(n.z),.3);
float a=dot(p,axis)/squash,b=dot(p,vec2(-axis.y,axis.x));float q=a*a+b*b;if(q>1.)discard;float surfaceDepth=0.;
// Curved surfels: tilt the normal across the disc as the surface curves (the view-space shape operator
// times the disc radius), so neighbouring discs meet with matching shading instead of flat facets.
// Where the surface has already turned more than about 50° from the disc's centre, the flat disc no longer lies on
// it (a thin tube or rim seen edge-on): drop that part, so discs become long and narrow along a tube instead of
// beads sticking out past its outline; neighbours around the tube cover the rest.
{float nz=n.z>=0.?max(n.z,.3):min(n.z,-.3);vec3 o=vec3(p,-(n.x*p.x+n.y*p.y)/nz);vec3 bend=mat3(vShapeA.x,vShapeB.x,vShapeB.y,vShapeB.x,vShapeA.y,vShapeB.z,vShapeB.y,vShapeB.z,vShapeA.z)*o;float b=length(bend);
// Where the surface curves tightly in both directions (a pointed tip, a very small ball), that trim would leave only a
// dot of each disc and open pinholes between nodes. There the kept part is never narrower than about one node spacing
// (0.37 of the disc) along the less curved direction; a tube or rim (curved one way only) is trimmed as before.
// The two principal curvatures come from the operator's trace and its second invariant (its third eigenvalue is 0).
float sum=vShapeA.x+vShapeA.y+vShapeA.z,product=vShapeA.x*vShapeA.y+vShapeA.x*vShapeA.z+vShapeA.y*vShapeA.z-dot(vShapeB,vShapeB);
float spread=sqrt(max(sum*sum-4.*product,0.)),tight=.5*min(abs(sum+spread),abs(sum-spread));
if(b>max(1.,.37*tight))discard;surfaceDepth=-o.z+.5*dot(o,bend)*n.z;n=normalize(n+bend);}
#ifdef SOFT_DEPTH
// Sparse samples on a thin plate must close along the plate without growing scallops past its edges.
// Bound the reconstructed surface point by its own part's measured extent, never by another part or a record node.
#ifdef PART_BOUNDS
if(vClipBounds>.5){vec3 view=vec3(p,-surfaceDepth)*vRadius,facing=normalize(vFacing);
// A flat disc seen at a grazing angle is drawn wider than its true ellipse (the .3 squash clamp above), so a face seen
// low stays closed. Each of its fragments is tested where the pixel's own ray meets the disc's plane: inside a wide face
// (a lake seen low) that point is inside the part and kept; past a face's rim, or on the edge-on side wall of a thin
// bar, it is outside and trimmed. The perspective ray matters: rebuilding along the view axis put a low lake's points
// up to a fifth of a radius off its plane, and the clip then kept only a thin line of each disc (speckle; 7 Dec 2026).
if(abs(facing.z)<.3&&length(vShapeA)+length(vShapeB)<1e-6){vec3 sprite=vCenter+vec3(p*vRadius,0.);float along=dot(facing,sprite),reach=along!=0.?dot(facing,vCenter)/along:-1.;
 view=reach>0.?sprite*reach-vCenter:vec3(1e30);}
vec3 offset=uViewToLocal*view;
if(any(lessThan(offset,vClipLow))||any(greaterThan(offset,vClipHigh)))discard;
// Rounded edges: a disc on a rounded edge also overhangs the empty corner of the box and shows as a bump on the outline.
// A filleted box (vRadii.x < 0) is trimmed to its rounded box; a loft to the rounded prism of each edge direction k
// (radius vRadii[k] across the other two axes, measured from its nodes). Where the disc lies on that surface it is
// shaded with its exact normal: a tight edge holds only two or three discs, each with one normal, so their shading met
// in visible scallops (F-244, owner's ring bars).
// Local to view: the inverse transpose of view-to-local is its transpose.
// Circular torus: only trim past its tube after comparing its complete sampled bounds to authored dimensions.
if(vRound>0.&&vRadii.x< -1.5){
 vec3 o=offset-vBoxC;int axis=int(vRadii.y);float axial=o[axis],minor=vBoxH[axis];
 o[axis]=0.;float major=(vBoxH[(axis+1)%3]+vBoxH[(axis+2)%3])*.5-minor;
 if(length(vec2(length(o)-major,axial))>minor*1.015)discard;
}
else if(vRound>0.&&vRadii.x<0.){vec3 o=offset-vBoxC,d=abs(o)-(vBoxH-vRound),past=max(d,0.);float e=length(past);if(e>vRound*1.04)discard;
 if(e>.001*vRound&&(vMat<2.5||(vMat>3.5&&vMat<6.5)))n=normalize(transpose(uViewToLocal)*(sign(o)*past/e));}
else if(vRound>0.){vec3 o=offset-vBoxC,a=abs(o),local=vec3(0.);float nearest=0.;
 for(int k=0;k<3;k++){float r=vRadii[k];if(r<=0.)continue;
  vec3 d=a-(vBoxH-r);d[k]=0.;vec3 past=max(d,0.);if(min(past[(k+1)%3],past[(k+2)%3])<=0.)continue;
  float e=length(past);if(e>r*1.04)discard;if(e/r>nearest){nearest=e/r;local=sign(o)*past/e;}}
 // Only where the surface itself lies on that prism (a square bar's corner): a loft that swells well inside its prism
 // keeps its own normals, which a prism normal would break into blocky shading.
 float onPrism=smoothstep(.9,.98,nearest);
 if(onPrism>0.&&(vMat<2.5||(vMat>3.5&&vMat<6.5)))n=normalize(mix(n,normalize(transpose(uViewToLocal)*local),onPrism));}}
#endif
// Intersect the tangent plane and its measured second-order curvature. A flat surface stays flat:
// a generic bowl at every node let a close backing show through the front panel between its centres.
// A tiny detail bias only resolves coincident surfaces; it must not move a part by half its spacing.
{float d=vDepth+(surfaceDepth-.002*vDetail)*vRadius;gl_FragDepthEXT=clamp(((projectionMatrix[2][2]*-d+projectionMatrix[3][2])/d)*.5+.5,0.,1.);}
#endif
// Glass and screens are smooth sheets: shade them with the surface normal itself, not the disc's bulge,
// which would sparkle as glints and rim light.
if((vMat>2.5&&vMat<3.5)||vMat>6.5)n=normalize(vFacing);
vec3 key=KEY_DIR;vec3 fill=normalize(vec3(.7,-.15,.5));vec3 h=normalize(key+vec3(0.,1e-4,1.));
// Cast shadow from the key light (1 lit, 0 shadowed): one value per node for small dots, a filtered lookup at this
// pixel's own point on the disc for larger ones. It darkens the direct key terms only; sky, fill and occlusion stay.
float lit=1.;
#ifdef KEY_SHADOW
if(uShadowOn>.5&&dot(n,key)>-.32){if(vShadowV>=0.)lit=vShadowV;else lit=keyShadowPixel(vShadowL+toLight(vec3(p,-surfaceDepth))*vShadowRad,toLight(n),vShadowRad);}
#endif
float ndl=dot(n,key);float wrap=max((ndl+.3)/1.3,0.)*lit;// Seen from behind its key light (a construct-fixed light, camera turned round), the view-space fill rises, so a
// construct never goes dark from the back.
float soft=max(dot(n,fill),0.)*(1.+1.6*clamp(-key.z,0.,1.));float spec=pow(max(dot(n,h),0.),48.);float fres=pow(1.-max(n.z,0.),3.);
vec3 sky=mix(vec3(.2,.19,.18),vec3(.52,.54,.58),n.y*.5+.5);
vec3 c=vTint*(sky*.55*vOcc+.95*wrap*mix(.55,1.,vOcc)+.22*soft)+vec3(1.)*spec*.22*vOcc*lit+mix(vTint,vec3(.8,.9,1.),.5)*fres*.16;
// Materials (vMat): 1 matte, 2 metal, 3 glass, 4 skin, 5 emissive; 0 keeps the plastic look above.
if(vMat>.5&&vMat<1.5)c=vTint*(sky*.6*vOcc+.9*wrap*mix(.6,1.,vOcc)+.3*soft*clamp(-key.z,0.,1.));
if(vMat>1.5&&vMat<2.5){vec3 env=mix(vec3(.08,.08,.09),vec3(.85,.88,.92),clamp(reflect(vec3(0.,0.,-1.),n).y*.5+.5,0.,1.));c=vTint*(.25*sky+.45*wrap)*vOcc+vTint*env*.55+mix(vTint,vec3(1.),.35)*pow(max(dot(n,h),0.),90.)*1.1*lit;}
// Glass and screen cover glass reflect a soft studio: the view ray varies across the surface (approximated
// from the pixel position), so even a flat pane shows a reflection gradient and a diagonal window streak.
vec3 viewRay=normalize(vec3((gl_FragCoord.xy-vec2(900.,520.))/1500.,-1.));vec3 rv=reflect(viewRay,n);
float studio=clamp(rv.y*.5+.5,0.,1.),streak=smoothstep(.09,0.,abs(rv.x*.72+rv.y*.69-.16))*.55+smoothstep(.035,0.,abs(rv.x*.72+rv.y*.69-.34))*.35;
vec3 room=mix(vec3(.015,.02,.025),vec3(.6,.66,.74),studio*studio);
if(vMat>2.5&&vMat<3.5)c=vTint*(.12+.28*wrap)+mix(vTint,vec3(.9,.97,1.),.65)*(room*(.25+.9*fres)+streak*(.35+.65*fres))+vec3(1.)*pow(max(dot(n,h),0.),160.)*1.3*lit;
// Skin: light scatters under the surface, red furthest. The diffuse term uses a softened normal and wraps past the
// terminator by channel; a cast shadow's edge is softened the same way, so both edges turn warm instead of grey.
// The surface reflection is weak (F0 0.028) and broad, two lobes, with no plastic glint; toward grazing angles it
// rises (Fresnel) and reflects the sky.
if(vMat>3.5&&vMat<4.5){vec3 nd=normalize(mix(n,normalize(vFacing),.45));float d=dot(nd,key);
 vec3 reach=vec3(.46,.27,.2),dif=clamp((vec3(d)+reach)/(1.+reach),0.,1.)*pow(vec3(lit),vec3(.55,.9,1.1));
 float ndh=max(dot(n,h),0.),f0=.028,graze=f0+(1.-f0)*pow(1.-max(n.z,0.),5.);
 float lobes=.7*1.75*pow(ndh,12.)+.3*6.25*pow(ndh,48.);
 c=vTint*(sky*.55*vOcc+.95*dif*mix(.55,1.,vOcc)+.2*soft)+vTint*vec3(1.,.42,.3)*.09*(1.-dif.r)*vOcc
  +vec3(1.)*f0*lobes*2.2*max(ndl,0.)*lit*vOcc+sky*graze*.45*vOcc;}
// Emissive: still bright, but shaded by the key light and occlusion so a glowing face shows its curvature,
// bevels and raised detail instead of reading as a flat sticker; a hot rim and a little core lift keep the glow.
if(vMat>4.5&&vMat<5.5)c=vTint*(.58+.62*max((ndl+.3)/1.3,0.)*mix(.6,1.,lit)*mix(.7,1.,vOcc)+.12*soft)+mix(vTint,vec3(1.),.45)*(.14+.38*fres)+vec3(1.)*spec*.18*lit;
// Screen: the picture is self-lit under glossy cover glass. The glass darkens toward grazing angles and
// carries a sky reflection and a sharp glint, so a dark screen reads as polished black glass.
if(vMat>6.5)c=vTint*mix(1.,.4,fres)*(1.-.25*streak)+room*(.05+.55*fres)+vec3(.85,.9,1.)*streak*(.18+.5*fres)+vec3(1.)*pow(max(dot(n,h),0.),260.)*1.1;
// A group's smart finish (plastic, matte or metal groups only): its own roughness and metalness and a studio reflection.
#ifdef SURFACE_FINISH
if(vFinish.x>.5&&vMat<2.5)c=finishShade(vTint,vFinish,n,viewRay,h,ndl,wrap,soft,sky,vOcc,lit);
#endif
c=tone(c*1.35);c=mix(c,vec3(.035,.075,.115),vFade*.42);c=mix(c,vec3(1.),vHot*.28);
// See-through glass (its own pass, one layer per pixel): mostly clear face-on, more reflective toward the rim and in the streak.
// Opaque discs fade over their outer rim: with alpha-to-coverage (multisampling) that becomes partial sample
// coverage, so outlines and part edges are antialiased without sorting; inside a surface, neighbours fill the samples.
float alpha=mix(.25,1.,vDim)*(uGlassPass>.5?clamp(.26+.42*fres+.3*streak,0.,.85):1.-smoothstep(.7,1.,q));
gl_FragColor=linearToOutputTexel(vec4(c*mix(.18,1.,vDim),alpha));return;}if(vGlyph<.5&&r2>1.)discard;
if(vGlyph>.5&&vGlyph<1.5&&max(abs(p.x),abs(p.y))>.92)discard;
if(vGlyph>1.5&&vGlyph<2.5&&abs(p.x)+abs(p.y)>1.)discard;
if(vGlyph>2.5&&vGlyph<3.5&&(p.y<-.85||abs(p.x)>(1.-p.y)*.55))discard;
if(vGlyph>3.5&&(r2>1.||r2<.42))discard;
vec3 ball=vGlyph>.5?vec3(0.,0.,1.):vec3(p,sqrt(max(0.,1.-r2)));vec3 n=vHas>.5?normalize(mix(ball,vFacing,.82)):ball;
vec3 key=KEY_DIR;vec3 fill=normalize(vec3(.7,-.15,.5));vec3 h=normalize(key+vec3(0.,1e-4,1.));
float diffuse=max(dot(n,key),0.);float soft=max(dot(n,fill),0.);float rim=pow(1.-max(n.z,0.),2.6);float spec=pow(max(dot(n,h),0.),vHas>.5?64.:42.);
vec3 color=vTint*(.42+.72*diffuse+.24*soft)+mix(vTint,vec3(1.),.5)*rim*.2+vec3(1.)*spec*(vHas>.5?.28:.6);color=mix(color,vec3(.035,.075,.115),vFade*.42);color=mix(color,vec3(1.),vHot*.28);
gl_FragColor=linearToOutputTexel(vec4(color*mix(.18,1.,vDim),mix(1.,.45,uGlassPass)*mix(.25,1.,vDim)*(vGlyph>.5?1.:(1.-smoothstep(.84,1.,r2)))));}`;

/** Gaussian splats (material "soft"): each node is a translucent Gaussian, drawn back to front with
 * premultiplied "over" blending and no depth write, so overlapping splats build up into a soft volume
 * (smoke, cloud, canopy, fur, glow). Lighting is a wide wrap with a little back light for translucency. */
export const NODE_SOFT_FRAGMENT=`precision highp float;varying vec3 vTint;varying vec3 vFacing;varying float vHas;varying float vOcc;varying float vDim;varying float vFade;varying float vVary;varying float vDetail;varying float vMat;varying float vGlyph;uniform float uSoftAlpha;
${KEY_DIR_GLSL}void main(){vec2 p=gl_PointCoord*2.-1.;p.y=-p.y;float r2=dot(p,p);
// Project a Gaussian with tangent-axis scale 1 and normal-axis scale vDetail.
// A face-on splat remains round, while its edge-on width is vDetail.
float normalInPlane=dot(vFacing.xy,vFacing.xy);
if(vHas>.5&&vDetail<1.&&normalInPlane>1e-5){
 float aspect2=1.-(1.-vDetail*vDetail)*normalInPlane;
 float along=dot(p,vFacing.xy);
 r2+=(along*along/normalInPlane)*(1./aspect2-1.);
}
if(r2>1.)discard;
float g=(exp(-4.5*r2)-.0111)/.9889;if(g<=0.)discard;
// A retained capture (material 8): the splat's own colour, unlit, at its own opacity (carried in the glyph channel,
// which round splats do not use). Its colour already includes the captured lighting.
if(vMat>7.5){float ca=clamp(g*vGlyph,0.,1.);gl_FragColor=linearToOutputTexel(vec4(vTint,ca));gl_FragColor.rgb*=ca;return;}
vec3 n=vHas>.5?normalize(vFacing):vec3(0.,0.,1.);vec3 key=KEY_DIR;
float wrap=clamp((dot(n,key)+.6)/1.6,0.,1.);float back=pow(max(-dot(n,key),0.),2.)*.3;
vec3 sky=mix(vec3(.25,.24,.23),vec3(.6,.62,.66),n.y*.5+.5);
vec3 c=vTint*(sky*.6+.8*wrap+back)*mix(.6,1.,vOcc)*1.3*(.86+.28*vVary);c=clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),0.,1.);
c=mix(c,vec3(.035,.075,.115),vFade*.42);
float a=clamp(g*uSoftAlpha,0.,1.)*mix(.25,1.,vDim);gl_FragColor=linearToOutputTexel(vec4(c,a));gl_FragColor.rgb*=a;}`;

/** Bloom halo for self-lit nodes (emissive and screen): a Gaussian around each, combined by max blending in its own pass. */
export const NODE_BLOOM_FRAGMENT=`precision highp float;varying vec3 vTint;varying float vMat;varying float vDim;uniform float uBloom;
void main(){vec2 q=gl_PointCoord*2.-1.;float r2=dot(q,q);if(r2>1.)discard;float g=(exp(-3.2*r2)-.0408)/.9592;
float strength=vMat>6.5?.35:.85;vec3 c=vTint*g*strength*uBloom*mix(.2,1.,vDim);gl_FragColor=linearToOutputTexel(vec4(c,1.));}`;
