import {test,expect} from '@playwright/test';
// F-175 (7 Dec 2026): a feature's Memory panel lets the operator stop one part of the feature from saving, without
// switching the whole feature off. The setting is the server's adapter configuration, so it survives a reload.
test('one part of a feature stops saving to Memory and the choice survives a reload',async({page},info)=>{
 await page.setViewportSize({width:1280,height:860});
 await page.goto('/tests/e2e/fixtures/neural-audit.html');
 const openPanel=async()=>{await page.locator('.memory-control-button').first().click();return page.getByRole('dialog',{name:'Neural Map Memory settings'});};
 let panel=await openPanel();
 await expect(panel.getByRole('button',{name:/Choose parts/})).toContainText('All 4 parts save');
 await panel.getByRole('button',{name:/Choose parts/}).click();
 // Map tabs are a part of their own since 18 Dec 2026.
 await expect(panel.getByRole('switch',{name:'Save Neural Map tabs to Memory',exact:true})).toHaveAttribute('aria-checked','true');
 const timelapses=panel.getByRole('switch',{name:'Save Neural Map timelapses to Memory',exact:true});
 await expect(timelapses).toHaveAttribute('aria-checked','true');
 await timelapses.click();
 await expect(timelapses).toHaveAttribute('aria-checked','false');
 await expect(panel).toContainText('New work from Neural Map timelapses stays only in Neural Map.');
 await expect(panel.getByRole('switch',{name:'Save Neural Map work to Memory',exact:true})).toHaveAttribute('aria-checked','true');
 await expect(page.locator('.memory-control-button').first()).toContainText('Some parts off');
 await page.screenshot({path:info.outputPath('synthetic-memory-parts.png')});
 const saved=await (await page.request.get('/api/memory/adapter')).json();
 expect(saved.config.features['neural-map'].pausedSources).toEqual(['neural-map-timelapses']);
 await page.reload();
 panel=await openPanel();
 await expect(panel.getByRole('button',{name:/Choose parts/})).toContainText('1 of 4 not saving');
 await panel.getByRole('button',{name:/Choose parts/}).click();
 await panel.getByRole('switch',{name:'Save Neural Map timelapses to Memory',exact:true}).click();
 await expect(panel.getByRole('button',{name:/Hide parts/})).toContainText('All 4 parts save');
 // While the whole feature is off, its parts cannot be switched on.
 await panel.getByRole('switch',{name:'Save Neural Map work to Memory',exact:true}).click();
 await expect(panel.getByRole('switch',{name:'Save Neural Map timelapses to Memory',exact:true})).toBeDisabled();
 await panel.getByRole('switch',{name:'Save Neural Map work to Memory',exact:true}).click();
 await expect(panel.getByRole('switch',{name:'Save Neural Map timelapses to Memory',exact:true})).toBeEnabled();
});
