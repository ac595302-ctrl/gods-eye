import {test,expect} from '@playwright/test';
import { openBuild } from './helpers/neuralMapBar';
// The Build header stays one row: title, save state, Save, a compact Export menu, and the collapse chevron on the
// right, from a wide window down to a narrow one (owner, 13 Nov: the chevron had wrapped onto its own line).
for(const width of [1500,1100,820]) test(`Build header is one row at ${width}px`,async({page})=>{
 test.setTimeout(120000);await page.setViewportSize({width,height:950});
 await page.goto('/dashboard/neural-map');
 const build=page.getByRole('region',{name:'Build',exact:true});
 await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:30000});await openBuild(page);
 await build.getByRole('button',{name:/Examples & saved constructs/}).click();await build.getByRole('button',{name:/Rubber duck/}).click();
 await expect(page.getByTestId('node-engine').getByTestId('node-count')).toContainText('nodes',{timeout:30000});
 const header=build.locator('header').first(),collapse=build.getByRole('button',{name:'Collapse Build'}),menu=build.getByLabel('Export for 3D printing or CAD');
 const c=await collapse.boundingBox(),m=await menu.boundingBox();
 expect(Math.abs((c!.y+c!.height/2)-(m!.y+m!.height/2))).toBeLessThan(4);expect(c!.x).toBeGreaterThan(m!.x);expect(m!.width).toBeLessThan(140);expect((await header.boundingBox())!.height).toBeLessThan(40);
});
