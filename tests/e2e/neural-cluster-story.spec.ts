import {test,expect} from '@playwright/test';
import fs from 'node:fs';

for(const count of [1200,5000])test(`arranged Story shows all 24 captions and neurons, reflows beside inspection, and preserves the ${count}-node overview`,async({page},info)=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/api/**',route=>route.fulfill({status:404,body:'Isolated Story fixture; no source or model request'}));
 await page.setViewportSize({width:1700,height:1000});await page.goto(`/tests/e2e/fixtures/neural-renderer.html?nodes=${count}&story=2&members=24`);
 await expect.poll(()=>page.evaluate(()=>performance.getEntriesByName('memory:engine-ready').length),{timeout:25000}).toBeGreaterThan(0);
 if(count<=2000)await expect.poll(()=>page.evaluate(()=>performance.getEntriesByName('memory:engine-stop').length),{timeout:25000}).toBeGreaterThan(0);
 await page.evaluate(()=>{const w=window as any;w.arrangementBefore={positions:w.neuralFixtureNodes.map((n:any)=>[n.x,n.y,n.z]),camera:w.neuralFixtureEngine.current.cameraPosition(),canvas:document.querySelector('canvas')};});
 await page.getByRole('button',{name:'Story',exact:true}).click();await page.getByRole('region',{name:'Choose a story'}).getByRole('button',{name:/Webb reveals previously hidden/}).click();
 const labels=page.locator('[data-story-node]');
 const clear=()=>page.evaluate(()=>{
  const stage=document.querySelector('[data-neural-stage]')!.getBoundingClientRect();
  const nodes=[...document.querySelectorAll<HTMLElement>('[data-story-node]')];
  const boxes=nodes.map(node=>node.getBoundingClientRect());
  const within=boxes.every(b=>b.left>=stage.left+3&&b.right<=stage.right-3&&b.top>=stage.top+3&&b.bottom<=stage.bottom-3);
  const separate=boxes.every((a,i)=>boxes.every((b,j)=>i===j||a.right+4<=b.left||b.right+4<=a.left||a.bottom+4<=b.top||b.bottom+4<=a.top));
  const neurons=nodes.every(node=>{const x=Number(node.dataset.nodeX)+stage.left,y=Number(node.dataset.nodeY)+stage.top;return Number.isFinite(x)&&Number.isFinite(y)&&boxes.every(b=>x+4<=b.left||x-4>=b.right||y+4<=b.top||y-4>=b.bottom);});
  const fullCaptions=nodes.every(node=>{const text=node.querySelector('strong')!;return text.scrollHeight<=text.clientHeight+1;});
  // A hidden caption keeps its last box, so the box checks alone cannot prove that every neuron is named.
  const visible=nodes.every(node=>getComputedStyle(node).visibility==='visible');
  return {within,separate,neurons,fullCaptions,visible,count:nodes.length};
 });
 await expect(labels).toHaveCount(24);await expect.poll(clear).toEqual({within:true,separate:true,neurons:true,fullCaptions:true,visible:true,count:24});
 expect(await page.evaluate(()=>document.querySelector('canvas')===(window as any).arrangementBefore.canvas)).toBe(true);
 await page.evaluate(()=>document.fonts.ready);
 await page.screenshot({path:info.outputPath(`arranged-story-${count}-inspector.png`)});
 if(count>2000)await expect.poll(()=>page.evaluate(()=>{
  const camera=(window as any).neuralFixtureEngine.current.controls().object,mesh=(window as any).neuralFixtureEngine.current.scene().getObjectByName('neural-tokens')??(window as any).neuralFixtureEngine.current.scene().children.find((n:any)=>n.isInstancedMesh);
  const canvas=document.querySelector('canvas')!.getBoundingClientRect(),label=document.querySelector<HTMLElement>('[data-story-node="n18"]')!,a=mesh.at??mesh.instanceMatrix.array,stride=mesh.at?3:16,offset=mesh.at?0:12;
  let nearest=Infinity;for(let i=0;i<mesh.count;i++){const p=camera.position.clone().set(a[i*stride+offset],a[i*stride+offset+1],a[i*stride+offset+2]).project(camera);nearest=Math.min(nearest,Math.hypot((p.x+1)*canvas.width/2-Number(label.dataset.nodeX),(1-p.y)*canvas.height/2-Number(label.dataset.nodeY)));}return nearest;
 })).toBeLessThan(1);
 let point={x:0,y:0};
 const centered=await page.locator('[data-story-node="n1"]').evaluate(node=>[Number((node as HTMLElement).dataset.nodeX),Number((node as HTMLElement).dataset.nodeY)]);
 // Coordinate input has no locator auto-wait. Follow the projected neuron
 // while the measured caption/inspector layout finishes, then prove real hover.
 // nodeX/nodeY are stage coordinates. The force renderer may keep a wider,
 // centred canvas, so the canvas box is not the caption frame.
 const stage=page.locator('[data-neural-stage]');
 await expect(async()=>{
  point=await page.locator('[data-story-node="n18"]').evaluate(node=>({x:Number((node as HTMLElement).dataset.nodeX),y:Number((node as HTMLElement).dataset.nodeY)}));
  const bounds=(await stage.boundingBox())!;await page.mouse.move(bounds.x+point.x,bounds.y+point.y);
  await expect.poll(()=>page.evaluate(()=>(window as any).neuralFixtureCanvasHover),{timeout:250}).toBe('n18');
 }).toPass({timeout:5000,intervals:[100]});
 // Use the same viewport coordinates as the verified pointer hover. Locator
 // clicks can scroll the flex canvas and invalidate a projected point.
 const stageBounds=(await stage.boundingBox())!;
 await page.mouse.click(stageBounds.x+point.x,stageBounds.y+point.y);
 await expect(page.getByRole('complementary',{name:'Record details'})).toContainText('Additional retained source 18');
 await expect.poll(()=>page.locator('[data-story-node="n1"]').evaluate(node=>[Number((node as HTMLElement).dataset.nodeX),Number((node as HTMLElement).dataset.nodeY)])).toEqual(centered);
 await page.getByRole('button',{name:'Close record details'}).click();await expect.poll(clear).toEqual({within:true,separate:true,neurons:true,fullCaptions:true,visible:true,count:24});
 const wholeRecords=()=>page.locator('.neural-publication-items').evaluate(el=>{
  const viewport=el.getBoundingClientRect();
  const buttons=[...el.querySelectorAll('button')].filter(button=>{
   const b=button.getBoundingClientRect();return b.left<viewport.right-1&&b.right>viewport.left+1;
  });
  return buttons.length>0&&buttons.every(button=>{
   const b=button.getBoundingClientRect();
   return b.left>=viewport.left-1 && b.right<=viewport.right+1 && button.scrollHeight<=button.clientHeight+1;
  });
 });
 await page.setViewportSize({width:760,height:800});await expect.poll(clear).toEqual({within:true,separate:true,neurons:true,fullCaptions:true,visible:true,count:24});
 await expect.poll(wholeRecords).toBe(true);
 await page.screenshot({path:info.outputPath(`arranged-story-${count}-narrow.png`)});
 await page.getByRole('button',{name:'Next publications'}).click();
 await expect(page.getByRole('button',{name:'Previous publications'})).toBeEnabled();
 await expect.poll(wholeRecords).toBe(true);
 await page.setViewportSize({width:1700,height:1000});await expect.poll(clear).toEqual({within:true,separate:true,neurons:true,fullCaptions:true,visible:true,count:24});
 await expect.poll(wholeRecords).toBe(true);
 await page.getByRole('button',{name:'Show all clusters'}).click();await expect(labels).toHaveCount(0);
 // Three.js can round a coordinate by one ULP when restoring the camera from its spherical form.
 const pose=await page.evaluate(()=>(window as any).arrangementBefore.camera);
 await expect.poll(()=>page.evaluate(()=>(window as any).neuralFixtureEngine.current.cameraPosition())).toEqual({
  ...pose, x:expect.closeTo(pose.x,11), y:expect.closeTo(pose.y,11), z:expect.closeTo(pose.z,11),
 });
 expect(await page.evaluate(()=>(window as any).neuralFixtureNodes.map((n:any)=>[n.x,n.y,n.z]))).toEqual(await page.evaluate(()=>(window as any).arrangementBefore.positions));
 expect(await page.evaluate(()=>document.querySelector('canvas')===(window as any).arrangementBefore.canvas)).toBe(true);expect(errors).toEqual([]);
});

for(const count of [1200,5000])test(`focused ${count}-node map tells a retained publication story without losing navigation`,async({page},info)=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 const photo='tests/fixtures/public-media/webb-first-deep-field.jpg';
 let imageReads=0;const imageUrls=new Set<string>();await page.route('**/api/connectors/research/image?**',route=>{imageReads++;imageUrls.add(route.request().url());return route.fulfill({contentType:'image/jpeg',body:fs.readFileSync(photo)});});
 await page.setViewportSize({width:1600,height:1000});await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes='+count+'&story=2');
 await expect.poll(()=>page.evaluate(()=>performance.getEntriesByName('memory:first-rendered-frame').length),{timeout:25000}).toBeGreaterThan(0);
 expect(imageReads,'Source images are not loaded before a story is opened').toBe(0);
 await page.getByRole('button',{name:'Focus fixture cluster'}).click();
 await expect(page.getByRole('region',{name:'Focused cluster'})).toContainText('Coverage isolated');
 const timeline=page.getByRole('region',{name:'Cluster publication timeline'});
 await expect(timeline).toContainText('5 dated records · times in UTC');await expect.poll(()=>imageUrls.size).toBe(1);
 // The story's one picture; a focused map of a few records may also show it in that record's token (12 Dec 2026), a
 // second read of the same picture, never another record's.
 expect(imageReads,'only the story picture, at most once more for its token').toBeLessThanOrEqual(2);
 await expect(timeline.locator('img')).toHaveAttribute('loading','lazy');
 await expect.poll(()=>page.locator('[data-story-node]:visible').count(),{timeout:15000}).toBeGreaterThan(2);
 await page.evaluate(()=>{(window as any).storyCamera=(window as any).neuralFixtureEngine.current.cameraPosition();(window as any).storyCanvas=document.querySelector('canvas');});
 await timeline.getByRole('button',{name:/Webb reveals previously hidden/}).click();
 const details=page.getByRole('complementary',{name:'Record details'});await expect(details.getByRole('img')).toBeVisible();await details.getByRole('img').evaluate((img:HTMLImageElement)=>img.decode());
 await expect(details).toContainText('Infrared astronomy');await expect(details).not.toContainText('50%');
 // Every raw disclosure (the complete record, its metadata and provenance) starts closed.
 await expect.poll(()=>details.locator('details').evaluateAll(nodes=>nodes.length>0&&nodes.every(node=>!(node as HTMLDetailsElement).open))).toBe(true);
 await expect(page.locator('[data-story-node="n1"]')).toHaveAttribute('aria-pressed','true');
 await expect(page.locator('[data-story-node="n1"]')).toBeVisible();
 await expect(page.locator('[data-story-node="n1"] img')).toHaveCount(0);
 // Opening the inspector intentionally reflows and fits the reading scene.
 await expect.poll(()=>page.locator('[data-story-node]:visible').count()).toBe(17);
 expect(await page.evaluate(()=>document.querySelector('canvas')===(window as any).storyCanvas)).toBe(true);
 await expect.poll(()=>page.locator('[data-story-node]:visible').count()).toBeGreaterThan(0);
 await page.screenshot({path:info.outputPath(`neural-focused-story-${count}-actual-components.png`)});
 await page.setViewportSize({width:740,height:800});await expect(details.getByRole('button',{name:'Close record details'})).toBeVisible();
 const box=(await details.boundingBox())!;expect(box.x+box.width).toBeLessThanOrEqual(740);
 await details.getByRole('button',{name:'Close record details'}).click();
 await expect(timeline).toBeVisible();await expect(page.getByRole('button',{name:'Zoom In',exact:true})).toBeVisible();
 // The force renderer may keep a wider, centered drawing buffer after a width change (no restretch, same camera); the
 // visible surface is what narrows.
 await expect.poll(()=>page.locator('.neural-canvas-surface').evaluate(node=>Math.round(node.getBoundingClientRect().width))).toBe(664);
 await expect.poll(()=>page.evaluate(()=>{const canvas=document.querySelector('canvas')!.getBoundingClientRect(),surface=document.querySelector('.neural-canvas-surface')!.getBoundingClientRect();return canvas.width>=surface.width-1&&Math.abs((canvas.left+canvas.right)/2-(surface.left+surface.right)/2)<=1;})).toBe(true);
 await page.waitForTimeout(350);
 const labels=await page.locator('[data-story-node]:visible').all();for(const label of labels){const bounds=(await label.boundingBox())!;expect(bounds.x+bounds.width).toBeLessThanOrEqual(740);}
 await page.screenshot({path:info.outputPath(`neural-focused-story-${count}-narrow.png`)});
 await page.getByRole('button',{name:'Show all clusters'}).click();await expect(timeline).toHaveCount(0);await expect(page.locator('[data-story-node]')).toHaveCount(0);
 expect(await page.evaluate(()=>(window as any).neuralFixtureNodes.length)).toBe(count);expect(errors).toEqual([]);
});

test('direct Story opens source inspection and hover geometry clears measured panels in tiled and full views',async({page},info)=>{
 const photo='tests/fixtures/public-media/webb-first-deep-field.jpg';
 await page.route('**/api/connectors/research/image?**',route=>route.fulfill({contentType:'image/jpeg',body:fs.readFileSync(photo)}));
 await page.setViewportSize({width:1280,height:800});await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes=1200&story=2');
 await expect.poll(()=>page.evaluate(()=>performance.getEntriesByName('memory:first-rendered-frame').length),{timeout:25000}).toBeGreaterThan(0);
 await page.getByRole('button',{name:'Story',exact:true}).click();
 const chooser=page.getByRole('region',{name:'Choose a story'});
 await chooser.getByRole('button',{name:/Webb reveals previously hidden/}).click();
 await expect(chooser).toHaveCount(0);
 await expect(page.getByRole('complementary',{name:'Record details'}).getByRole('img')).toBeVisible();
 await page.getByRole('button',{name:'Close record details'}).click();
 for(const viewport of [{width:1280,height:800},{width:740,height:520},{width:1920,height:1080}]){
  await page.setViewportSize(viewport);
  // The same callback used by real canvas hover, at a deterministic retained source.
  await page.evaluate(()=>(window as any).neuralFixtureHover(1));
  const preview=page.getByRole('complementary',{name:'Node preview'});await expect(preview.getByRole('img')).toBeVisible();
  await expect.poll(()=>preview.evaluate(node=>{
   const rect=node.getBoundingClientRect(),stage=node.closest('[data-neural-stage]')!.getBoundingClientRect();
   return rect.top>=stage.top&&rect.bottom<=stage.bottom&&Array.from(node.closest('[data-neural-stage]')!.querySelectorAll('[data-neural-occlusion]')).filter(panel=>panel!==node).every(panel=>{
    const box=panel.getBoundingClientRect();return rect.right<=box.left||rect.left>=box.right||rect.bottom<=box.top||rect.top>=box.bottom;
   });
  })).toBe(true);
  await expect(preview).toContainText('NASA Science');
  const footer=preview.locator('footer');await expect.poll(async()=>{const f=(await footer.boundingBox())!,p=(await preview.boundingBox())!;return f.y+f.height<=p.y+p.height;}).toBe(true);
  await expect.poll(()=>page.locator('[data-story-node]:visible').evaluateAll(nodes=>nodes.every(node=>{
   const r=node.getBoundingClientRect();return Array.from(node.closest('[data-neural-stage]')!.querySelectorAll('[data-neural-occlusion]')).every(panel=>{const b=panel.getBoundingClientRect();return r.right<=b.left||r.left>=b.right||r.bottom<=b.top||r.top>=b.bottom;});
  }))).toBe(true);
  await preview.getByRole('img').evaluate((img:HTMLImageElement)=>img.decode());
  await page.screenshot({path:info.outputPath(`neural-story-hover-${viewport.width}-actual-components.png`)});
 }
});
