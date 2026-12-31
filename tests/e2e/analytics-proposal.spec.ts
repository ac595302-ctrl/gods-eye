import {test,expect} from '@playwright/test';
test('Analytics design proposal is labelled, interactive and has no model/data access',async({page},info)=>{
 let calls=0;await page.route('**/api/**',route=>{calls++;return route.abort();});
 await page.setViewportSize({width:1600,height:1000});await page.goto('/tests/e2e/fixtures/analytics-proposal.html');
 await expect(page.getByText('DESIGN PROPOSAL · SAMPLE DATA')).toBeVisible();
 await page.screenshot({path:info.outputPath('analytics-workbench-proposal.png')});
 await page.getByRole('button',{name:'Table',exact:true}).click();await expect(page.getByRole('cell',{name:'94',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Method',exact:true}).click();await expect(page.getByText('The method is part of the result')).toBeVisible();
 await page.getByRole('button',{name:/targets-q3.csv/}).click();await expect(page.locator('.proposal-evidence-card').first()).toContainText('targets-q3.csv');
 expect(calls).toBe(0);
});
