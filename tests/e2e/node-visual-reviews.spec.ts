import {test,expect,type Page} from '@playwright/test';
import { openBuild } from './helpers/neuralMapBar';

// Real browser/worker/GPU/Memory; only inference is mocked. Each reply visibly changes one part.
const watch=(pass:number)=>({version:1,title:'Synthetic dark watch review',summary:'Synthetic quality-cycle fixture, not an actual model result.',space:'object',basis:{kind:'illustration',note:'Synthetic. No measured product geometry.'},groups:[{id:'case',label:'Dark case',color:'#242b37',material:'matte'},{id:'rim',label:'Rim',color:'#707d8a',material:'metal'}],parts:[{id:'body',label:'Case',group:'case',shape:'box',size:[20,26,5],at:[0,0,0],count:2000+pass*1000,details:[]},{id:'rim',label:'Crown',group:'rim',shape:'cylinder',size:[3,3,3],at:[12,0,0],count:500,details:[]}],points:[],links:[],arrangements:[{id:'built',label:'As built',description:'Synthetic product proportions.',axes:[{label:'Illustrative units'}],layout:'as-built'}]});
async function setup(page:Page){
 await page.setViewportSize({width:1500,height:1000});
 await page.route('**/api/connectors/research/engines**',r=>r.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',label:'Codex',installed:true,authenticated:true,health:'healthy',displayOnly:false,disabled:false,models:[{id:'fixture-model',name:'Fixture',label:'Fixture',efforts:['low'],defaultEffort:'low'}]}]}}));
 await page.goto('/dashboard/neural-map');
 const build=page.getByRole('region',{name:'Build',exact:true});
 await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:40000});await openBuild(page);
 return build;
}
test('three disclosed visual reviews use completed renders, preserve undo and save/reopen the final geometry',async({page},info)=>{
 test.setTimeout(180000);const requests:any[]=[];const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/api/connectors/research/node-scene',async r=>{const body=r.request().postDataJSON();requests.push(body);await new Promise(resolve=>setTimeout(resolve,180));await r.fulfill({json:{spec:watch(body.qualityReview||0),memoryRecordIds:[],evidence:[]}});});
 const build=await setup(page),engine=page.getByTestId('node-engine');
 const prompt=build.getByLabel('What should the nodes build?');
 // A reference is carried through all reviews, alongside each new canvas image.
 await prompt.evaluate(async el=>{const c=document.createElement('canvas');c.width=80;c.height=80;c.getContext('2d')!.fillRect(0,0,80,80);const blob:Blob=await new Promise(r=>c.toBlob(b=>r(b!)));const dt=new DataTransfer();dt.items.add(new File([blob],'synthetic-watch.png',{type:'image/png'}));el.dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:dt}));});
 await expect(build.getByRole('button',{name:'Remove the reference picture'})).toBeVisible();
 await build.getByLabel('Visual review passes').selectOption('3');await prompt.fill('An illustrative dark watch, complete case and crown');await prompt.press('Enter');
 const confirm=build.getByRole('group',{name:'Build with a model'});await expect(confirm).toContainText('Up to 4 model calls total');expect(requests).toHaveLength(0);
 await confirm.getByRole('button',{name:'Build scene'}).click();
 await expect(build.getByText(/Build and 3 visual reviews finished/)).toBeVisible({timeout:90000});
 expect(requests).toHaveLength(4);expect(requests.map(r=>r.qualityReview||0)).toEqual([0,1,2,3]);
 for(let i=1;i<4;i++){expect(requests[i].previousScene.parts[0].count).toBe(2000+(i-1)*1000);expect(requests[i].images).toHaveLength(2);expect(requests[i].images[0].label).toContain('Render sheet of the current scene');expect(requests[i].images[0].data.length).toBeGreaterThan(4000);expect(requests[i].images[1].label).toContain('synthetic-watch.png');expect(requests[i].agents).toBeUndefined();}
 // Each review sees one 2×2 sheet (current camera, front, side, top) at 1536 × 960, not a single camera.
 const size=await page.evaluate(async data=>{const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0)),bitmap=await createImageBitmap(new Blob([bytes],{type:'image/jpeg'}));return [bitmap.width,bitmap.height];},requests[3].images[0].data);
 expect(size).toEqual([1536,960]);await import('node:fs/promises').then(fs=>fs.writeFile(info.outputPath('review-render-sheet-synthetic.jpg'),Buffer.from(requests[3].images[0].data,'base64')));
 // With a reference picture, each result is then fitted to that picture (07ebf07c) as its own undoable edit, which adds
 // surface nodes: the last review's own geometry (5,000 + 500 nodes) is one Undo back.
 const count=engine.getByTestId('node-count'),fitted=await count.textContent();
 expect(Number(fitted!.replace(/\D/g,''))).toBeGreaterThan(5500);
 await page.screenshot({path:info.outputPath('three-visual-reviews-synthetic.png')});
 await build.getByRole('button',{name:'Undo scene edit',exact:true}).click();await expect(count).toHaveText('5,500 nodes');
 await build.getByRole('button',{name:'Redo scene edit',exact:true}).click();await expect(count).toHaveText(fitted!);
 await build.getByRole('button',{name:'Save to Unified Memory',exact:true}).click();await expect(build.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible({timeout:45000});
 await page.reload();await expect(count).toHaveText(fitted!,{timeout:45000});expect(requests).toHaveLength(4);
 expect(errors).toEqual([]);
});
test('a failed or stopped review preserves the completed checkpoint without extra calls',async({page})=>{
 test.setTimeout(150000);let calls=0;let release:()=>void=()=>{};
 await page.route('**/api/connectors/research/node-scene',async r=>{calls++;if(calls===1)return r.fulfill({json:{spec:watch(0)}});if(calls===2)return r.fulfill({status:502,json:{error:'Synthetic review failure'}});if(calls===3)return r.fulfill({json:{spec:watch(1)}});await new Promise<void>(resolve=>{release=resolve;});await r.fulfill({json:{spec:watch(3)}}).catch(()=>{});});
 const build=await setup(page),engine=page.getByTestId('node-engine');await build.getByLabel('Visual review passes').selectOption('3');
 const prompt=build.getByLabel('What should the nodes build?');await prompt.fill('Synthetic dark watch with crown');await prompt.press('Enter');await build.getByRole('button',{name:'Build scene',exact:true}).click();
 await expect(build.getByRole('alert')).toContainText('Synthetic review failure',{timeout:60000});await expect(engine.getByTestId('node-count')).toHaveText('2,500 nodes');expect(calls).toBe(2);
 // Retry is explicit; finish one pass, then stop its visual review. No later review starts.
 await build.getByRole('button',{name:'Refine',exact:true}).click();await prompt.fill('Improve crown detail');await prompt.press('Enter');await build.getByRole('button',{name:'Build scene',exact:true}).click();await expect.poll(()=>calls,{timeout:30000}).toBe(4);await build.getByRole('button',{name:'Stop',exact:true}).click();release();
 await expect(build.getByText(/Stopped.*completed (scene|pass)/)).toBeVisible({timeout:10000});await expect(engine.getByTestId('node-count')).toHaveText('3,500 nodes');expect(calls).toBe(4);await expect(build.getByRole('button',{name:'Save to Unified Memory',exact:true})).toBeEnabled();
});

test('dark solid material encodes display color, with before/after GPU captures',async({page},info)=>{
 test.setTimeout(150000);const errors:string[]=[];page.on('console',m=>{if(m.type()==='error'&&/shader|GLSL|WebGL/i.test(m.text()))errors.push(m.text());});
 // Reproduce the previous output path in the actual shared shader, keeping identical geometry/light.
 const shader='**/src/components/nodeEngine/nodePointShader.ts*';
 await page.route(shader,async r=>{const response=await r.fetch();await r.fulfill({response,body:(await response.text()).replaceAll('linearToOutputTexel(', '(')});});
 await page.route('**/api/connectors/research/node-scene',r=>r.fulfill({json:{spec:watch(0)}}));
 let build=await setup(page);
 const draw=async()=>{await build.getByLabel('What should the nodes build?').fill('Synthetic dark watch color fixture');await build.getByLabel('What should the nodes build?').press('Enter');await build.getByRole('button',{name:'Build scene',exact:true}).click();await expect(page.getByTestId('node-count')).toHaveText('2,500 nodes',{timeout:40000});await build.getByRole('button',{name:'Collapse Build'}).click();await page.getByRole('button',{name:'Fit map',exact:true}).click();await page.waitForTimeout(2000);};
 const pixels=async()=>{const shot=await page.screenshot({clip:{x:300,y:200,width:1100,height:500}});return page.evaluate(async bytes=>{const image=await createImageBitmap(new Blob([new Uint8Array(bytes)],{type:'image/png'})),c=new OffscreenCanvas(image.width,image.height),ctx=c.getContext('2d')!;ctx.drawImage(image,0,0);const d=ctx.getImageData(0,0,c.width,c.height).data;let count=0,sum=0;for(let i=0;i<d.length;i+=4){if(d[i]>18&&d[i+2]>d[i]&&d[i+1]<120){count++;sum+=(d[i]+d[i+1]+d[i+2])/3;}}return {count,mean:sum/Math.max(1,count)};},[...shot]);};
 await draw();const before=await pixels();await page.screenshot({path:info.outputPath('dark-watch-before-synthetic.png')});
 await page.unroute(shader);await page.reload();build=page.getByRole('region',{name:'Build',exact:true});await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:40000});await openBuild(page);
 await draw();const after=await pixels();await page.screenshot({path:info.outputPath('dark-watch-after-synthetic.png')});
 expect(after.count,'dark body is visible against navy').toBeGreaterThan(5000);expect(after.count,'more of the same dark surface clears the visibility threshold').toBeGreaterThan(before.count*1.5);expect(errors).toEqual([]);
});
