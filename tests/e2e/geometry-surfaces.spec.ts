import{test,expect}from'@playwright/test';
for(const surface of ['research','map'])test(`matched ${surface} pointer resize preserves drafts and reduces commits`,async({page},info)=>{
  await page.setViewportSize({width:1600,height:1000});
  await page.route('**/api/**',route=>route.fulfill({status:503,json:{error:'Isolated geometry audit'}}));
  const results:any[]=[];
  for(const baseline of [true,false]){
    await page.goto('/tests/e2e/fixtures/geometry-surfaces.html?'+surface+(baseline?'&baseline':''));
    if(surface==='map')await page.getByRole('button',{name:'Ask Map',exact:true}).click();
    const separator=page.getByRole('separator',{name:surface==='map'?'Resize Ask Map':'Resize research sidebar'});
    await expect(separator).toBeVisible();await page.locator('.ask-map-dock').evaluateAll(async nodes=>{await Promise.all(nodes.flatMap(node=>node.getAnimations().map(animation=>animation.finished.catch(()=>undefined))));});
    if(surface==='map')await page.getByRole('textbox',{name:'Research question'}).fill('Unsent map draft');
    await separator.hover();
    const bounds=await separator.boundingBox();expect(bounds).not.toBeNull();
    await page.evaluate(()=>{const s=(window as any).surfaceAudit;s.commits=0;s.snapshots=0;s.storageWrites=0;});
    const direction=surface==='map'?-100:100;
    await page.mouse.move(bounds!.x+bounds!.width/2,bounds!.y+bounds!.height/2);await page.mouse.down();
    await page.mouse.move(bounds!.x+bounds!.width/2+direction,bounds!.y+bounds!.height/2,{steps:24});await page.mouse.up();
    await page.waitForTimeout(100);
    const metrics=await page.evaluate(()=>({...((window as any).surfaceAudit)}));results.push(metrics);
    if(surface==='map'){
      await expect(separator).toHaveAttribute('aria-valuenow','540');
      await expect(page.getByRole('textbox',{name:'Research question'})).toHaveValue('Unsent map draft');
    }else{
      await expect(page.getByRole('textbox',{name:'Retained source draft'})).toHaveValue('Unsent source draft');await expect(page.getByRole('textbox',{name:'Retained research draft'})).toHaveValue('Unsent research draft');
    }
    await info.attach(surface+(baseline?'-before':'-after'),{body:JSON.stringify(metrics),contentType:'application/json'});
  }
  expect(results[1].commits).toBeLessThan(results[0].commits/2);
  if(surface==='research'){expect(results[0].storageWrites).toBeGreaterThanOrEqual(20);expect(results[1].storageWrites).toBe(1);}
  else expect(results[1].snapshots).toBeLessThan(results[0].snapshots/2);
  console.log('SURFACE_AUDIT '+surface+' '+JSON.stringify(results));
});
