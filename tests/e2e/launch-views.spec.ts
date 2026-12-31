import {test, expect} from '@playwright/test';

test('Analytics accepts pasted work while the list is pending and retains it on arrival', async ({page})=>{
  let release!: () => void;
  const gate = new Promise<void>(resolve=>{ release=resolve; });
  await page.route(/\/api\/analytics\/sources(?:\?.*)?$/,async route=>{
    await gate;
    await route.fulfill({json:{sources:[]}});
  });
  await page.goto('/dashboard/analytics');
  await expect(page.getByRole('status').filter({hasText:'Opening sources'})).toBeVisible();
  await page.locator('.intake-welcome').getByRole('button',{name:'Paste text'}).click();
  const text=page.locator('.analytics-paste-dialog textarea');
  await text.fill('Draft while reading');
  release();
  await expect(page.getByRole('heading',{name:'Drop files here'})).toBeVisible();
  await expect(text).toHaveValue('Draft while reading');
});
for (const [route,title] of [['analytics','Drop files here'],['lens','Look up any picture']]) {
  test(route+' intake actions fit on desktop and compact screens',async ({page})=>{
    await page.goto('/dashboard/'+route);
    const heading=page.getByRole('heading',{name:title});
    await expect(heading).toBeVisible();
    for(const width of [1440,820]){
      await page.setViewportSize({width,height:850});
      await expect(heading).toBeInViewport();
      const action=page.getByRole('button',{name:route==='analytics'?'Import a download link':'Web address',exact:true}).first();
      await expect(action).toBeInViewport({ratio:0.97});
      if(process.env.GE_SHOTS)await page.screenshot({path:process.env.GE_SHOTS+'/'+route+width+'.png'});
    }
  });
}
