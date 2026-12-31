import {expect,test} from '@playwright/test';
import {normalizeKnowledgeExtractionPacket} from '../../src/features/article-reader/runtime/readerKnowledgePacket';
test('opening and switching News briefs do not start a per-card model run',async({page})=>{
  let runs=0;
  await page.route('**/api/**',route=>{if(new URL(route.request().url()).pathname.includes('/ai/generate'))runs++;return route.fulfill({status:503,json:{error:'No live provider'}});});
  await page.goto('/tests/e2e/fixtures/background-reader.html?brief');
  await expect(page.getByText('News Brief',{exact:true})).toBeVisible();expect(runs).toBe(0);
  await page.getByRole('button',{name:'Next article'}).click();await expect(page.getByText('News Brief',{exact:true})).toBeVisible();expect(runs).toBe(0);
});
test('Reader consumes prepared source analysis without a model run',async({page})=>{
  let cacheReads=0,runs=0;
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('/reader-analysis/cache')){
      cacheReads++;const input=route.request().postDataJSON();
      return route.fulfill({json:{analysis:{strategicImpact:['Synthetic cached impact.'],entityRadar:[{name:'Mira Solano',type:'person',description:'Reported chair.'}],chronology:[],threatMatrix:{riskLevel:'UNKNOWN',primaryVector:'Not assessed.',secondaryRisks:[],mitigation:'Verify source.'},knowledge:normalizeKnowledgeExtractionPacket({synopsis:'Prepared before opening this reader.'},{kind:'article',title:input.title,url:input.url,content:input.content,modelRoute:'codex:gpt-6-luna'}),cache:{hit:true,policy:'reader-analysis/v2'}}}});
    }
    if(url.pathname.endsWith('/reader-summary')||url.pathname.includes('/ai/generate'))runs++;
    return route.fulfill({status:503,json:{error:'Outside isolated background Reader fixture'}});
  });
  await page.goto('/tests/e2e/fixtures/article-reader.html');
  await expect(page.getByText('Synthetic cached impact.',{exact:true})).toBeVisible();
  await expect(page.getByText('Mira Solano',{exact:true}).first()).toBeVisible();
  expect(cacheReads).toBe(1);expect(runs).toBe(0);
});
// F-093: a public article's saved analysis comes only from canonical Memory.
const savedReaderAnalysis=(input:any,impact:string,modelRoute:string)=>({strategicImpact:[impact],entityRadar:[],chronology:[],threatMatrix:{riskLevel:'UNKNOWN',primaryVector:'Not assessed.',secondaryRisks:[],mitigation:'Verify source.'},memoryRetention:{status:'retained',objectId:'wmobj_fixture_reader',analysisVersionId:'reader_version_fixture'},knowledge:normalizeKnowledgeExtractionPacket({synopsis:impact},{kind:'article',title:input.title,url:input.url,content:input.content,modelRoute}),cache:{hit:true,policy:'reader-analysis/v2'}});
test('Reader shows canonical saved analysis instead of a warm local summary and follows withdrawal',async({page})=>{
  let reads=0,runs=0,withdrawn=false;
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('/reader-analysis/cache')){reads++;const input=route.request().postDataJSON();return route.fulfill({json:{analysis:withdrawn?null:savedReaderAnalysis(input,'Canonical saved impact.','codex:gpt-6-luna')}});}
    if(url.pathname.endsWith('/reader-summary')||url.pathname.startsWith('/api/ai/'))runs++;
    return route.fulfill({status:503,json:{error:'Outside isolated Reader fixture'}});
  });
  await page.goto('/tests/e2e/fixtures/article-reader.html?cached');
  await expect(page.getByText('Canonical saved impact.',{exact:true}).first()).toBeVisible();
  await expect(page.getByText('Cached impact one',{exact:true})).toHaveCount(0);
  withdrawn=true;await page.evaluate(()=>{for(let i=0;i<20;i++)window.dispatchEvent(new Event('world-memory:invalidated'));});
  await expect(page.getByText('Canonical saved impact.',{exact:true})).toHaveCount(0);
  await expect.poll(()=>reads).toBe(2);
  await expect(page.getByText('Cached impact one',{exact:true})).toHaveCount(0);
  expect(runs).toBe(0);
});
test('Reader reads saved analysis for a non-Codex provider under its own key and keeps the original attribution',async({page})=>{
  const bodies:any[]=[];let runs=0;
  await page.addInitScript(()=>localStorage.setItem('app-store',JSON.stringify({state:{settings:{readerAnalysis:{provider:'gemini',model:'gpt-6-luna',effort:'medium'},geminiModel:'fixture-gemini'}},version:14})));
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('/reader-analysis/cache')){const input=route.request().postDataJSON();bodies.push(input);return route.fulfill({json:{analysis:savedReaderAnalysis(input,'Cross-provider saved impact.','codex:gpt-6-luna')}});}
    if(url.pathname.endsWith('/reader-summary')||url.pathname.startsWith('/api/ai/'))runs++;
    return route.fulfill({status:503,json:{error:'Outside isolated Reader fixture'}});
  });
  await page.goto('/tests/e2e/fixtures/article-reader.html');
  await expect(page.getByText('Cross-provider saved impact.',{exact:true}).first()).toBeVisible();
  expect(bodies).toHaveLength(1);expect(bodies[0]).toMatchObject({model:'gemini:fixture-gemini',effort:'client',url:'https://example.test/article'});
  const model=page.getByLabel('Reader analysis model');await expect(model).toContainText('Saved analysis');await expect(model).not.toContainText('Gemini');
  expect(runs).toBe(0);
});
test('Reader shows saved analysis of the exact preview when the publisher is blocked',async({page})=>{
  let reads=0,runs=0;
  const body='Blocked publisher preview sentence about harbor inspections and repair schedules. '.repeat(12).trim();
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/api/news/reader-bundle')return route.fulfill({json:{blocked:true,parsed:{title:'NAB Opens Crystal Radio Awards Entry Window',content:body,htmlContent:'<p>'+body+'</p>',excerpt:body.slice(0,120),siteName:'Fixture News',length:body.length,extractionMethod:'fallback'},frame:null}});
    if(url.pathname.endsWith('/reader-analysis/cache')){reads++;const input=route.request().postDataJSON();return route.fulfill({json:{analysis:input.content===body?savedReaderAnalysis(input,'Saved analysis of the preview.','codex:gpt-6-luna'):null}});}
    if(url.pathname.endsWith('/reader-summary')||url.pathname.startsWith('/api/ai/'))runs++;
    return route.fulfill({status:503,json:{error:'Outside isolated Reader fixture'}});
  });
  await page.goto('/tests/e2e/fixtures/article-reader.html?publisher');
  await expect(page.getByText('Saved analysis of the preview.',{exact:true}).first()).toBeVisible();
  expect(reads).toBe(1);expect(runs).toBe(0);
});
// F-096: a pre-parsed email of any length opens without a model run; analysis is explicit.
test('Email opens without a model run and analyzes only on the explicit action',async({page})=>{
  const models:string[]=[];let cacheReads=0;
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url());
    if(url.pathname.startsWith('/api/ai/')||url.pathname.endsWith('/reader-summary'))models.push(url.pathname);
    if(url.pathname.endsWith('/reader-analysis/cache'))cacheReads++;
    return route.fulfill({status:503,json:{error:'Isolated email fixture'}});
  });
  await page.goto('/tests/e2e/fixtures/article-reader.html?email');
  const analyze=page.getByRole('button',{name:'Analyze email',exact:true});
  await expect(analyze).toBeEnabled();await page.waitForTimeout(500);
  expect(models).toEqual([]);expect(cacheReads).toBe(0);
  await analyze.click();
  await expect.poll(()=>models.length).toBeGreaterThan(0);expect(cacheReads).toBe(0);
});
test('Reader discards a late saved-analysis reply after switching articles',async({page})=>{
  let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});let reads=0,runs=0;
  const first='NAB Opens Crystal Radio Awards Entry Window';
  await page.route('**/api/**',async route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('/reader-analysis/cache')){reads++;const input=route.request().postDataJSON();if(input.title===first)await gate;return route.fulfill({json:{analysis:savedReaderAnalysis(input,'Saved analysis for '+input.title+'.','codex:gpt-6-luna')}}).catch(()=>undefined);}
    if(url.pathname.endsWith('/reader-summary')||url.pathname.startsWith('/api/ai/'))runs++;
    return route.fulfill({status:503,json:{error:'Outside isolated Reader fixture'}});
  });
  await page.goto('/tests/e2e/fixtures/article-reader.html');
  await expect.poll(()=>reads).toBe(1);
  const body='Second synthetic article sentence about harbor inspections and repair schedules. '.repeat(12);
  await page.evaluate(body=>(window as any).readerFixtureReplace({title:'Second synthetic article',link:'https://example.test/second',article:{title:'Second synthetic article',content:body,htmlContent:'<p>'+body+'</p>',excerpt:body.slice(0,120),byline:'Synthetic Desk',siteName:'Fixture News',length:body.length,extractionMethod:'structured-api'}}),body);
  await expect(page.getByText('Saved analysis for Second synthetic article.',{exact:true}).first()).toBeVisible();
  release();await page.waitForTimeout(300);
  await expect(page.getByText('Saved analysis for '+first+'.',{exact:true})).toHaveCount(0);
  await expect(page.getByText('Saved analysis for Second synthetic article.',{exact:true}).first()).toBeVisible();
  expect(runs).toBe(0);
});
for(const host of ['reader','feed'])for(const width of [1100,390])test(`Background settings remain compact and explicit in ${host} at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:1000});
  let writes=0,runs=0;
  let status={settings:{enabled:false,model:'gpt-6-luna',effort:'low',dailyCalls:10},state:'paused',note:'',today:{calls:0,inputCharacters:0,outputCharacters:0,elapsedMs:0},counts:{},recent:[]};
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('/research/engines'))return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'gpt-6-luna',name:'GPT-6 Luna',efforts:['low','medium'],defaultEffort:'medium'}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}}});
    if(url.pathname.endsWith('/reader-analysis/status'))return route.fulfill({json:status});
    if(url.pathname.endsWith('/reader-analysis/settings')){writes++;status={...status,settings:route.request().postDataJSON(),state:'idle'};return route.fulfill({json:status});}
    if(url.pathname.endsWith('/reader-summary')||url.pathname.includes('/ai/generate'))runs++;
    return route.fulfill({status:503,json:{error:'Isolated fixture'}});
  });
  await page.goto('/tests/e2e/fixtures/background-reader.html'+(host==='feed'?'?feed-settings':''));
  const panel=page.getByRole('region',{name:'Automatic news analysis'});
  // A person sees on/off and what it is doing first, in words; opening settings never spends.
  const power=panel.getByRole('switch',{name:'Automatic news analysis'});
  await expect(power).toHaveAttribute('aria-checked','false');await expect(panel.getByRole('status')).toContainText('No new analysis runs. Saved results stay available.');
  await expect(panel.getByRole('button',{name:'Model and reasoning picker'})).toContainText('low');expect(writes).toBe(0);expect(runs).toBe(0);
  // The switch applies at once: one write, no Save button needed to start or stop spending.
  await power.click();await expect(power).toHaveAttribute('aria-checked','true');expect(writes).toBe(1);await expect(panel.getByRole('status')).toContainText('Starting');
  await expect(panel.getByRole('group',{name:'Unsaved changes'})).toHaveCount(0);
  // Spending is a level, not four engineering numbers; Custom shows the exact limits.
  await panel.getByRole('radio',{name:/Light/}).click();await expect(panel.getByRole('radio',{name:/Light/})).toHaveAttribute('aria-checked','true');
  await expect(panel.getByRole('spinbutton',{name:'Articles per day'})).toHaveCount(0);
  await panel.getByRole('radio',{name:/Custom/}).click();await expect(panel.getByRole('spinbutton',{name:'Articles per day'})).toHaveValue('100');
  await panel.getByText('Which articles').click();await panel.getByRole('button',{name:'Finance',exact:true}).click();await expect(panel.getByRole('button',{name:'Finance',exact:true})).toHaveAttribute('aria-pressed','true');
  const save=panel.getByRole('group',{name:'Unsaved changes'});await expect(save).toBeVisible();expect(writes).toBe(1);
  await save.getByRole('button',{name:'Save changes'}).click();await expect(save).toHaveCount(0);expect(writes).toBe(2);expect(runs).toBe(0);
  await panel.getByRole('button',{name:'Refresh',exact:true}).click();expect(writes).toBe(2);
  const bounds=await panel.evaluate(element=>({width:element.clientWidth,scroll:element.scrollWidth}));expect(bounds.scroll).toBeLessThanOrEqual(bounds.width+1);
  await page.screenshot({path:info.outputPath(`synthetic-background-${host}-settings-${width}.png`),fullPage:true});
  if(host==='feed'){await page.keyboard.press('Escape');await expect(page.getByRole('dialog',{name:'Global Feed settings'})).toHaveCount(0);}
});

const canonicalBrief=(label:string)=>({memoryRetention:{status:'retained',objectId:'wmobj_fixture_publication',analysisVersionId:'reader_version_fixture'},knowledge:normalizeKnowledgeExtractionPacket({synopsis:label,entities:[]},{kind:'article',title:'Fixture',url:'https://example.com/synthetic/a',content:'Source-only synthetic evidence.',modelRoute:'synthetic-no-model'})});
test('Global Feed settings offer browser-only publisher access without provider calls',async({page},info)=>{
  let runs=0;
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(/reader-summary|ai\/generate/.test(path))runs++;
    return route.fulfill({status:503,json:{error:'Synthetic fixture only'}});
  });
  await page.setViewportSize({width:440,height:900});
  await page.goto('/tests/e2e/fixtures/background-reader.html?feed-settings');
  const dialog=page.getByRole('dialog',{name:'Global Feed settings'});
  const section=dialog.getByRole('region',{name:'Publisher access'});
  await section.scrollIntoViewIfNeeded();
  const link=section.getByRole('link',{name:'Open MarketWatch'});
  await expect(link).toHaveAttribute('href','https://www.marketwatch.com/');
  await expect(link).toHaveAttribute('target','_blank');
  await link.focus();await expect(link).toBeFocused();
  expect(await dialog.evaluate(element=>element.scrollWidth>element.clientWidth+1)).toBe(false);
  expect(runs).toBe(0);
  await page.screenshot({path:info.outputPath('synthetic-feed-publisher-access.png')});
  await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);
});
test('Feed ignores legacy local summaries and refreshes only canonical saved analysis, including withdrawal',async({page},info)=>{
 let reads=0,writes=0,models=0,withdrawn=false;let release!:()=>void;
 const gate=new Promise<void>(resolve=>{release=resolve;});
 await page.addInitScript(()=>{
  localStorage.setItem('global-feed-news-summary-candidates-v2',JSON.stringify({'article-a':{tier:'reader',summary:'Outdated local Reader summary.'}}));
  localStorage.setItem('secure-reader-analysis-index-v1',JSON.stringify({old:{url:'https://example.com/synthetic/a',title:'First synthetic article',summary:'Outdated local Reader summary.'}}));
 });
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url());
  if(route.request().method()!=='GET')writes++;
  if(url.pathname.includes('/ai/')||url.pathname.endsWith('/reader-summary'))models++;
  if(url.pathname.endsWith('/reader-analysis/cache')){reads++;if(reads===1)await gate;return route.fulfill({json:{analysis:withdrawn?null:canonicalBrief('Current canonical saved analysis.')}});}
  return route.fulfill({status:503,json:{error:'No unrelated API'}});
 });
 await page.goto('/tests/e2e/fixtures/background-reader.html?brief-canonical');
 await expect(page.getByText('A source-only synthetic brief for cache qualification.',{exact:true})).toBeVisible();
 await expect(page.getByText('Outdated local Reader summary.')).toHaveCount(0);
 release();await expect(page.getByText('Current canonical saved analysis.',{exact:true})).toBeVisible();
 await expect(page.getByText('Reader Analysis',{exact:true})).toBeVisible();
 await page.setViewportSize({width:390,height:900});
 expect(await page.locator('section').evaluate(element=>element.scrollWidth-element.clientWidth)).toBeLessThanOrEqual(1);
 await page.screenshot({path:info.outputPath('synthetic-feed-canonical-brief-390.png'),fullPage:true});
 withdrawn=true;await page.evaluate(()=>{for(let i=0;i<20;i++)window.dispatchEvent(new Event('world-memory:invalidated'));});
 await expect(page.getByText('Current canonical saved analysis.',{exact:true})).toHaveCount(0);
 await expect.poll(()=>reads).toBe(2);
 await expect(page.getByRole('button',{name:'Refresh saved analysis'})).toBeVisible();
 await expect(page.getByText('Reader Analysis',{exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Refresh saved analysis'}).click();await expect.poll(()=>reads).toBe(3);
 await page.getByRole('button',{name:'Deepen in Reader'}).click();await expect(page.locator('output')).toHaveText('Reader opened: First synthetic article');
 expect(writes).toBe(0);expect(models).toBe(0);
});
test('Feed retires old article and revision while late canonical reads finish',async({page})=>{
 let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});let reads=0,models=0;
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url());
  if(!url.pathname.endsWith('/reader-analysis/cache')){models++;return route.fulfill({status:503,json:{error:'Unexpected endpoint'}});}
  reads++;const revision=url.searchParams.get('revisionId');if(revision==='revision-a-1')await gate;
  return route.fulfill({json:{analysis:canonicalBrief('Saved analysis for '+revision+'.')}});
 });
 await page.goto('/tests/e2e/fixtures/background-reader.html?brief-canonical');
 await expect.poll(()=>reads).toBe(1);
 await page.getByRole('button',{name:'Next article'}).click();
 await expect(page.getByText('Saved analysis for revision-b-1.',{exact:true})).toBeVisible();
 release();await expect(page.getByText('Saved analysis for revision-a-1.',{exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'New revision'}).click();
 await expect(page.getByText('Saved analysis for revision-b-2.',{exact:true})).toBeVisible();
 await expect(page.getByText('Saved analysis for revision-b-1.',{exact:true})).toHaveCount(0);expect(models).toBe(0);
});
test('Feed reports unavailable saved analysis and recovers in place without model work',async({page})=>{
 let failed=true,models=0;
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url());
  if(!url.pathname.endsWith('/reader-analysis/cache')){models++;return route.fulfill({status:503});}
  return failed?route.fulfill({status:503,json:{error:'Synthetic offline'}}):route.fulfill({json:{analysis:canonicalBrief('Recovered canonical saved analysis.')}});
 });
 await page.goto('/tests/e2e/fixtures/background-reader.html?brief-canonical');
 await expect(page.getByText("The saved analysis cannot be read now. This is the publisher's own preview.")).toBeVisible();
 failed=false;await page.getByRole('button',{name:'Refresh saved analysis'}).click();
 await expect(page.getByText('Recovered canonical saved analysis.',{exact:true})).toBeVisible();expect(models).toBe(0);
});
