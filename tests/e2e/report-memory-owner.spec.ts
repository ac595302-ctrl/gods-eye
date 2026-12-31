import {test,expect,type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';

const key='gods-eye:report-studio:v1';

async function save(page:Page,report:{id:string;title:string;answer:string;updatedAt:number},prior:number|null){
  return page.evaluate(async({report,prior})=>{
    const path='/src/features/report-studio/runtime/reportStore.ts';
    const {useReportStudioStore}=await import(/* @vite-ignore */ path);
    const store=useReportStudioStore.getState();
    const edition={version:1,createdAt:1740000000000,question:'What changed at the harbor?',citations:[],...report};
    store.save(edition,prior);
    return store.retryMemory(edition);
  },{report,prior});
}

test('Studio protects later edits and releases a retained report when a second host withdraws it',async({page})=>{
  const id=randomUUID();
  let sent=0;
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(!['127.0.0.1','localhost'].includes(url.hostname))return route.abort();
    if(url.pathname.endsWith('/feed/run')){sent++;return route.abort();}
    if(url.pathname.startsWith('/api/connectors/research/'))return route.fulfill({json:{engines:[],projects:[],conversations:[]}});
    return route.continue();
  });
  await page.goto('/dashboard/report-studio');
  await page.locator('.studio-tab-panel').first().waitFor();
  const first={id,title:'Harbor access | shift handover',answer:'## Dock access\n\nThe eastern pier was closed during inspection.',updatedAt:Date.now()};
  const second={...first,answer:'## Access restored\n\nThe eastern pier reopened at noon after inspection.\n\n## Next shift\n\nCheck the dredging schedule before dispatching the next vessel.',updatedAt:first.updatedAt+1};
  const status=async()=>{
    const result=await page.request.post('/api/world-memory/studio/status',{data:{reportId:id}});
    expect(result.ok()).toBeTruthy();
    return result.json();
  };
  expect(await save(page,first,null)).toMatchObject({state:'committed'});
  const a=await status();
  expect(a).toMatchObject({state:'available',sourceId:'wm_app_data_files_report-studio-'+id});
  const old=await page.evaluate(k=>localStorage.getItem(k)!,key);
  expect(await save(page,second,first.updatedAt)).toMatchObject({state:'committed'});
  const b=await status();
  expect(b.recordId).toBe(a.recordId);
  expect(b.pin).not.toBe(a.pin);
  // Simulate another client returning with its old but genuine receipt.
  await page.evaluate(({k,old})=>localStorage.setItem(k,old),{k:key,old});
  await page.reload();
  await page.locator('.studio-tab-panel').first().waitFor();
  const stale={...first,answer:'Older unsynchronized device edit.',updatedAt:second.updatedAt+1};
  expect(await save(page,stale,first.updatedAt)).toMatchObject({state:'unconfirmed'});
  expect((await status()).pin).toBe(b.pin);
  expect(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)!).state.reports[0].answer,key)).toBe(stale.answer);
  await page.evaluate(({key,id})=>{
    localStorage.removeItem(key);
    sessionStorage.setItem('gods-eye:place:report-studio:tabs',JSON.stringify({open:[{reportId:id,title:'Saved report'}],active:0}));
  },{key,id});
  await page.reload();
  await page.bringToFront();
  const saved=page.getByText('The eastern pier reopened at noon after inspection.',{exact:true});
  await expect(saved).toBeVisible({timeout:12000});
  await expect(page.getByRole('button',{name:'Open in Unified Files'})).toBeVisible();
  await expect(page.locator('.studio-share-toggle')).toHaveCount(0);
  await expect(page.locator('.studio-compose')).toHaveCount(0);
  expect(await page.evaluate(k=>localStorage.getItem(k),key)).toBeNull();
  if(process.env.GE_SHOTS)await page.screenshot({path:process.env.GE_SHOTS+'/studio-saved-edition.png'});
  await page.setViewportSize({width:780,height:660});
  await expect(saved).toBeVisible();
  const banner=page.locator('.studio-saved-state');
  await expect(banner).toBeVisible();
  const reading=await banner.evaluate(el=>{
    const title=el.querySelector('span')!.getBoundingClientRect();
    const action=el.querySelector('button')!.getBoundingClientRect();
    return {overlap:title.bottom>action.top&&title.right>action.left,clipped:el.scrollWidth>el.clientWidth+1||el.scrollHeight>el.clientHeight+1};
  });
  expect(reading).toEqual({overlap:false,clipped:false});
  if(process.env.GE_SHOTS)await page.screenshot({path:process.env.GE_SHOTS+'/studio-saved-narrow.png'});
  const removed=await page.request.post('/api/world-memory/saved-records/trash',{data:{objectIds:[b.recordId],confirm:true}});
  expect(removed.ok()).toBeTruthy();
  await page.evaluate(()=>window.dispatchEvent(new Event('world-memory:invalidated')));
  await expect(saved).toHaveCount(0);
  const retry=page.getByRole('button',{name:'Retry report'});
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(retry).toBeVisible();
  await expect(saved).toHaveCount(0);
  expect(sent).toBe(0);
});
