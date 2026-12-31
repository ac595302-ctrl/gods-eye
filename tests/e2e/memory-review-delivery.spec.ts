import {test,expect} from '@playwright/test';

test('automatic delivery finishes one job without restarting on its own receipts',async({page})=>{
  test.setTimeout(60000);
  const calls:string[][]=[];let newReporting=false,holdNew=true;let releaseNew=()=>{};
  const articles=Array.from({length:12},(_,i)=>({id:`delivery-${i}`,title:`Synthetic memory delivery report ${i}`,link:`https://example.test/delivery/${i}`,source:'Synthetic delivery desk',sourceId:'delivery-desk',category:'WORLD',language:'en',pubDate:'2026-10-19T12:00:00Z',contentSnippet:'Synthetic reporting for isolated delivery lifecycle qualification.'}));
  await page.route('**/api/**',async route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/api/news/feed')return route.fulfill({json:{articles:newReporting?[...articles,{...articles[0],id:'delivery-new',link:'https://example.test/delivery/new',title:'New synthetic report'}]:articles,pagination:{page:0,hasMore:false,imagesEnriched:true}}});
    if(url.pathname==='/api/news/canonical/auto-project-current')return route.fulfill({json:{attempted:0,projected:0,promoted:0,reused:0,failed:0,remaining:0}});
    if(url.pathname==='/api/news/canonical/auto-project-batch'){
      const batch=route.request().postDataJSON().articles;calls.push(batch.map((article:any)=>article.id));
      if(holdNew&&batch.some((article:any)=>article.id==='delivery-new'))await new Promise<void>(resolve=>{releaseNew=resolve;});else await new Promise(resolve=>setTimeout(resolve,500));
      return route.fulfill({json:{articles:batch.map((article:any)=>({...article,canonicalArticleId:'canonical-'+article.id,canonicalRevisionId:'revision-'+article.id,canonicalProjectionId:'projection-'+article.id,canonicalProjectionStatus:'projected'})),outcomes:batch.map((article:any)=>({articleId:article.id,status:'promoted'})),diagnostics:{attempted:batch.length,failed:0}}});
    }
    if(url.pathname==='/api/news/canonical/projections/summary')return route.fulfill({json:{total:0,awaitingReview:0,projected:0,failed:0,skipped:0,rollout:{mode:'operator_review',automaticProjectionEnabled:false,legacyClientProjectionEnabled:false}}});
    return route.fulfill({json:{articles:[],projections:[],total:0,visible:0,hasNext:false,nextCursor:null,sort:'oldest',items:[],sources:[],engines:[],providers:[],keys:[],conversations:[]}});
  });
  await page.setViewportSize({width:1440,height:900}); // Every section stands in the row; a narrower page keeps the last ones under "More sections".
  await page.goto('/dashboard/global-feed');
  await page.getByRole('navigation',{name:'Global Feed sections'}).getByRole('button',{name:'Memory Review',exact:true}).click();
  // The switch is in Review's settings; the line under it says what happens.
  await page.getByRole('button',{name:'Collection and Memory settings'}).click();
  const toggle=page.getByRole('switch',{name:'Add loaded articles automatically'}),state=page.locator('#memory-review-settings .mr-said');
  await expect.poll(()=>calls.length).toBeGreaterThan(0);
  await page.evaluate(()=>{
    const badge=document.querySelector('#memory-review-settings .mr-said')!,said=()=>/^(Delivering|Checking)/.test(badge.textContent||'')?'Working':'On';
    const values=[said()];(window as any).deliveryStates=values;
    new MutationObserver(()=>{const value=said();if(values.at(-1)!==value)values.push(value);}).observe(badge,{childList:true,subtree:true,characterData:true});
  });
  await expect.poll(()=>new Set(calls.flat()).size).toBe(12);
  await expect(toggle).toHaveAttribute('aria-checked','true');
  await expect(state).not.toContainText(/^(Delivering|Checking)/);
  expect(await page.evaluate(()=>(window as any).deliveryStates)).toEqual(['Working','On']);
  expect(calls.flat()).toHaveLength(12);
  newReporting=true;
  await page.getByRole('navigation',{name:'Global Feed sections'}).getByRole('button',{name:'Live Feed',exact:true}).click();
  await page.getByRole('button',{name:'Refresh Global Feed',exact:true}).click();
  await page.getByRole('navigation',{name:'Global Feed sections'}).getByRole('button',{name:'Memory Review',exact:true}).click();
  await page.getByRole('button',{name:'Collection and Memory settings'}).click();
  await expect.poll(()=>calls.flat().filter(id=>id==='delivery-new').length).toBe(1);
  // The same preference event is shared by other app surfaces.
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('gods-eye:canonical-news:auto-project-change',{detail:{enabled:false}})));
  await expect(page.getByRole('switch',{name:'Add loaded articles automatically'})).toHaveAttribute('aria-checked','false');
  holdNew=false;releaseNew();
  await page.waitForTimeout(650);
  await expect(state).toContainText('paused');
  await expect(state).not.toContainText(/^(Delivering|Checking)/);
  await toggle.click();
  await expect.poll(()=>calls.flat().filter(id=>id==='delivery-new').length).toBe(2);
  await expect(state).not.toContainText(/^(Delivering|Checking)/);
  await expect(page.getByRole('switch',{name:'Add loaded articles automatically'})).toHaveAttribute('aria-checked','true');
});

test('failed admission identifies its article and retries only that revision without toggling policy',async({page})=>{
 const ids:string[][]=[];let allow=false;
 const articles=['good','retry'].map(id=>({id,title:`Synthetic ${id} delivery`,link:`https://example.test/${id}`,source:'Synthetic delivery desk',sourceId:'fixture-delivery',category:'WORLD',pubDate:'2026-10-19T12:00:00Z',contentSnippet:'Isolated delivery retry qualification.'}));
 await page.route('**/api/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/api/news/feed')return route.fulfill({json:{articles,pagination:{page:0,hasMore:false,imagesEnriched:true}}});
  if(path==='/api/news/canonical/auto-project-current')return route.fulfill({json:{attempted:0,remaining:0}});
  if(path==='/api/news/canonical/auto-project-batch'){
   const batch=route.request().postDataJSON().articles;ids.push(batch.map((article:any)=>article.id));
   return route.fulfill({json:{articles:batch.map((article:any)=>article.id==='retry'&&!allow?article:{...article,canonicalProjectionId:article.id,canonicalProjectionStatus:'projected'}),outcomes:batch.map((article:any)=>({articleId:article.id,status:article.id==='retry'&&!allow?'failed':'reused',message:article.id==='retry'&&!allow?'Synthetic source admission temporarily unavailable.':undefined})),diagnostics:{}}});
  }
  if(path==='/api/news/canonical/projections/summary')return route.fulfill({json:{total:0,awaitingReview:0,projected:0,failed:0,skipped:0,rollout:{mode:'operator_review',automaticProjectionEnabled:false,legacyClientProjectionEnabled:false}}});
  return route.fulfill({json:{articles:[],projections:[],total:0,visible:0,hasNext:false,nextCursor:null,sort:'oldest',items:[],sources:[],engines:[],providers:[],keys:[],conversations:[]}});
 });
 await page.setViewportSize({width:1440,height:900});await page.goto('/dashboard/global-feed');await page.getByRole('navigation',{name:'Global Feed sections'}).getByRole('button',{name:'Memory Review',exact:true}).click();
 const retry=page.locator('.mr-undelivered');await expect(retry).toContainText('One loaded article did not reach Memory');await retry.getByText('One loaded article did not reach Memory').click();await expect(retry).toContainText('Synthetic retry delivery');await expect(retry).toContainText('Synthetic source admission temporarily unavailable.');
 expect(ids.flat().filter(id=>id==='good')).toHaveLength(1);expect(ids.flat().filter(id=>id==='retry')).toHaveLength(2);
 allow=true;await retry.getByRole('button',{name:'Try again',exact:true}).click();await expect(retry).toHaveCount(0);await page.getByRole('button',{name:'Collection and Memory settings'}).click();await expect(page.locator('#memory-review-settings .mr-said')).toHaveText('All 2 loaded articles have been delivered.');await expect(page.getByRole('switch',{name:'Add loaded articles automatically'})).toHaveAttribute('aria-checked','true');
 expect(ids.flat().filter(id=>id==='good')).toHaveLength(1);expect(ids.flat().filter(id=>id==='retry')).toHaveLength(3);
});
