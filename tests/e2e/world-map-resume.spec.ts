import { test, expect } from '@playwright/test';
import { standInMaps } from './helpers/standInMaps';
import { mapProviders } from './helpers/mapProviders';

for(const entry of ['launcher','settings']){
  test('World Map opens after saving a first key from '+entry,async({page})=>{
    test.setTimeout(90000);
    await standInMaps(page);
    await mapProviders(page);
    let writes=0;
    await page.route('**/api/config/client-env.json',route=>route.fulfill({json:{}}));
    await page.route('**/api/config/keys',route=>{
      if(route.request().method()==='POST'){
        expect(route.request().postDataJSON().updates.VITE_GOOGLE_MAPS_API_KEY).toBe('synthetic-map-key');
        writes++;
        return route.fulfill({json:{ok:true,updated:[]}});
      }
      return route.fulfill({json:{keys:[{key:'VITE_GOOGLE_MAPS_API_KEY',group:'integrations',label:'Google Maps',configured:writes>0}]}});
    });
    await page.addInitScript(()=>{Object.assign(window,{desktopSetup:{finish:async()=>({ok:true}),preferences:async()=>({zoom:.9})}});});
    await page.goto('/dashboard/world-map');
    const add=page.getByRole('button',{name:'Add Maps key'});
    await expect(add).toBeVisible({timeout:45000});
    if(entry==='launcher'){
      await page.locator('.sidebar-head').click();
      await page.getByRole('button',{name:'Launcher',exact:true}).click();
      await page.locator('#open-setup').click();
      await page.locator('#tab-keys').click();
      await page.locator("#key-filter").fill("Google Maps");
    } else await add.click();
    await page.locator('input[name="VITE_GOOGLE_MAPS_API_KEY"]:visible').fill('synthetic-map-key');
    await page.getByRole('button',{name:'Save keys',exact:true}).click();
    await expect.poll(()=>writes).toBe(1);
    if(entry==='launcher'){
      await page.locator('#continue').click();
      await page.getByRole('button',{name:/RESUME/}).click();
    }
    await expect(page.locator('gmp-map-3d')).toHaveCount(1,{timeout:10000});
    await expect(page.locator('.world-globe-frame')).toHaveAttribute('data-map-theme','night');
    await expect(page.locator('.world-map-opening')).toHaveCount(0,{timeout:7000});
    expect(await page.evaluate(()=>(window as any).mapMeter.made)).toBe(1);
  });
}

test('sidebar fits all destinations and tools at desktop heights',async({page},info)=>{
  test.setTimeout(90000);
  await page.goto('/dashboard/notepad');
  const sidebar=page.locator('.sidebar-glass');
  await expect(sidebar).toBeVisible({timeout:45000});
  for(const folded of [false,true]){
    if(folded) await page.getByTestId('sidebar-toggle').click();
    await expect(sidebar).toHaveCSS('width',folded?'76px':'216px');
    await expect(sidebar).not.toHaveAttribute('data-moving');
    for(const height of [900,768,720,680,800,890,982,1050]){
      await page.setViewportSize({width:1366,height});
      const nav=page.locator('.sidebar-navigation');
      const data=await nav.evaluate(node=>{
        const rows=[...node.querySelectorAll('.sidebar-nav-item')].map(item=>item.getBoundingClientRect());
        const bounds=node.getBoundingClientRect();
        return {overflow:node.scrollHeight-node.clientHeight,first:rows[0].top-bounds.top,last:bounds.bottom-rows.at(-1)!.bottom,rows:rows.length};
      });
      expect(data.rows).toBeGreaterThanOrEqual(16);
      expect(data.overflow,JSON.stringify({height,folded,data})).toBe(0);
      expect(Math.min(data.first,data.last)).toBeGreaterThanOrEqual(0);
      if(height===900||height===720)await sidebar.screenshot({path:info.outputPath('rail-'+folded+'-'+height+'.png')});
    }
  }
});
