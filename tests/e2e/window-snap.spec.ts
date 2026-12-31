import {test,expect,type Page} from '@playwright/test';
async function snap(page:Page,title:string,side:'left'|'right'){
 const dialog=page.getByRole('dialog',{name:title,exact:true});
 const box=(await dialog.boundingBox())!;
 // Use the exposed end of the title bar; the earlier window may cover its centre.
 await page.mouse.move(box.x+box.width-70,box.y+12);await page.mouse.down();
 const width=page.viewportSize()!.width;await page.mouse.move(side==='left'?5:width-5,100,{steps:10});await page.mouse.up();
 await expect.poll(async()=>Math.round((await dialog.boundingBox())!.x)).toBe(side==='left'?0:Math.floor(width/2));
 return dialog;
}
for(const order of [['Fixture Feed','Fixture Reader'],['Fixture Reader','Fixture Feed']])test('left/right snapping fills equal halves in either open/focus order: '+order.join(' → '),async({page},info)=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));await page.setViewportSize({width:1601,height:1000});
 await page.goto('/tests/e2e/fixtures/window-snap.html');
 const left=await snap(page,order[0],'left'),right=await snap(page,order[1],'right');
 for(const viewport of [{width:1601,height:1000},{width:740,height:800}]){
  await page.setViewportSize(viewport);await expect.poll(async()=>Math.round((await right.boundingBox())!.x+(await right.boundingBox())!.width)).toBe(viewport.width);
  await page.waitForTimeout(170);const a=(await left.boundingBox())!,b=(await right.boundingBox())!;
  expect(a.x).toBe(0);expect(a.y).toBe(0);expect(b.y).toBe(0);expect(a.x+a.width).toBe(b.x);expect(a.height).toBe(viewport.height);expect(b.height).toBe(viewport.height);
  for(const dialog of [left,right]){await dialog.getByRole('textbox').fill('Unsent snap draft');await expect(dialog.getByRole('textbox')).toHaveValue('Unsent snap draft');}
  await left.click({position:{x:200,y:22}});await right.click({position:{x:200,y:22}});
  expect((await left.boundingBox())!.x+(await left.boundingBox())!.width).toBe((await right.boundingBox())!.x);
  await page.screenshot({path:info.outputPath(`tiled-${viewport.width}-actual-window-shells.png`)});
 }
 expect(errors).toEqual([]);
});
