import {writeFile} from 'node:fs/promises';
import {test,expect,type Page} from '@playwright/test';
async function fixture(page:Page,cycles=40){
 await page.route('**/stability-photo.svg',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600" fill="#295474"/></svg>'}));
 await page.route('**/api/**',route=>new URL(route.request().url()).pathname.startsWith('/api/')?route.fulfill({json:{}}):route.fallback());
 await page.setViewportSize({width:1440,height:900});await page.goto('/tests/e2e/fixtures/discovery-stability.html?cycles='+cycles);await expect(page.locator('.discovery-lead h2')).not.toBeEmpty();await expect(page.getByText('Latest reporting is ready · refining your mix…')).toHaveCount(0);
}
test('idle discovery does not rerank or replace photos on canonical metadata writes',async({page},info)=>{
 test.setTimeout(90000);await fixture(page,600);
 // The first edition stands at once, before its publishers' marks are answered (this fixture has none): idle begins after them.
 await page.waitForLoadState('networkidle');
 await page.screenshot({path:info.outputPath('idle-start.png')});
 const cdp=await page.context().newCDPSession(page);await cdp.send('Performance.enable');const before=await cdp.send('Performance.getMetrics');
 await page.evaluate(()=>{const head=document.querySelector('.discovery-lead h2')!,root=document.querySelector('.discovery-view')!;const stats={headline:head.textContent,headlineChanges:0,removedPhotos:0,rankingIndicators:0,removed:[] as string[]};(window as any).stability=stats;/* A publisher's own mark that has no answer leaves its name alone; only story photos count here. */const story=(node:Node)=>node instanceof HTMLElement&&!node.closest('.news-publisher-mark')&&[node,...node.querySelectorAll('*')].some(item=>item.matches('img')&&!item.closest('.news-publisher-mark'));new MutationObserver(records=>{if(head.textContent!==stats.headline){stats.headlineChanges++;stats.headline=head.textContent;}for(const record of records){for(const node of record.removedNodes)if(story(node))stats.removed.push((node as HTMLElement).outerHTML.slice(0,300));stats.removedPhotos+=[...record.removedNodes].filter(node=>story(node)).length;if(record.type==='childList'&&[...record.addedNodes].some(node=>node instanceof HTMLElement&&node.matches('.discovery-status')))stats.rankingIndicators++;}}).observe(root,{subtree:true,childList:true,characterData:true});});
 await page.getByRole('button',{name:'Start metadata writes'}).click();await expect(page.getByLabel('Completed metadata writes')).toHaveText('600',{timeout:75000});await expect(page.getByText('Latest reporting is ready · refining your mix…')).toHaveCount(0);
 const after=await cdp.send('Performance.getMetrics');await writeFile(info.outputPath('renderer-work.json'),JSON.stringify({before,after},null,2));await page.screenshot({path:info.outputPath('idle-end.png')});
 const stats=await page.evaluate(()=>(window as any).stability);await writeFile(info.outputPath('idle-stability.json'),JSON.stringify(stats,null,2));expect(stats.headlineChanges).toBe(0);expect(stats.removedPhotos).toBe(0);expect(stats.rankingIndicators).toBe(0);
});

test('new reporting waits for the reader; withdrawn rows disappear and actions use current revisions',async({page},info)=>{
 await fixture(page);const head=page.locator('.discovery-lead h2'),initial=await head.textContent();
 await page.getByRole('button',{name:'Start metadata writes'}).click();await expect(page.getByLabel('Completed metadata writes')).toHaveText('40');
 await page.locator('.discovery-lead>.discovery-story-open').click();await expect(page.getByLabel('Opened revision')).toHaveText('metadata-40');
 await page.getByRole('button',{name:'Publish new reporting'}).click();await expect(page.getByRole('button',{name:/^\d+ new stor(y|ies)$/})).toBeVisible();await expect(head).toHaveText(initial!);
 await page.screenshot({path:info.outputPath('new-reporting-held.png')});
 await page.getByRole('button',{name:/^\d+ new stor(y|ies)$/}).click();await expect(page.locator('.discovery-view')).toContainText('New synthetic report');await expect(page.getByRole('button',{name:/^\d+ new stor(y|ies)$/})).toHaveCount(0);
 const withdrawn=await head.textContent();await page.getByRole('button',{name:'Withdraw selected fixture'}).click();await expect(page.locator('.discovery-view')).not.toContainText(withdrawn!);
 await page.getByRole('button',{name:'Your interests',exact:true}).click();await page.getByRole('textbox',{name:'For You interest keyword'}).fill('nothing matches this phrase');await page.getByRole('button',{name:'Add',exact:true}).click();await expect(page.locator('.discovery-lead')).toHaveCount(0);await expect(page.getByRole('heading',{name:'Your mix is ready for more reporting'})).toBeVisible();
});
