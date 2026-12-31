import { ARTICLE_PLACE_RESOLVER_VERSION } from '../../src/features/world-map/runtime/geographic-data/articlePlace';
import {expect,test,type Page} from '@playwright/test';
async function isolate(page:Page){
 let modelCalls=0,handoffs:any[]=[];
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(!['localhost','127.0.0.1'].includes(url.hostname)){await route.abort();return;}
  if(url.pathname.endsWith('/reader-bundle')){
   const content='The approved repair programme covers three flood barriers. Engineers will now review the damaged gates before crews begin work. '.repeat(4);
   return route.fulfill({json:{parsed:{title:'Harbor council approves flood barrier repairs',content,htmlContent:'<p>'+content+'</p>',siteName:'BBC News',sourceUrl:'https://www.bbc.com/synthetic-layout-fixture'}}});
  }
  if(url.pathname==='/api/news/canonical/handoff'){
   const input=route.request().postDataJSON();handoffs.push(input);
   if(input.origin==='article-reader'&&input.records.length===1&&input.records[0].articleId==='news:fixture-0'){
    const reference=input.records[0];
    return route.fulfill({json:{items:[{reference,objectId:'wm_'+reference.articleId,article:{
      id:reference.articleId,canonicalArticleId:reference.articleId,canonicalRevisionId:reference.revisionId,
      title:'Harbor council approves flood barrier repairs',source:'BBC News',link:'https://www.bbc.com/synthetic-layout-fixture',
      pubDate:'2026-10-29',contentSnippet:'The council reviewed repairs to three flood barriers.',image:'',
    }}]}});
   }
   await route.fulfill({json:{items:input.records.map((reference:any)=>({reference,objectId:'wm_'+reference.articleId,article:{id:reference.articleId,canonicalArticleId:reference.articleId,canonicalRevisionId:reference.revisionId,title:'Resolved public reporting',source:'Reuters',link:'https://www.reuters.com/synthetic',pubDate:'2026-10-29',contentSnippet:'Retained public report.',image:''}}))}});return;
  }
  if(url.pathname.startsWith('/api/')){if(/generate|research\/start|summarize|analyze|\/run$/.test(url.pathname))modelCalls++;await route.fulfill({status:503,json:{error:'Outside isolated qualification'}});return;}
  await route.continue();
 });
 return{modelCalls:()=>modelCalls,handoffs};
}
// The reports stand by side, not in the fixture's order: a report is chosen by its own headline.
const HEADLINES=['Harbor council approves flood-barrier repairs','Harbor flood-barrier repairs approved after council vote','Council approves repair programme for harbor flood barriers'];
const pick=(page:Page,index:number)=>page.getByRole('region',{name:'Compare publishers'}).getByRole('listitem').filter({hasText:HEADLINES[index]}).getByLabel('Select article',{exact:true}).check();
test('Enrich previews its cost, starts only on confirmation, and opens the map with its selection',async({page})=>{
 const fixture=await isolate(page);const calls:string[]=[];
 await page.route('**/api/connectors/research/reader-analysis/selection/*',async route=>{
  const action=new URL(route.request().url()).pathname.split('/').pop()!;calls.push(action);
  await route.fulfill({json:action==='preview'?{total:2,alreadyAnalysed:0,toAnalyse:2,unavailable:0,batches:1,model:'gpt-6-luna',effort:'low',batchesLeftToday:50,articlesLeftToday:400,withinDailyBudget:true}:{total:2,done:0,queued:2,running:0,failed:0,unavailable:0,active:true,note:'',state:'idle'}});
 });
 await page.setViewportSize({width:1600,height:1100});await page.goto('/tests/e2e/fixtures/news-workflow.html');
 await page.getByRole('button',{name:'Select articles',exact:true}).click();
 await pick(page,0);await pick(page,2);
 await page.getByRole('button',{name:'Send selected',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Send reporting'});
 await expect(dialog.getByRole('button',{name:/Send to World Map/}).or(dialog.getByText('Send to World Map'))).toBeVisible();
 await expect(dialog.getByRole('button',{name:/Send to Report Studio/})).toBeVisible();
 await expect(dialog.getByRole('button',{name:/Open in Article Reader/}).or(dialog.getByText('Open in Article Reader'))).toBeVisible(); // Global Feed offers the Reader
 await page.screenshot({path:'/private/tmp/claude-501/shots/send-destinations.png'});
 await dialog.getByRole('button',{name:/Enrich in Neural Map/}).click();
 await expect(dialog.getByText('2 articles to analyse')).toBeVisible();
 expect(calls).toEqual(['preview']);expect(fixture.modelCalls()).toBe(0);
 await page.screenshot({path:'/private/tmp/claude-501/shots/enrich-review.png'});
 await dialog.getByRole('button',{name:'Back',exact:true}).click();
 await expect(dialog.getByRole('button',{name:/Enrich in Neural Map/})).toBeVisible();expect(calls).toEqual(['preview']);
 await dialog.getByRole('button',{name:/Enrich in Neural Map/}).click();
 await dialog.getByRole('button',{name:'Start enrichment',exact:true}).click();
 await expect.poll(()=>calls.filter(call=>call==='start').length).toBe(1);
 await expect(dialog).toHaveCount(0);
 const windows=await page.evaluate(()=>(window as any).newsWorkflowWindows());const map=windows.find((item:any)=>item.type==='neural-map');
 expect(map.data.enrichmentRevisionIds).toEqual(['revision:fixture-0','revision:fixture-2']);expect(map.data.initialObjectIds).toEqual(['wm_news:fixture-0','wm_news:fixture-2']);
});
test('clear reading/selection, exact multi-record destinations, disclosure and no inference',async({page})=>{
 const fixture=await isolate(page);await page.setViewportSize({width:1600,height:1100});await page.goto('/tests/e2e/fixtures/news-workflow.html');
 // Four publishers, each once: one on the left, three in the center, and a right side that says it is empty.
 const covered=page.getByRole('region',{name:'Who covered this story'}),sides=page.getByRole('region',{name:'Compare publishers'});
 await expect(covered.getByRole('heading',{name:'4 publishers cover this'})).toBeVisible();await expect(covered.locator('.cv-mark')).toHaveCount(4);
 await expect(covered).toContainText('1 on the left, 3 in the center, none on the right so far.');
 await expect(sides.getByRole('region',{name:'Left publishers'}).getByRole('button',{name:/^Read: /})).toHaveCount(1);await expect(sides.getByRole('region',{name:'Center publishers'}).getByRole('button',{name:/^Read: /})).toHaveCount(3);
 await expect(sides.getByRole('region',{name:'Right publishers'})).toContainText('No report from the right in the feed. The search did not answer.');
 await expect(page.locator('.coverage-story-browser')).toHaveCount(0);
 await page.getByRole('button',{name:'Select articles',exact:true}).click();
 await pick(page,0);await pick(page,2);
 await page.getByRole('button',{name:'Send selected',exact:true}).click();
 await expect(page.getByRole('dialog',{name:'Send reporting'})).toBeVisible();
 await page.getByRole('button',{name:/Open in Neural Map/}).click();
 const windows=await page.evaluate(()=>(window as any).newsWorkflowWindows());const map=windows.find((item:any)=>item.type==='neural-map');
 expect(map.data.initialObjectIds).toEqual(['wm_news:fixture-0','wm_news:fixture-2']);expect(fixture.handoffs[0].records).toEqual([{articleId:'news:fixture-0',revisionId:'revision:fixture-0'},{articleId:'news:fixture-2',revisionId:'revision:fixture-2'}]);expect(fixture.modelCalls()).toBe(0);
 await page.getByText('How this is counted',{exact:true}).click();await expect(page.getByText(/does not prove that they describe the same event/)).toBeVisible();
 await page.screenshot({path:'/private/tmp/ge-news-ui-20261029/coverage-wide-pass2.png',fullPage:true});
});
test('narrow layout has no horizontal overflow and Send keyboard dismissal restores focus',async({page})=>{
 const fixture=await isolate(page);await page.setViewportSize({width:660,height:950});await page.goto('/tests/e2e/fixtures/news-workflow.html');
 await page.getByRole('button',{name:'Select this story'}).click();await page.getByRole('button',{name:'Send selected',exact:true}).click();
 await expect(page.getByRole('dialog')).toBeVisible();await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);await expect(page.getByRole('button',{name:'Send selected',exact:true})).toBeFocused();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect(fixture.modelCalls()).toBe(0);
 await page.screenshot({path:'/private/tmp/ge-news-ui-20261029/coverage-narrow-pass2.png',fullPage:true});
});
test('Reader tabs preserve article body and expose source assessment without inference',async({page})=>{
 const fixture=await isolate(page);await page.setViewportSize({width:1500,height:1050});await page.goto('/tests/e2e/fixtures/news-workflow.html');
 await page.getByRole('button',{name:'Read lead article'}).click();
 await expect(page.locator('.reader-article')).toContainText('The approved repair programme covers three flood barriers.');
 await expect(page.getByRole('tab',{name:'AI analysis',exact:true})).toBeVisible();await page.getByRole('tab',{name:'Bias & reliability',exact:true}).click();
 await expect(page.getByRole('region',{name:'Publisher assessment'})).toBeVisible();await expect(page.getByRole('tabpanel').getByText(/do not verify this article/)).toBeVisible();
 await page.getByRole('tab',{name:'Similar coverage',exact:true}).click();await expect(page.getByRole('tabpanel').getByText('Outside isolated qualification')).toBeVisible();
 expect(fixture.modelCalls()).toBe(0);
});
test('actual Feed retains every section, story click opens Coverage, direct Read stays separate',async({page})=>{
 const fixture=await isolate(page);
 const articles=Array.from({length:4},(_,i)=>({id:'feed-'+i,canonicalArticleId:'news:feed-'+i,canonicalRevisionId:'revision:feed-'+i,title:'Harbor council flood barrier repair report '+i,source:['BBC News','Reuters','AP News','The Guardian'][i],link:'https://example.test/'+i,pubDate:'2026-10-29T15:00:00Z',contentSnippet:'Harbor council repairs and inspection details. '.repeat(6),image:'',biasRating:'center',factualityRating:'high'}));
 await page.route('**/api/news/feed?*',route=>route.fulfill({json:{articles,generatedAt:new Date().toISOString(),pagination:{page:0,pageSize:36,hasMore:false,nextPage:null}}}));
 await page.setViewportSize({width:1600,height:1100});await page.goto('/tests/e2e/fixtures/news-workflow.html?feed');
 const sections=page.getByRole('navigation',{name:'Global Feed sections'});
 await expect(page.getByPlaceholder('Search the feed')).toHaveCount(1);
 await expect(page.locator('.global-article-source>.news-publisher-mark')).toHaveCount(4);
 for(const name of ['For You','Live Feed','Live Wire','Social Feed','Coverage Lens','Timeline','Memory Review'])await expect(sections.getByRole('button',{name,exact:true})).toBeVisible();
 await page.locator('.global-article-card').filter({hasText:articles[0].title}).getByRole('button',{name:'View coverage',exact:true}).click();await expect(page.getByRole('heading',{name:articles[0].title,level:1})).toBeVisible();
 expect(await page.evaluate(()=>(window as any).newsWorkflowWindows().some((item:any)=>item.type==='reader'))).toBe(false);
 await page.getByRole('button',{name:/^All (World )?stories$/}).click();await expect(page.getByRole('navigation',{name:'Coverage stories'})).toBeVisible();
 await page.getByPlaceholder('Search the feed').fill('Reuters');
 await expect(page.getByRole('heading',{name:'4 publishers cover this'})).toHaveCount(0);await expect(page.locator('.cv-card')).toHaveCount(1);await expect(page.locator('.cv-card')).toHaveAttribute('data-one','true');await expect(page.locator('.cv-card')).toContainText('Reuters');
 await page.getByPlaceholder('Search the feed').fill('');
 await expect(page.locator('.cv-card-meta')).toContainText('4 publishers');
 await sections.getByRole('button',{name:'Live Feed',exact:true}).click();await page.getByRole('button',{name:/^Read: /}).first().click();
 expect(await page.evaluate(()=>(window as any).newsWorkflowWindows().filter((item:any)=>item.type==='reader').length)).toBe(1);expect(fixture.modelCalls()).toBe(0);
});


test('Coverage uses one search, preserves list controls and restores keyboard focus',async({page})=>{
 const fixture=await isolate(page);await page.setViewportSize({width:1600,height:1050});await page.goto('/tests/e2e/fixtures/news-workflow.html?overview');
 await expect(page.getByRole('navigation',{name:'Coverage stories'})).toBeVisible();
 await expect(page.getByLabel('Find a coverage story')).toHaveCount(0);
 await expect(page.getByRole('heading',{name:'Stories in coverage'})).toHaveCount(0);
 await page.getByLabel('Two or more publishers',{exact:true}).check();
 const story=page.getByRole('button',{name:'Compare story: Harbor council approves flood-barrier repairs'});
 await story.click();await expect(page.getByRole('heading',{level:1})).toBeFocused();
 await page.getByRole('button',{name:/^All (World )?stories$/}).click();
 await expect(page.getByLabel('Two or more publishers',{exact:true})).toBeChecked();await expect(story).toBeFocused();expect(fixture.modelCalls()).toBe(0);
});
test('Coverage falls back to the next retained article photo without inventing media',async({page})=>{
 const fixture=await isolate(page);
 await page.route('https://images.example.test/**',route=>route.request().url().endsWith('/bad.jpg')?route.fulfill({status:404}):route.fulfill({/* A real photo's size: a 256 px picture may no longer fill a large place (22 Dec 2026). */path:'public/art/city.avif',headers:{'Cache-Control':'public, max-age=600'}}));
 await page.goto('/tests/e2e/fixtures/news-workflow.html?overview&media');
 const photo=page.locator('.coverage-card-photo img');
 await expect(photo).toHaveAttribute('src',/article-1/);
 await expect.poll(()=>photo.evaluate(node=>(node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
 await page.getByRole('button',{name:'Compare story: Harbor council approves flood-barrier repairs'}).click();
 const lead = page.locator('.coverage-story-photo img');
 await expect(lead).toHaveAttribute('src','https://images.example.test/article-1.jpg');
 await expect(lead).toHaveAttribute('loading','eager');
 await expect.poll(()=>lead.evaluate(node=>(node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
 // The story's photo is large (22 Dec 2026), and never wider than its half of the page.
 const wide=await page.locator('.coverage-story-heading').evaluate(node=>[node.querySelector('.coverage-story-photo')!.getBoundingClientRect().width,node.getBoundingClientRect().width]);expect(wide[0]).toBeGreaterThan(300);expect(wide[0]).toBeLessThan(wide[1]*.6);expect(fixture.modelCalls()).toBe(0);
});

test('Empty meaning index explains the gap before a model request and preserves keyword navigation',async({page})=>{
 let modelCalls=0;
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/embeddings/status'))return route.fulfill({json:{sources:12,counts:[],vectorBackend:'sqlite',settings:{enabled:true,allowModelDownload:false},runtime:{available:false,reason:'Model files not installed'},indexing:false}});
  if(/embeddings\/(search|index)|generate/.test(path))modelCalls++;
  return route.fulfill({json:{objects:[],hasMore:false}});
 });
 await page.goto('/tests/e2e/fixtures/unified-library.html');
 await page.getByRole('button',{name:'Meaning',exact:true}).click();
 await expect(page.getByText(/Meaning search has read nothing yet/)).toBeVisible();
 await page.getByRole('button',{name:'Search by keyword'}).click();
 await expect(page.getByRole('button',{name:'Keywords',exact:true})).toHaveAttribute('aria-pressed','true');expect(modelCalls).toBe(0);
});


test('Feed slots keep equal card heights and normalize source-supported hashtags',async({page})=>{
 const fixture=await isolate(page);
 const articles=Array.from({length:4},(_,i)=>({id:'tags-'+i,title:i%2?'Israel election result and government vote':'Gaza conflict and military attack in Israel',source:'Reuters',link:'https://example.test/topics-'+i,pubDate:'2026-10-29T15:00:00Z',contentSnippet:(i%2?'Parliament voted after the election in Israel.':'The military conflict in Gaza continued after an attack.').repeat(i+1),image:'',biasRating:'center',factualityRating:'high'}));
 await page.route('**/api/news/feed?*',route=>route.fulfill({json:{articles,generatedAt:new Date().toISOString(),pagination:{page:0,pageSize:36,hasMore:false,nextPage:null}}}));
 await page.setViewportSize({width:1600,height:1100});await page.goto('/tests/e2e/fixtures/news-workflow.html?feed');
 const cards=page.locator('.global-feed-card-slot>.global-article-card');await expect(cards).toHaveCount(4);
 for(const card of await cards.all()){await expect(card.locator('.global-article-tag').first()).toBeVisible();expect(await card.locator('.global-article-tag').count()).toBeLessThanOrEqual(3);}
 for(const width of [1600,1000,660]){await page.setViewportSize({width,height:1100});await expect.poll(async()=>{const heights=await cards.evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().height));return Math.max(...heights)-Math.min(...heights);}).toBeLessThan(2);}
 await page.getByRole('button',{name:'Select articles',exact:true}).click();await expect.poll(async()=>{const heights=await cards.evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().height));return Math.max(...heights)-Math.min(...heights);}).toBeLessThan(2);expect(fixture.modelCalls()).toBe(0);
});

test('Compare the numbers shows each publisher\'s figure sentences and opens the Reader at the sentence',async({page})=>{
 const fixture=await isolate(page);
 const base={pubDate:'2026-12-01T15:00:00Z',category:'world'};
 const articles=[
  {...base,id:'n-0',canonicalArticleId:'news:n-0',canonicalRevisionId:'revision:n-0',title:'Migrant boat capsizes off Mauritania, killing dozens',source:'BBC News',link:'https://example.test/bbc',contentSnippet:'A boat carrying migrants capsized off Mauritania.'},
  {...base,id:'n-1',canonicalArticleId:'news:n-1',canonicalRevisionId:'revision:n-1',title:'Migrant boat capsizes off Mauritania, killing at least 50',source:'AP News',link:'https://example.test/ap',contentSnippet:'A boat carrying migrants capsized off Mauritania.'},
  {...base,id:'n-2',canonicalArticleId:'news:n-2',canonicalRevisionId:'revision:n-2',title:'Migrant boat capsizes off Mauritania as more than 100 die',source:'The Guardian',link:'https://example.test/guardian',contentSnippet:'More than 100 people died when the boat capsized, officials said.'},
 ];
 await page.route('**/api/news/feed?*',route=>route.fulfill({json:{articles,generatedAt:new Date().toISOString(),pagination:{page:0,pageSize:36,hasMore:false,nextPage:null}}}));
 const bodies:Record<string,string>={
  'https://example.test/bbc':'<p>Simi Jolaoso - Africa Correspondent</p><p>At least 224 people have died after a boat carrying migrants from Senegal to Spain capsized off the coast of Mauritania, a Senegalese official has told the BBC.</p><p>Of the 395 people on board, only 171 survived, the official said. Families in Bargny are in mourning and the town has declared three days of grief.</p>',
  'https://example.test/ap':'<p>NOUAKCHOTT, Mauritania (AP) — A boat carrying migrants capsized off Mauritania and at least 50 people died, authorities said on Monday, as rescuers searched the water for survivors.</p><p>Rescue teams pulled survivors from the sea through the night while the coast guard continued its search.</p>',
 };
 const asked:string[]=[];
 await page.route('**/api/news/reader-bundle',async route=>{const {url}=route.request().postDataJSON();asked.push(url);const html=bodies[url];
  await route.fulfill({json:html?{parsed:{title:'Report',extractionMethod:'readability',htmlContent:html,content:html.replace(/<[^>]+>/g,'')},blocked:false}:{parsed:{extractionMethod:'fallback',content:'The full article text could not be extracted.'},blocked:true}});});
 await page.setViewportSize({width:1600,height:1100});await page.goto('/tests/e2e/fixtures/news-workflow.html?feed');
 await page.locator('.global-article-card').filter({hasText:articles[0].title}).getByRole('button',{name:'View coverage',exact:true}).click();
 const numbers=page.getByRole('region',{name:'Numbers each publisher reports'});
 await expect(asked,'nothing is read before the button').toHaveLength(0);
 await page.getByRole('region',{name:'Compare publishers'}).getByRole('button',{name:'Read 3 articles'}).click();
 const row=(name:string)=>numbers.locator('.cv-numbers-rows>li').filter({hasText:name}),bbc=row('BBC');
 await expect(bbc.locator('strong')).toHaveText(['224','395','171']);
 await expect(bbc).not.toContainText('Simi Jolaoso');
 await expect(row('AP News').locator('strong')).toHaveText(['50']);
 const guardian=row('The Guardian');
 await expect(guardian).toContainText('More than 100 people died');await expect(guardian).toContainText('From the feed summary');
 await expect(numbers).toContainText('The app does not decide which figures describe the same thing');
 await expect(numbers).toContainText('None of the 2 articles that could be read links to an original document.');
 await bbc.getByRole('button',{name:/Open at this sentence/}).first().click();
 const reader=await page.evaluate(()=>(window as any).newsWorkflowWindows().find((item:any)=>item.type==='reader'));
 expect(reader?.data).toMatchObject({link:'https://example.test/bbc',focusFigure:'224'});
 expect(reader?.data.focusSentence).toContain('At least 224 people have died');
 expect(asked.sort()).toEqual(['https://example.test/ap','https://example.test/bbc','https://example.test/guardian']);
 expect(fixture.modelCalls()).toBe(0);
});

test('Send reporting hands every selected article picture to Lens as one set, and says when there are none',async({page},info)=>{
 const fixture=await isolate(page);
 await page.setViewportSize({width:1600,height:1100});await page.goto('/tests/e2e/fixtures/news-workflow.html?media');
 await page.getByRole('button',{name:'Select articles',exact:true}).click();
 await pick(page,1);await pick(page,2);
 await page.getByRole('button',{name:'Send selected',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Send reporting'});
 await expect(dialog.getByRole('button',{name:/Send pictures to Lens/})).toContainText('2 pictures');
 await page.screenshot({path:info.outputPath('send-pictures-to-lens.png')});
 await dialog.getByRole('button',{name:/Send pictures to Lens/}).click();
 await expect(dialog).toHaveCount(0);
 const lens=(await page.evaluate(()=>(window as any).newsWorkflowWindows())).find((item:any)=>item.type==='lens');
 expect(lens.data.title).toBe('2 selected articles');
 expect(lens.data.pictures.map((item:any)=>item.imageUrl)).toEqual(['https://images.example.test/article-1.jpg','https://images.example.test/article-2.jpg']);
 expect(fixture.modelCalls()).toBe(0);
 await page.goto('/tests/e2e/fixtures/news-workflow.html');
 await page.getByRole('button',{name:'Select articles',exact:true}).click();
 await pick(page,0);
 await page.getByRole('button',{name:'Send selected',exact:true}).click();
 await expect(page.getByRole('dialog',{name:'Send reporting'}).getByText('No pictures were found in this reporting.')).toBeVisible();
});

test('Coverage Lens sends every story picture to Lens in one click, by the same path as Send reporting',async({page},info)=>{
 const fixture=await isolate(page);
 await page.route('https://images.example.test/**',route=>route.request().url().endsWith('/bad.jpg')?route.fulfill({status:404}):route.fulfill({path:'public/logo-256.png'}));
 await page.setViewportSize({width:1440,height:1000});await page.goto('/tests/e2e/fixtures/news-workflow.html?overview&media');
 await page.getByRole('button',{name:'Compare story: Harbor council approves flood-barrier repairs'}).click();
 const button=page.getByRole('button',{name:/^Send (\d+ pictures|picture) to Lens$/});await expect(button).toBeVisible();
 await page.locator('.coverage-story-heading').screenshot({path:info.outputPath('coverage-story-pictures.png')});
 await page.setViewportSize({width:620,height:1000});await expect(button).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
 await page.locator('.coverage-story-heading').screenshot({path:info.outputPath('coverage-story-pictures-narrow.png')});
 const label=await button.getAttribute('aria-label');await button.click();
 const lens=(await page.evaluate(()=>(window as any).newsWorkflowWindows())).find((item:any)=>item.type==='lens');
 expect(lens.data.title).toBe('Harbor council approves flood-barrier repairs');
 const urls=lens.data.pictures.map((item:any)=>item.imageUrl);
 expect(urls.length).toBeGreaterThan(1);expect(label).toContain(String(urls.length));
 expect(new Set(urls).size).toBe(urls.length);expect(urls.every((url:string)=>url.startsWith('https://images.example.test/'))).toBe(true);
 expect(lens.data.pictures.every((item:any)=>typeof item.title==='string'&&item.title.length>0)).toBe(true);
 expect(fixture.modelCalls()).toBe(0);
});

test('a single public article with a saved place opens a situation draft, with no answer or model call', async ({page}) => {
 const fixture = await isolate(page);
 let privateSource = true;
 await page.route('**/api/news/canonical/handoff', async route => {
  const {records, origin} = route.request().postDataJSON();
  expect(origin).toBe('global-feed');
  expect(records).toHaveLength(1);
  const reference = records[0];
  const article = {
   id: reference.articleId, canonicalArticleId: reference.articleId, canonicalRevisionId: reference.revisionId,
   title: 'Harbor council approves flood-barrier repairs', source: 'Example Press',
   link: 'https://news.example/harbor', contentSnippet: 'The harbor gates in Lagos will reopen.',
   tags: ['harbor', 'gates', 'irrelevant'], ...(privateSource ? {privateSourceType: 'email'} : {}),
   articlePlace: { schemaVersion: 'gods-eye.article-place/v1', resolverVersion: ARTICLE_PLACE_RESOLVER_VERSION,
    inputDigest: 'synthetic', basis: 'source_supported_place_mention', eventLocation: false, status: 'resolved',
    place: { label: 'Lagos', lat: 6.52, lng: 3.38, region: 'global', precision: 'city', confidence: 0.95,
     method: 'deterministic', evidence: ['Place in summary'], spans: [{field: 'summary', start: 20, end: 25, text: 'Lagos'}] } },
  };
  await route.fulfill({json:{items:[{reference, objectId: 'wm_' + reference.articleId, article}]}});
 });
 await page.setViewportSize({ width: 1440, height: 900 });
 await page.goto('/tests/e2e/fixtures/news-workflow.html');
 await page.getByRole('button',{name:'Select articles',exact:true}).click();
 await pick(page,0);
 const choose = page.getByRole('button',{name:'Send selected',exact:true});
 const dialog = page.getByRole('dialog',{name:'Send reporting'});
 const start = dialog.getByRole('button',{name:/Watch as a situation/});
 await choose.click();
 await expect(dialog.getByRole('button',{name:/Send to Report Studio/})).toBeVisible();
 await expect(start).toHaveCount(0);
 await page.keyboard.press('Escape');
 await expect(dialog).toHaveCount(0);
 privateSource = false;
 await choose.click();
 await expect(start).toBeVisible();
 if (process.env.SITREP_SHOTS) await page.screenshot({path:process.env.SITREP_SHOTS + '/synthetic-feed-watch.png'});
 await start.click();
 const windows = await page.evaluate(()=>(window as any).newsWorkflowWindows());
 const map = windows.find((item:any)=>item.type==='world-map');
 expect(map.data.situationStart).toEqual({
  version: 1, from: 'story', title: HEADLINES[0], place: 'Lagos',
  camera: { lat: 6.52, lng: 3.38, range: 240000 }, words: ['harbor','gates'],
 });
 expect(fixture.modelCalls()).toBe(0);
});
