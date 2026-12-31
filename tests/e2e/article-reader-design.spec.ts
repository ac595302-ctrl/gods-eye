import { expect, test } from '@playwright/test';
import {chooseEffort,expectEffort} from './helpers/effort';
import {normalizeKnowledgeExtractionPacket} from '../../src/features/article-reader/runtime/readerKnowledgePacket';

test.use({ timezoneId: 'America/Chicago' });

for (const width of [1440, 440]) test(`Publisher access is available in Reader and General settings at ${width}px`, async ({page}, info) => {
  await page.setViewportSize({width,height:960});
  if (width === 440) await page.addInitScript(() => localStorage.setItem('ge-app-look','dark'));
  let modelCalls = 0, handoffChecks = 0;
  const preview = 'The publisher supplied this public description. ' + 'The synthetic preview reports available information. '.repeat(25);
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (/reader-summary|ai\/generate/.test(path)) modelCalls++;
    if (path.endsWith('/reader-bundle')) return route.fulfill({json:{blocked:true,parsed:{title:'NAB Opens Crystal Radio Awards Entry Window',content:preview,htmlContent:`<p>${preview}</p>`,siteName:'MarketWatch',sourceUrl:'https://www.marketwatch.com/story/fixture',extractionMethod:'publisher-preview-fallback',diagnostics:{accessRestricted:true,previewOrigin:'publisher-description'}},frame:{html:`<p>${preview}</p>`,text:preview,extractionMethod:'publisher-preview-fallback'}}});
    if (path.endsWith('/news/canonical/handoff')) { handoffChecks++; return route.fulfill({status:404,json:{error:'Fixture source withdrawn'}}); }
    return route.fulfill({status:503,json:{error:'Synthetic fixture only'}});
  });
  await page.goto('/tests/e2e/fixtures/article-reader.html?finance-preview&cached');
  const access = page.getByRole('link',{name:'Open MarketWatch in browser'});
  await expect(access).toBeVisible();
  await expect(access).toHaveAttribute('href','https://www.marketwatch.com/story/fixture');
  await expect(access).toHaveAttribute('target','_blank');
  await expect(access).toHaveAttribute('rel','noopener noreferrer');
  await expect(page.locator('.reader-article')).toContainText('The publisher supplied this public description.');
  await expect(page.locator('.reader-article')).not.toContainText('NAB member stations must submit online entries');
  await expect(page.getByRole('button',{name:'Analyze article',exact:true})).toHaveCount(0);
  await expect(page.getByText('Only a preview is available here. Open the publisher’s site or compare similar coverage.')).toBeVisible();
  const question = page.getByRole('textbox',{name:'Question about this article'});
  await question.fill('What changed?'); await question.press('Enter');
  await expect(page.locator('.reader-question-panel').getByRole('alert')).toContainText('unavailable in Unified Memory');
  await expect(question).toHaveValue('What changed?');
  expect(await page.evaluate(()=>(window as any).readerFixtureWindows().some((window:any)=>window.type==='intel-search'))).toBe(false);
  expect(handoffChecks).toBe(0);
  await access.focus(); await expect(access).toBeFocused();
  // Intercept the first navigation in the whole browser context: no live
  // publisher or account is contacted by this keyboard test.
  await page.context().route('https://www.marketwatch.com/**', route => route.abort());
  const [popup] = await Promise.all([page.waitForEvent('popup'), access.press('Enter')]);
  await popup.close();
  await page.getByRole('button',{name:'Article analysis settings'}).click();
  const settings = page.locator('.settings-workspace');
  const section = settings.getByRole('region',{name:'Publisher access'});
  await section.scrollIntoViewIfNeeded();
  await expect(section).toContainText('Reader may still show a preview');
  await expect(section.getByRole('link',{name:'Open MarketWatch'})).toHaveAttribute('href','https://www.marketwatch.com/');
  await expect(section.getByRole('link',{name:'Open Financial Times'})).toHaveAttribute('href','https://www.ft.com/');
  expect(await settings.evaluate(element=>element.scrollWidth>element.clientWidth+1)).toBe(false);
  expect(modelCalls).toBe(0);
  await page.screenshot({path:info.outputPath(`synthetic-publisher-access-${width}.png`)});
  // Switching from a fresh preview to a withdrawn citation drops the whole
  // former edition before any Intel Search action can be offered.
  await page.goto('/tests/e2e/fixtures/article-reader.html?finance-preview&cached');
  await expect(access).toBeVisible();
  await page.evaluate(()=>(window as any).readerFixtureReplace({canonicalArticleId:'withdrawn-article',canonicalRevisionId:'withdrawn-revision'}));
  await expect.poll(()=>handoffChecks).toBe(1);
  await expect(page.getByRole('alert')).toContainText('Fixture source withdrawn');
  await expect(page.getByRole('link',{name:'Open publisher page'})).toHaveAttribute('href','https://www.marketwatch.com/story/fixture');
  await expect(question).toHaveCount(0);
  await expect(page.locator('.reader-article')).toHaveCount(0);
  expect(await page.evaluate(()=>(window as any).readerFixtureWindows().some((window:any)=>window.type==='intel-search'))).toBe(false);
  expect(modelCalls).toBe(0);
});

for(const width of [1440,620])test('Reader saves a source and sends an exact passage without inference at '+width+'px',async({page},info)=>{
 let saves=0,runs=0;
 const quote='recognize outstanding community service efforts over the past year.';
 const reference={articleId:'fixture-article',revisionId:'fixture-revision'},namespace='large-reader-source-'+'a'.repeat(48);
 await page.setViewportSize({width,height:960});
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url());
  if(url.pathname.endsWith('/reader-bundle')){
    const title='NAB Opens Crystal Radio Awards Entry Window';
    const content='This verified edition was fetched after changing the Reader source. The awards '+quote+
      ' The application period starts in September. The review panel will announce the results at the conference. Applications close in October. '.repeat(4);
    return route.fulfill({json:{parsed:{title,content,htmlContent:'<p>'+content+'</p>',siteName:'Fixture News',sourceUrl:'https://example.test/article'}}});
  }
  if(url.pathname==='/api/news/canonical/reader-source'){if(url.searchParams.has('check')&&!saves)return route.fulfill({json:{saved:false}});saves++;return route.fulfill({json:{objectId:'fixture-object',sourceId:'fixture-source',namespace,sha256:'a'.repeat(64),characters:1300,replayed:saves>1}});}
  if(url.pathname==='/api/news/canonical/handoff'){
   const body=route.request().postDataJSON();
   return route.fulfill({json:{items:[{reference,objectId:'fixture-object',article:{id:'fixture',title:'NAB Opens Crystal Radio Awards Entry Window',source:'Fixture News',link:'https://example.test/article',canonicalArticleId:reference.articleId,canonicalRevisionId:reference.revisionId},...(body.passage?{passage:{...reference,text:body.passage.text,sourceId:'fixture-source',namespace,start:10,end:10+body.passage.text.length}}:{})}]}});
  }
  if(/\/(?:research\/(?:run|feed)|ai\/generate)$/.test(url.pathname))runs++;
  return route.fulfill({status:503,json:{error:'No model or external source in this fixture'}});
 });
 await page.goto('/tests/e2e/fixtures/article-reader.html');
 await expect(page.locator('.reader-article')).toContainText(quote);
 await page.evaluate(ref=>(window as any).readerFixtureReplace({canonicalArticleId:ref.articleId,canonicalRevisionId:ref.revisionId}),reference);
 await expect(page.locator('.reader-article')).toContainText('This verified edition was fetched');
 await page.getByRole('button',{name:'Save article',exact:true}).click();
 await expect(page.getByRole('button',{name:'Saved article',exact:true})).toBeVisible();
 await page.evaluate(text=>{
  const root=document.querySelector('.reader-article')!,walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let node:Node|null;
  while((node=walker.nextNode())){const at=node.textContent?.indexOf(text)??-1;if(at>=0){const range=document.createRange();range.setStart(node,at);range.setEnd(node,at+text.length);const selection=getSelection()!;selection.removeAllRanges();selection.addRange(range);document.dispatchEvent(new Event('selectionchange'));return;}}
  throw Error('Passage missing from parsed article');
 },quote);
 await page.getByRole('button',{name:'Send passage…'}).click();
 const dialog=page.getByRole('dialog',{name:'Send reporting'});
 await expect(dialog.locator('blockquote')).toContainText(quote);
 await expect(dialog.getByText('Open in Article Reader')).toHaveCount(0); // the Reader does not offer itself
 await dialog.getByRole('button',{name:/Send to Report Studio/}).click();
 await expect.poll(()=>page.evaluate(()=>(window as any).readerFixtureWindows().find((item:any)=>item.type==='report-studio')?.data?.context||'')).toContain(quote);
 const data=await page.evaluate(()=>(window as any).readerFixtureWindows().find((item:any)=>item.type==='report-studio')?.data);
 expect(data.evidenceNavigation.passage.namespace).toBe(namespace);expect(data.evidenceNavigation.passage.revisionId).toBe(reference.revisionId);
 expect(saves).toBe(2);expect(runs).toBe(0);
 const toolbar=await page.locator('.reader-toolbar').evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}));
 expect(toolbar.scroll).toBeLessThanOrEqual(toolbar.width+1);
 await page.screenshot({path:info.outputPath('reader-source-actions-'+width+'.png'),fullPage:true});
});

for (const width of [1440, 390]) test(`Article Reader glass layout and Intel toggle at ${width}px`, async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width, height: 960 });
  let release: (() => void) | undefined;
  const modelGate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort();
    if (url.pathname === '/api/config/keys') return route.fulfill({ json: { keys: [{ key: 'GEMINI_API_KEY', configured: true }] } });
    if (url.pathname === '/api/ai/status') return route.fulfill({ json: { providers: [{ provider: 'gemini', available: true, configured: true }] } });
    if (url.pathname === '/api/ai/generate') {
      await modelGate;
      return route.fulfill({ status: 503, json: { error: 'Synthetic provider unavailable' } }).catch(() => undefined);
    }
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: { error: 'Outside isolated Reader fixture' } });
    return route.continue();
  });
  await page.goto('/tests/e2e/fixtures/article-reader.html');
  await expect(page.getByText('Article Reader', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'NAB Opens Crystal Radio Awards Entry Window' })).toBeVisible();
  await expect(page.locator('.reader-toolbar')).toBeVisible();
  await expect(page.locator('.reader-publisher')).toContainText('Oct 1, 2026');
  await expect(page.getByRole('heading',{name:'Ask about this article',exact:true})).toBeVisible();
  await expect(page.getByRole('progressbar')).toHaveCount(0);
  await expect(page.getByLabel('Reader analysis model')).toHaveCount(0);
  await expect(page.getByText('ARTICLE READY',{exact:true})).toHaveCount(0);
  const companion=page.getByRole('complementary',{name:'Reader context and Intel'});
  await expect(companion.getByRole('textbox',{name:'Question about this article',exact:true})).toBeVisible();
  await page.evaluate(async()=>{await document.fonts.ready;await Promise.all(document.getAnimations().filter(animation=>animation.effect?.getTiming().iterations!==Infinity).map(animation=>animation.finished.catch(()=>{})));});
  const headingGap=await companion.evaluate(element=>element.querySelector('textarea')!.getBoundingClientRect().top-element.querySelector('h2')!.getBoundingClientRect().bottom);
  expect(headingGap).toBeLessThan(65);
  await expect(page.getByText('64%', { exact: true })).toHaveCount(0);
  await expect(page.getByText('News Reader Intel', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show Intel', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Collapse Reader Intel' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Hide AI analysis' })).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('button', { name: 'Hide AI analysis' }).click();
  await expect(page.getByRole('complementary', { name: 'Reader context and Intel' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show AI analysis' })).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('button', { name: 'Show AI analysis' }).click();
  await expect(page.getByRole('complementary', { name: 'Reader context and Intel' })).toHaveCount(1);
  const layout = await page.locator('.reader-columns').evaluate(el => ({ width: el.clientWidth, scroll: el.scrollWidth }));
  expect(layout.scroll).toBeLessThanOrEqual(layout.width + 1);
  await page.getByRole('button', { name: 'Page', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Page', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Read the entry rules' })).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(page.getByRole('button', { name: 'Video', exact: true })).toBeDisabled();
  await page.screenshot({ path: info.outputPath(`reader-glass-${width}.png`), fullPage: true });
  await companion.screenshot({path:info.outputPath(`synthetic-reader-companion-${width}.png`)});
  await companion.getByRole('textbox',{name:'Question about this article',exact:true}).fill('Which claims need more evidence?');
  await companion.screenshot({path:info.outputPath(`synthetic-reader-composer-focused-${width}.png`)});
  release?.();
  expect(errors).toEqual([]);
});


test('cached and pre-parsed publisher footers fall back to the actual feed preview',async({page},info)=>{
 await page.route('**/api/**',route=>route.fulfill({status:503,json:{error:'No live provider in this fixture'}}));
 await page.goto('/tests/e2e/fixtures/article-reader.html?cached&stale-footer');
 await expect(page.locator('.reader-columns')).not.toContainText('confidential news tip');
 await expect(page.getByText('Feed preview only.',{exact:false}).first()).toBeVisible();
 // Too short to summarize: the header says so and leads to other reports, instead of a button that can only refuse.
 await expect(page.getByText('The publisher shows only a short preview, too short to summarize. A question can also search the web.')).toBeVisible();
 await expect(page.getByRole('button',{name:'Analyze article',exact:true})).toHaveCount(0);
 if(process.env.GE_SHOTS)await page.screenshot({path:`${process.env.GE_SHOTS}/reader-preview.png`});
 await page.getByRole('button',{name:'Similar coverage',exact:true}).click();await expect(page.getByRole('tab',{name:'Similar coverage'})).toHaveAttribute('aria-selected','true');
 await page.getByRole('tab',{name:'AI analysis'}).click();
 await expect(page.getByText('Sign up for free newsletters',{exact:false})).toHaveCount(0);
 await page.screenshot({path:info.outputPath('synthetic-reader-stale-footer-refused.png')});
});

test('Article guide skips publisher promos and still navigates reporting', async ({page}, info) => {
  await page.route('**/api/**', route => route.fulfill({status:503,json:{error:'Outside isolated Reader fixture'}}));
  await page.goto('/tests/e2e/fixtures/article-reader.html?promo');
  const guide = page.getByRole('region', {name:'Article guide'});
  const firstPassage = guide.locator('.reader-guide-passages').getByRole('button').first();
  await expect(firstPassage).toHaveText(/The awards are open to NAB/, {timeout:5_000});
  await expect(guide).not.toContainText('Latest NewsPublished');
  await firstPassage.click();
  await expect(page.locator('.reader-guide-target')).toContainText('community service');
  await page.screenshot({path:info.outputPath('reader-reporting-passage.png')});
});

for (const width of [1440, 390]) test(`Reader aligns and scrolls the saved result at ${width}px, then clears it on withdrawal`, async ({page},info) => {
  await page.setViewportSize({width,height:760});
  const text = 'At 9:00 AM the Harbor council approved the repairs. This is the text used in the earlier analysis.';
  let reads = 0, providerCalls = 0, withdrawn = false;
  const analysis = {
    strategicImpact:['Historical inference.'],
    entityRadar:[{name:'Harbor council',type:'organization',description:'The local public authority.'}],
    chronology:[{time:'9:00 AM',event:'The council approved the repairs.'}],
    threatMatrix:{riskLevel:'UNKNOWN',primaryVector:'Not assessed.',secondaryRisks:[],mitigation:'Verify source.'},
    knowledge:normalizeKnowledgeExtractionPacket({
      synopsis:'Exact saved finding.',
      entities:[{localRef:'council',name:'Harbor council',type:'organization'}],
      events:[{localRef:'approval',label:'The council approved the repairs.',time:'9:00 AM'}],
    },
      {kind:'article',title:'Saved article',content:text,url:'https://example.test/article',modelRoute:'codex:gpt-6-luna'}),
    memoryRetention:{status:'retained',objectId:'saved-reader-receipt',analysisVersionId:'reader-version-fixture',sourceCount:1,reusedCount:1},
    execution:{effort:'medium'},
  };
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/connectors/research/reader-analysis/saved') {
      expect(url.searchParams.get('id')).toBe('saved-reader-receipt');
      expect(url.searchParams.get('analysisVersion')).toBe('reader-version-fixture');
      expect(url.searchParams.get('url')).toBe('https://example.test/article');
      expect(url.searchParams.get('sourceId')).toBe('receipt-source-v1');
      reads++;
      return withdrawn ? route.fulfill({status:404,json:{}}) : route.fulfill({json:{
        id:'saved-reader-receipt',sourceId:'receipt-source-v1',analysisVersion:'reader-version-fixture',text,analysis,
        title:'Saved article',publisher:'Harbor News',url:'https://example.test/article',
      }});
    }
    if (/reader-bundle|reader-summary|reader-analysis\/cache|\/ai\/generate/.test(url.pathname)) providerCalls++;
    return route.fulfill({status:503,json:{error:'Outside isolated saved Reader case'}});
  });
  await page.goto('/tests/e2e/fixtures/article-reader.html?saved-analysis');
  await expect(page.locator('.reader-columns')).toContainText(text);
  await expect(page.getByText('Historical inference.')).toBeVisible();
  const companion = page.getByRole('complementary',{name:'Reader context and Intel'});
  const synopsis = companion.getByText('Exact saved finding.',{exact:true});
  await synopsis.scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath(`saved-reader-result-${width}.png`)});
  const heading = companion.getByRole('heading',{name:'Summary & entities',exact:true});
  const entities = companion.getByRole('heading',{name:'Names in this article',exact:true});
  await expect(heading).toHaveCount(1);
  await expect(companion.getByRole('heading',{name:/^knowledge graph$/i})).toHaveCount(0);
  await expect(page.getByLabel('Reader analysis model')).toContainText('gpt-6-luna · medium');
  const headingBox = (await heading.boundingBox())!;
  const synopsisBox = (await synopsis.boundingBox())!;
  const entitiesBox = (await entities.boundingBox())!;
  expect(Math.abs(synopsisBox.x-headingBox.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(entitiesBox.x-headingBox.x)).toBeLessThanOrEqual(1);
  expect(synopsisBox.y-(headingBox.y+headingBox.height)).toBeGreaterThan(8);
  await expect(companion.getByRole('button',{name:'Article analysis settings'})).toHaveCount(1);
  await synopsis.hover();
  await page.mouse.wheel(0, 540);
  await expect(companion.getByText('The council approved the repairs.',{exact:true})).toBeInViewport();
  withdrawn = true;
  await page.evaluate(() => window.dispatchEvent(new Event('world-memory:invalidated')));
  await expect(page.getByText('This saved analysis or its source is no longer available.').first()).toBeVisible();
  await expect(page.locator('.reader-columns')).not.toContainText(text);
  await expect(page.getByText('Historical inference.')).toHaveCount(0);
  expect(reads).toBe(2);
  expect(providerCalls).toBe(0);
});

test('Article guide navigates real source passages and an explicit model choice reaches Intel Search without a run', async ({page},info) => {
  let runs = 0;
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/research/engines')) return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[
      {id:'reader-fast',name:'Fixture Fast',efforts:['low','high'],defaultEffort:'low'},
      {id:'reader-deep',name:'Fixture Deep',efforts:['low','high'],defaultEffort:'low'},
    ]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}}});
    if (/\/research\/(feed|run)/.test(path) || path === '/api/ai/generate') runs++;
    if (path.endsWith('/conversations') || path.endsWith('/projects')) return route.fulfill({json:{conversations:[],projects:[]}});
    return route.fulfill({status:503,json:{error:'Outside isolated Reader fixture'}});
  });
  await page.goto('/tests/e2e/fixtures/article-reader.html?handoff');
  const guide = page.getByRole('region',{name:'Article guide'});
  await guide.getByRole('searchbox',{name:'Find in this article'}).fill('deadline');
  await expect(guide.getByRole('status')).toHaveText('1 matching passage');
  await guide.getByRole('button',{name:/NAB member stations/}).click();
  await expect(page.locator('.reader-guide-target')).toContainText('Oct. 31');
  await expect(guide.getByRole('button',{name:/NAB member stations/})).toHaveAttribute('aria-pressed','true');
  await guide.getByRole('searchbox',{name:'Find in this article'}).fill('nothingmatches');
  await expect(guide).toContainText('No matching publisher passages');
  await guide.getByRole('searchbox',{name:'Find in this article'}).fill('');
  await page.getByRole('button',{name:'Model and reasoning picker'}).click();
  const picker=page.getByRole('dialog',{name:'Article research model'});
  await picker.getByRole('button',{name:'Choose model',exact:true}).click();
  await picker.getByRole('button',{name:'Fixture Deep',exact:true}).click();
  await chooseEffort(picker,'high');
  await picker.getByRole('button',{name:'Close picker'}).click();
  await expect(page.getByRole('button',{name:'Model and reasoning picker'})).toContainText('Fixture Deep · high');
  // The choice stays for the next article (26 Dec 2026: each opening went back to another model).
  await page.reload();await expect(page.getByRole('button',{name:'Model and reasoning picker'})).toContainText('Fixture Deep · high');
  await page.getByRole('textbox',{name:'Question about this article',exact:true}).fill('Which claims need more evidence?');
  await page.screenshot({path:info.outputPath('synthetic-reader-guide-and-choice.png')});
  await page.getByRole('button',{name:'Ask question',exact:true}).click();
  await expect(page.locator('.intel-search-foundation').getByRole('button',{name:'Model and reasoning picker'})).toContainText('Fixture Deep · high');
  await expect(page.locator('.intel-search-foundation textarea').last()).toHaveValue('Which claims need more evidence?');
  const handoff=await page.evaluate(()=>(window as any).readerFixtureWindows().find((window:any)=>window.type==='intel-search')?.data);
  expect(handoff.selection).toEqual({version:1,engine:'codex',model:'reader-deep',effort:'high'});
  expect(handoff.context.text).toContain('https://example.test/article');
  expect(handoff.context.text).toContain('NAB member stations');
  expect(runs).toBe(0);
});

test('Reader summary settings select Codex or Gemini; explicit analysis preserves source and cached provenance',async({page},info)=>{
 let summaries=0,request:any,apiCalls=0,saved:any=null;
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  // The server keeps the committed result; reopening reads it back canonically (F-093).
  if(path.endsWith('/reader-analysis/cache'))return route.fulfill({json:{analysis:saved}});
  if(path.endsWith('/reader-summary')){summaries++;request=route.request().postDataJSON();saved={strategicImpact:['Community-service awards may encourage local reporting; inference.'],entityRadar:[{name:'NAB',type:'organization',description:'Award organizer.'}],chronology:[{time:'October 31',event:'Entry deadline reported by the source.'}],threatMatrix:{riskLevel:'UNKNOWN',primaryVector:'Not assessed by this source.',secondaryRisks:[],mitigation:'Verify publisher rules.'},knowledge:normalizeKnowledgeExtractionPacket({synopsis:'Synthetic summary: NAB announced its awards entry window.'},{kind:'article',title:request.title,content:request.content,url:request.url,publisher:request.publisher,modelRoute:'codex:gpt-6-luna'})};return route.fulfill({json:saved});}
  if(path==='/api/ai/generate')apiCalls++;
  if(path.endsWith('/research/engines'))return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'gpt-6-luna',name:'GPT-6 Luna',efforts:['low','medium'],defaultEffort:'medium'},{id:'fixture-deep',name:'Fixture Deep',efforts:['low'],defaultEffort:'low'}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}}});
  return route.fulfill({status:503,json:{error:'Isolated summary fixture'}});
 });
 await page.goto('/tests/e2e/fixtures/article-reader.html');
 const analyze=page.getByRole('button',{name:'Analyze article',exact:true});await expect(analyze).toBeEnabled();expect(summaries).toBe(0);expect(apiCalls).toBe(0);
 await page.getByRole('button',{name:'Article analysis settings'}).click();
 const settings=page.locator('.settings-workspace');
 await expect(settings.getByRole('heading',{name:'Article summaries'})).toBeVisible();
 await settings.getByRole('combobox',{name:'Article summary provider'}).selectOption('gemini');
 await expect(settings).toContainText('Your API key is required');
 await settings.getByRole('combobox',{name:'Article summary provider'}).selectOption('codex');
 await expect(settings.getByRole('button',{name:'Model and reasoning picker'})).toContainText('GPT-6 Luna · medium');
 await settings.getByRole('button',{name:'Model and reasoning picker'}).click();
 const picker=page.getByRole('dialog',{name:'Article research model'});
 await picker.getByRole('button',{name:'Choose model',exact:true}).click();
 await picker.getByRole('button',{name:'Fixture Deep',exact:true}).click();
 await picker.getByRole('button',{name:'Choose model',exact:true}).click();
 await picker.getByRole('button',{name:'GPT-6 Luna',exact:true}).click();
 await picker.getByRole('button',{name:'Close picker'}).click();
 await page.screenshot({path:info.outputPath('synthetic-reader-summary-settings.png')});
 await settings.getByRole('button',{name:'Done',exact:true}).click();
 expect(summaries).toBe(0);await analyze.click();
 await expect(page.getByText('Synthetic summary: NAB announced its awards entry window.',{exact:true})).toBeVisible();
 await expect(page.getByLabel('Reader analysis model')).toContainText('Codex · gpt-6-luna');
 expect(summaries).toBe(1);expect(apiCalls).toBe(0);expect(request.model).toBe('gpt-6-luna');expect(request.effort).toBe('medium');expect(request.url).toBe('https://example.test/article');expect(request.content).toContain('NAB member stations must submit online entries');
 await page.screenshot({path:info.outputPath('synthetic-codex-reader-summary.png')});
 await page.reload();await expect(page.getByText('Synthetic summary: NAB announced its awards entry window.',{exact:true})).toBeVisible();expect(summaries).toBe(1);
});

for(const width of [1440,440])test(`Settings expose live API choices and distinguish optional matching at ${width}px`,async({page},info)=>{
 let generated=0;const posts:string[]=[];
 await page.route('**/api/**',route=>{
  // The saved-analysis check and Related in Memory (a word-lane search over retained records, no model run) are
  // reads sent as POST, not generations.
  const url=new URL(route.request().url());if(route.request().method()==='POST'&&!url.pathname.endsWith('/reader-analysis/cache')&&!/^\/api\/memory\/adapter\/[a-z-]+\/related$/.test(url.pathname)){generated++;posts.push(url.pathname);}
  if(url.pathname==='/api/config/keys')return route.fulfill({json:{keys:[{key:'GEMINI_API_KEY',configured:true}]}});
  if(url.pathname==='/api/ai/models')return route.fulfill({json:{provider:url.searchParams.get('provider'),models:[{id:'current-fixture',name:'Current text model'},{id:'alternate-fixture',name:'Alternate text model'}]}});
  if(url.pathname.endsWith('/research/engines'))return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'gpt-6-luna',name:'GPT-6-Luna',efforts:['low','medium','high'],defaultEffort:'medium'}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}}});
  return route.fulfill({status:503,json:{error:'Fixture only'}});
 });
 await page.setViewportSize({width,height:960});await page.goto('/tests/e2e/fixtures/article-reader.html');
 await page.getByRole('button',{name:'Article analysis settings'}).click();const settings=page.locator('.settings-workspace');
 await settings.getByRole('button',{name:'Model and reasoning picker'}).click();const reasoning=page.getByRole('dialog',{name:'Article research model'}).getByRole('group',{name:'Reasoning level'});
 await expect(reasoning).toBeVisible();await chooseEffort(reasoning,'high');await expectEffort(reasoning,'high');
 await page.screenshot({path:info.outputPath(`compact-reasoning-${width}-synthetic.png`)});await page.getByRole('dialog',{name:'Article research model'}).getByRole('button',{name:'Close picker'}).click();
 await settings.getByRole('tab',{name:'API providers',exact:true}).click();
 await expect(settings).not.toContainText('Gemini 3.5 Flash (Unified)');
 await settings.getByRole('button',{name:'gemini model',exact:true}).click();await page.getByRole('dialog',{name:'gemini models'}).getByRole('button',{name:/Current text model/}).click();
 await expect(settings.getByRole('button',{name:'gemini model',exact:true})).toContainText('Current text model');
 // F-087 retired the paid embedding enrichment, so no switch may imply it can be turned on.
 await expect(settings.getByRole('switch',{name:'API-assisted memory matching'})).toHaveCount(0);
 await page.screenshot({path:info.outputPath(`memory-setting-${width}-synthetic.png`)});
 const overflow=await settings.evaluate(element=>element.scrollWidth>element.clientWidth+1);expect(overflow).toBe(false);expect(generated,posts.join(', ')).toBe(0);
 await settings.getByRole('button',{name:'Done',exact:true}).click();
 await page.getByRole('button',{name:'Article analysis settings'}).click();await page.locator('.settings-workspace').getByRole('tab',{name:'API providers',exact:true}).click();
 await expect(page.getByRole('button',{name:'gemini model',exact:true})).toContainText('current-fixture');expect(generated).toBe(0);
});

for(const readOnly of [true,false])test('Selected Reader source expires without polling or a Memory event · '+(readOnly?'citation':'full'),async({page},info)=>{
  const reference={articleId:'edition',revisionId:'edition-first'};
  const sourceId='wm_news_reference',title='Port authority approves repairs to the east quay';
  const paragraph='The port authority voted on Tuesday to replace three damaged gates. Work will begin in April, with one berth staying open for scheduled cargo arrivals.';
  let checks=0;
  await page.setViewportSize({width:readOnly?440:1150,height:730});
  await page.clock.install({time:new Date('2026-12-29T10:00:00.000Z')});
  await page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/api/news/canonical/handoff'){
      checks++;
      return route.fulfill({json:{items:[{reference,objectId:'wmobj_example',readerSource:{id:sourceId,expiresAt:'2026-12-29T10:01:00.000Z'},
        article:{title,link:'https://example.test/article',contentSnippet:paragraph,source:'Harbor News',canonicalArticleId:reference.articleId,canonicalRevisionId:reference.revisionId}}]}});
    }
    if(path.endsWith('/reader-bundle'))return route.fulfill({json:{parsed:{title,siteName:'Harbor News',content:paragraph,htmlContent:'<p>'+paragraph+'</p>',sourceUrl:'https://example.test/article'}}});
    return route.fulfill({status:404,json:{}});
  });
  await page.goto('/tests/e2e/fixtures/article-reader.html');
  await page.evaluate(({reference,readOnly})=>(window as any).readerFixtureReplace({
    canonicalArticleId:reference.articleId,canonicalRevisionId:reference.revisionId,
    ...(readOnly?{readerAccess:'retained-display/v1'}:{}),title:'Untrusted launch heading',contentSnippet:'Caller supplied text',
  }),{reference,readOnly});
  await expect(page.locator('.reader-article')).toContainText(paragraph);
  await expect(page.locator('body')).not.toContainText('Caller supplied text');
  if(readOnly){
    await expect(page.getByRole('textbox',{name:'Question about this article'})).toHaveCount(0);
    await expect(page.locator('.reader-edition')).toContainText('Read only');
    expect(await page.locator('.article-reader').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    await page.evaluate(()=>document.fonts.ready);
    await page.screenshot({path:info.outputPath('retained-reader-small.png'),animations:'disabled'});
  }
  await page.evaluate(()=>{for(let n=0;n<30;n++)window.dispatchEvent(new CustomEvent('world-memory:invalidated',{
    detail:{type:'invalidated',version:1,at:Date.now(),scope:'sources',sourceIds:['wm_news_another_record']},
  }));});
  await page.clock.fastForward(25_000);
  await expect(page.locator('.reader-article')).toContainText(paragraph);
  expect(checks).toBe(1);
  await page.clock.fastForward(36_000);
  await expect(page.getByRole('alert')).toContainText('expired');
  await expect(page.locator('body')).not.toContainText(paragraph);
  await expect(page.locator('body')).not.toContainText('Untrusted launch heading');
  expect(checks).toBe(1);
});

test('A saved analysis and its publisher input both leave at expiry with no interval reads',async({page})=>{
  await page.clock.install({time:new Date('2026-12-29T10:00:00.000Z')});
  const text='The east quay opens at dawn after inspection.',finding='Earlier summary of the inspection.';
  let reads=0;
  await page.route('**/api/**', route=>{
    if(new URL(route.request().url()).pathname!=='/api/connectors/research/reader-analysis/saved')return route.fulfill({status:404,json:{}});
    reads++;
    return route.fulfill({json:{id:'saved-reader-receipt',sourceId:'receipt-source-v1',analysisVersion:'reader-version-fixture',
      expiresAt:'2026-12-29T10:01:00.000Z',text,title:'Quay reopening',publisher:'Harbor News',url:'https://example.test/article',
      analysis:{knowledge:normalizeKnowledgeExtractionPacket({synopsis:'Inspection completed.'},{
        kind:'article',title:'Quay reopening',content:text,url:'https://example.test/article',modelRoute:'codex:gpt-6-luna',
      }),strategicImpact:[finding],entityRadar:[],chronology:[],threatMatrix:{riskLevel:'UNKNOWN',primaryVector:'',secondaryRisks:[],mitigation:''},
        memoryRetention:{status:'retained',objectId:'saved-reader-receipt',analysisVersionId:'reader-version-fixture',sourceCount:1,reusedCount:1}}
    }});
  });
  await page.goto('/tests/e2e/fixtures/article-reader.html?saved-analysis');
  await expect(page.locator('.reader-columns')).toContainText(text);
  await expect(page.locator('.reader-columns')).toContainText(finding);
  await page.clock.fastForward(61_000);
  await expect(page.locator('.reader-columns')).toContainText('Access to this saved analysis has expired');
  await expect(page.locator('.reader-columns')).not.toContainText(text);
  await expect(page.locator('.reader-columns')).not.toContainText(finding);
  expect(reads).toBe(1);
});
