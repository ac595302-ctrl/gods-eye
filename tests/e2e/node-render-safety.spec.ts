import {test,expect} from '@playwright/test';
import { openBuild } from './helpers/neuralMapBar';

test('opaque node draws preserve canvas alpha without locking renderer state, even if a draw throws',async({page})=>{
 test.setTimeout(90000);
 await page.addInitScript(()=>{
  const state={throwNext:false,thrown:false,mask:[] as boolean[],gl:null as WebGL2RenderingContext|null};
  (window as any).__nodeAlphaSafety=state;
  window.addEventListener('error',event=>{if(event.message.includes('synthetic-node-draw-failure'))event.preventDefault();});
  const getContext=HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext=function(kind:any,options:any){
   const gl=getContext.call(this,kind,{...options,preserveDrawingBuffer:true}) as WebGL2RenderingContext|null;
   if(kind==='webgl2'&&gl&&!(gl as any).__alphaSafety){
    (gl as any).__alphaSafety=true;state.gl=gl;
    for(const name of ['drawArrays','drawElements'] as const){
     const draw=gl[name].bind(gl);
     (gl as any)[name]=(...args:number[])=>{
      if(state.throwNext&&args[0]===gl.POINTS){state.throwNext=false;state.thrown=true;state.mask=[...gl.getParameter(gl.COLOR_WRITEMASK)];throw Error('synthetic-node-draw-failure');}
      return (draw as any)(...args);
     };
    }
   }
   return gl;
  } as any;
 });
 await page.setViewportSize({width:1500,height:950});
 await page.goto('/dashboard/neural-map');
 const studio=page.getByRole('region',{name:'Build',exact:true});
 await expect(studio.getByLabel('What should the nodes build?')).toBeVisible({timeout:30000});await openBuild(page);
 await studio.getByRole('button',{name:/Examples & saved constructs/}).click();
 await studio.getByRole('button',{name:/Rubber duck/}).click();
 await expect(page.locator('canvas[data-occlusion-bake]').first()).toHaveAttribute('data-occlusion-bake',/^worker:(\d+)\/\1$/,{timeout:30000});
 // Read the actual drawing buffer, not the screenshot after browser compositing.
 const alpha=await page.evaluate(()=>{
  const gl=(window as any).__nodeAlphaSafety.gl as WebGL2RenderingContext;
  const data=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
  gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,data);
  let lit=0,translucentLit=0;
  for(let i=0;i<data.length;i+=4)if(data[i]>150&&data[i+1]>110&&data[i+2]<120){lit++;if(data[i+3]<254)translucentLit++;}
  return {lit,translucentLit};
 });
 expect(alpha.lit).toBeGreaterThan(20000);
 expect(alpha.translucentLit,'opaque yellow surfels keep an opaque drawing-buffer alpha').toBe(0);
 await page.evaluate(()=>{(window as any).__nodeAlphaSafety.throwNext=true;});
 await page.getByRole('button',{name:'Zoom In',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>(window as any).__nodeAlphaSafety.thrown)).toBe(true);
 const mask=await page.evaluate(()=>(window as any).__nodeAlphaSafety.mask);
 expect(mask,'no private colour-mask lock can be stranded by an interrupted draw').toEqual([true,true,true,true]);
});
