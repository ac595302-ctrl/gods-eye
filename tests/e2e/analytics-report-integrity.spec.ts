import {test,expect} from '@playwright/test';
const report={title:'Fixture analysis',summary:'Synthetic saved report.',sections:[{title:'Fixture table',content:'',type:'table',tableData:[['Region','Count'],['Austin','42']]}],charts:[{title:'Fixture chart',type:'bar',data:[{name:'Austin',value:42},{name:'Dallas',value:30}]}]};
test('saved legacy report tables and charts remain readable without a Gemini request',async({page})=>{
 let legacyCalls=0;await page.route('**/api/ai/generate',route=>{legacyCalls++;return route.abort();});
 await page.goto('/tests/e2e/fixtures/analytics-intake.html');
 await page.evaluate(value=>{(window as any).intakeFixtureStore.getState().addAppData('files',{type:'file',content:{name:'Retained fixture report',sourceApp:'ANALYTICS ENGINE',data:value}},{projectToWorldMemory:false});},report);
 await page.getByRole('button',{name:'Reports',exact:true}).click();await page.getByRole('button',{name:'Retained fixture report',exact:true}).click();
 await expect(page.getByText('Fixture analysis',{exact:true})).toBeVisible();await expect(page.getByRole('cell',{name:'42',exact:true})).toBeVisible();await expect(page.getByText('Fixture chart',{exact:true})).toBeVisible();expect(legacyCalls).toBe(0);
 await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('app-store')||'{}').state?.storage?.files?.length||0)).toBeGreaterThan(0);
 await page.reload();await page.getByRole('button',{name:'Reports',exact:true}).click();await page.getByRole('button',{name:'Retained fixture report',exact:true}).click();await expect(page.getByRole('cell',{name:'42',exact:true})).toBeVisible();
});
test('invalid saved reports remain intact and show a visible read error',async({page})=>{
 await page.goto('/tests/e2e/fixtures/analytics-intake.html');await page.evaluate(()=>{(window as any).intakeFixtureStore.getState().addAppData('files',{type:'file',content:{name:'Incomplete retained report',sourceApp:'ANALYTICS ENGINE',data:{title:'Missing structure'}}},{projectToWorldMemory:false});});
 await page.getByRole('button',{name:'Reports',exact:true}).click();await page.getByRole('button',{name:'Incomplete retained report',exact:true}).click();await expect(page.getByRole('alert')).toContainText('original file remains unchanged');await expect(page.getByRole('button',{name:'Incomplete retained report',exact:true})).toBeVisible();
});
