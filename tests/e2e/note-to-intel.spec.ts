import {expect,test} from '@playwright/test';

// A note and its passage reach a scoped question with an explicit Send, and no model run starts.
test('a note feeds Intel Search as attached context without starting a run',async({page})=>{
 const runs:string[]=[];
 page.on('request',request=>{if(/\/(feed\/)?run$/.test(new URL(request.url()).pathname))runs.push(request.url());});
 await page.setViewportSize({width:1500,height:950});
 await page.goto('/dashboard/notepad');
 await page.getByPlaceholder('Note title').fill('Harbor crane findings');
 await page.getByPlaceholder(/Write here, or paste/).fill('Crane seven was reported idle during the synthetic inspection.');
 await page.getByRole('button',{name:'Intel Search',exact:true}).last().click();
 await expect(page).toHaveURL(/\/dashboard\/intel-search$/);
 const panel=page.locator('.intel-search-foundation');
 const question=panel.getByRole('textbox',{name:'Research question'});
 await expect(question).toHaveValue(/Notepad packet/,{timeout:20000});
 await expect(panel.getByText(/research-context\.txt|Harbor crane findings/).first()).toBeVisible();
 expect(runs).toEqual([]);
 // Used once: leaving and coming back doesn't attach it again.
 await page.goto('/dashboard/intel-search');
 await expect(page.locator('.intel-search-foundation')).toBeVisible();
 await page.waitForTimeout(800);
 await expect(page.locator('.intel-search-foundation').getByRole('textbox',{name:'Research question'})).not.toHaveValue(/Notepad packet/);
});
