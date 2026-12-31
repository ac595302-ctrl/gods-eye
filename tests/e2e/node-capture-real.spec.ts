import fs from 'node:fs';
import path from 'node:path';
import {test,expect} from '@playwright/test';
import { openBuild } from './helpers/neuralMapBar';

// A REAL Gaussian capture (a public sample file supplied by path in GE_REAL_CAPTURE) drawn by the Build renderer in
// installed Chrome (real GPU), with frame intervals timed while orbiting. Skipped unless the file is supplied; the
// capture is not part of the repository. Frame timing in a browser, not the packaged app: the native figures come from
// scripts/measureDesktopCapture.mjs.
const file=process.env.GE_REAL_CAPTURE||'';
test.skip(!file||!fs.existsSync(file),'Set GE_REAL_CAPTURE to a .splat, .ply or .spz file.');
test.use({channel:'chrome'});
for(const scale of (process.env.GE_REAL_SCALES||'2,1').split(',').map(Number))test.describe(`${scale}x`,()=>{test.use({deviceScaleFactor:scale});
test(`a real capture at ${scale}x is framed on its subject and orbits`,async({page},info)=>{
 test.setTimeout(300_000);await page.setViewportSize({width:1440,height:900});
 const shaderErrors:string[]=[];page.on('console',message=>{if(message.type()==='error'&&/shader|GLSL|WebGL|program/i.test(message.text()))shaderErrors.push(message.text().slice(0,600));});
 await page.goto('/dashboard/neural-map');const build=page.getByRole('region',{name:'Build',exact:true});
 await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:30_000});await openBuild(page);
 const started=Date.now();
 await build.locator('input[type=file]').setInputFiles(file);
 await expect(build.getByRole('status').filter({hasText:/splats drawn/})).toBeVisible({timeout:240_000});
 const readMs=Date.now()-started,drawn=Number(await page.locator('canvas[data-capture-splats]').first().getAttribute('data-capture-splats'));
 await build.getByRole('button',{name:'Collapse Build',exact:true}).click();await page.waitForTimeout(1500);
 await page.screenshot({path:info.outputPath(`real-capture-${scale}x.png`)});
 const zoom=Number(process.env.GE_REAL_ZOOM||0);
 if(zoom){const box=(await page.locator('[data-neural-stage]').first().boundingBox())!;await page.mouse.move(box.x+box.width/2,box.y+box.height/2);for(let k=0;k<zoom;k++){await page.mouse.wheel(0,-240);await page.waitForTimeout(120);}await page.waitForTimeout(1500);await page.screenshot({path:info.outputPath(`real-capture-${scale}x-zoomed.png`)});}
 await page.evaluate(()=>{const w=window as unknown as {__frames:number[]};w.__frames=[];let last=performance.now();const tick=(now:number)=>{w.__frames.push(now-last);last=now;if(w.__frames.length<600)requestAnimationFrame(tick);};requestAnimationFrame(tick);});
 const stage=(await page.locator('[data-neural-stage]').first().boundingBox())!;
 const x=stage.x+stage.width*.35,y=stage.y+stage.height*.45;
 await page.mouse.move(x,y);await page.mouse.down();
 const orbitStarted=Date.now();
 for(let k=0;k<90;k++){await page.mouse.move(x+k*5,y+Math.sin(k/12)*30);await page.waitForTimeout(16);}
 await page.mouse.up();const orbitMs=Date.now()-orbitStarted;await page.waitForTimeout(600);
 const frames=await page.evaluate(()=>(window as unknown as {__frames:number[]}).__frames.slice(5));
 const sorted=[...frames].sort((a,b)=>a-b),at=(q:number)=>sorted[Math.min(sorted.length-1,Math.floor(sorted.length*q))];
 const gpu=await page.evaluate(()=>{const gl=document.createElement('canvas').getContext('webgl2');const ext=gl?.getExtension('WEBGL_debug_renderer_info');return ext?gl!.getParameter(ext.UNMASKED_RENDERER_WEBGL):'unknown';});
 const report={capture:path.basename(file),browser:'installed Chrome',gpu,pixelDensity:scale,drawn,readAndPlaceMs:readMs,orbitMs,frames:frames.length,p50:+at(.5).toFixed(1),p90:+at(.9).toFixed(1),p99:+at(.99).toFixed(1),over50ms:frames.filter(ms=>ms>50).length};
 console.log('REAL_CAPTURE',JSON.stringify(report));
 if(shaderErrors.length)console.log('SHADER_ERRORS',JSON.stringify(shaderErrors.slice(0,3)));
 expect(shaderErrors).toEqual([]);
 await page.screenshot({path:info.outputPath(`real-capture-${scale}x-orbited.png`)});
 expect(drawn).toBeGreaterThan(0);
});});
