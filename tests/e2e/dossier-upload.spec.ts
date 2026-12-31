import {expect,test} from '@playwright/test';
import fs from 'node:fs';
const sample=JSON.parse(fs.readFileSync('tests/fixtures/report-studio-example.json','utf8'));
const retained=(page:any)=>page.evaluate(()=>JSON.parse(localStorage.getItem('gods-eye:report-studio:v1')||'{}').state?.reports||[]);
test.beforeEach(async({page})=>{await page.route('**/api/**',r=>r.fulfill({status:503,json:{error:'No model/provider in this import fixture'}}));});
test('legacy Dossier opens Report Studio and rejects an oversized import before reading',async({page})=>{
 await page.addInitScript(()=>{const read=File.prototype.text;(window as any).importReads=0;File.prototype.text=function(){(window as any).importReads++;return read.call(this);};});
 await page.goto('/dashboard/dossier');await expect(page).toHaveURL(/\/dashboard\/report-studio$/);
 const input=page.getByLabel('Import report JSON');await input.setInputFiles({name:'too-large.json',mimeType:'application/json',buffer:Buffer.alloc(2*1024*1024+1)});
 await expect(page.locator('.studio-notice')).toContainText('smaller than 2 MB');expect(await page.evaluate(()=>(window as any).importReads)).toBe(0);
 await input.setInputFiles({name:'valid.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(sample))});await expect(page.locator('.studio-notice')).toContainText('Report imported');expect(await page.evaluate(()=>(window as any).importReads)).toBe(1);
});
test('import preserves historical source receipts with a new local identity and no resumed chat',async({page})=>{
 await page.goto('/dashboard/report-studio');await page.getByLabel('Import report JSON').setInputFiles({name:'sources.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({...sample,conversationId:'10000000-0000-4000-8000-000000000001'}))});
 await expect(page.locator('.studio-notice')).toContainText('no research was run');const reports=await retained(page);expect(reports).toHaveLength(1);expect(reports[0].citations).toEqual(sample.citations);expect(reports[0].importSourceId).toBe(sample.id);expect(reports[0].id).not.toBe(sample.id);expect(reports[0].conversationId).toBeUndefined();
});
test('leaving the import owner prevents a pending read from saving stale output',async({page})=>{
 await page.addInitScript(()=>{File.prototype.text=function(){return new Promise(resolve=>{(window as any).finishReportRead=()=>resolve((window as any).pendingReportText);});};});
 await page.goto('/dashboard/report-studio');await page.evaluate(value=>(window as any).pendingReportText=JSON.stringify(value),sample);await page.getByLabel('Import report JSON').setInputFiles({name:'pending.json',mimeType:'application/json',buffer:Buffer.from('{}')});
 await expect(page.getByRole('button',{name:'New',exact:true})).toBeDisabled();await page.getByTestId('sidebar-nav-dashboard').click();await expect(page.getByLabel('Import report JSON')).toHaveCount(0);await page.evaluate(()=>(window as any).finishReportRead());expect(await retained(page)).toHaveLength(0);
});
test('a failed subsequent import preserves the earlier complete report',async({page})=>{
 await page.goto('/dashboard/report-studio');const input=page.getByLabel('Import report JSON');await input.setInputFiles({name:'valid.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(sample))});await expect(page.locator('.studio-notice')).toContainText('Report imported');const before=await retained(page);
 await input.setInputFiles({name:'broken.json',mimeType:'application/json',buffer:Buffer.from('{broken')});await expect(page.locator('.studio-notice')).toContainText('not valid report JSON');expect(await retained(page)).toEqual(before);
});
test('document API rejects malformed and oversized base64 without extraction',async({request})=>{
 const malformed=await request.post('/api/parse-document',{data:{base64:'%%%invalid',mimeType:'application/pdf',extractOnly:true}});expect(malformed.status()).toBe(400);
 const oversized=await request.post('/api/parse-document',{data:{base64:Buffer.alloc(8_000_001).toString('base64'),mimeType:'application/pdf',extractOnly:true}});expect(oversized.status()).toBe(413);expect(await oversized.json()).toMatchObject({error:'Document is too large'});
});
test('pending report import locks tab creation until its owner completes',async({page})=>{
 await page.addInitScript(()=>{File.prototype.text=function(){return new Promise(resolve=>{(window as any).finishReportRead=()=>resolve((window as any).pendingReportText);});};});await page.goto('/dashboard/report-studio');await page.evaluate(value=>(window as any).pendingReportText=JSON.stringify(value),sample);
 await page.getByLabel('Import report JSON').setInputFiles({name:'pending.json',mimeType:'application/json',buffer:Buffer.from('{}')});await expect(page.getByRole('button',{name:'New',exact:true})).toBeDisabled();await page.evaluate(()=>(window as any).finishReportRead());await expect(page.locator('.studio-notice')).toContainText('Report imported');await expect(page.getByRole('button',{name:'New',exact:true})).toBeEnabled();expect(await retained(page)).toHaveLength(1);
});
test('unsupported report schema preserves the library and permits a subsequent valid import',async({page})=>{
 await page.goto('/dashboard/report-studio');const input=page.getByLabel('Import report JSON');await input.setInputFiles({name:'unsupported.json',mimeType:'application/json',buffer:Buffer.from('{"version":999}')});await expect(page.locator('.studio-notice')).toContainText('library has not been changed');expect(await retained(page)).toHaveLength(0);
 await input.setInputFiles({name:'valid.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(sample))});await expect(page.locator('.studio-notice')).toContainText('Report imported');expect(await retained(page)).toHaveLength(1);
});
