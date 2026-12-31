import { expect, test, type Page } from '@playwright/test';
import { returnToLiveFeed } from './liveFeed';
import { openFeatureWindow } from './helpers/sidebarWindow';

const engines = { engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:['low']}]}], scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}} };
const chatId = '46b272bc-0341-4933-88c9-c4c89b717e6c';
const projectId = '053d9a60-b20b-4ef5-92da-12aaf9ac09bb';
const articles = Array.from({length:36},(_,i)=>({id:`bottleneck-${i}`,title:`Bottleneck fixture story ${i}`,source:'Fixture',link:`https://example.test/${i}`,image:'',pubDate:new Date().toISOString(),category:'WORLD',contentSnippet:'Detailed fixture reporting preserves complete words, media access and all source context during resizing. '.repeat(8)}));
async function fixture(page: Page, options: { read?: () => Promise<void>; failRead?: () => boolean; run?: () => Promise<void> } = {}) {
  let runCalls = 0, readCalls = 0;
  const chat = { id:chatId,projectId,title:'Saved investigation',summary:'',updatedAt:new Date().toISOString(),turns:[{id:'saved-turn',engine:'codex',model:'fixture',question:'Saved question',answer:'Restored evidence-based answer',state:'completed',traces:[],citations:[]}] };
  await page.route('**/api/**',async route=>{
    const url = new URL(route.request().url());
    if(url.pathname==='/api/news/feed') return route.fulfill({json:{articles,pagination:{page:0,pageSize:36,hasMore:false,imagesEnriched:true}}});
    if(url.pathname.endsWith('/feed/run')){runCalls++;await options.run?.();return route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({type:'completed',runId:'fixture',state:'completed',answer:'The transferred run completed without restarting.'})+'\n'});}
    if(url.pathname.endsWith('/conversations')) return route.fulfill({json:route.request().method()==='GET'?{projects:[{id:projectId,name:'Fixture',workspace:'Intel Search'}],conversations:[chat]}:{...chat,turns:[]}});
    if(url.pathname.endsWith('/goal'))return route.fulfill({json:{goal:null}});
    if(url.pathname.endsWith('/conversations/'+chatId)){readCalls++;await options.read?.();return route.fulfill(options.failRead?.()?{status:503,json:{error:'Temporary fixture outage'}}:{json:chat});}
    return route.fulfill({json:{...engines,sources:[],keys:[],providers:[],items:[],servers:[],tools:[],automations:[],text:'',enabled:false}});
  });
  return {runs:()=>runCalls,reads:()=>readCalls};
}

test('saved Intel chat never paints the new-investigation splash while restoration is pending',async({page})=>{
  let release!:()=>void;const gate=new Promise<void>(resolve=>release=resolve);
  await fixture(page,{read:()=>gate});
  await page.addInitScript(id=>localStorage.setItem('intel-search-last-research-chat',id),chatId);
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  await expect(page.getByRole('status',{name:'Restoring saved conversation'})).toBeVisible();
  await expect(page.getByText('What do you want to find out?',{exact:true})).toHaveCount(0);
  await expect(page.getByLabel('Investigation starters')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Run research',exact:true})).toBeDisabled();
  await page.getByLabel('Research question').fill('Retain my draft during restoration');release();
  await expect(page.locator('.research-turn')).toContainText('Restored evidence-based answer');
  await expect(page.getByLabel('Research question')).toHaveValue('Retain my draft during restoration');
});

test('transient saved-chat read failure retains identity and has a working retry',async({page})=>{
  let failed=true; const state=await fixture(page,{failRead:()=>failed});
  await page.addInitScript(id=>localStorage.setItem('intel-search-last-research-chat',id),chatId);
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  await expect(page.getByRole('button',{name:'Retry conversation',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>localStorage.getItem('intel-search-last-research-chat'))).toBe(chatId);
  failed=false;await page.getByRole('button',{name:'Retry conversation',exact:true}).click();
  await expect(page.locator('.research-turn')).toContainText('Restored evidence-based answer');expect(state.reads()).toBe(2);
});

test('Global Feed transfers one live DOM/chat owner and releases it when actually closed',async({page},info)=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  let release!:()=>void;const gate=new Promise<void>(resolve=>release=resolve);const state=await fixture(page,{run:()=>gate});
  await returnToLiveFeed(page);await expect(page.locator('.global-article-card')).toHaveCount(36);
  await page.evaluate(()=>{(window as any).originalFeed=document.querySelector('[data-global-feed-owner]');(window as any).originalCard=document.querySelector('.global-article-card');});
  await page.getByLabel(`Ask Feed about ${articles[0].title}`,{exact:true}).click();
  await page.getByLabel('Research question').fill('Preserve this running investigation');await page.getByRole('button',{name:'Run research',exact:true}).click();
  await expect(page.getByRole('button',{name:'Stop run',exact:true})).toBeVisible();
  for(let cycle=0;cycle<2;cycle++){
    await openFeatureWindow(page, 'global-feed');
    const host=page.locator('[data-window-app="global-feed"]');await expect(host.getByRole('button',{name:'Stop run',exact:true})).toBeVisible();
    await expect(host.locator('[data-global-feed-owner]')).toHaveCount(1);
    expect(await page.evaluate(()=>document.querySelector('.global-article-card')===(window as any).originalCard)).toBe(true);
    await host.getByRole('button',{name:/^Close /}).click();await expect(page.getByRole('button',{name:'Stop run',exact:true})).toBeVisible();
    expect(await page.evaluate(()=>document.querySelector('[data-global-feed-owner]')===(window as any).originalFeed)).toBe(true);
  }
  release();await expect(page.locator('.research-outcome-completed')).toBeVisible();expect(state.runs()).toBe(1);
  await page.screenshot({path:info.outputPath('global-feed-transferred.png')});
  await page.getByTestId('sidebar-nav-notepad').click();await expect(page.locator('[data-global-feed-owner]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('caption fitting is coalesced during resizing and exact complete-word captions return at rest',async({page})=>{
  await fixture(page);await returnToLiveFeed(page);await expect(page.locator('.global-article-card')).toHaveCount(36);
  await openFeatureWindow(page, 'global-feed');
  const host=page.locator('[data-window-app="global-feed"]');await expect(host.locator('.global-article-card')).toHaveCount(36);await page.waitForTimeout(500);
  await page.evaluate(()=>{(window as any).fitProbes=0;(window as any).fitObserver=new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes)if(node instanceof Element&&node.matches('[data-caption-probe]'))(window as any).fitProbes++;});const probeRoot=document.querySelector('[data-caption-probe-host]')?.shadowRoot;if(!probeRoot)throw new Error('caption probe host missing');(window as any).fitObserver.observe(probeRoot,{childList:true});});
  const box=(await host.boundingBox())!;await page.mouse.move(box.x+box.width-2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width-180,box.y+box.height/2,{steps:24});await page.mouse.up();await page.waitForTimeout(350);
  const probes=await page.evaluate(()=>{(window as any).fitObserver.disconnect();return (window as any).fitProbes;});expect(probes).toBeLessThan(200);
  const captions=await host.locator('.global-article-caption').allTextContents();expect(captions.length).toBe(36);expect(captions.every(text=>text.length>20)).toBe(true);
});

test('a warmed route does not mount a fake module-loading screen on return',async({page})=>{
  await fixture(page);await returnToLiveFeed(page);await expect(page.locator('.global-article-card')).toHaveCount(36);
  await page.getByTestId('sidebar-nav-notepad').click();await expect(page.locator('[data-global-feed-owner]')).toHaveCount(0);
  await page.evaluate(()=>{(window as any).loadingMounts=0;(window as any).loadingObserver=new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes)if(node instanceof Element&&(node.matches('[role="status"]')||node.querySelector('[role="status"]'))&&node.textContent?.includes('Opening…'))(window as any).loadingMounts++;});(window as any).loadingObserver.observe(document.body,{childList:true,subtree:true});});
  await page.getByTestId('sidebar-nav-global-feed').click();await expect(page.locator('.global-article-card')).toHaveCount(36);
  expect(await page.evaluate(()=>{(window as any).loadingObserver.disconnect();return (window as any).loadingMounts;})).toBe(0);
});
