import {expect,test} from '@playwright/test';
import {FINISH_FRAGMENT_GLSL,FINISH_VERTEX_GLSL} from '../../src/components/nodeEngine/surfaceFinish';

// The smart finish's own GLSL, run on the GPU: one pixel per case. Wear may change a node only where it is convex,
// grime only where it is concave or occluded, and neither when the group has no finish.
type Case={label:string;trace:number;occ:number;finish:[number,number,number,number]};
const tint:[number,number,number]=[.35,.33,.3];
const paint=(wear:number,grime:number):[number,number,number,number]=>[(1+Math.round(.45*254))/255,0,wear,grime];
const cases:Case[]=[
 {label:'flat, open, wear and grime',trace:0,occ:1,finish:paint(1,1)},
 {label:'convex edge, wear',trace:1.6,occ:1,finish:paint(1,0)},
 {label:'convex edge, no wear',trace:1.6,occ:1,finish:paint(0,0)},
 {label:'convex edge, grime only',trace:1.6,occ:1,finish:paint(0,1)},
 {label:'cavity, grime',trace:-1.6,occ:1,finish:paint(0,1)},
 {label:'cavity, wear only',trace:-1.6,occ:1,finish:paint(1,0)},
 {label:'occluded flat, grime',trace:0,occ:.35,finish:paint(0,1)},
 {label:'occluded flat, no grime',trace:0,occ:.35,finish:paint(1,0)},
 {label:'no finish, edge',trace:1.6,occ:1,finish:[0,0,0,0]},
 {label:'no finish, cavity',trace:-1.6,occ:.3,finish:[0,0,0,0]},
];

test('wear and grime follow curvature and occlusion only',async({page})=>{
 await page.setContent('<canvas width="16" height="1"></canvas>');
 const result=await page.evaluate(({cases,tint,vertexFinish,fragmentFinish})=>{
  const canvas=document.querySelector('canvas')!,gl=canvas.getContext('webgl2',{antialias:false,premultipliedAlpha:false,preserveDrawingBuffer:true})!;
  const compile=(type:number,source:string)=>{const shader=gl.createShader(type)!;gl.shaderSource(shader,source);gl.compileShader(shader);if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader)||'compile');return shader;};
  const program=(fragmentBody:string)=>{
   const vertex=`#version 300 es
in float aTrace;in float aOcc;in vec4 aFinish;out vec3 vTint;out vec2 vFinish;uniform float uCount;uniform vec3 uTint;
${vertexFinish}
void main(){vec3 tint=uTint;vFinish=surfaceFinish(tint,aTrace,aOcc,.5,aFinish);vTint=tint;gl_Position=vec4((float(gl_VertexID)+.5)/uCount*2.-1.,0.,0.,1.);gl_PointSize=1.;}`;
   const fragment=`#version 300 es
precision highp float;in vec3 vTint;in vec2 vFinish;out vec4 colour;
${fragmentFinish}
void main(){${fragmentBody}}`;
   const made=gl.createProgram()!;gl.attachShader(made,compile(gl.VERTEX_SHADER,vertex));gl.attachShader(made,compile(gl.FRAGMENT_SHADER,fragment));gl.linkProgram(made);
   if(!gl.getProgramParameter(made,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(made)||'link');return made;
  };
  const draw=(made:WebGLProgram)=>{
   gl.useProgram(made);
   const bind=(name:string,size:number,values:number[])=>{const at=gl.getAttribLocation(made,name);const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(values),gl.STATIC_DRAW);gl.enableVertexAttribArray(at);gl.vertexAttribPointer(at,size,gl.FLOAT,false,0,0);};
   bind('aTrace',1,cases.map(item=>item.trace));bind('aOcc',1,cases.map(item=>item.occ));bind('aFinish',4,cases.flatMap(item=>item.finish));
   gl.uniform1f(gl.getUniformLocation(made,'uCount'),canvas.width);gl.uniform3fv(gl.getUniformLocation(made,'uTint'),tint);
   gl.viewport(0,0,canvas.width,1);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);gl.drawArrays(gl.POINTS,0,cases.length);
   const pixels=new Uint8Array(canvas.width*4);gl.readPixels(0,0,canvas.width,1,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
   return cases.map((_,index)=>Array.from(pixels.slice(index*4,index*4+4)).map(value=>value/255));
  };
  const colour=draw(program('colour=vec4(vTint,1.);'));
  const surface=draw(program('colour=vec4(max(vFinish.x-1.,0.),vFinish.y,step(.5,vFinish.x),1.);'));
  // The fragment stage compiles and its studio reflection is brighter toward the key softbox than toward the floor.
  const studio=draw(program('vec3 up=finishStudio(normalize(vec3(-.5,.45,.7)),.05),down=finishStudio(vec3(0.,-1.,0.),.05);colour=vec4(clamp(up.r*.25,0.,1.),clamp(down.r*.25,0.,1.),0.,1.);'));
  return {colour,surface,studio:studio[0]};
 },{cases,tint,vertexFinish:FINISH_VERTEX_GLSL,fragmentFinish:FINISH_FRAGMENT_GLSL});
 const by=(label:string)=>{const index=cases.findIndex(item=>item.label===label);return {rgb:result.colour[index].slice(0,3),rough:result.surface[index][0],metal:result.surface[index][1],flagged:result.surface[index][2]};};
 const luminance=(rgb:number[])=>.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2],base=luminance(tint),near=(a:number,b:number)=>Math.abs(a-b)<=1.5/255;
 const unchanged=(label:string)=>{const item=by(label);for(let k=0;k<3;k++)expect(near(item.rgb[k],tint[k]),`${label}: channel ${k} ${item.rgb[k]} vs ${tint[k]}`).toBe(true);};
 // Flat, open surfaces keep their colour even with full wear and grime.
 unchanged('flat, open, wear and grime');
 // Convex edges wear lighter and metallic, but only when the group has wear.
 const worn=by('convex edge, wear');expect(luminance(worn.rgb)).toBeGreaterThan(base*1.4);expect(worn.metal).toBeGreaterThan(.85);expect(worn.rough).toBeLessThan(.4);
 unchanged('convex edge, no wear');unchanged('convex edge, grime only');
 // Cavities and occluded corners darken with grime, and only with grime.
 const dirty=by('cavity, grime');expect(luminance(dirty.rgb)).toBeLessThan(base*.75);expect(dirty.rough).toBeGreaterThan(.6);
 unchanged('cavity, wear only');
 const shaded=by('occluded flat, grime');expect(luminance(shaded.rgb)).toBeLessThan(base*.75);
 unchanged('occluded flat, no grime');
 // No finish: untouched colour and no flag, whatever the curvature or occlusion.
 for(const label of ['no finish, edge','no finish, cavity']){unchanged(label);expect(by(label).flagged).toBe(0);}
 expect(by('flat, open, wear and grime').flagged).toBe(1);
 expect(result.studio[0]).toBeGreaterThan(result.studio[1]*3);
});
