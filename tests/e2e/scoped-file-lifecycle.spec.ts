import {test,expect} from '@playwright/test';
test('Files-only scoped artifacts keep identity, data and processing policy through lifecycle',async({page})=>{
 const forbidden:string[]=[];await page.route('**/api/**',r=>{if(/ai\/embed|ingress|ingest/.test(r.request().url()))forbidden.push(r.request().url());return r.fulfill({json:{ok:true}});});
 await page.goto('/tests/e2e/fixtures/scoped-file-lifecycle.html');
 const state=async()=>JSON.parse(await page.getByTestId('file-state').innerText());
 await page.getByRole('button',{name:'Save two files',exact:true}).click();
 const initial=await state();expect(initial.files).toHaveLength(2);const ids=initial.files.map((f:any)=>f.id).sort();
 await page.getByRole('button',{name:'Trash files',exact:true}).click();let value=await state();expect(value.files).toHaveLength(0);expect(value.trash).toHaveLength(2);
 await page.getByRole('button',{name:'Restore files',exact:true}).click();
 await page.getByRole('button',{name:'Edit files',exact:true}).click();
 await page.getByRole('button',{name:'Archive files',exact:true}).click();
 await page.getByRole('button',{name:'Restore archive',exact:true}).click();
 value=await state();expect(value.files.map((f:any)=>f.id).sort()).toEqual(ids);
 expect(value.files.map((f:any)=>f.scope).sort()).toEqual(['fixture:A','fixture:B']);
 expect(value.files.every((f:any)=>f.content.memoryProjection==='none')).toBe(true);
 expect(value.files.map((f:any)=>f.content.data.fixture).sort()).toEqual(['A','B']);
 expect(forbidden).toEqual([]);
});
