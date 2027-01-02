import { expect, test } from '@playwright/test';
const body = Array.from({ length: 6 }, (_, i) => `Publisher paragraph ${i}: original reporting includes verified observations and source links, followed by the complete closing statement.`).join('\n\n');
const parsed = { title: 'NAB Opens Crystal Radio Awards Entry Window', content: body, htmlContent: '<figure><img src="https://cdn.example.com/reader-figure.svg" alt="Original news image"><figcaption>Original image caption.</figcaption></figure>' + body.split('\n\n').map(p => '<p>' + p + '</p>').join(''), excerpt: body.slice(0, 180), byline: 'Fixture News', siteName: 'Fixture News', length: body.length, extractionMethod: 'readability' };

for(const width of [1440,390])test(`Explicit Reader retry preserves the preview and hands recovered evidence to Intel at ${width}px`,async({page},info)=>{
 await page.setViewportSize({width,height:1000});
 let calls=0,models=0;let release!:()=>void;
 const gate=new Promise<void>(resolve=>{release=resolve;});
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.hostname==='cdn.example.com')return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="220"><rect width="800" height="220" fill="#0e2638"/><text x="30" y="115" fill="#bfd6e6" font-size="22">Synthetic publisher image</text></svg>'});
  if(!['127.0.0.1','localhost'].includes(url.hostname))return route.abort();
  if(url.pathname==='/api/news/reader-bundle'){
   calls++;
   if(calls===1)return route.fulfill({json:{blocked:true,parsed:{...parsed,content:'Retained publisher preview.',htmlContent:'<p>Retained publisher preview.</p>',extractionMethod:'fallback'},frame:{title:parsed.title,html:'<p>Retained publisher preview.</p>',text:'Retained publisher preview.'}}});
   expect(route.request().postDataJSON().refresh).toBe(true);
   if(width===390&&calls===2)return route.fulfill({status:503,json:{error:'Synthetic connection interruption'}});
   await gate;return route.fulfill({json:{blocked:false,parsed,frame:{title:parsed.title,url:'https://example.test/article',html:parsed.htmlContent,text:body,extractionMethod:'readability'}}});
  }
  if(url.pathname.startsWith('/api/')){if(url.pathname.startsWith('/api/ai/'))models++;return route.fulfill({status:503,json:{error:'Isolated fixture'}});}
  return route.continue();
 });
 await page.goto('/tests/e2e/fixtures/article-reader.html?publisher');
 const retry=page.getByRole('button',{name:'Retry article',exact:true});
 await expect(retry).toBeEnabled();await expect(page.locator('.prose')).toContainText('Retained publisher preview.');
 await expect(page.getByText('This is a preview: the publisher’s full text could not be read.',{exact:true})).toBeVisible();
 await page.screenshot({path:info.outputPath('synthetic-reader-retry-preview.png')});
 await page.getByRole('textbox',{name:'Question about this article',exact:true}).fill('Which observations support the closing statement?');
 if(width===390){
  await retry.click();await expect(retry).toBeEnabled();
  await expect(page.getByText('Still a preview: the publisher’s full text could not be read.',{exact:true})).toBeVisible();
  await expect(page.locator('.prose')).toContainText('Retained publisher preview.');
 }
 await retry.click();await expect(retry).toBeDisabled();await expect(page.locator('.prose')).toContainText('Retained publisher preview.');
 await expect(page.getByText('Checking publisher…',{exact:true})).toBeVisible();
 release();
 await expect(page.locator('.prose')).toContainText('Publisher paragraph 5');await expect(retry).toHaveCount(0);
 await expect(page.getByRole('textbox',{name:'Question about this article',exact:true})).toHaveValue('Which observations support the closing statement?');
 await page.getByRole('button',{name:'Page',exact:true}).click();await expect(page.frameLocator('iframe').getByText('Publisher paragraph 5:',{exact:false})).toBeVisible();
 await page.getByRole('button',{name:'Text',exact:true}).click();
 const layout=await page.locator('.reader-columns').evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}));expect(layout.scroll).toBeLessThanOrEqual(layout.width+1);
 await page.screenshot({path:info.outputPath('synthetic-reader-retry-recovered.png')});
 if(width===390)await page.getByRole('textbox',{name:'Question about this article',exact:true}).press('Enter');
 else await page.getByRole('button',{name:'Ask question',exact:true}).click();
 // The Reader first asks for the article's canonical record, then opens Intel Search.
 const opened=()=>page.evaluate(()=>(window as any).readerFixtureWindows().find((w:any)=>w.type==='intel-search')?.data);
 await expect.poll(async()=>!!await opened(),{timeout:15000}).toBe(true);const handoff=await opened();
 expect(handoff.context.text).toContain('Publisher paragraph 5');expect(handoff.context.text).not.toContain('Retained publisher preview.');
 expect(calls).toBe(width===390?3:2);expect(models).toBe(0);
});
for (const cached of [false, true]) test(`Publisher body/media replace the preview without automatic provider analysis (cached=${cached})`, async ({ page }, info) => {
  let modelCalls = 0, bundleCalls = 0;
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.hostname === 'cdn.example.com') return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="220"><rect width="800" height="220" fill="#0e2638"/><text x="35" y="120" fill="#bfd6e6" font-size="24">Synthetic publisher image · uncropped</text></svg>' });
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort();
    if (url.pathname === '/api/news/reader-bundle') { bundleCalls++; return route.fulfill({ json: { parsed, frame: { title: parsed.title, url: 'https://example.test/article', html: parsed.htmlContent, text: body, extractionMethod: 'readability' } } }); }
    if (url.pathname === '/api/config/keys') return route.fulfill({ json: { keys: [{ key: 'GEMINI_API_KEY', configured: true }] } });
    if (url.pathname === '/api/ai/status') return route.fulfill({ json: { providers: [{ provider: 'gemini', available: true, configured: true }] } });
    if (url.pathname === '/api/ai/generate') { modelCalls++; await gate; return route.fulfill({ status: 503, json: { error: 'Synthetic offline model' } }).catch(() => undefined); }
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: { error: 'Isolated fixture only' } });
    return route.continue();
  });
  await page.goto('/tests/e2e/fixtures/article-reader.html?publisher' + (cached ? '&cached' : ''));
  await expect(page.locator('.prose')).toContainText('Publisher paragraph 5');
  await expect(page.locator('.prose')).not.toContainText('Feed preview only.');
  const image = page.getByRole('img', { name: 'Original news image' });
  await expect(image).toHaveAttribute('src', 'https://cdn.example.com/reader-figure.svg');
  await expect(image).toHaveAttribute('referrerpolicy', 'no-referrer');
  expect(await image.evaluate(el => ({ fit: getComputedStyle(el).objectFit, height: el.getAttribute('height') }))).toEqual({ fit: 'contain', height: null });
  await expect(page.getByText('Original image caption.', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading',{name:'Ask about this article',exact:true})).toBeVisible();
  expect(modelCalls).toBe(0);
  await expect(page.getByLabel('Reader analysis model')).toHaveCount(0);
  expect(bundleCalls).toBe(1);
  if (cached) await expect(page.getByText('Cached impact one', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('publisher-media-preserved.png') });
  release();
});
// F-093: offline, the cached publisher text stays readable, but a local summary is not
// shown as saved analysis without canonical Memory; the Reader says it could not check.
test('Cached full article survives an offline bundle refresh without a local analysis authority', async ({ page }) => {
  let modelCalls = 0;
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort();
    if (url.pathname === '/api/ai/generate') modelCalls++;
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: { error: 'Offline fixture' } });
    return route.continue();
  });
  await page.goto('/tests/e2e/fixtures/article-reader.html?publisher&cached');
  await expect(page.locator('.prose')).toContainText('Stations can review the entry rules');
  await expect(page.getByText('Saved analysis could not be checked.', { exact: false })).toBeVisible();
  await expect(page.getByText('Cached impact one', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('progressbar')).toHaveCount(0);
  expect(modelCalls).toBe(0);
});
for (const byline of ['By —', 'Kristin M. Hall, Associated Press; Kim Chandler, Associated Press']) test(`Reader author attribution does not render a placeholder (${byline})`, async ({ page }) => {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort();
    if (url.pathname === '/api/news/reader-bundle') return route.fulfill({json:{parsed:{...parsed,byline},frame:null}});
    if (url.pathname.startsWith('/api/')) return route.fulfill({status:503,json:{error:'Isolated author fixture'}});
    return route.continue();
  });
  await page.goto('/tests/e2e/fixtures/article-reader.html?publisher');
  await expect(page.locator('.prose')).toContainText('Publisher paragraph 5');
  if (byline === 'By —') await expect(page.locator('.reader-article-byline')).toHaveCount(0);
  else await expect(page.locator('.reader-article-byline')).toHaveText(byline);
});


test('public Reader analysis opens native Intel explicitly with bounded source context and no provider fallback',async({page})=>{
 let providerCalls=0; const memoryPosts: {path:string;body:any}[]=[];
 await page.route('**/api/**',route=>{const url=new URL(route.request().url());if(url.pathname.startsWith('/api/ai/'))providerCalls++;if(/world-memory|canonical|ingest/.test(url.pathname)&&route.request().method()==='POST')memoryPosts.push({path:url.pathname,body:route.request().postDataJSON()});if(url.pathname==='/api/world-memory/storage/protect')return route.fulfill({status:204});return route.fulfill({status:503,json:{error:'No provider or canonical request permitted in this fixture'}});});
 await page.goto('/tests/e2e/fixtures/article-reader.html');
 await expect(page.getByRole('heading',{name:'Ask about this article',exact:true})).toBeVisible();await expect(page.getByText('The analysis did not run',{exact:true})).toHaveCount(0);
 // Opening a public article protects its existing retention key, without admitting a source.
 await expect.poll(()=>memoryPosts.length).toBe(1);
 expect(memoryPosts[0].path).toBe('/api/world-memory/storage/protect');
 expect(memoryPosts[0].body).toEqual({items:[{urlKey:expect.stringMatching(/^[0-9a-f]{64}$/)}]});
 await page.getByRole('textbox',{name:'Question about this article',exact:true}).fill('Which source observations support this report?');await page.getByRole('button',{name:'Ask question',exact:true}).click();
 // The Reader first asks for the article's canonical record, then opens Intel Search.
 const opened=()=>page.evaluate(()=>(window as any).readerFixtureWindows().find((w:any)=>w.type==='intel-search')?.data);
 await expect.poll(async()=>!!await opened(),{timeout:15000}).toBe(true);const handoff=await opened();
 expect(handoff.question).toBe('Which source observations support this report?');expect(handoff.context.label).toBe(parsed.title);expect(handoff.context.text).toContain('https://example.test/article');expect(handoff.context.text.length).toBeLessThanOrEqual(3000);
 expect(providerCalls).toBe(0);expect(memoryPosts).toHaveLength(1);
});


test('a rolling publisher page keeps the originating retained title visible without rewriting it',async({page})=>{
 await page.route('**/api/**',route=>new URL(route.request().url()).pathname==='/api/news/reader-bundle'?route.fulfill({json:{parsed:{...parsed,title:'Current publisher page headline'},frame:null}}):route.fulfill({status:503,json:{error:'Isolated source-context fixture'}}));
 await page.goto('/tests/e2e/fixtures/article-reader.html?publisher');
 await expect(page.getByRole('heading',{name:'Current publisher page headline',exact:true})).toBeVisible();
 await expect(page.locator('.reader-retained-origin')).toContainText('Opened from');await expect(page.locator('.reader-retained-origin')).toContainText(parsed.title);
 expect(await page.evaluate(()=>(window as any).readerFixtureWindows().find((w:any)=>w.type==='reader').data.title)).toBe(parsed.title);
});

test('Page keeps the secure snapshot spacious and the feed image optional with Lens', async ({ page }) => {
 await page.setViewportSize({width:1440,height:1000});
 await page.route('**/*', route => {
  const url = new URL(route.request().url());
  if (url.hostname === 'cdn.example.com') return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="navy"/></svg>'});
  if (!['127.0.0.1','localhost'].includes(url.hostname)) return route.abort();
  if (url.pathname === '/api/news/reader-bundle') return route.fulfill({json:{parsed:{...parsed,htmlContent:body.split('\n\n').map(p=>`<p>${p}</p>`).join('')},frame:{title:parsed.title,url:'https://example.test/article',html:body.split('\n\n').map(p=>`<p>${p}</p>`).join(''),text:body,extractionMethod:'readability'}}});
  if (url.pathname.startsWith('/api/')) return route.fulfill({status:503,json:{error:'Isolated fixture'}});
  return route.continue();
 });
 await page.goto('/tests/e2e/fixtures/article-reader.html?publisher&feed-image');
 await expect(page.locator('.prose')).toContainText('Publisher paragraph 5');
 await page.getByRole('button',{name:'Page',exact:true}).click();
 const frame=page.locator('iframe[title="Secure source iframe"]');
 await expect(frame).toBeVisible();
 const layout=await frame.evaluate(el=>({frame:el.getBoundingClientRect().height,column:el.closest('.reader-article')!.getBoundingClientRect().height,overflow:getComputedStyle(el.closest('.reader-article')!).overflowY}));
 expect(layout.frame).toBeGreaterThan(layout.column*.65);expect(layout.overflow).toBe('hidden');
 await expect(page.locator('.reader-page-preview')).not.toHaveAttribute('open','');
 await page.getByText('Feed preview image',{exact:true}).click();
 await expect(page.getByRole('button',{name:'Look up in Lens'})).toBeVisible();
 await page.getByRole('button',{name:'Look up in Lens'}).click();
 expect(await page.evaluate(()=>(window as any).readerFixtureWindows().some((w:any)=>w.type==='lens'))).toBe(true);
});

test('a hung publisher releases retry and preserves the social-link preview', async ({page}) => {
 let calls=0;
 await page.route('**/*', async route => {
  const url=new URL(route.request().url());
  if (!['127.0.0.1','localhost'].includes(url.hostname)) return route.abort();
  if(url.pathname==='/api/news/reader-bundle') {
   calls++;
   if(calls===1) { await new Promise(resolve=>setTimeout(resolve,10_000)); return route.abort().catch(()=>{}); }
   expect(route.request().postDataJSON().refresh).toBe(true);
   return route.fulfill({json:{parsed,frame:{title:parsed.title,url:'https://example.test/article',html:parsed.htmlContent,text:body,extractionMethod:'readability'}}});
  }
  if(url.pathname.startsWith('/api/')) return route.fulfill({status:503,json:{error:'Isolated fixture'}});
  return route.continue();
 });
 await page.goto('/tests/e2e/fixtures/article-reader.html?publisher&social-link');
 const retry=page.getByRole('button',{name:'Retry article',exact:true});
 await expect(page.locator('.prose')).toContainText('No preview text was supplied.');
 await expect(page.getByRole('heading',{name:parsed.title})).toBeVisible();
 await expect(page.getByText('Checking publisher…',{exact:true})).toBeVisible();
 await expect(page.getByText('The full article text could not be extracted',{exact:false})).toHaveCount(0);
 await expect(retry).toBeEnabled({timeout:12_000});
 await retry.click();
 await expect(page.locator('.prose')).toContainText('Publisher paragraph 5');
 expect(calls).toBe(2);
});

test('retry supersedes a stalled secondary snapshot without losing the preview', async ({page}) => {
 let bundleCalls=0,frameCalls=0;
 await page.route('**/*', async route => {
  const url=new URL(route.request().url());
  if (!['127.0.0.1','localhost'].includes(url.hostname)) return route.abort();
  if(url.pathname==='/api/news/reader-bundle') {
   bundleCalls++;
   if(bundleCalls===1) return route.fulfill({json:{parsed:{...parsed,content:'The source supplied this short preview.',htmlContent:'<p>The source supplied this short preview.</p>',extractionMethod:'fallback'}}});
   expect(route.request().postDataJSON().refresh).toBe(true);
   return route.fulfill({json:{parsed,frame:{title:parsed.title,url:'https://example.test/article',html:parsed.htmlContent,text:body,extractionMethod:'readability'}}});
  }
  if(url.pathname==='/api/news/source-frame') { frameCalls++; await new Promise(resolve=>setTimeout(resolve,5000)); return route.fulfill({json:{title:'Stale snapshot',html:'<p>Stale snapshot</p>',text:'Stale snapshot'}}).catch(()=>{}); }
  if(url.pathname.startsWith('/api/'))return route.fulfill({status:503,json:{error:'Isolated fixture'}});
  return route.continue();
 });
 await page.goto('/tests/e2e/fixtures/article-reader.html?publisher');
 const retry=page.getByRole('button',{name:'Retry article',exact:true});
 await expect(retry).toBeEnabled();
 await expect.poll(()=>frameCalls).toBe(1);
 await expect(page.locator('.prose')).toContainText('The source supplied this short preview.');
 await retry.click();
 await expect(page.locator('.prose')).toContainText('Publisher paragraph 5');
 await page.waitForTimeout(5500);
 await expect(page.locator('.prose')).toContainText('Publisher paragraph 5');
 await expect(page.getByRole('heading',{name:'Stale snapshot'})).toHaveCount(0);
 expect(bundleCalls).toBe(2);
});
