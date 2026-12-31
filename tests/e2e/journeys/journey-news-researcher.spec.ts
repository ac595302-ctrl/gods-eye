import {expect,test} from '@playwright/test';

// Scenario 1, whole journey on the real app: a report changes -> one canonical article
// keeps both versions -> the changed record opens in the graph and the Reader -> an exact
// passage and a competing claim are kept on a saved investigation, tied to that source.
// Feed admission runs on the real server (the same route the Feed's background owner
// uses). Publisher fetching is blocked; no network or model call.
test('journey: news researcher follows a changed report to an exact passage and a competing claim',async({page,request})=>{
 const external:string[]=[];
 await page.route('**/*',route=>{const url=new URL(route.request().url());if(['127.0.0.1','localhost'].includes(url.hostname))return route.fallback();external.push(url.hostname);return route.abort();});
 await page.route('**/api/news/parse',route=>route.fulfill({status:503,json:{error:'Journey: no publisher fetch'}}));
 await page.setViewportSize({width:1500,height:950});
 const title='Port authority reopens berth four after inspection';
 const article=(snippet:string)=>({id:'journey-news-1',title,link:'https://example.test/journey-news-1',pubDate:'2026-11-02T10:00:00.000Z',source:'Fixture Wire',sourceId:'fixture-wire',contentSnippet:snippet,category:'WORLD',provider:'rss'});

 // 1. The report changes: two observations, one canonical article, two versions.
 for(const snippet of ['The port authority reopened berth four on Monday after a safety inspection found no structural damage.','The port authority reopened berth four on Monday after a safety inspection found minor cracks that engineers will monitor.']){
  const response=await request.post('/api/news/canonical/auto-project-batch',{data:{topic:'WORLD',articles:[article(snippet)]}});
  expect([200,201]).toContain(response.status());
 }
 const objects=(await(await request.get('/api/world-memory/objects?'+new URLSearchParams({query:'berth four',limit:'5',includeTotal:'0'}))).json()).objects.filter((object:any)=>object.displayLabel===title);
 expect(objects.length,'one article record, not one per version').toBe(1);

 // 2. Unified Files shows both versions; the earlier one stays readable.
 await page.goto('/dashboard/files');
 await page.getByRole('button',{name:'All records'}).click();
 const search=page.getByLabel('Search your library');
 await search.fill('berth four');await search.press('Enter');
 await page.getByText(title).first().click();
 const record=page.getByRole('complementary',{name:'Selected library record'});
 await expect(record.getByRole('button',{name:/^Version 2 · shown/})).toBeVisible();
 await record.getByRole('button',{name:/^Version 1/}).click();
 await expect(record.getByText(/no structural damage/).first()).toBeVisible();
 await record.getByRole('button',{name:/^Version 2/}).click();
 await expect(record.getByText(/minor cracks/).first()).toBeVisible();

 // 3. Exact passage and competing claim on a saved investigation, from the Reader.
 const project=await(await request.post('/api/connectors/research/conversations/projects',{data:{name:'Journey investigations',workspace:'Intel Search'}})).json();
 const chat=await(await request.post('/api/connectors/research/conversations',{data:{projectId:project.id,title:'Berth four check'}})).json();
 await record.getByRole('button',{name:'Read article'}).click();
 const passage=page.getByRole('button',{name:/^01 The port authority reopened berth four/});
 await expect(passage).toBeVisible({timeout:20_000});
 const quote='a safety inspection found minor cracks that engineers will monitor';
 // Select the exact words inside the publisher text, then open the pin menu.
 await page.evaluate(text=>{
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let node:Node|null;
  while((node=walker.nextNode())){const at=(node.textContent||'').indexOf(text);const owner=(node.parentElement as HTMLElement|null);if(at>=0&&owner&&owner.closest('[class*="reader"]')&&!owner.closest('button,[role=button],[role=complementary],aside')){const range=document.createRange();range.setStart(node,at);range.setEnd(node,at+text.length);const selection=getSelection()!;selection.removeAllRanges();selection.addRange(range);return;}}
  throw Error('exact passage not found in the Reader');
 },quote);
 const pin=page.locator('.investigation-pin-add').first(),toChat=page.getByRole('button',{name:/Pin to a research chat/});
 // Real presses on the pin, as a user would after selecting the words: the selection must survive them.
 for(const target of [pin,toChat]){await expect(target).toBeVisible();const box=(await target.boundingBox())!;await page.mouse.click(box.x+box.width/2,box.y+box.height/2);}
 await page.getByRole('combobox',{name:'Saved investigation'}).selectOption({label:'Berth four check'});
 await page.getByRole('button',{name:'Keep passage'}).last().click();
 const investigation=async()=>(await(await request.get('/api/connectors/research/conversations/'+chat.id)).json()).investigation;
 await expect.poll(async()=>JSON.stringify(await investigation()),{timeout:20_000}).toContain(quote);

 // Competing claim, linked to the same source.
 if(!(await page.getByRole('combobox',{name:'Saved investigation'}).isVisible())){await pin.click();await toChat.click();await page.getByRole('combobox',{name:'Saved investigation'}).selectOption({label:'Berth four check'});}
 await page.getByRole('button',{name:'Competing claim'}).click();
 await page.getByRole('textbox',{name:'The competing claim'}).fill('The cracks are cosmetic and need no monitoring.');
 await page.getByRole('textbox',{name:'Why this source challenges it'}).fill('Only the port authority statement is cited; no engineering report is available.');
 await page.getByRole('button',{name:'Add claim',exact:true}).click();
 await expect.poll(async()=>JSON.stringify(await investigation()),{timeout:20_000}).toContain('cosmetic and need no monitoring');
 const saved=JSON.stringify(await investigation());
 expect(saved,'the claim and passage stay tied to the article').toContain('journey-news-1');

 // 4. The changed record opens in its graph neighbourhood.
 await page.goto('/dashboard/files');
 await page.getByRole('button',{name:'All records'}).click();
 await page.getByLabel('Search your library').fill('berth four');
 await page.getByLabel('Search your library').press('Enter');
 await page.getByText(title).first().click();
 await page.getByRole('complementary',{name:'Selected library record'}).getByRole('button',{name:'Show in Neural Map'}).click();
 await expect(page.getByText(title).first()).toBeVisible({timeout:30_000});
 expect(external,'no network call').toEqual([]);
});
