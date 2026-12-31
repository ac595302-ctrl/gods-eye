import {test,expect} from '@playwright/test';
import { openLiveFeed } from './liveFeed';
async function move(page:any,x:number,type='pointermove') {
  await page.evaluate(({x,type})=>window.dispatchEvent(new PointerEvent(type,{pointerId:7,clientX:x})),{x,type});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
}
async function start(page:any) {
  await page.getByRole('separator',{name:'Resize pane'}).dispatchEvent('pointerdown',{pointerId:7,clientX:800,button:0,isPrimary:true});
  await expect(page.getByTestId('pane')).toHaveAttribute('data-resizing','true');
}
test('Ask Feed preview moves without React feed commits; final width persists once',async({page})=>{
  await page.goto('/tests/e2e/fixtures/pane-resize.html');await start(page);
  const before=await page.evaluate(()=>(window as any).resizeFixture.renders);
  for(let i=0;i<12;i++)await move(page,790-i*10);
  await expect(page.getByTestId('pane')).toHaveCSS('--ask-feed-width','560px');
  await expect(page.locator('output')).toHaveText('440');
  expect(await page.evaluate(()=>(window as any).resizeFixture.renders)).toBe(before);
  expect(await page.evaluate(()=>localStorage.getItem('global-ask-feed-width'))).toBeNull();
  await move(page,650,'pointerup');await expect(page.locator('output')).toHaveText('590');
  await expect(page.getByTestId('pane')).toHaveAttribute('data-resizing','false');
  expect(await page.evaluate(()=>localStorage.getItem('global-ask-feed-width'))).toBe('590');
  await move(page,600);await expect(page.locator('output')).toHaveText('590');
});
for(const exit of ['cancel','blur','close','unmount'])test(`Ask Feed retires transient geometry on ${exit}`,async({page})=>{
  await page.goto('/tests/e2e/fixtures/pane-resize.html');await start(page);await move(page,600);
  if(exit==='cancel')await move(page,600,'pointercancel');
  else if(exit==='blur')await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
  else await page.getByRole('button',{name:exit==='close'?'Toggle pane':'Unmount pane'}).click();
  await move(page,500,'pointerup');
  expect(await page.evaluate(()=>localStorage.getItem('global-ask-feed-width'))).toBeNull();
  if(exit!=='unmount'){await expect(page.locator('output')).toHaveText('440');await expect(page.getByTestId('pane')).toHaveAttribute('data-resizing','false');await expect(page.getByTestId('pane')).toHaveCSS('--ask-feed-width','440px');}
});
test('Populated Global Feed retains cards and news ownership while its real Ask pane resizes',async({page})=>{
  let feedRequests=0;
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/api/news/feed'){feedRequests++;return route.fulfill({json:{articles:[{id:'resize-story',title:'Retained resize story',source:'Fixture',link:'https://example.test/story',pubDate:new Date().toISOString(),contentSnippet:'Original complete reporting remains available during resizing.',category:'WORLD'}],pagination:{page:0,pageSize:36,hasMore:false,imagesEnriched:true}}});}
    return route.fulfill({status:503,json:{error:'Isolated feed geometry'}});
  });
  await openLiveFeed(page);await expect(page.getByRole('heading',{name:'Retained resize story',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Ask Feed about Global News',exact:true}).click();
  const pane=page.locator('.ask-feed-pane-slot[data-open="true"]');
  await expect(pane.locator('.ask-feed-research')).toBeVisible();
  // The pane slides in: take hold of the divider once it has stopped moving, as a person does. With warmed chunks
  // (E2E_WARM) the slide can start after two equal boxes, so its transitions must end first.
  await pane.evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(animation=>animation.finished.catch(()=>undefined))));
  const divider=page.getByRole('separator',{name:'Resize Ask Feed'});let box=await divider.boundingBox();
  await expect.poll(async()=>{const next=await divider.boundingBox(),still=Boolean(next&&box&&next.x===box.x);box=next;return still;}).toBe(true);expect(box).not.toBeNull();
  const original=await pane.evaluate(el=>parseFloat((el as HTMLElement).style.getPropertyValue('--ask-feed-width'))),requests=feedRequests;
  await page.mouse.move(box!.x+box!.width/2,box!.y+box!.height/2);await page.mouse.down();
  await page.mouse.move(box!.x+box!.width/2-100,box!.y+box!.height/2,{steps:10});
  await expect(pane).toHaveAttribute('data-resizing','true');
  await expect(pane).toHaveCSS('--ask-feed-width',`${original+100}px`);
  expect(await page.evaluate(()=>localStorage.getItem('global-ask-feed-width'))).toBeNull();
  await page.mouse.up();await expect(pane).toHaveAttribute('data-resizing','false');
  expect(await page.evaluate(()=>localStorage.getItem('global-ask-feed-width'))).toBe(String(original+100));
  await divider.press('ArrowLeft');await expect(pane).toHaveCSS('--ask-feed-width',`${original+124}px`);
  await expect(page.getByRole('heading',{name:'Retained resize story',exact:true})).toBeVisible();expect(feedRequests).toBe(requests);
});
