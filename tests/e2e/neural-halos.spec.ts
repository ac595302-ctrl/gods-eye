import {test,expect} from '@playwright/test';
import { expectView, toggleView } from './helpers/neuralMapBar';
// Community halos are an optional view of evidence-weighted communities. Three groups linked by
// asserted relations each get a halo; detection runs in a worker and the count is announced. Each
// group of five or more is named after its most-linked subject, with its member count (pass 5).
// Turning the layer off removes the halos. Synthetic, isolated fixture data.
test('community halos follow asserted-link communities and turn off cleanly',async({page},info)=>{
 test.setTimeout(180000);await page.setViewportSize({width:1500,height:950});
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 const kinds=['person','organization','event'];const ids:string[][]=[[],[],[]];
 for(let g=0;g<3;g++)for(let i=0;i<12;i++){const r=await page.request.post('/api/world-memory/objects',{data:{kind:'entity',subtype:kinds[g],displayLabel:`Halo ${kinds[g]} ${i}`,sensitivity:'internal'}});ids[g].push((await r.json()).object.id);}
 for(let g=0;g<3;g++)for(let i=0;i<12;i++)for(const j of [i+1,i+2,i+4])if(j<12)await page.request.post('/api/world-memory/relations',{data:{sourceObjectId:ids[g][i],targetObjectId:ids[g][j],relationType:'mentions',confidence:.8,epistemicStatus:'asserted'}});
 // A provisional link between groups must not merge them.
 await page.request.post('/api/world-memory/relations',{data:{sourceObjectId:ids[0][0],targetObjectId:ids[1][0],relationType:'mentions',confidence:.8}});
 await page.goto('/dashboard/neural-map');
 await page.getByRole('button',{name:/Load up to [0-9,]+ nodes/i}).click();
 await expect(page.locator('.neural-header-stats').getByText('Nodes',{exact:true}).locator('..')).toHaveText(/Nodes[1-9][0-9,]*/);
 const status=page.getByRole('status').filter({hasText:/clusters? shown/});
 await toggleView(page,'Clusters');await expectView(page,'Clusters',true);
 await expect(status).toHaveText(/^([3-9]|[1-9][0-9]) clusters shown\. Named: /,{timeout:20000});
 for(const kind of kinds)await expect(status).toContainText(new RegExp(`Halo ${kind} [0-9]+ · [0-9]+ records`));
 await page.waitForTimeout(1200);await page.screenshot({path:info.outputPath('halos-on-synthetic.png')});
 await toggleView(page,'Clusters');await expectView(page,'Clusters',false);
 await expect(status).toHaveCount(0);
 expect(errors).toEqual([]);
});
