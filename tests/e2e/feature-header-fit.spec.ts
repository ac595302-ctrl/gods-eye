import {test,expect} from '@playwright/test';

// Feature headers fit their controls (owner, 23 Nov 2026): Notepad's actions are compact shared buttons with small icons (one height, 32 px, with the other header controls since 21 Dec 2026),
// and the Library's collection tabs and actions share one row, so the header takes two rows (tabs + actions, then
// search), not three. Real modal hosts in the isolated fixture; no provider or account calls.
for(const width of [1100,800,600])test(`Notepad and Library headers fit at ${width} px`,async({page},info)=>{
 await page.route('**/api/**',route=>route.fulfill({status:503,json:{error:'Isolated provider-unavailable fixture'}}));
 await page.setViewportSize({width:1440,height:1000});
 await page.goto(`/tests/e2e/fixtures/modal-hosts.html?feature=notepad&width=${width}&height=600`);
 const notes=page.locator('[data-window-app="notepad"]');
 await expect(notes.getByRole('heading',{name:'Notes & Goals',exact:true})).toBeVisible();
 for(const name of ['Save to Memory','Intel Search']){
  const button=notes.getByRole('button',{name,exact:true});await expect(button).toBeVisible();
  const box=(await button.boundingBox())!;expect(box.height,`${name} is a compact control`).toBeLessThanOrEqual(32);
  const icon=(await button.locator('svg').first().boundingBox())!;expect(icon.height,`${name} icon`).toBeLessThanOrEqual(16);
 }
 await page.screenshot({path:info.outputPath(`notepad-${width}.png`)});
 await page.goto(`/tests/e2e/fixtures/modal-hosts.html?feature=database&width=${width}&height=600`);
 const library=page.locator('[data-window-app="database"]'),header=library.locator('.unified-library-header').first();
 await expect(header).toBeVisible();
 // Two rows from 800 px up: the actions share a row with the collections (wide) or with the search (medium), and the
 // search shares its row with the method buttons.
 const center=async(locator:import('@playwright/test').Locator)=>{const box=(await locator.first().boundingBox())!;return box.y+box.height/2;};
 const tab=await center(header.getByRole('button',{name:/Sources & saved work/})),refresh=await center(header.getByRole('button',{name:'Refresh'})),
  search=await center(header.getByRole('combobox',{name:'Search your library'}).or(header.getByRole('textbox',{name:'Search your library'}))),method=await center(header.getByRole('button',{name:'Keywords',exact:true}));
 if(width>=800){
  expect(Math.min(Math.abs(refresh-tab),Math.abs(refresh-search)),'actions sit on the collections row or the search row').toBeLessThanOrEqual(3);
  expect(Math.abs(search-method),'search and method buttons share one centre line').toBeLessThanOrEqual(2);
 }
 expect(await header.evaluate(node=>Array.from(node.querySelectorAll('button,input')).filter(control=>control.getClientRects().length>0).every(control=>{const c=control.getBoundingClientRect(),f=node.getBoundingClientRect();return c.left>=f.left-1&&c.right<=f.right+1;}))).toBe(true);
 await page.screenshot({path:info.outputPath(`library-${width}.png`)});
});
