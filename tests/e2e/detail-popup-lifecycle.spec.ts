import{test,expect}from'@playwright/test';
for(const exit of ['clear','unmount','up'])test(`map detail ${exit} retires drag/resize listeners`,async({page})=>{
 await page.setViewportSize({width:1600,height:1000});await page.route('**/api/**',route=>route.fulfill({status:503,json:{error:'Isolated popup lifecycle'}}));
 await page.addInitScript(()=>{
   const tracked=new Map<string,Set<any>>();const add=window.addEventListener.bind(window),remove=window.removeEventListener.bind(window);
   window.addEventListener=((type:any,listener:any,options:any)=>{if(['pointermove','pointerup','pointercancel','blur'].includes(type)){if(!tracked.has(type))tracked.set(type,new Set());tracked.get(type)!.add(listener);}add(type,listener,options);}) as any;
   window.removeEventListener=((type:any,listener:any,options:any)=>{tracked.get(type)?.delete(listener);remove(type,listener,options);}) as any;
   // Motion installs its own document-wide listener on first interaction.
   // Count this popup owner's named callbacks, not that shared library owner.
   (window as any).trackedPopupListeners=()=>[...tracked.values()].reduce((sum,set)=>sum+[...set].filter(listener=>/^handlePointer(?:Move|Up)$/.test(listener?.name||'')).length,0);
 });
 await page.goto('/tests/e2e/fixtures/geometry-surfaces.html?detail');await page.getByRole('button',{name:'Open detail',exact:true}).click();
 const popup=page.locator('.world-map-detail-popup');await expect(popup).toBeVisible();
 const before=await page.evaluate(()=>(window as any).trackedPopupListeners());
 const handle=exit==='up'?popup.locator('.cursor-se-resize'):popup.locator('.map-detail-drag-header');
 await handle.dispatchEvent('pointerdown',{pointerId:7,button:0,isPrimary:true,clientX:500,clientY:100});
 await expect.poll(()=>page.evaluate(()=>(window as any).trackedPopupListeners())).toBe(before+4);
 await page.evaluate(()=>window.dispatchEvent(new PointerEvent('pointermove',{pointerId:7,clientX:560,clientY:150})));
 if(exit==='up')await page.evaluate(()=>window.dispatchEvent(new PointerEvent('pointerup',{pointerId:7,clientX:560,clientY:150})));
 else await page.getByRole('button',{name:exit==='clear'?'Clear detail':'Unmount details',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>(window as any).trackedPopupListeners())).toBe(before);
 if(exit!=='up')await expect(popup).toHaveCount(0);
});
