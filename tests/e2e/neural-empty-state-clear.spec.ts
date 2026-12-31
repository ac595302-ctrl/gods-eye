import {expect,test} from '@playwright/test';
import { openBuild } from './helpers/neuralMapBar';
// 16 Nov capture: with the Build panel open, the empty map's message was centred in a band shorter than itself, so its
// first line ("Unified Memory is ready to load.") sat above the stage, under the type legend.
for(const height of [1000,760])test(`the empty-map message stays below the legend with Build open (${height}px tall)`,async({page},info)=>{
 await page.setViewportSize({width:1500,height});
 await page.goto('/dashboard/neural-map');
 const studio=page.getByRole('region',{name:'Build',exact:true});await expect(studio.getByLabel('What should the nodes build?')).toBeVisible({timeout:30_000});await openBuild(page);
 const message=page.getByText('Unified Memory is ready to load.',{exact:true});await expect(message).toBeVisible();
 // An empty map shows no type legend (F-320, 7 Dec): nothing to explain. The message still starts inside the stage.
 await expect(page.locator('.neural-type-legend')).toHaveCount(0);
 const stage=await page.locator('[data-neural-stage]').first().boundingBox(),text=await message.boundingBox();
 await page.screenshot({path:info.outputPath(`empty-state-${height}.png`)});
 expect(stage&&text).toBeTruthy();
 expect(text!.y,'message starts inside the stage').toBeGreaterThanOrEqual(stage!.y-1);
 expect(text!.y+text!.height,'message ends inside the stage').toBeLessThanOrEqual(stage!.y+stage!.height+1);
});
