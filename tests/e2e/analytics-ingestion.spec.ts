import {test,expect} from '@playwright/test';
test('intake rejects oversized files before reading and recovers for a valid source',async({page})=>{
 await page.addInitScript(()=>{const original=File.prototype.arrayBuffer;(window as any).fixtureReads=0;File.prototype.arrayBuffer=function(){(window as any).fixtureReads++;return original.call(this);};});
 await page.goto('/tests/e2e/fixtures/analytics-intake.html');const input=page.locator('input[type=file]');await input.setInputFiles({name:'oversized.txt',mimeType:'text/plain',buffer:Buffer.alloc(6*1024*1024+1)});await expect(page.getByRole('alert')).toContainText('6 MiB');expect(await page.evaluate(()=>(window as any).fixtureReads)).toBe(0);
 await input.setInputFiles({name:'valid.txt',mimeType:'text/plain',buffer:Buffer.from('Retained source text.')});await expect(page.getByText('Retained source text.',{exact:true})).toBeVisible();expect(await page.evaluate(()=>(window as any).fixtureReads)).toBe(1);
});
test('invalid UTF-8 and unqualified binary formats never reach source creation',async({page})=>{
 let creates=0;await page.route('**/api/analytics/sources',route=>{if(route.request().method()==='POST')creates++;return route.continue();});await page.goto('/tests/e2e/fixtures/analytics-intake.html');const input=page.locator('input[type=file]');await input.setInputFiles({name:'invalid.txt',mimeType:'text/plain',buffer:Buffer.from([0xc3,0x28])});await expect(page.getByRole('alert')).toBeVisible();await input.setInputFiles({name:'unqualified.exe',mimeType:'application/octet-stream',buffer:Buffer.from('fixture executable')});await expect(page.getByRole('alert')).toContainText('qualified reader');expect(creates).toBe(0);
});
test('private intake cannot be read or changed through an agent credential',async({request})=>{
 for(const method of ['GET','POST']){const response=await request.fetch('/api/analytics/sources',{method,headers:{authorization:'Bearer gek_v1.fixture'}});expect(response.status()).toBe(403);expect(await response.json()).toEqual({error:'Operator source review required.'});}
});
