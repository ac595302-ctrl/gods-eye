import {test,expect} from '@playwright/test';
const path='/tests/e2e/fixtures/stock-memory-retry.html';
const receipt=(id:string)=>({sourceId:'source-'+id,snapshotId:id,instruments:[{symbol:'FIXTURE',objectId:'wmobj_fixture'}],graphRevision:1});
test('Retry save sends the same captured bytes without a provider/model request',async({page})=>{
 const bodies:string[]=[];let other=0;
 await page.route('**/api/**',route=>{if(!route.request().url().endsWith('/api/alco/market/workspace-memory')){other++;return route.abort();}bodies.push(route.request().postData()!);return bodies.length===1?route.fulfill({status:503,json:{error:'Offline fixture'}}):route.fulfill({json:receipt('snapshot-one')});});
 await page.goto(path);await expect(page.getByRole('button',{name:'Retry save'})).toBeVisible();await page.getByRole('button',{name:'Retry save'}).click();await expect(page.getByRole('status')).toContainText('Saved snapshot-one');expect(bodies).toHaveLength(2);expect(bodies[1]).toBe(bodies[0]);expect(other).toBe(0);await expect(page.getByRole('button',{name:'Retry save'})).toHaveCount(0);
});
test('a newer snapshot cancels the old request and cannot inherit its late receipt',async({page})=>{
 let release:(()=>void)|undefined;const bodies:string[]=[];
 await page.route('**/api/alco/market/workspace-memory',async route=>{const body=route.request().postData()!;bodies.push(body);if(JSON.parse(body).snapshot.version===1){await new Promise<void>(resolve=>release=resolve);await route.fulfill({json:receipt('obsolete')}).catch(()=>{});}else await route.fulfill({json:receipt('current')});});
 await page.goto(path);await expect.poll(()=>bodies.length).toBe(1);await page.getByRole('button',{name:'New snapshot'}).click();await expect(page.getByRole('status')).toContainText('Saved current');release!();await expect(page.getByRole('status')).not.toContainText('obsolete');expect(JSON.parse(bodies[1]).snapshot.version).toBe(2);
});
test('an invalid Memory receipt stays visibly unsaved and retryable',async({page})=>{
 let calls=0;await page.route('**/api/alco/market/workspace-memory',route=>{calls++;return route.fulfill({json:{sourceId:'source',snapshotId:'looks-saved-but-invalid',instruments:'wrong',graphRevision:-1}});});await page.goto(path);await expect(page.getByRole('status')).toContainText('Memory receipt unavailable');await expect(page.getByRole('button',{name:'Retry save'})).toBeVisible();expect(calls).toBe(1);
});

test('an unanswered save exits the pending state and can retry the same snapshot', async ({page}) => {
  const bodies: string[] = [];
  let release: () => void = () => {};
  await page.route('**/api/alco/market/workspace-memory', async route => {
    bodies.push(route.request().postData()!);
    if (bodies.length === 1) {
      await new Promise<void>(resolve => { release = resolve; });
      await route.fulfill({json:receipt('late')}).catch(() => {});
      return;
    }
    await route.fulfill({json:receipt('on-retry')});
  });
  try {
    await page.goto(path);
    await expect(page.getByRole('status')).toContainText('Saving context');
    await expect(page.getByRole('status')).toContainText('did not confirm', {timeout:20_000});
    await page.getByRole('button',{name:'Retry save'}).click();
    await expect(page.getByRole('status')).toContainText('Saved on-retry');
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toBe(bodies[1]);
  } finally {
    release();
  }
});
