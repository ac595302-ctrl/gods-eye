import {test,expect} from '@playwright/test';
import { openBuild } from './helpers/neuralMapBar';

// Above the old 400,000 cap: a SYNTHETIC 1,000,000-splat .splat capture (a noisy shell, 32 MB) is drawn in full by the
// Gaussian renderer, and orbiting it is timed. Headless browser frame timing, not a native measurement.
function shell(count:number){
 const bytes=Buffer.alloc(count*32);let seed=7;const r=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
 for(let i=0;i<count;i++){const b=i*32,u=r()*2-1,t=r()*Math.PI*2,s=Math.sqrt(1-u*u),radius=1+0.05*(r()-.5);
  bytes.writeFloatLE(Math.cos(t)*s*radius,b);bytes.writeFloatLE(u*radius,b+4);bytes.writeFloatLE(Math.sin(t)*s*radius,b+8);
  bytes.writeFloatLE(.006,b+12);bytes.writeFloatLE(.006,b+16);bytes.writeFloatLE(.002,b+20);
  bytes.set([Math.round(140+100*u),120,Math.round(140-100*u),220],b+24);bytes.set([255,128,128,128],b+28);}
 return bytes;
}
for(const scale of [1])for(const count of [400_000,1_000_000])test.describe(`${scale}x`,()=>{test.use({deviceScaleFactor:scale});
test(`a ${count.toLocaleString()}-splat capture at ${scale}x pixel density is drawn in full and orbits with sorted blending`,async({page},info)=>{
 test.setTimeout(240_000);await page.setViewportSize({width:1500,height:1000});
 await page.goto('/dashboard/neural-map');const build=page.getByRole('region',{name:'Build',exact:true});
 await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:30_000});await openBuild(page);
 const started=Date.now();
 await build.locator('input[type=file]').setInputFiles({name:'Shell.splat',mimeType:'application/octet-stream',buffer:shell(count)});
 await expect(build.getByRole('status').filter({hasText:`${count.toLocaleString('en-US')} splats drawn as full Gaussians`})).toBeVisible({timeout:180_000});
 const readMs=Date.now()-started;
 await expect(page.locator('canvas[data-capture-splats]').first()).toHaveAttribute('data-capture-splats',String(count));
 await build.getByRole('button',{name:'Collapse Build',exact:true}).click();await page.waitForTimeout(1000);
 await page.screenshot({path:info.outputPath(`synthetic-capture-${count}.png`)});
 // Orbit for about two seconds while recording frame intervals.
 await page.evaluate(()=>{const w=window as unknown as {__frames:number[]};w.__frames=[];let last=performance.now();const tick=(now:number)=>{w.__frames.push(now-last);last=now;if(w.__frames.length<400)requestAnimationFrame(tick);};requestAnimationFrame(tick);});
 const stage=(await page.locator('[data-neural-stage]').first().boundingBox())!;
 await page.mouse.move(stage.x+stage.width*.3,stage.y+stage.height*.45);await page.mouse.down();
 for(let k=0;k<60;k++){await page.mouse.move(stage.x+stage.width*.3+k*6,stage.y+stage.height*.45);await page.waitForTimeout(16);}
 await page.mouse.up();await page.waitForTimeout(500);
 const frames=await page.evaluate(()=>(window as unknown as {__frames:number[]}).__frames.slice(5));
 const sorted=[...frames].sort((a,b)=>a-b),at=(q:number)=>sorted[Math.min(sorted.length-1,Math.floor(sorted.length*q))];
 const gpu=await page.evaluate(()=>{const gl=document.createElement('canvas').getContext('webgl2');const info=gl?.getExtension('WEBGL_debug_renderer_info');return info?gl!.getParameter(info.UNMASKED_RENDERER_WEBGL):'unknown';});
 const motionScale=await page.locator('canvas[data-capture-splats]').first().getAttribute('data-motion-scale');
 const report={synthetic:true,headless:true,gpu,pixelDensity:scale,splats:count,readAndPlaceMs:readMs,frames:frames.length,p50:+at(.5).toFixed(1),p90:+at(.9).toFixed(1),p99:+at(.99).toFixed(1),over50ms:frames.filter(ms=>ms>50).length};
 console.log('CAPTURE_SCALE',JSON.stringify(report));
 await page.screenshot({path:info.outputPath(`synthetic-capture-${count}-orbited.png`)});
 expect(frames.length).toBeGreaterThan(30);
});});
