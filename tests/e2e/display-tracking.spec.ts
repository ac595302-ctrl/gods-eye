import { expect, test } from '@playwright/test';
import { mkdirSync,writeFileSync } from 'node:fs';
import path from 'node:path';

const cases=[
 ['lens','.lens-drop h2'],
 ['tools','.tools-hero-copy h1'],
 ['echo','.echo-hero h2'],
 ['report-studio','.studio-start h3, .studio-empty h2'],
 ['intel-search','.research-empty-state h3'],
] as const;
for (const look of ['blue','dark'] as const) {
  test('Headline and control layout · '+look, async ({page})=>{
    test.setTimeout(85_000);
    await page.addInitScript(color=>localStorage.setItem('ge-app-look',color),look);
    await page.emulateMedia({reducedMotion:'reduce'});
    const dir=process.env.GE_SHOTS;
    if(dir)mkdirSync(dir,{recursive:true});
    for(const [feature,selector] of cases){
      await page.setViewportSize({width:1360,height:830});
      await page.goto('/dashboard/'+feature);
      const heading=page.locator(selector).filter({visible:true}).first();
      await expect(heading,feature).toBeVisible({timeout:9000});
      await page.evaluate(()=>document.fonts.ready);
      for(const [width,height] of [[1360,830],[836,627]]){
        await page.setViewportSize({width,height});
        await page.evaluate(()=>new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
        const stats=await heading.evaluate(el=>{
          const info=(node:Element)=>{
            const rect=node.getBoundingClientRect(),css=getComputedStyle(node);
            return {x:rect.x,y:rect.y,width:rect.width,height:rect.height,font:parseFloat(css.fontSize),spacing:css.letterSpacing,
              overflow:Math.max(0,node.scrollWidth-node.clientWidth,node.scrollHeight-node.clientHeight)};
          };
          return {heading:info(el),buttons:Array.from(document.querySelectorAll('button')).filter(node=>node.getBoundingClientRect().width).map(info),
            pageOverflow:document.documentElement.scrollWidth-window.innerWidth};
        });
        if(dir){
          const prefix=path.join(dir,feature+'-'+look+'-'+width);
          writeFileSync(prefix+'.json',JSON.stringify(stats));
          await page.screenshot({path:prefix+'.png',animations:'disabled'});
        }
        expect.soft(stats.pageOverflow,feature+' '+width).toBeLessThanOrEqual(1);
        expect.soft(stats.heading.overflow,feature+' '+width).toBeLessThanOrEqual(1);
        if(stats.heading.font>=24)expect.soft(parseFloat(stats.heading.spacing),feature+' '+width).toBeCloseTo(-.04*stats.heading.font,2);
      }
    }
  });
}
