import{test,expect}from'@playwright/test';
// A drag and a resize move a preview of the window, not its content. When they end, the window must look exactly like one
// that was put at the same place and size directly.
test('a dragged and resized window rests on the same pixels as one placed there directly',async({page},info)=>{
 await page.setViewportSize({width:1600,height:1000});await page.emulateMedia({reducedMotion:'reduce'});await page.route('**/api/**',route=>route.fulfill({status:503,json:{error:'Isolated window pixel parity'}}));
 const open=async()=>{await page.goto('/tests/e2e/fixtures/interaction-audit.html');await expect(page.getByRole('dialog',{name:'Audit 3'})).toBeVisible();await page.evaluate(()=>document.fonts.ready);await page.evaluate(()=>(window as any).interactionAudit.focus('audit-3'));};
 const rest=async(name:string)=>{await page.mouse.move(1500,900);await page.waitForTimeout(220);const shot=await page.screenshot({animations:'disabled',caret:'hide'});await info.attach(name,{body:shot,contentType:'image/png'});return shot;};
 await open();const dialog=page.getByRole('dialog',{name:'Audit 3'}),box=(await dialog.boundingBox())!;
 await page.mouse.move(box.x+200,box.y+20);await page.mouse.down();await page.mouse.move(box.x+280,box.y+60,{steps:24});await page.mouse.up();
 const moved=(await dialog.boundingBox())!;expect(moved.x).toBeCloseTo(box.x+80,0);
 await page.mouse.move(moved.x+moved.width-2,moved.y+moved.height/2);await page.mouse.down();await page.mouse.move(moved.x+moved.width-202,moved.y+moved.height/2,{steps:24});await page.mouse.up();
 const dragged=await rest('dragged'),geometry=await page.evaluate(()=>{const w=(window as any).interactionAudit.getWindow('audit-3');return {position:w.position,size:w.size};});
 await open();await page.evaluate(({position,size})=>(window as any).interactionAudit.place('audit-3',position,size),geometry);
 const placed=await rest('placed');
 expect(placed.equals(dragged),'The resting window differs from one placed at the same geometry.').toBe(true);
});
