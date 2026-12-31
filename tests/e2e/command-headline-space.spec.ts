import {expect,test} from '@playwright/test';
import {overviewAnswers,STORIES} from './overviewAnswers';

test('Lead report keeps its full title, byline and source link at narrow widths and increased text spacing',async({page},info)=>{
  await overviewAnswers(page);
  const title='Coastal communities send a joint proposal to the regional council for year-round freight and passenger services on the islands after months of hearings and a review of ferry schedules';
  const rows=STORIES.slice(0,2).map((s,i)=>i?{...s,image:''}:{...s,title});
  await page.route('**/api/news/feed?**',route=>route.fulfill({json:{articles:rows,pagination:{hasMore:false,imagesEnriched:true}}}));
  const lead=page.locator('.cw-lead');
  for(const width of [1440,835,520,472]){
    await page.setViewportSize({width,height:1050});
    if(width===1440){
      await page.goto('/dashboard');
      await expect(lead.getByRole('button',{name:title})).toBeVisible();
      await expect(lead).not.toHaveAttribute('data-picture','none');
      await page.evaluate(()=>document.fonts.ready);
    }
    for(const custom of [false,true]){
      const style=custom?await page.addStyleTag({content:'.cw-lead *{letter-spacing:.12em!important;word-spacing:.16em!important;line-height:1.5!important}'}):null;
      await page.evaluate(()=>new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
      const box=await lead.evaluate(node=>{
        const outer=node.getBoundingClientRect();
        const bounds=(sel:string)=>node.querySelector(sel)!.getBoundingClientRect();
        const title=bounds('h3'),source=bounds('.cw-src'),open=bounds('.cw-story-open');
        const next=node.parentElement!.querySelector('.cw-side')!.getBoundingClientRect();
        return {overflow:Math.max(outer.top-title.top,source.bottom-outer.bottom,
          outer.left-title.left,title.right-outer.right),controls:title.top-open.bottom,
          overlap:next.left<outer.right-1?outer.bottom-next.top:0};
      });
      expect.soft(box.overflow).toBeLessThanOrEqual(1);
      expect.soft(box.controls).toBeGreaterThanOrEqual(2);
      expect.soft(box.overlap).toBeLessThanOrEqual(1);
      if(width===472||width===1440)await page.screenshot({path:info.outputPath('lead-'+width+(custom?'-spaced':'')+'.png')});
      if(style)await style.evaluate(el=>{el.parentNode?.removeChild(el);});
    }
  }
});
