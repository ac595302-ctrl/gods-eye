import {test,expect} from '@playwright/test';
test('account catalog loads only on open and retired discoveries cannot contaminate a reopened menu or engine',async({page})=>{
 const chunks:string[]=[],errors:string[]=[];page.on('request',r=>{if(/ResearchAccountExtensions-.*\.js/.test(r.url()))chunks.push(r.url());});page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/tests/e2e/fixtures/research-add.html');expect(chunks).toHaveLength(0);
 const open=page.getByRole('button',{name:'Add files and harness features'});await open.click();await expect(page.getByRole('button',{name:'Discover account extensions',exact:true})).toBeVisible();expect(chunks.length).toBeGreaterThan(0);
 expect(await page.evaluate(()=>(window as any).extensionsFixture.calls.length)).toBe(0);
 await page.getByRole('button',{name:'Discover account extensions',exact:true}).click();await expect(page.getByRole('status')).toContainText('Reading native extension');
 await open.click();expect(await page.evaluate(()=>(window as any).extensionsFixture.calls[0].signal.aborted)).toBe(true);
 await open.click();await expect(page.getByRole('button',{name:'Discover account extensions',exact:true})).toBeVisible();await page.evaluate(()=>(window as any).extensionsFixture.resolve(0,'Retired synthetic result'));await expect(page.getByText('Retired synthetic result')).toHaveCount(0);
 await page.getByRole('button',{name:'Discover account extensions',exact:true}).click();await page.evaluate(()=>(window as any).extensionsFixture.resolve(1,'Current synthetic result'));await expect(page.getByText('Current synthetic result',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Change fixture engine'}).click();await open.click();await expect(page.getByRole('button',{name:'Discover account extensions',exact:true})).toBeVisible();await expect(page.getByText('Current synthetic result')).toHaveCount(0);expect(await page.evaluate(()=>(window as any).extensionsFixture.calls.length)).toBe(2);
 await page.getByRole('button',{name:'Discover account extensions',exact:true}).click();expect(await page.evaluate(()=>(window as any).extensionsFixture.calls[2].engine)).toBe('opencode');await page.evaluate(()=>(window as any).extensionsFixture.resolve(2,'Other engine synthetic result'));await expect(page.getByText('Other engine synthetic result',{exact:true})).toBeVisible();expect(errors).toEqual([]);
});
